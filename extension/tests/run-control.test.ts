import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { RunController, type RunProgress } from '../src/automation/run-control.js';
import type { AutomationStep } from '../src/shared/types.js';

const step = (patch: Partial<AutomationStep> = {}): AutomationStep => ({
  id: 's1',
  action: 'click',
  ...patch
});

function controller(stepTotal = 3, iterationTotal = 2) {
  const published: RunProgress[] = [];
  const run = new RunController(
    { runId: 'r1', automationId: 'a1', goal: 'Lançar pedidos', stepTotal, iterationTotal },
    (progress) => published.push(progress)
  );
  return { run, published };
}

test('a run publishes its starting state', () => {
  const { run, published } = controller();

  assert.equal(published.length, 1);
  assert.equal(published[0].status, 'running');
  assert.equal(published[0].stepIndex, 0);
  assert.equal(published[0].totalSteps, 6);
  assert.equal(run.isRunning(), true);
  assert.equal(run.isCancelled(), false);
});

test('progress follows the step and the iteration', () => {
  const { run, published } = controller();

  run.beginStep(step({ action: 'fill', description: 'Preencher cliente' }), 1);
  run.completeStep();
  run.beginIteration(2);
  run.beginStep(step({ action: 'click' }), 1);

  const last = published[published.length - 1];
  assert.equal(last.iteration, 2);
  assert.equal(last.stepIndex, 1);
  assert.equal(last.completedSteps, 1);
  assert.equal(last.action, 'click');

  const afterFirstStep = published[1];
  assert.equal(afterFirstStep.stepDescription, 'Preencher cliente');
  // beginIteration resets the position inside the iteration
  assert.equal(published[3].stepIndex, 0);
});

test('cancelling is announced once and only while the run is live', () => {
  const { run, published } = controller();

  assert.equal(run.cancel(), true);
  assert.equal(run.isCancelled(), true);
  assert.equal(published[published.length - 1].stopping, true);

  // A second request has nothing left to stop
  assert.equal(run.cancel(), false);
  assert.equal(published.length, 2);
});

test('finishing publishes the outcome and freezes the snapshot', () => {
  const { run, published } = controller();

  run.finish('error', 'Passo 2 falhou');
  const terminal = published[published.length - 1];
  assert.equal(terminal.status, 'error');
  assert.equal(terminal.error, 'Passo 2 falhou');
  assert.equal(terminal.stopping, false);
  assert.equal(run.isRunning(), false);

  // Nothing that arrives late can reopen a finished run
  run.beginStep(step(), 3);
  run.completeStep();
  assert.equal(run.cancel(), false);
  assert.equal(published.length, 2);
  assert.equal(run.snapshot().status, 'error');
});

test('a cancelled run reports itself as cancelled, not as a failure', () => {
  const { run } = controller();
  run.cancel();
  const terminal = run.finish('cancelled', 'Execução interrompida pelo usuário');

  assert.equal(terminal.status, 'cancelled');
  assert.equal(run.snapshot().runId, 'r1');
});
