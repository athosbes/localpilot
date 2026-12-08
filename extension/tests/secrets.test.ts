import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { applySecrets, collectSecretRequests, mapSecretsToSteps } from '../src/automation/secrets.js';
import { expandLoop } from '../src/automation/loop.js';
import type { AutomationStep } from '../src/shared/types.js';

const step = (patch: Partial<AutomationStep>): AutomationStep => ({
  id: 's1',
  action: 'fill',
  ...patch
});

test('only a protected field without a value is asked for', () => {
  const requests = collectSecretRequests([
    step({ id: 'a', action: 'fill', value: 'ACME' }),
    step({ id: 'b', action: 'click', targetText: 'Entrar' }),
    step({ id: 'c', requiresSecret: true, targetText: 'Senha' })
  ]);

  assert.deepEqual(
    requests.map((request) => [request.key, request.stepIds]),
    [['step:c', ['c']]]
  );
  assert.equal(requests[0].label, 'Senha');
});

test('a value already typed in the editor is not asked for again', () => {
  const requests = collectSecretRequests([step({ id: 'a', requiresSecret: true, value: 'ja-informado' })]);
  assert.deepEqual(requests, []);
});

test('steps that read the same placeholder share one value', () => {
  const requests = collectSecretRequests([
    step({ id: 'a', requiresSecret: true, value: '{{senha}}', targetText: 'Senha' }),
    step({ id: 'b', requiresSecret: true, value: '{{ senha }}', targetText: 'Confirmar senha' })
  ]);

  assert.equal(requests.length, 1);
  assert.equal(requests[0].key, 'senha');
  assert.deepEqual(requests[0].stepIds, ['a', 'b']);
  assert.equal(requests[0].label, 'Senha (senha)');
});

test('a placeholder a loop column already fills is not asked for', () => {
  const steps = [step({ id: 'a', requiresSecret: true, value: '{{senha}}' })];
  assert.deepEqual(collectSecretRequests(steps, ['senha']), []);
  assert.equal(collectSecretRequests(steps, ['cliente']).length, 1);
});

test('a column of a loop that is switched off does not count as filled', () => {
  // The caller passes the columns only when the loop will actually bind them
  const steps = [step({ id: 'a', requiresSecret: true, value: '{{senha}}' })];
  assert.equal(collectSecretRequests(steps, []).length, 1);
});

test('the value reaches every step that needs it and no other', () => {
  const steps = [
    step({ id: 'a', requiresSecret: true, value: '{{senha}}' }),
    step({ id: 'b', requiresSecret: true, value: '{{senha}}' }),
    step({ id: 'c', action: 'fill', value: 'ACME' })
  ];

  const applied = applySecrets(steps, mapSecretsToSteps(steps, { senha: 's3nha' }));

  assert.deepEqual(
    applied.map((s) => s.value),
    ['s3nha', 's3nha', 'ACME']
  );
  // The automation the user saved is untouched, which is what keeps the secret off disk
  assert.deepEqual(
    steps.map((s) => s.value),
    ['{{senha}}', '{{senha}}', 'ACME']
  );
});

test('an empty or missing value is not applied', () => {
  const steps = [step({ id: 'a', requiresSecret: true })];
  assert.deepEqual(mapSecretsToSteps(steps, { 'step:a': '' }), {});
  assert.deepEqual(mapSecretsToSteps(steps, {}), {});
  assert.deepEqual(mapSecretsToSteps(steps, undefined), {});
  assert.equal(applySecrets(steps, {})[0].value, undefined);
});

test('the secret survives the loop binding of every iteration', () => {
  const steps = [
    step({ id: 'a', action: 'fill', value: '{{cliente}}' }),
    step({ id: 'b', requiresSecret: true, value: '{{senha}}' })
  ];
  const loop = {
    enabled: true,
    variables: ['cliente'],
    rows: [['ACME'], ['Globex']]
  };

  const byStepId = mapSecretsToSteps(steps, { senha: 's3nha' }, loop.variables);
  const iterations = expandLoop(steps, loop).map((iteration) => applySecrets(iteration.steps, byStepId));

  assert.deepEqual(
    iterations.map((iteration) => iteration.map((s) => s.value)),
    [
      ['ACME', 's3nha'],
      ['Globex', 's3nha']
    ]
  );
});
