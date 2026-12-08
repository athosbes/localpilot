export type ActionType = 'navigate' | 'click' | 'fill' | 'select' | 'check' | 'uncheck' | 'scroll' | 'wait' | 'extract' | 'screenshot' | 'press_key' | 'hover' | 'go_back' | 'go_forward' | 'reload';
export type VariableType = 'text' | 'number' | 'date' | 'boolean' | 'select' | 'secret';
export interface Variable { name: string; type: VariableType; value?: string; options?: string[]; required?: boolean; secret?: boolean; }
export interface VariableRequest { name: string; type: VariableType; required: boolean; options?: string[]; }
/** `requiresSecret` marks a field whose value was deliberately not recorded. */
export interface AutomationStep { id: string; action: ActionType; targetId?: string; selector?: string; xpath?: string; targetText?: string; targetRowText?: string; occurrence?: number; value?: string; requiresSecret?: boolean; filename?: string; folder?: string; saveAs?: boolean; durationMs?: number; timeout?: number; retry?: number; waitAfter?: number; description?: string; }
/** One iteration per row; `variables` names the columns, so row[i] binds variables[i]. */
export interface LoopConfig { enabled: boolean; variables: string[]; rows: string[][]; continueOnError?: boolean; restartEachIteration?: boolean; }
export interface Automation { id: string; name: string; goal: string; startUrl?: string; steps: AutomationStep[]; variables: Variable[]; loop?: LoopConfig; createdAt: number; updatedAt: number; }
export type RecordingStatus = 'idle' | 'recording' | 'paused' | 'completed' | 'failed';
export interface RecordingSession { id: string; tabId: number; tabTitle?: string; tabUrl?: string; status: RecordingStatus; startedAt: number; updatedAt: number; steps: AutomationStep[]; error?: string; }
export interface ExecutionStepLog { stepId: string; action: ActionType; iteration?: number; status: 'pending' | 'running' | 'success' | 'error'; startTime: number; endTime?: number; duration?: number; currentUrl?: string; message?: string; extractedResult?: unknown; }
export interface ExecutionLog { id: string; executionId: string; automationId?: string; goal: string; currentUrl?: string; status: 'running' | 'completed' | 'error' | 'cancelled'; timestamp: number; startedAt: number; completedAt?: number; steps: ExecutionStepLog[]; error?: string; }
export type AIProvider = 'smart_local' | 'litert_gemma' | 'litellm_api';
export interface LiteRTConfig { modelPath: string; maxTokens?: number; temperature?: number; }
export interface UserSettings { debugMode: boolean; confirmDestructiveActions: boolean; modelLabel: string; allowMockAI: boolean; provider: AIProvider; litertConfig?: LiteRTConfig; liteLLM?: { endpoint: string; apiKey: string; model: string; timeoutMs?: number }; }
export interface PageElement { id: string; role: string; tagName: string; text?: string; label?: string; proximityText?: string; rowText?: string; occurrence?: number; placeholder?: string; ariaLabel?: string; name?: string; type?: string; value?: string; visible: boolean; enabled: boolean; checked?: boolean; selector?: string; xpath?: string; }
export interface PageContext { url: string; title: string; viewport: { width: number; height: number }; scroll: { x: number; y: number }; text: string; elements: PageElement[]; forms: Array<{ id: string; name?: string; action?: string }>; capturedAt: number; }
export type ExecutionStatus = 'idle' | 'loading_model' | 'analyzing_page' | 'running' | 'completed' | 'error';
export interface ActionResult { success: boolean; actionId: string; duration: number; result?: unknown; error?: string; diagnostic?: string; }
export type AIPlanResult = { type: 'action'; action: AutomationStep } | { type: 'complete'; reason: string } | { type: 'need_user_input'; fields: VariableRequest[] } | { type: 'error'; message: string };
