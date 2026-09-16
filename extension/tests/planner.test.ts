import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { SmartActionPlanner } from '../src/ai/mock-engine.js';
import type { AutomationStep, PageContext, PageElement } from '../src/shared/types.js';

const planner = new SmartActionPlanner();

function element(over: Partial<PageElement> & { id: string }): PageElement {
  return {
    role: 'button',
    tagName: 'button',
    visible: true,
    enabled: true,
    ...over
  } as PageElement;
}

function context(elements: PageElement[]): PageContext {
  return {
    url: 'https://portal.test/pedidos',
    title: 'Pedidos',
    viewport: { width: 1280, height: 800 },
    scroll: { x: 0, y: 0 },
    text: '',
    elements,
    forms: [],
    capturedAt: 0
  };
}

async function plan(goal: string, elements: PageElement[]): Promise<AutomationStep> {
  const result = await planner.planAction({ goal, pageContext: context(elements) });
  assert.equal(result.type, 'action', `expected an action for "${goal}", got ${JSON.stringify(result)}`);
  return (result as { type: 'action'; action: AutomationStep }).action;
}

/** A table where every row repeats the same three buttons — the case that used to misfire. */
const tableRows: PageElement[] = [
  element({ id: 'el_1', text: 'Editar', selector: 'button.acao', rowText: 'ACME 1001 Editar Excluir', occurrence: 1 }),
  element({ id: 'el_2', text: 'Excluir', selector: 'button.del', rowText: 'ACME 1001 Editar Excluir', occurrence: 1 }),
  element({ id: 'el_3', text: 'Editar', selector: 'button.acao', rowText: 'Globex 1002 Editar Excluir', occurrence: 2 }),
  element({ id: 'el_4', text: 'Excluir', selector: 'button.del', rowText: 'Globex 1002 Editar Excluir', occurrence: 2 }),
  element({ id: 'el_5', text: 'Editar', selector: 'button.acao', rowText: 'Initech 1003 Editar Excluir', occurrence: 3 }),
  element({ id: 'el_6', text: 'Excluir', selector: 'button.del', rowText: 'Initech 1003 Editar Excluir', occurrence: 3 })
];

test('an ordinal picks that occurrence instead of always the first match', async () => {
  const first = await plan('Clicar em Editar da primeira linha', tableRows);
  assert.equal(first.targetId, 'el_1');

  const third = await plan('Clicar em Editar da terceira linha', tableRows);
  assert.equal(third.targetId, 'el_5');

  const last = await plan('Clicar em Editar da última linha', tableRows);
  assert.equal(last.targetId, 'el_5');
});

test('a row reference picks the control of that record', async () => {
  const step = await plan('Na linha do Globex clicar em Excluir', tableRows);
  assert.equal(step.targetId, 'el_4');
  assert.equal(step.targetRowText, 'Globex');
});

test('the step carries everything the replay needs to resolve it again', async () => {
  const step = await plan('Clicar em Editar da segunda linha', tableRows);
  assert.equal(step.action, 'click');
  assert.equal(step.targetText, 'Editar');
  assert.equal(step.occurrence, 2);
  assert.equal(step.selector, 'button.acao');
});

test('an unmatched row is reported rather than silently hitting another one', async () => {
  const result = await planner.planAction({
    goal: 'Na linha do Umbrella clicar em Excluir',
    pageContext: context(tableRows)
  });
  assert.equal(result.type, 'error');
  assert.match((result as { message: string }).message, /Umbrella/);
});

test('fills the field named by its nearby label', async () => {
  const form: PageElement[] = [
    element({
      id: 'el_1',
      tagName: 'input',
      role: 'text',
      selector: "input[name='nome']",
      name: 'nome',
      proximityText: 'Nome completo'
    }),
    element({
      id: 'el_2',
      tagName: 'input',
      role: 'text',
      selector: "input[name='email']",
      name: 'email',
      proximityText: 'Email do Usuário',
      placeholder: 'nome@empresa.com'
    })
  ];

  const byLabel = await plan('preencher o campo de email com user@test.com', form);
  assert.equal(byLabel.action, 'fill');
  assert.equal(byLabel.targetId, 'el_2');
  assert.equal(byLabel.value, 'user@test.com');

  const byName = await plan('Preencher nome com Carlos', form);
  assert.equal(byName.targetId, 'el_1');
  assert.equal(byName.value, 'Carlos');
});

test('page-level commands need no element at all', async () => {
  assert.equal((await plan('Recarregar a página', [])).action, 'reload');
  assert.equal((await plan('Rolar para baixo', [])).action, 'scroll');

  const wait = await plan('Aguardar 3 segundos', []);
  assert.equal(wait.action, 'wait');
  assert.equal(wait.durationMs, 3000);

  const shot = await plan('Tirar print da tela como relatorio.png', []);
  assert.equal(shot.action, 'screenshot');
  assert.equal(shot.filename, 'relatorio.png');
});

test('nothing matching produces a readable error, not a wrong click', async () => {
  const result = await planner.planAction({
    goal: 'Clicar em Exportar planilha',
    pageContext: context([element({ id: 'el_1', text: 'Entrar', selector: 'button' })])
  });
  assert.equal(result.type, 'error');
});
