import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { CANCELLED_MESSAGE, executeStep, executeSteps } from '../src/automation/executor.js';
import type { AutomationStep } from '../src/shared/types.js';

const step = (patch: Partial<AutomationStep> = {}): AutomationStep => ({
  id: 's1',
  action: 'click',
  retry: 0,
  ...patch
});

test('a step that resolves is a success', async () => {
  const calls: AutomationStep[] = [];
  const result = await executeStep(step(), async (s) => {
    calls.push(s);
    return { ok: true };
  });

  assert.equal(result.success, true);
  assert.equal(calls.length, 1);
});

test('a step the page rejects is retried up to its budget', async () => {
  let attempts = 0;
  const result = await executeStep(step({ retry: 2 }), async () => {
    attempts += 1;
    throw new Error('O destino não pôde ser resolvido');
  });

  assert.equal(attempts, 3);
  assert.equal(result.success, false);
  assert.equal(result.error, 'O destino não pôde ser resolvido');
  assert.match(result.diagnostic ?? '', /Retry budget/);
});

test('an unsafe step never reaches the page', async () => {
  let called = false;
  const result = await executeStep({ id: 'x', action: 'click', selector: 'javascript:alert(1)' }, async () => {
    called = true;
    return {};
  });

  assert.equal(called, false);
  assert.equal(result.success, false);
});

test('a cancelled run does not start the next step', async () => {
  const sent: string[] = [];
  const results = await executeSteps(
    [step({ id: 'a' }), step({ id: 'b' }), step({ id: 'c' })],
    async (s) => {
      sent.push(s.id);
      return {};
    },
    { isCancelled: () => sent.length >= 2 }
  );

  assert.deepEqual(sent, ['a', 'b']);
  assert.equal(results.length, 2);
  assert.equal(results.every((result) => result.success), true);
});

test('cancelling stops a step from burning the rest of its retries', async () => {
  let attempts = 0;
  const result = await executeStep(
    step({ retry: 5 }),
    async () => {
      attempts += 1;
      throw new Error('falhou');
    },
    { isCancelled: () => attempts >= 2 }
  );

  assert.equal(attempts, 2);
  assert.equal(result.success, false);
  assert.equal(result.error, CANCELLED_MESSAGE);
});

test('a sequence stops at the first failure', async () => {
  const sent: string[] = [];
  const results = await executeSteps([step({ id: 'a' }), step({ id: 'b' }), step({ id: 'c' })], async (s) => {
    sent.push(s.id);
    if (s.id === 'b') throw new Error('falhou');
    return {};
  });

  assert.deepEqual(sent, ['a', 'b']);
  assert.deepEqual(
    results.map((result) => result.success),
    [true, false]
  );
});
