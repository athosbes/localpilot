import type {
  ActionResult,
  Automation,
  AutomationStep,
  ExecutionStatus,
  LoopConfig,
  PageContext,
  RecordingSession
} from './types.js';
import type { RunProgress } from '../automation/run-control.js';
import { generateUUID } from './uuid.js';

export { generateUUID };

export interface RecordedSignal {
  type: 'click' | 'input' | 'change' | 'submit' | 'scroll' | 'navigation' | 'wait' | 'screenshot';
  targetId?: string;
  selector?: string;
  xpath?: string;
  targetText?: string;
  targetRowText?: string;
  occurrence?: number;
  value?: string;
  /** The field holds a secret, so no value was captured for it. */
  sensitive?: boolean;
  url?: string;
  filename?: string;
  durationMs?: number;
  waitAfter?: number;
}

export type RuntimeMessage =
  | { type: 'PING_CONTENT'; requestId: string }
  | { type: 'GET_PAGE_CONTEXT'; requestId: string }
  | { type: 'PAGE_CONTEXT_RESPONSE'; requestId: string; context: PageContext }
  | { type: 'AI_PLAN_REQUEST'; requestId: string; goal: string; context: PageContext }
  | { type: 'OFFSCREEN_AI_PLAN_REQUEST'; requestId: string; goal: string; context: PageContext }
  | { type: 'AI_PLAN_RESPONSE'; requestId: string; action: AutomationStep | null }
  | { type: 'EXECUTE_ACTION'; requestId: string; action: AutomationStep }
  | {
      type: 'RUN_AUTOMATION';
      requestId: string;
      automationId?: string;
      steps: AutomationStep[];
      /** Opens its own tab at this address before running. */
      startUrl?: string;
      /** Where each loop iteration goes back to, for runs that reuse the current tab. */
      restartUrl?: string;
      /**
       * Values for the steps that fill a protected field, keyed by the name they were asked
       * under. They live in this message and in the worker's memory for the length of the
       * run; nothing persists them.
       */
      secrets?: Record<string, string>;
      loop?: LoopConfig;
      goal?: string;
    }
  | { type: 'CANCEL_RUN'; requestId: string }
  | { type: 'GET_RUN_PROGRESS'; requestId: string }
  /** Broadcast to every open extension page as the run advances. */
  | { type: 'RUN_PROGRESS'; progress: RunProgress }
  | { type: 'RUN_PROGRESS_RESPONSE'; requestId: string; progress: RunProgress | null }
  | { type: 'GET_AUTOMATIONS'; requestId: string }
  | { type: 'AUTOMATIONS_RESPONSE'; requestId: string; automations: Automation[] }
  | { type: 'START_RECORDING'; requestId: string }
  | { type: 'PAUSE_RECORDING'; requestId: string }
  | { type: 'STOP_RECORDING'; requestId: string }
  | { type: 'GET_RECORDING_STATUS'; requestId: string }
  | { type: 'RECORDED_SIGNAL'; signal: RecordedSignal }
  | { type: 'RECORDING_STATUS'; session: RecordingSession | null }
  | {
      type: 'ACTION_RESULT';
      requestId: string;
      success: boolean;
      result?: unknown;
      error?: string;
      diagnostic?: string;
      stepResults?: ActionResult[];
    }
  | { type: 'EXECUTION_STATUS'; status: ExecutionStatus };

export function isRuntimeMessage(value: unknown): value is RuntimeMessage {
  return typeof value === 'object' && value !== null && typeof (value as { type?: unknown }).type === 'string';
}

export async function sendRuntimeMessage<T extends RuntimeMessage>(message: T): Promise<unknown> {
  return chrome.runtime.sendMessage(message);
}

export const requestId = (): string => generateUUID();
