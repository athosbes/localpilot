import type { ActionType, Automation, AutomationStep } from '../shared/types.js';
import type { RecordedSignal } from '../shared/messages.js';
import { MAX_RECORDED_WAIT_MS } from '../shared/constants.js';
import { generateUUID } from '../shared/uuid.js';

const ACTION_BY_SIGNAL: Record<RecordedSignal['type'], ActionType> = {
  wait: 'wait',
  screenshot: 'screenshot',
  input: 'fill',
  change: 'select',
  navigation: 'navigate',
  scroll: 'scroll',
  click: 'click',
  submit: 'click'
};

export function normalizeSignal(signal: RecordedSignal): AutomationStep {
  const action = ACTION_BY_SIGNAL[signal.type] ?? 'click';
  const targetless = action === 'wait' || action === 'screenshot';
  const durationMs = action === 'wait' ? (signal.durationMs ?? 1000) : signal.durationMs;
  // The recorder reads no value from a password or token field, so the step carries the
  // target and asks for the value instead of replaying one we never had.
  const requiresSecret = signal.sensitive === true && !targetless;

  return {
    id: generateUUID(),
    action,
    targetId: signal.targetId,
    selector: targetless ? undefined : signal.selector,
    xpath: targetless ? undefined : signal.xpath,
    targetText: targetless ? undefined : signal.targetText,
    targetRowText: targetless ? undefined : signal.targetRowText,
    occurrence: targetless ? undefined : signal.occurrence,
    value: targetless || requiresSecret ? undefined : (signal.value ?? signal.url),
    requiresSecret: requiresSecret || undefined,
    filename: action === 'screenshot' ? signal.filename : undefined,
    durationMs,
    // An explicit wait already sleeps for durationMs during replay; adding waitAfter
    // on top of it would double the pause the user asked for.
    waitAfter: action === 'wait' ? undefined : signal.waitAfter,
    description: describe(signal, action, durationMs, requiresSecret),
    retry: 1,
    timeout: 10000
  };
}

function describe(
  signal: RecordedSignal,
  action: ActionType,
  durationMs: number | undefined,
  requiresSecret: boolean
): string {
  if (action === 'wait') return `Aguardar ${((durationMs ?? 1000) / 1000).toFixed(1)}s`;
  if (action === 'screenshot') return 'Capturar a tela';
  if (requiresSecret) {
    const field = signal.targetText || signal.selector || 'campo protegido';
    return `Preencher ${field} com um valor secreto (não gravado)`;
  }
  if (signal.targetText) return `${signal.type} em "${signal.targetText}"`;
  return `${signal.type} interaction`;
}

/**
 * Appends a recorded signal to the session steps.
 *
 * The idle time carried by a signal is the pause the user took *before* that
 * interaction, so it is attributed to the preceding step's `waitAfter` — that is
 * what makes the replay pause at the same point the recording did.
 */
export function appendSignal(steps: AutomationStep[], signal: RecordedSignal): AutomationStep[] {
  const step = normalizeSignal(signal);
  const idle = step.waitAfter;
  step.waitAfter = undefined;

  const next = [...steps];
  if (idle && next.length > 0) {
    const previous = next[next.length - 1];
    next[next.length - 1] = {
      ...previous,
      waitAfter: Math.min((previous.waitAfter ?? 0) + idle, MAX_RECORDED_WAIT_MS)
    };
  }

  // Number the captures so several screenshots in one flow do not overwrite each other
  if (step.action === 'screenshot' && !step.filename) {
    const captureCount = next.filter((s) => s.action === 'screenshot').length + 1;
    step.filename = `captura-${captureCount}.png`;
    step.description = `Capturar a tela (captura-${captureCount}.png)`;
  }

  next.push(step);
  return next;
}

export function createRecordedAutomation(name: string, steps: AutomationStep[], startUrl?: string): Automation {
  const now = Date.now();
  return {
    id: generateUUID(),
    name,
    goal: 'Recorded workflow',
    startUrl,
    steps: steps.map((step) => ({ ...step })),
    variables: [],
    createdAt: now,
    updatedAt: now
  };
}
