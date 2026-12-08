import { useEffect, useState } from 'react';
import { generateUUID } from '../shared/uuid.js';
import type { RunProgress } from '../automation/run-control.js';

/**
 * Follows the run in flight and offers to stop it.
 *
 * The worker broadcasts a snapshot on every step, but a page that was closed meanwhile has
 * missed all of them — so the first thing this does is ask for the current state. A worker
 * that was restarted answers with none, which is what clears a stale bar.
 */
export function useRunProgress(): { progress: RunProgress | null; stop: () => void } {
  const [progress, setProgress] = useState<RunProgress | null>(null);

  useEffect(() => {
    void chrome.runtime
      .sendMessage({ type: 'GET_RUN_PROGRESS', requestId: generateUUID() })
      .then((response) => setProgress((response as { progress?: RunProgress | null })?.progress ?? null))
      .catch(() => undefined);

    const listener = (message: unknown) => {
      if (!message || typeof message !== 'object') return;
      const incoming = message as { type?: string; progress?: RunProgress };
      if (incoming.type !== 'RUN_PROGRESS' || !incoming.progress) return;
      // A terminal snapshot takes the bar down; the outcome is reported by the caller
      setProgress(incoming.progress.status === 'running' ? incoming.progress : null);
    };

    chrome.runtime.onMessage.addListener(listener);
    return () => chrome.runtime.onMessage.removeListener(listener);
  }, []);

  const stop = () => {
    void chrome.runtime.sendMessage({ type: 'CANCEL_RUN', requestId: generateUUID() }).catch(() => undefined);
  };

  return { progress, stop };
}
