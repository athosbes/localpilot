import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import {
  duplicateAutomation,
  exportAutomations,
  exportFilename,
  parseImport
} from '../src/automation/transfer.js';
import type { Automation } from '../src/shared/types.js';

const automation: Automation = {
  id: 'a1',
  name: 'Lançar pedidos',
  goal: 'Cria um pedido por cliente',
  startUrl: 'https://portal.exemplo.com/login',
  steps: [
    { id: 's1', action: 'fill', selector: '#cliente', targetText: 'Cliente', value: '{{cliente}}' },
    { id: 's2', action: 'screenshot', filename: 'p-{{cliente}}.png', folder: 'saidas' }
  ],
  variables: [{ name: 'base', type: 'text', value: 'PED' }],
  loop: { enabled: true, variables: ['cliente'], rows: [['ACME'], ['Globex']], continueOnError: false },
  createdAt: 1,
  updatedAt: 2
};

test('the protected-field marker survives a round trip', () => {
  const withSecret: Automation = {
    ...automation,
    steps: [{ id: 's1', action: 'fill', selector: '#senha', requiresSecret: true }]
  };

  const { automations, errors } = parseImport(exportAutomations([withSecret]));

  assert.deepEqual(errors, []);
  assert.equal(automations[0].steps[0].requiresSecret, true);
  assert.equal(automations[0].steps[0].value, undefined);
});

test('a round trip preserves what matters', () => {
  const { automations, errors } = parseImport(exportAutomations([automation]));

  assert.deepEqual(errors, []);
  assert.equal(automations.length, 1);

  const back = automations[0];
  assert.equal(back.name, 'Lançar pedidos');
  assert.equal(back.startUrl, 'https://portal.exemplo.com/login');
  assert.deepEqual(back.steps.map((s) => s.action), ['fill', 'screenshot']);
  assert.equal(back.steps[0].value, '{{cliente}}');
  assert.equal(back.steps[1].folder, 'saidas');
  assert.deepEqual(back.loop?.rows, [['ACME'], ['Globex']]);
  assert.deepEqual(back.variables.map((v) => v.name), ['base']);
});

test('import gets a fresh id so it cannot overwrite a saved automation', () => {
  const { automations } = parseImport(exportAutomations([automation]));
  assert.notEqual(automations[0].id, automation.id);
});

test('the filename is derived from the automation name', () => {
  assert.match(exportFilename([automation]), /^localpilot-lancar-pedidos-\d{4}-\d{2}-\d{2}\.json$/);
  assert.match(exportFilename([automation, automation]), /^localpilot-automacoes-\d{4}-\d{2}-\d{2}\.json$/);
});

test('accepts a bare array and a single object, for hand-edited files', () => {
  assert.equal(parseImport(JSON.stringify([automation])).automations.length, 1);
  assert.equal(parseImport(JSON.stringify(automation)).automations.length, 1);
});

test('rejects a step whose action is not on the allow list', () => {
  const evil = { ...automation, steps: [{ id: 'x', action: 'eval' }] };
  const { automations, errors } = parseImport(JSON.stringify([evil]));

  assert.equal(automations.length, 0);
  assert.match(errors.join(' '), /ação não permitida|inválido/);
});

test('rejects a step carrying a javascript: payload', () => {
  for (const step of [
    { id: 'x', action: 'click', selector: 'javascript:alert(1)' },
    { id: 'x', action: 'navigate', value: 'javascript:alert(1)' },
    { id: 'x', action: 'click', xpath: 'javascript:alert(1)' }
  ]) {
    const { automations } = parseImport(JSON.stringify([{ ...automation, steps: [step] }]));
    assert.equal(automations.length, 0, JSON.stringify(step));
  }
});

test('a navigate step must carry an http(s) target', () => {
  const bad = { ...automation, steps: [{ id: 'x', action: 'navigate', value: 'file:///etc/passwd' }] };
  assert.equal(parseImport(JSON.stringify([bad])).automations.length, 0);
});

test('a non-http start URL is dropped with a warning, not silently kept', () => {
  const odd = { ...automation, startUrl: 'file:///c:/secret' };
  const { automations, warnings } = parseImport(JSON.stringify([odd]));

  assert.equal(automations.length, 1);
  assert.equal(automations[0].startUrl, undefined);
  assert.match(warnings.join(' '), /URL inicial/);
});

test('unknown fields do not survive the import', () => {
  const sneaky = {
    ...automation,
    steps: [{ id: 's1', action: 'click', selector: '#ok', onclick: 'steal()', __proto__: { polluted: true } }]
  };
  const { automations } = parseImport(JSON.stringify([sneaky]));

  assert.equal(automations.length, 1);
  assert.equal('onclick' in automations[0].steps[0], false);
  assert.equal((automations[0].steps[0] as unknown as Record<string, unknown>).polluted, undefined);
});

test('out-of-range numbers are clamped rather than trusted', () => {
  const wild = {
    ...automation,
    steps: [{ id: 's1', action: 'wait', durationMs: 99999999, retry: 500, timeout: -4 }]
  };
  const step = parseImport(JSON.stringify([wild])).automations[0].steps[0];

  assert.equal(step.durationMs, 600000);
  assert.equal(step.retry, 5);
  assert.equal(step.timeout, 1);
});

test('an automation with no name or no steps is reported', () => {
  assert.match(parseImport(JSON.stringify([{ ...automation, name: '  ' }])).errors.join(' '), /sem nome/);
  assert.match(parseImport(JSON.stringify([{ name: 'X' }])).errors.join(' '), /sem lista de passos/);
});

test('a broken file fails with a readable message', () => {
  assert.match(parseImport('{nope').errors[0], /JSON válido/);
  assert.match(parseImport('"just a string"').errors[0], /não reconhecido/i);
});

test('a newer format version warns but still imports', () => {
  const future = JSON.stringify({
    format: 'localpilot.automations',
    version: 99,
    exportedAt: new Date().toISOString(),
    automations: [automation]
  });
  const { automations, warnings } = parseImport(future);

  assert.equal(automations.length, 1);
  assert.match(warnings.join(' '), /versão mais nova/);
});

test('duplicating gives fresh ids and leaves the original alone', () => {
  const copy = duplicateAutomation(automation);

  assert.notEqual(copy.id, automation.id);
  assert.equal(copy.name, 'Lançar pedidos (cópia)');
  assert.equal(copy.steps.length, automation.steps.length);
  assert.ok(copy.steps.every((step, i) => step.id !== automation.steps[i].id));
  assert.deepEqual(copy.steps.map((s) => s.action), automation.steps.map((s) => s.action));

  // Deep copy: editing the clone's loop must not reach back into the original
  copy.loop?.rows[0].push('mutated');
  assert.deepEqual(automation.loop?.rows[0], ['ACME']);
});
