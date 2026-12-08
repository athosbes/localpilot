import type { ActionResult, ExecutionLog, ExecutionStepLog, AutomationStep } from '../shared/types.js';
import { generateUUID } from '../shared/uuid.js';

export function createExecutionLog(
  goal: string,
  automationId: string | undefined,
  currentUrl: string
): ExecutionLog {
  const now = Date.now();
  return {
    id: generateUUID(),
    executionId: generateUUID(),
    automationId,
    goal,
    currentUrl,
    status: 'running',
    timestamp: now,
    startedAt: now,
    steps: []
  };
}

export function finishStep(
  log: ExecutionLog,
  step: AutomationStep,
  result: ActionResult,
  currentUrl: string,
  iteration?: number
): ExecutionStepLog {
  const now = Date.now();
  const entry: ExecutionStepLog = {
    stepId: step.id,
    action: step.action,
    iteration,
    status: result.success ? 'success' : 'error',
    startTime: now - result.duration,
    endTime: now,
    duration: result.duration,
    currentUrl,
    message: result.error,
    extractedResult: step.action === 'extract' && result.success ? result.result : undefined
  };
  log.steps.push(entry);
  return entry;
}

export function finishExecution(
  log: ExecutionLog,
  error?: string,
  status?: Exclude<ExecutionLog['status'], 'running'>
): ExecutionLog {
  log.completedAt = Date.now();
  log.status = status ?? (error ? 'error' : 'completed');
  log.error = error;
  return log;
}
