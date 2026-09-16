export const EXTENSION_NAME = 'LocalPilot';
export const OFFSCREEN_PATH = 'src/offscreen/offscreen.html';
export const STORAGE_KEYS = { automations: 'automations', logs: 'executionLogs', settings: 'settings', recordingSession: 'recordingSession' } as const;
export const STATUS_LABELS = { idle: 'Idle', loading_model: 'Loading Model', analyzing_page: 'Analyzing Page', running: 'Running', completed: 'Completed', error: 'Error' } as const;
// Recording delays: pauses shorter than MIN_RECORDED_IDLE_MS are treated as normal
// interaction latency; longer ones are captured (and replayed) up to MAX_RECORDED_WAIT_MS.
export const MIN_RECORDED_IDLE_MS = 900;
export const MAX_RECORDED_WAIT_MS = 10000;

// How long a replay waits for a target that the page has not rendered yet.
export const TARGET_WAIT_MS = 8000;
