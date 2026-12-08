import { OFFSCREEN_PATH } from '../shared/constants.js';
import { isRuntimeMessage } from '../shared/messages.js';
import { storage } from '../storage/storage.js';
import { appendSignal, createRecordedAutomation } from '../automation/recorder.js';
import { CANCELLED_MESSAGE, executeSteps } from '../automation/executor.js';
import { expandLoop } from '../automation/loop.js';
import { applySecrets, mapSecretsToSteps } from '../automation/secrets.js';
import { RunController, type RunProgress } from '../automation/run-control.js';
import { sanitizeDownloadFilename } from './downloads.js';
import { createExecutionLog, finishStep, finishExecution } from '../automation/logs.js';
import { debug, isRuntimeError, toRuntimeError } from '../shared/debug.js';
import { generateUUID } from '../shared/uuid.js';
import type { ActionResult, ActionType, AutomationStep, LoopConfig, RecordingSession } from '../shared/types.js';

async function ensureOffscreen(): Promise<void> {
  if (chrome.runtime.getContexts) {
    const contexts = await chrome.runtime.getContexts({
      contextTypes: ['OFFSCREEN_DOCUMENT'],
      documentUrls: [chrome.runtime.getURL(OFFSCREEN_PATH)]
    });
    if (contexts.length > 0) return;
  }

  try {
    await chrome.offscreen.createDocument({
      url: OFFSCREEN_PATH,
      reasons: ['DOM_PARSER'],
      justification: 'Run local AI inference outside the service worker lifecycle.'
    });
  } catch (error: unknown) {
    const msg = error instanceof Error ? error.message : String(error);
    if (!msg.includes('Only a single offscreen document')) {
      throw error;
    }
  }
}

async function activeTab(): Promise<chrome.tabs.Tab> {
  const [lastFocused] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  if (lastFocused?.id) return lastFocused;

  const [current] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (current?.id) return current;

  const allActive = await chrome.tabs.query({ active: true });
  if (allActive[0]?.id) return allActive[0];

  throw new Error('No active tab is available');
}

async function sendToTab(tabId: number, message: unknown): Promise<unknown> {
  const tab = await chrome.tabs.get(tabId).catch(() => undefined);
  const url = tab?.url || '';

  if (
    url.startsWith('chrome://') ||
    url.startsWith('chrome-extension://') ||
    url.startsWith('edge://') ||
    url.startsWith('about:') ||
    url.startsWith('view-source:')
  ) {
    throw toRuntimeError(
      'BACKGROUND',
      'RESTRICTED_PAGE',
      new Error(
        `LocalPilot cannot run on restricted browser pages (${url || 'system page'}). Please open a regular web page.`
      ),
      { tabId, url }
    );
  }

  try {
    return await chrome.tabs.sendMessage(tabId, message);
  } catch (firstError) {
    debug('BACKGROUND', `Content script unavailable in tab ${tabId}; attempting injection`, firstError);
    try {
      await chrome.scripting.executeScript({ target: { tabId }, files: ['content.js'] });
      // Brief pause to allow the injected script to register its listeners
      await new Promise((r) => setTimeout(r, 60));
      return await chrome.tabs.sendMessage(tabId, message);
    } catch (secondError) {
      throw toRuntimeError('BACKGROUND', 'CONTENT_SCRIPT_UNAVAILABLE', secondError, { tabId, url });
    }
  }
}

async function updateSession(patch: Partial<RecordingSession>): Promise<RecordingSession | null> {
  const session = await storage.getRecordingSession();
  if (!session) return null;
  const next = { ...session, ...patch, updatedAt: Date.now() };
  await storage.saveRecordingSession(next);
  return next;
}

async function notifyRecording(
  tabId: number,
  type: 'START_RECORDING' | 'PAUSE_RECORDING' | 'STOP_RECORDING',
  tolerateFailure = false
): Promise<void> {
  try {
    await sendToTab(tabId, { type, requestId: generateUUID() });
  } catch (error) {
    if (!tolerateFailure) throw error;
    debug('BACKGROUND', `${type} could not reach old tab; persisted state remains authoritative`, error);
  }
}

async function createRecordingOnTab(tab: chrome.tabs.Tab): Promise<RecordingSession> {
  const session: RecordingSession = {
    id: generateUUID(),
    tabId: tab.id as number,
    tabTitle: tab.title,
    tabUrl: tab.url,
    status: 'recording',
    startedAt: Date.now(),
    updatedAt: Date.now(),
    steps: []
  };
  await notifyRecording(session.tabId, 'START_RECORDING');
  await storage.saveRecordingSession(session);
  return session;
}

async function executeScreenshot(tabId: number, step: AutomationStep): Promise<ActionResult> {
  const started = Date.now();
  try {
    const tab = await chrome.tabs.get(tabId);
    // captureVisibleTab photographs the frontmost tab, not the one we are driving
    if (!tab.active) {
      await chrome.tabs.update(tabId, { active: true });
      await new Promise((r) => setTimeout(r, 150));
    }
    const dataUrl = await chrome.tabs.captureVisibleTab(tab.windowId, { format: 'png' });
    const target = [step.folder, step.filename || step.value].filter(Boolean).join('/');
    const filename = sanitizeDownloadFilename(target);

    const downloadId = await chrome.downloads.download({
      url: dataUrl,
      filename,
      saveAs: Boolean(step.saveAs)
    });

    return {
      success: true,
      actionId: step.id,
      duration: Date.now() - started,
      result: { downloadId, filename, dataUrl: dataUrl.slice(0, 80) + '...' }
    };
  } catch (err: unknown) {
    return {
      success: false,
      actionId: step.id,
      duration: Date.now() - started,
      error: `Falha ao capturar/salvar screenshot: ${err instanceof Error ? err.message : String(err)}`
    };
  }
}

const RESTRICTED_SCHEME = /^(chrome|edge|about|view-source|chrome-extension|moz-extension|devtools):/;

function isRunnable(tab: chrome.tabs.Tab | undefined): boolean {
  return Boolean(tab?.id) && !RESTRICTED_SCHEME.test(tab?.url ?? '');
}

/**
 * The run in flight, if any. One at a time: two runs driving the same tab would interleave
 * their clicks, and the user has no way to tell which one did what.
 */
let activeRun: RunController | null = null;

/**
 * Sends the snapshot to whatever extension page is open. There is often none — the popup
 * closes as soon as it loses focus — so a missing receiver is the normal case, not an error.
 */
function publishProgress(progress: RunProgress): void {
  chrome.runtime.sendMessage({ type: 'RUN_PROGRESS', progress }).catch(() => undefined);
}

async function waitForTabLoad(tabId: number, timeoutMs = 20000, control?: RunController): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (control?.isCancelled()) return;
    const tab = await chrome.tabs.get(tabId).catch(() => undefined);
    if (!tab) throw new Error('A aba de execução foi fechada');
    if (tab.status === 'complete') {
      // Give the content script a moment to register its listeners
      await new Promise((r) => setTimeout(r, 120));
      return;
    }
    await new Promise((r) => setTimeout(r, 150));
  }
}

/**
 * Picks the tab an automation should run in.
 *
 * The dashboard and the popup are themselves extension pages, so "the active tab" is the
 * wrong answer whenever the run is started from the dashboard: a start URL opens its own
 * tab, and otherwise we fall back to the most recently used ordinary page.
 */
async function resolveRunTab(startUrl?: string): Promise<{ tab: chrome.tabs.Tab; openedTab: boolean }> {
  if (startUrl && /^https?:\/\//.test(startUrl)) {
    const created = await chrome.tabs.create({ url: startUrl, active: true });
    await waitForTabLoad(created.id as number);
    return { tab: (await chrome.tabs.get(created.id as number)) ?? created, openedTab: true };
  }

  const current = await activeTab().catch(() => undefined);
  if (isRunnable(current)) return { tab: current as chrome.tabs.Tab, openedTab: false };

  const candidates = await chrome.tabs.query({ currentWindow: true });
  const fallback = candidates
    .filter(isRunnable)
    .sort((a, b) => (b.lastAccessed ?? 0) - (a.lastAccessed ?? 0))[0];
  if (fallback) return { tab: fallback, openedTab: false };

  throw toRuntimeError(
    'BACKGROUND',
    'NO_RUNNABLE_TAB',
    new Error(
      'Nenhuma aba comum disponível para executar. Defina a "URL inicial" da automação para abrir uma nova aba, ou deixe uma página web aberta nesta janela.'
    )
  );
}

chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
  if (changeInfo.status === 'complete') {
    void storage.getRecordingSession().then((session) => {
      if (session?.status === 'recording' && session.tabId === tabId) {
        void notifyRecording(tabId, 'START_RECORDING', true);
      }
    });
  }
});

/** Steps whose effect is a new document; the content script has to come back first. */
const NAVIGATING: ActionType[] = ['navigate', 'reload', 'go_back', 'go_forward'];

async function runAutomation(
  tab: chrome.tabs.Tab,
  request: {
    steps: AutomationStep[];
    loop?: LoopConfig;
    automationId?: string;
    goal?: string;
    startUrl?: string;
    restartUrl?: string;
    secrets?: Record<string, string>;
  }
): Promise<{ results: ActionResult[]; error?: string; cancelled?: boolean }> {
  const { steps, loop, automationId, goal, startUrl, restartUrl: requestedRestart } = request;
  const tabId = tab.id as number;
  const iterations = expandLoop(steps, loop);

  // Session secrets: resolved here, held in this call's scope only, never written to
  // storage and never carried into the execution log.
  const secretByStepId = mapSecretsToSteps(steps, request.secrets, loop?.enabled ? loop.variables : []);
  const log = createExecutionLog(goal || 'Run saved automation', automationId, tab.url ?? '');

  const controller = new RunController(
    {
      runId: generateUUID(),
      automationId,
      goal: goal || 'Execução',
      stepTotal: steps.length,
      iterationTotal: iterations.length
    },
    publishProgress
  );
  activeRun = controller;

  // Without this, iteration 2 would start from whatever page iteration 1 ended on
  const restartUrl = loop?.restartEachIteration === false ? undefined : (startUrl ?? requestedRestart);

  const results: ActionResult[] = [];
  let error: string | undefined;

  try {
    for (const iteration of iterations) {
      if (controller.isCancelled()) break;

      const label = iterations.length > 1 ? `Iteração ${iteration.index}/${iteration.total}` : undefined;
      controller.beginIteration(iteration.index);

      if (iteration.index > 1 && restartUrl) {
        await chrome.tabs.update(tabId, { url: restartUrl });
        await waitForTabLoad(tabId, 20000, controller);
      }
      if (controller.isCancelled()) break;

      // Applied after the loop bound its own variables, so a bound placeholder cannot
      // overwrite the secret, nor the secret be mistaken for one.
      const iterationSteps = applySecrets(iteration.steps, secretByStepId);

      const iterationResults = await executeSteps(
        iterationSteps,
        async (step) => {
          // indexOf rather than a counter: the executor calls this again on a retry
          controller.beginStep(step, iterationSteps.indexOf(step) + 1);

          const result =
            step.action === 'screenshot'
              ? await executeScreenshot(tabId, step)
              : ((await sendToTab(tabId, {
                  type: 'EXECUTE_ACTION',
                  requestId: generateUUID(),
                  action: step
                })) as ActionResult);

          if (result.success && NAVIGATING.includes(step.action)) {
            await waitForTabLoad(tabId, 20000, controller);
          }

          const current = await chrome.tabs.get(tabId).catch(() => undefined);
          finishStep(log, step, result, current?.url ?? '', label ? iteration.index : undefined);

          if (result.success) {
            controller.completeStep();
            return result;
          }

          // The page reports a failed action by resolving with success:false. Rejecting here
          // is what lets the retry budget and the stop-on-error below ever see it.
          throw new Error(result.error || 'A ação falhou na página');
        },
        controller
      );

      results.push(...iterationResults);

      const failed = iterationResults.find((r) => !r.success);
      if (failed) {
        error = label ? `${label}: ${failed.error}` : failed.error;
        if (!loop?.continueOnError) break;
      }
    }
  } finally {
    const cancelled = controller.isCancelled();
    if (cancelled && !error) error = CANCELLED_MESSAGE;

    finishExecution(log, error, cancelled ? 'cancelled' : undefined);
    await storage.saveLog(log);
    controller.finish(cancelled ? 'cancelled' : error ? 'error' : 'completed', error);
    if (activeRun === controller) activeRun = null;
  }

  return { results, error, cancelled: controller.isCancelled() };
}

chrome.runtime.onMessage.addListener((message: unknown, sender, sendResponse) => {
  if (!isRuntimeMessage(message)) return;

  // Do not intercept messages meant for other receivers (such as offscreen document)
  if (
    message.type === 'OFFSCREEN_AI_PLAN_REQUEST' ||
    message.type === 'AI_PLAN_RESPONSE' ||
    message.type === 'PAGE_CONTEXT_RESPONSE' ||
    message.type === 'RUN_PROGRESS' ||
    message.type === 'RUN_PROGRESS_RESPONSE'
  ) {
    return false;
  }

  debug('BACKGROUND', `${message.type} received`);

  (async () => {
    if (message.type === 'PING_CONTENT') {
      sendResponse({ type: 'ACTION_RESULT', requestId: message.requestId, success: true, result: { ready: true } });
      return;
    }

    if (message.type === 'GET_PAGE_CONTEXT') {
      const tab = sender.tab ?? (await activeTab());
      sendResponse(await sendToTab(tab.id as number, message));
      return;
    }

    if (message.type === 'AI_PLAN_REQUEST') {
      await ensureOffscreen();
      sendResponse(
        await chrome.runtime.sendMessage({
          type: 'OFFSCREEN_AI_PLAN_REQUEST',
          requestId: message.requestId,
          goal: message.goal,
          context: message.context
        })
      );
      return;
    }

    if (message.type === 'EXECUTE_ACTION') {
      const tab = await activeTab();
      if (message.action.action === 'screenshot') {
        const res = await executeScreenshot(tab.id as number, message.action);
        sendResponse({
          type: 'ACTION_RESULT',
          requestId: message.requestId,
          success: res.success,
          result: res.result,
          error: res.error
        });
      } else {
        sendResponse(await sendToTab(tab.id as number, message));
      }
      return;
    }

    if (message.type === 'CANCEL_RUN') {
      const stopped = activeRun?.cancel() ?? false;
      sendResponse({
        type: 'ACTION_RESULT',
        requestId: message.requestId,
        success: true,
        result: { stopped },
        error: stopped ? undefined : 'Nenhuma execução em andamento.'
      });
      return;
    }

    if (message.type === 'GET_RUN_PROGRESS') {
      sendResponse({
        type: 'RUN_PROGRESS_RESPONSE',
        requestId: message.requestId,
        // A worker that was restarted has no run: the page clears a stale bar on this answer
        progress: activeRun?.isRunning() ? activeRun.snapshot() : null
      });
      return;
    }

    if (message.type === 'RUN_AUTOMATION') {
      if (activeRun?.isRunning()) {
        sendResponse({
          type: 'ACTION_RESULT',
          requestId: message.requestId,
          success: false,
          error: 'Já existe uma execução em andamento. Pare a execução atual antes de iniciar outra.'
        });
        return;
      }

      const { tab } = await resolveRunTab(message.startUrl);
      const outcome = await runAutomation(tab, message);
      sendResponse({
        type: 'ACTION_RESULT',
        requestId: message.requestId,
        success: !outcome.error,
        error: outcome.error,
        result: outcome.results,
        // Lets the page tell "the user stopped it" from "it broke"
        diagnostic: outcome.cancelled ? 'CANCELLED' : undefined
      });
      return;
    }

    if (message.type === 'GET_AUTOMATIONS') {
      const automations = await storage.listAutomations();
      sendResponse({ type: 'AUTOMATIONS_RESPONSE', requestId: message.requestId, automations });
      return;
    }

    if (message.type === 'START_RECORDING') {
      const tab = await activeTab();
      const existing = await storage.getRecordingSession();

      if (existing?.status === 'paused' && existing.tabId === tab.id) {
        const session = await updateSession({ status: 'recording' });
        if (session) await notifyRecording(session.tabId, 'START_RECORDING');
        sendResponse({ type: 'RECORDING_STATUS', session });
        return;
      }

      if (existing?.status === 'recording' && existing.tabId === tab.id) {
        await notifyRecording(tab.id as number, 'START_RECORDING');
        sendResponse({ type: 'RECORDING_STATUS', session: existing });
        return;
      }

      if (existing?.status === 'recording' || existing?.status === 'paused') {
        await updateSession({ status: 'completed' });
      }

      const session = await createRecordingOnTab(tab);
      sendResponse({ type: 'RECORDING_STATUS', session });
      return;
    }

    if (message.type === 'PAUSE_RECORDING') {
      const session = await updateSession({ status: 'paused' });
      if (session) await notifyRecording(session.tabId, 'PAUSE_RECORDING', true);
      sendResponse({ type: 'RECORDING_STATUS', session });
      return;
    }

    if (message.type === 'STOP_RECORDING') {
      const session = await updateSession({ status: 'completed' });
      if (session) {
        await storage.saveAutomation(
          createRecordedAutomation(
            session.tabTitle ? `Recording · ${session.tabTitle}` : 'Recorded workflow',
            session.steps,
            session.tabUrl
          )
        );
        await notifyRecording(session.tabId, 'STOP_RECORDING', true);
      }
      sendResponse({ type: 'RECORDING_STATUS', session });
      return;
    }

    if (message.type === 'GET_RECORDING_STATUS') {
      sendResponse({ type: 'RECORDING_STATUS', session: await storage.getRecordingSession() });
      return;
    }

    if (message.type === 'RECORDED_SIGNAL') {
      const session = await storage.getRecordingSession();
      if (!session || session.status !== 'recording' || sender.tab?.id !== session.tabId) return;

      const next = { ...session, steps: appendSignal(session.steps, message.signal), updatedAt: Date.now() };
      await storage.saveRecordingSession(next);

      try {
        await sendToTab(session.tabId, { type: 'RECORDING_STATUS', session: next });
      } catch (error) {
        debug('BACKGROUND', 'Could not update overlay; session remains persisted', error);
      }
      return;
    }
  })().catch((error: unknown) => {
    const runtimeError = isRuntimeError(error) ? error : toRuntimeError('BACKGROUND', 'PIPELINE_FAILURE', error);
    debug('BACKGROUND', 'Pipeline failure', runtimeError);
    sendResponse({
      type: 'ACTION_RESULT',
      requestId: 'unknown',
      success: false,
      error: runtimeError.message,
      diagnostic: `${runtimeError.stage} ${runtimeError.code}${runtimeError.url ? ` URL=${runtimeError.url}` : ''}`
    });
  });

  return true;
});
