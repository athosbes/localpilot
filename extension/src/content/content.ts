import { getPageContext, executeDomAction } from './dom.js';
import { startRecorder, type RecorderController } from './recorder.js';
import { isRuntimeMessage, sendRuntimeMessage, generateUUID } from '../shared/messages.js';
import { debug } from '../shared/debug.js';
import type { RecordingSession } from '../shared/types.js';

// Guard against duplicate listener initialization when scripts are injected multiple times
const globalScope = window as unknown as { __LOCALPILOT_CONTENT_INITIALIZED__?: boolean };

if (!globalScope.__LOCALPILOT_CONTENT_INITIALIZED__) {
  globalScope.__LOCALPILOT_CONTENT_INITIALIZED__ = true;

  let recorderController: RecorderController | null = null;
  let overlay: HTMLDivElement | null = null;

  const BUTTON_STYLE = 'border:0;border-radius:6px;padding:4px 7px;cursor:pointer;font-weight:600;font:inherit';

  function overlayButton(
    label: string,
    title: string,
    background: string,
    color: string,
    onClick: () => void
  ): HTMLButtonElement {
    const button = document.createElement('button');
    button.textContent = label;
    button.title = title;
    button.style.cssText = `${BUTTON_STYLE};background:${background};color:${color}`;
    button.addEventListener('click', onClick);
    return button;
  }

  function renderOverlay(count = 0, paused = false): void {
    if (!overlay) {
      overlay = document.createElement('div');
      overlay.dataset.localpilotRecording = 'true';
      overlay.style.cssText =
        'position:fixed;z-index:2147483647;top:16px;right:16px;background:#10182e;color:#eef2ff;border:1px solid #5367d8;border-radius:10px;padding:10px 12px;font:12px system-ui, -apple-system, BlinkMacSystemFont, sans-serif;box-shadow:0 10px 30px #0008;display:flex;gap:8px;align-items:center;user-select:none';
      document.documentElement.appendChild(overlay);
    }

    overlay.replaceChildren();

    const dot = document.createElement('span');
    dot.textContent = '●';
    dot.style.color = '#ff7890';

    const state = document.createElement('b');
    state.textContent = paused ? 'Pausado' : 'Gravando';

    const counter = document.createElement('span');
    counter.textContent = `${count} ações`;

    overlay.append(
      dot,
      state,
      counter,
      overlayButton('+2s', 'Adicionar espera de 2 segundos', '#1e355b', '#a8cbf5', () =>
        recorderController?.recordWait(2000)
      ),
      overlayButton('+5s', 'Adicionar espera de 5 segundos', '#1e355b', '#a8cbf5', () =>
        recorderController?.recordWait(5000)
      ),
      overlayButton('📸', 'Adicionar uma captura de tela ao fluxo', '#1e355b', '#a8cbf5', () =>
        recorderController?.recordScreenshot()
      ),
      overlayButton(paused ? 'Retomar' : 'Pausar', 'Pausar ou retomar a gravação', '#26365d', '#eaf0ff', () => {
        void sendRuntimeMessage({
          type: paused ? 'START_RECORDING' : 'PAUSE_RECORDING',
          requestId: generateUUID()
        });
      }),
      overlayButton('Finalizar', 'Encerrar e salvar a gravação', '#8f9dff', '#10152d', () => {
        void sendRuntimeMessage({ type: 'STOP_RECORDING', requestId: generateUUID() });
      })
    );
  }

  function removeOverlay(): void {
    overlay?.remove();
    overlay = null;
  }

  chrome.runtime.onMessage.addListener((message: unknown, _sender, sendResponse) => {
    if (!isRuntimeMessage(message)) return;

    if (message.type === 'PING_CONTENT') {
      debug('CONTENT', 'PING_CONTENT received');
      sendResponse({ type: 'ACTION_RESULT', requestId: message.requestId, success: true, result: { ready: true } });
      return true;
    }

    if (message.type === 'GET_PAGE_CONTEXT') {
      sendResponse({ type: 'PAGE_CONTEXT_RESPONSE', requestId: message.requestId, context: getPageContext() });
      return true;
    }

    if (message.type === 'RECORDING_STATUS') {
      const session: RecordingSession | null = message.session;
      if (!session || session.status === 'completed' || session.status === 'failed') {
        removeOverlay();
      } else {
        renderOverlay(session.steps.length, session.status === 'paused');
      }
      return true;
    }

    if (message.type === 'START_RECORDING') {
      debug('RECORDER', 'START_RECORDING received');
      recorderController?.stop();
      recorderController = startRecorder((signal) => {
        debug('RECORDER', `${signal.type} captured`);
        void sendRuntimeMessage({ type: 'RECORDED_SIGNAL', signal });
      });
      renderOverlay();
      sendResponse({ type: 'ACTION_RESULT', requestId: message.requestId, success: true, result: { recording: true } });
      return true;
    }

    if (message.type === 'PAUSE_RECORDING') {
      recorderController?.stop();
      recorderController = null;
      renderOverlay(0, true);
      sendResponse({ type: 'ACTION_RESULT', requestId: message.requestId, success: true });
      return true;
    }

    if (message.type === 'STOP_RECORDING') {
      recorderController?.stop();
      recorderController = null;
      removeOverlay();
      sendResponse({ type: 'ACTION_RESULT', requestId: message.requestId, success: true });
      return true;
    }

    if (message.type === 'EXECUTE_ACTION') {
      executeDomAction(message.action)
        .then((result) => sendResponse({ type: 'ACTION_RESULT', requestId: message.requestId, success: true, result }))
        .catch((error: unknown) =>
          sendResponse({
            type: 'ACTION_RESULT',
            requestId: message.requestId,
            success: false,
            error: error instanceof Error ? error.message : 'Action failed',
            diagnostic: 'CONTENT:DOM_ACTION'
          })
        );
      return true;
    }
  });
}
