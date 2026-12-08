import type { ActionResult, AutomationStep } from '../shared/types.js';
import { validateStep } from './actions.js';

/** Lets the caller stop a run between steps and between retries. */
export interface ExecutionControl {
  isCancelled: () => boolean;
}

export const CANCELLED_MESSAGE = 'Execução interrompida pelo usuário';

const delay = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export async function executeStep(
  step: AutomationStep,
  send: (step: AutomationStep) => Promise<unknown>,
  control?: ExecutionControl
): Promise<ActionResult> {
  const started = Date.now();

  if (!validateStep(step)) {
    return { success: false, actionId: step.id, duration: 0, error: 'Invalid or unsafe automation step' };
  }

  const attempts = Math.min(step.retry ?? 0, 5) + 1;
  let last = 'Action failed';

  for (let i = 0; i < attempts; i++) {
    // A step already in flight runs to completion; what cancelling skips is the next
    // attempt, which is where a failing step would otherwise sit for seconds.
    if (control?.isCancelled()) {
      return { success: false, actionId: step.id, duration: Date.now() - started, error: CANCELLED_MESSAGE };
    }

    try {
      const result = await Promise.race([
        send(step),
        new Promise<never>((_, reject) =>
          setTimeout(() => reject(new Error('Action timeout')), step.timeout ?? 30000)
        )
      ]);
      return { success: true, actionId: step.id, duration: Date.now() - started, result };
    } catch (error: unknown) {
      last = error instanceof Error ? error.message : 'Action failed';
      if (i < attempts - 1) await delay(Math.min(250 * 2 ** i, 2000));
    }
  }

  return {
    success: false,
    actionId: step.id,
    duration: Date.now() - started,
    error: last,
    diagnostic: `Retry budget exhausted after ${attempts} attempt(s)`
  };
}

/**
 * Runs the steps in order, stopping at the first failure.
 *
 * A cancelled run stops *before* the next step, so the results hold only what was really
 * attempted — the caller reports the interruption from the controller, not from a result.
 */
export async function executeSteps(
  steps: AutomationStep[],
  send: (step: AutomationStep) => Promise<unknown>,
  control?: ExecutionControl
): Promise<ActionResult[]> {
  const results: ActionResult[] = [];

  for (const step of steps) {
    if (control?.isCancelled()) break;

    const result = await executeStep(step, send, control);
    results.push(result);
    if (!result.success) break;
  }

  return results;
}
