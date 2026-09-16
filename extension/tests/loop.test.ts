import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { applyBindings, expandLoop, loopRows, suffixFilename } from '../src/automation/loop.js';
import type { AutomationStep, LoopConfig } from '../src/shared/types.js';

const step = (over: Partial<AutomationStep>): AutomationStep => ({
  id: over.id ?? 'x',
  action: over.action ?? 'click',
  ...over
});

const loop: LoopConfig = { enabled: true, variables: ['cliente'], rows: [['ACME'], ['Globex']] };

test('binds known names and leaves unknown ones visible', () => {
  assert.equal(applyBindings('Ola {{nome}}', { nome: 'Carlos' }), 'Ola Carlos');
  assert.equal(applyBindings('{{ nome }}', { nome: 'Ana' }), 'Ana');
  // A typo should be obvious in the log rather than silently become an empty value
  assert.equal(applyBindings('{{faltando}}', {}), '{{faltando}}');
});

test('suffixes before the extension', () => {
  assert.equal(suffixFilename('relatorio.png', '3'), 'relatorio-3.png');
  assert.equal(suffixFilename('relatorio', '3'), 'relatorio-3');
  assert.equal(suffixFilename('pasta.v2/c.png', '2'), 'pasta.v2/c-2.png');
});

test('ignores blank rows and inert loops', () => {
  assert.deepEqual(loopRows({ enabled: false, variables: ['a'], rows: [['1']] }), []);
  assert.deepEqual(loopRows({ enabled: true, variables: ['a'], rows: [['1'], ['  '], ['2']] }), [['1'], ['2']]);
  assert.deepEqual(loopRows({ enabled: true, variables: [''], rows: [['1']] }), []);
});

test('without a loop an automation runs exactly once, untouched', () => {
  const runs = expandLoop([step({ action: 'screenshot', filename: 'relatorio.png' })], undefined);
  assert.equal(runs.length, 1);
  assert.equal(runs[0].steps[0].filename, 'relatorio.png');
});

test('binds every placeholder-bearing field of a step', () => {
  const runs = expandLoop(
    [
      step({ id: 's1', action: 'fill', value: '{{cliente}}' }),
      step({ id: 's2', action: 'screenshot', folder: 'saidas/{{cliente}}', filename: 'rel-{{cliente}}.png' })
    ],
    loop
  );

  assert.equal(runs.length, 2);
  assert.deepEqual(runs.map((r) => r.steps[0].value), ['ACME', 'Globex']);
  assert.deepEqual(runs.map((r) => r.steps[1].folder), ['saidas/ACME', 'saidas/Globex']);
  assert.deepEqual(runs.map((r) => r.steps[1].filename), ['rel-ACME.png', 'rel-Globex.png']);
});

test('a static capture name is numbered so passes do not overwrite each other', () => {
  const runs = expandLoop([step({ action: 'screenshot', filename: 'relatorio.png' })], loop);
  assert.deepEqual(runs.map((r) => r.steps[0].filename), ['relatorio-1.png', 'relatorio-2.png']);
});

test('exposes the iteration counters', () => {
  const runs = expandLoop([step({})], loop);
  assert.equal(runs[1].bindings.iteracao, '2');
  assert.equal(runs[1].bindings.total, '2');
});

test('supports several loop variables per row', () => {
  const runs = expandLoop([step({ action: 'fill', value: '{{user}}/{{senha}}' })], {
    enabled: true,
    variables: ['user', 'senha'],
    rows: [
      ['ana', 's1'],
      ['bruno', 's2']
    ]
  });
  assert.deepEqual(runs.map((r) => r.steps[0].value), ['ana/s1', 'bruno/s2']);
});

test('automation variables supply defaults alongside the loop', () => {
  const runs = expandLoop([step({ action: 'fill', value: '{{base}}-{{cliente}}' })], loop, [
    { name: 'base', type: 'text', value: 'PED' }
  ]);
  assert.deepEqual(runs.map((r) => r.steps[0].value), ['PED-ACME', 'PED-Globex']);
});
