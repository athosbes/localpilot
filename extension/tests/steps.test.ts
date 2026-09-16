import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { duplicateStep, moveStep, reorderStep } from '../src/automation/steps.js';
import { collectPlaceholders, reportVariables, withDetectedVariables } from '../src/automation/variables.js';
import type { AutomationStep } from '../src/shared/types.js';

const steps: AutomationStep[] = [
  { id: 'a', action: 'click', description: 'A' },
  { id: 'b', action: 'fill', description: 'B' },
  { id: 'c', action: 'wait', description: 'C' }
];

const ids = (list: AutomationStep[]) => list.map((s) => s.id);

test('moves a step up and down', () => {
  assert.deepEqual(ids(moveStep(steps, 1, -1)), ['b', 'a', 'c']);
  assert.deepEqual(ids(moveStep(steps, 1, 1)), ['a', 'c', 'b']);
});

test('a move off either end is a no-op', () => {
  assert.deepEqual(ids(moveStep(steps, 0, -1)), ['a', 'b', 'c']);
  assert.deepEqual(ids(moveStep(steps, 2, 1)), ['a', 'b', 'c']);
  assert.deepEqual(ids(moveStep(steps, 9, 1)), ['a', 'b', 'c']);
});

test('reorders to an arbitrary position', () => {
  assert.deepEqual(ids(reorderStep(steps, 0, 2)), ['b', 'c', 'a']);
  assert.deepEqual(ids(reorderStep(steps, 2, 0)), ['c', 'a', 'b']);
  assert.deepEqual(ids(reorderStep(steps, 1, 1)), ['a', 'b', 'c']);
});

test('duplicates in place with a new id', () => {
  const next = duplicateStep(steps, 1);
  assert.equal(next.length, 4);
  assert.deepEqual(next.map((s) => s.description), ['A', 'B', 'B', 'C']);
  assert.notEqual(next[2].id, next[1].id);
  // The copy keeps the target, which is the whole point of duplicating
  assert.equal(next[2].action, 'fill');
});

test('collects the variables the steps actually use, in order', () => {
  const withVars: AutomationStep[] = [
    { id: '1', action: 'fill', value: '{{cliente}}' },
    { id: '2', action: 'screenshot', folder: 'saidas/{{ano}}', filename: 'rel-{{cliente}}.png' },
    { id: '3', action: 'click', targetRowText: '{{cliente}}' }
  ];
  assert.deepEqual(collectPlaceholders(withVars), ['cliente', 'ano']);
});

test('the loop built-ins are not treated as missing columns', () => {
  const withBuiltins: AutomationStep[] = [
    { id: '1', action: 'screenshot', filename: 'p-{{iteracao}}-de-{{total}}.png', value: '{{cliente}}' }
  ];
  assert.deepEqual(collectPlaceholders(withBuiltins), ['cliente']);
});

test('reports which variables are bound, missing and unused', () => {
  const withVars: AutomationStep[] = [{ id: '1', action: 'fill', value: '{{cliente}}-{{cc}}' }];
  const report = reportVariables(withVars, { enabled: true, variables: ['cliente', 'extra'], rows: [['A', 'B']] });

  assert.deepEqual(report.bound, ['cliente']);
  assert.deepEqual(report.missing, ['cc']);
  assert.deepEqual(report.unused, ['extra']);
});

test('creates the missing loop columns from the steps', () => {
  const withVars: AutomationStep[] = [{ id: '1', action: 'fill', value: '{{cliente}}-{{cc}}' }];
  const loop = withDetectedVariables(withVars, undefined);

  assert.deepEqual(loop.variables, ['cliente', 'cc']);
  assert.deepEqual(loop.rows, [['', '']]);
  assert.equal(loop.enabled, false);
});

test('widens the existing rows instead of dropping their values', () => {
  const withVars: AutomationStep[] = [{ id: '1', action: 'fill', value: '{{cliente}}-{{cc}}' }];
  const loop = withDetectedVariables(withVars, {
    enabled: true,
    variables: ['cliente'],
    rows: [['ACME'], ['Globex']],
    continueOnError: true
  });

  assert.deepEqual(loop.variables, ['cliente', 'cc']);
  assert.deepEqual(loop.rows, [['ACME', ''], ['Globex', '']]);
  assert.equal(loop.continueOnError, true, 'the loop switches must survive');
});

test('detecting variables twice changes nothing the second time', () => {
  const withVars: AutomationStep[] = [{ id: '1', action: 'fill', value: '{{cliente}}' }];
  const once = withDetectedVariables(withVars, undefined);
  assert.deepEqual(withDetectedVariables(withVars, once), once);
});
