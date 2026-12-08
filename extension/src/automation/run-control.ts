import type { ActionType, AutomationStep } from '../shared/types.js';

export type RunStatus = 'running' | 'completed' | 'error' | 'cancelled';

/**
 * What a run is doing right now.
 *
 * Small enough to broadcast on every step, and it deliberately carries no step *value*: the
 * snapshot travels to every open extension page, and a run may be filling a protected field.
 */
export interface RunProgress {
  runId: string;
  automationId?: string;
  goal: string;
  status: RunStatus;
  /** True once the user asked to stop, while the step in flight still finishes. */
  stopping: boolean;
  /** 1-based position inside the current iteration; 0 before the first step. */
  stepIndex: number;
  stepTotal: number;
  iteration: number;
  iterationTotal: number;
  /** What the current step does, for the status line. */
  stepDescription?: string;
  action?: ActionType;
  /** Steps finished across the whole run, against `totalSteps`, for the bar. */
  completedSteps: number;
  totalSteps: number;
  error?: string;
  startedAt: number;
  updatedAt: number;
}

export interface RunInit {
  runId: string;
  automationId?: string;
  goal: string;
  /** Steps in one iteration. */
  stepTotal: number;
  iterationTotal: number;
}

/**
 * The live state of one run, and the answer to "did the user ask me to stop?".
 *
 * `publish` is injected rather than imported, so the worker can broadcast the snapshot while
 * this stays free of chrome APIs — which is also what makes it testable.
 */
export class RunController {
  private progress: RunProgress;
  private cancelled = false;
  private readonly publish: (progress: RunProgress) => void;
  private readonly now: () => number;

  constructor(init: RunInit, publish: (progress: RunProgress) => void, now: () => number = Date.now) {
    this.publish = publish;
    this.now = now;
    const started = now();
    this.progress = {
      runId: init.runId,
      automationId: init.automationId,
      goal: init.goal,
      status: 'running',
      stopping: false,
      stepIndex: 0,
      stepTotal: init.stepTotal,
      iteration: 1,
      iterationTotal: init.iterationTotal,
      completedSteps: 0,
      totalSteps: init.stepTotal * init.iterationTotal,
      startedAt: started,
      updatedAt: started
    };
    this.emit();
  }

  get runId(): string {
    return this.progress.runId;
  }

  snapshot(): RunProgress {
    return { ...this.progress };
  }

  isCancelled(): boolean {
    return this.cancelled;
  }

  isRunning(): boolean {
    return this.progress.status === 'running';
  }

  /** Asks the run to stop. False when there was nothing left to stop. */
  cancel(): boolean {
    if (!this.isRunning() || this.cancelled) return false;
    this.cancelled = true;
    this.progress.stopping = true;
    this.emit();
    return true;
  }

  beginIteration(iteration: number): void {
    if (!this.isRunning()) return;
    this.progress.iteration = iteration;
    this.progress.stepIndex = 0;
    this.emit();
  }

  beginStep(step: AutomationStep, position: number): void {
    if (!this.isRunning()) return;
    this.progress.stepIndex = position;
    this.progress.action = step.action;
    this.progress.stepDescription = step.description;
    this.emit();
  }

  completeStep(): void {
    if (!this.isRunning()) return;
    this.progress.completedSteps += 1;
    this.emit();
  }

  finish(status: Exclude<RunStatus, 'running'>, error?: string): RunProgress {
    if (!this.isRunning()) return this.snapshot();
    this.progress.status = status;
    this.progress.stopping = false;
    this.progress.error = error;
    this.emit();
    return this.snapshot();
  }

  private emit(): void {
    this.progress.updatedAt = this.now();
    this.publish(this.snapshot());
  }
}
