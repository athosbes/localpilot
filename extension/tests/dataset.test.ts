import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { parseDataset } from '../src/automation/dataset.js';
import { expandLoop } from '../src/automation/loop.js';
import type { AutomationStep } from '../src/shared/types.js';

test('reads a JSON array of records', () => {
  const { loop } = parseDataset('[{"cliente":"ACME","cc":"1001"},{"cliente":"Globex","cc":"1002"}]');
  assert.deepEqual(loop?.variables, ['cliente', 'cc']);
  assert.deepEqual(loop?.rows, [['ACME', '1001'], ['Globex', '1002']]);
  assert.equal(loop?.enabled, true);
});

test('records with different keys produce the union of columns', () => {
  const { loop } = parseDataset('[{"a":"1"},{"b":"2"}]');
  assert.deepEqual(loop?.variables, ['a', 'b']);
  assert.deepEqual(loop?.rows, [['1', ''], ['', '2']]);
});

test('reads an object of parallel lists', () => {
  const { loop } = parseDataset('{"cliente":["ACME","Globex"],"cc":["1001","1002"]}');
  assert.deepEqual(loop?.variables, ['cliente', 'cc']);
  assert.deepEqual(loop?.rows, [['ACME', '1001'], ['Globex', '1002']]);
});

test('reads a plain list of values', () => {
  const { loop, warnings } = parseDataset('["SP","RJ","MG"]');
  assert.deepEqual(loop?.variables, ['valor']);
  assert.deepEqual(loop?.rows, [['SP'], ['RJ'], ['MG']]);
  assert.match(warnings.join(' '), /valor/);
});

test('reads assignment lines, one variable per line', () => {
  const { loop } = parseDataset('cliente = ACME, Globex\ncc: [1001, 1002]');
  assert.deepEqual(loop?.variables, ['cliente', 'cc']);
  assert.deepEqual(loop?.rows, [['ACME', '1001'], ['Globex', '1002']]);
});

test('warns when the declared lists are ragged', () => {
  const { loop, warnings } = parseDataset('cliente = ACME, Globex\ncc = 1001');
  assert.deepEqual(loop?.rows, [['ACME', '1001'], ['Globex', '']]);
  assert.match(warnings.join(' '), /tamanhos diferentes/);
});

test('reads a spreadsheet paste', () => {
  const { loop } = parseDataset('cliente\tcc\nACME\t1001\nGlobex\t1002');
  assert.deepEqual(loop?.variables, ['cliente', 'cc']);
  assert.deepEqual(loop?.rows, [['ACME', '1001'], ['Globex', '1002']]);
});

test('reads CSV with quoted fields containing the delimiter', () => {
  const { loop } = parseDataset('cliente,endereco\nACME,"Rua A, 100"\nGlobex,"Av. B, 20"');
  assert.deepEqual(loop?.variables, ['cliente', 'endereco']);
  assert.deepEqual(loop?.rows, [['ACME', 'Rua A, 100'], ['Globex', 'Av. B, 20']]);
});

test('keeps the loop switches of the automation it replaces', () => {
  const { loop } = parseDataset('cliente = ACME', {
    existing: { enabled: true, variables: ['antigo'], rows: [['x']], continueOnError: true, restartEachIteration: false }
  });
  assert.equal(loop?.continueOnError, true);
  assert.equal(loop?.restartEachIteration, false);
  assert.deepEqual(loop?.variables, ['cliente'], 'the new data defines the columns');
});

test('flags a column name that no step reads, and a placeholder with no column', () => {
  const { warnings } = parseDataset('empresa = ACME, Globex', { placeholders: ['cliente'] });
  assert.match(warnings.join(' '), /\{\{cliente\}\}/);
  assert.match(warnings.join(' '), /empresa/);
});

test('says so instead of guessing when the format is unrecognisable', () => {
  const { loop, warnings } = parseDataset('só um texto solto qualquer');
  assert.equal(loop, undefined);
  assert.match(warnings[0], /formato/);
});

test('empty input is reported, not silently accepted', () => {
  const { loop, warnings } = parseDataset('   ');
  assert.equal(loop, undefined);
  assert.match(warnings[0], /Nenhum dado/);
});

test('a parsed dataset drives the loop end to end', () => {
  const { loop } = parseDataset('cliente,cc\nACME,1001\nGlobex,1002');
  const steps: AutomationStep[] = [
    { id: '1', action: 'fill', value: '{{cliente}}' },
    { id: '2', action: 'screenshot', filename: 'pedido-{{cc}}.png' }
  ];

  const runs = expandLoop(steps, loop);
  assert.equal(runs.length, 2);
  assert.deepEqual(runs.map((r) => r.steps[0].value), ['ACME', 'Globex']);
  assert.deepEqual(runs.map((r) => r.steps[1].filename), ['pedido-1001.png', 'pedido-1002.png']);
});
