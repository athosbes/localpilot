import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { composeAutomation } from '../src/automation/composer.js';
import { expandLoop } from '../src/automation/loop.js';

test('generates one step per line', () => {
  const composed = composeAutomation(`
    Acessar https://portal.exemplo.com/login
    Preencher usuario com admin
    Preencher senha com 1234
    Clicar em Entrar
  `);

  assert.deepEqual(
    composed.steps.map((s) => s.action),
    ['navigate', 'fill', 'fill', 'click']
  );
  assert.equal(composed.startUrl, 'https://portal.exemplo.com/login');
  assert.deepEqual(composed.warnings, []);
});

test('names the element by wording, since no page is open yet', () => {
  const composed = composeAutomation('Clicar no botão Salvar');
  assert.equal(composed.steps[0].action, 'click');
  assert.equal(composed.steps[0].targetText, 'Salvar');
  assert.equal(composed.steps[0].selector, undefined);
});

test('splits a single sentence written with connectors', () => {
  const composed = composeAutomation('Preencher nome com Ana e depois clicar em Gravar');
  assert.deepEqual(
    composed.steps.map((s) => s.action),
    ['fill', 'click']
  );
  assert.equal(composed.steps[0].value, 'Ana');
  assert.equal(composed.steps[1].targetText, 'Gravar');
});

test('builds a loop from an inline array', () => {
  const composed = composeAutomation(`
    Para cada cliente em [ACME, Globex, Initech]
    Preencher cliente com {{cliente}}
    Clicar em Gravar
  `);

  assert.equal(composed.loop?.enabled, true);
  assert.deepEqual(composed.loop?.variables, ['cliente']);
  assert.deepEqual(composed.loop?.rows, [['ACME'], ['Globex'], ['Initech']]);
  assert.equal(composed.steps.length, 2);
});

test('the generated loop actually expands into per-value runs', () => {
  const composed = composeAutomation(`
    Para cada cliente em [ACME, Globex]
    Preencher cliente com {{cliente}}
    Tirar print da tela como pedido.png
  `);

  const runs = expandLoop(composed.steps, composed.loop);
  assert.equal(runs.length, 2);
  assert.deepEqual(
    runs.map((r) => r.steps[0].value),
    ['ACME', 'Globex']
  );
  // A static capture name would otherwise overwrite itself on every pass
  assert.deepEqual(
    runs.map((r) => r.steps[1].filename),
    ['pedido-1.png', 'pedido-2.png']
  );
});

test('accepts the other loop spellings', () => {
  for (const line of [
    'repetir para cada uf em SP; RJ; MG',
    'Para cada uf in [SP, RJ, MG]',
    'loop uf = SP, RJ, MG'
  ]) {
    const composed = composeAutomation(`${line}\nClicar em Buscar`);
    assert.deepEqual(composed.loop?.rows, [['SP'], ['RJ'], ['MG']], line);
  }
});

test('carries ordinal and row references into the step', () => {
  const first = composeAutomation('Clicar em Editar da primeira linha');
  assert.equal(first.steps[0].occurrence, 1);
  assert.equal(first.steps[0].targetText, 'Editar');

  const second = composeAutomation('Clicar no segundo botão Excluir');
  assert.equal(second.steps[0].occurrence, 2);

  const last = composeAutomation('Clicar em Abrir da última linha');
  assert.equal(last.steps[0].occurrence, -1);

  const byRow = composeAutomation('Na linha do cliente ACME clicar em Editar');
  assert.equal(byRow.steps[0].targetRowText, 'cliente ACME');
  assert.equal(byRow.steps[0].targetText, 'Editar');
});

test('page-level actions need no target', () => {
  const composed = composeAutomation('Aguardar 3 segundos\nRecarregar a página\nRolar para baixo');
  assert.deepEqual(
    composed.steps.map((s) => s.action),
    ['wait', 'reload', 'scroll']
  );
  assert.equal(composed.steps[0].durationMs, 3000);
  assert.equal(composed.steps[2].value, 'down');
});

test('reports lines it could not turn into a step', () => {
  const composed = composeAutomation('Clicar em Entrar\n???');
  assert.equal(composed.steps.length, 1);
  assert.equal(composed.warnings.length, 1);
  assert.match(composed.warnings[0], /Não entendi/);
});

test('an empty description warns instead of producing a broken automation', () => {
  const composed = composeAutomation('   ');
  assert.equal(composed.steps.length, 0);
  assert.match(composed.warnings[0], /Nenhum passo/);
});
