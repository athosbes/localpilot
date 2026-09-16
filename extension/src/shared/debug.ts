export type DebugLayer = 'POPUP' | 'BACKGROUND' | 'CONTENT' | 'RECORDER' | 'EXECUTOR' | 'LLM';
export interface RuntimeError { stage: DebugLayer; code: string; message: string; cause?: string; tabId?: number; url?: string; }
export function debug(layer: DebugLayer, message: string, details?: unknown): void { console.debug(`[${layer}] ${message}`, details ?? ''); }
export function toRuntimeError(stage: DebugLayer, code: string, error: unknown, context?: { tabId?: number; url?: string }): RuntimeError { return { stage, code, message: error instanceof Error ? error.message : String(error), cause: error instanceof Error ? error.stack : undefined, ...context }; }
export function isRuntimeError(error: unknown): error is RuntimeError { return typeof error === 'object' && error !== null && typeof (error as { stage?: unknown }).stage === 'string' && typeof (error as { code?: unknown }).code === 'string' && typeof (error as { message?: unknown }).message === 'string'; }
