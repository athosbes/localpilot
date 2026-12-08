import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { appendSignal, normalizeSignal } from '../src/automation/recorder.js';
import { sanitizeDownloadFilename } from '../src/background/downloads.js';
import type { AutomationStep } from '../src/shared/types.js';

test('an explicit wait carries its duration and no extra pause', () => {
  const step = normalizeSignal({ type: 'wait', durationMs: 2000 });
  assert.equal(step.action, 'wait');
  assert.equal(step.durationMs, 2000);
  // waitAfter on top of durationMs would double the pause the user asked for
  assert.equal(step.waitAfter, undefined);
  assert.equal(step.description, 'Aguardar 2.0s');
});

test('a screenshot signal becomes a targetless step', () => {
  const step = normalizeSignal({ type: 'screenshot' });
  assert.equal(step.action, 'screenshot');
  assert.equal(step.selector, undefined);
  assert.equal(step.targetText, undefined);
});

test('idle time is attributed to the preceding step', () => {
  let steps: AutomationStep[] = [];
  steps = appendSignal(steps, { type: 'click', selector: '#a' });
  steps = appendSignal(steps, { type: 'click', selector: '#b', waitAfter: 3000 });

  assert.deepEqual(
    steps.map((s) => [s.selector, s.waitAfter]),
    [['#a', 3000], ['#b', undefined]]
  );
});

test('idle before the very first interaction is discarded', () => {
  const steps = appendSignal([], { type: 'click', selector: '#c', waitAfter: 4000 });
  assert.equal(steps[0].waitAfter, undefined);
});

test('accumulated idle is capped', () => {
  const steps = appendSignal([{ id: '1', action: 'click', waitAfter: 8000 }], {
    type: 'click',
    waitAfter: 9000
  });
  assert.equal(steps[0].waitAfter, 10000);
});

test('captures are numbered so several in one flow do not collide', () => {
  let steps: AutomationStep[] = [];
  steps = appendSignal(steps, { type: 'click', selector: '#a', targetText: 'Salvar' });
  steps = appendSignal(steps, { type: 'screenshot' });
  steps = appendSignal(steps, { type: 'screenshot' });

  assert.deepEqual(
    steps.filter((s) => s.action === 'screenshot').map((s) => s.filename),
    ['captura-1.png', 'captura-2.png']
  );
});

test('a recorded click keeps every way of finding the element again', () => {
  const steps = appendSignal([], {
    type: 'click',
    selector: 'button.acao',
    xpath: '/html/body/table/tr[2]/td/button',
    targetText: 'Editar',
    targetRowText: 'ACME 1001 Editar',
    occurrence: 2
  });

  assert.equal(steps[0].targetText, 'Editar');
  assert.equal(steps[0].targetRowText, 'ACME 1001 Editar');
  assert.equal(steps[0].occurrence, 2);
  assert.equal(steps[0].xpath, '/html/body/table/tr[2]/td/button');
});

test('a sensitive field is recorded without its value', () => {
  const step = normalizeSignal({
    type: 'input',
    selector: 'input[name="senha"]',
    targetText: 'Senha',
    sensitive: true,
    value: 'nunca-deveria-chegar-aqui'
  });

  assert.equal(step.action, 'fill');
  assert.equal(step.value, undefined);
  assert.equal(step.requiresSecret, true);
  assert.equal(step.selector, 'input[name="senha"]');
  assert.match(step.description ?? '', /secreto/);
});

test('an ordinary field keeps the value that was typed', () => {
  const step = normalizeSignal({ type: 'input', selector: '#cliente', value: 'ACME' });
  assert.equal(step.value, 'ACME');
  assert.equal(step.requiresSecret, undefined);
});

test('no secret ever reaches the saved session', () => {
  const steps = appendSignal([], { type: 'input', selector: '#pwd', sensitive: true, value: 's3nha' });
  assert.equal(JSON.stringify(steps).includes('s3nha'), false);
});

test('download paths are normalised into a safe relative path', () => {
  assert.equal(sanitizeDownloadFilename('relatorio.png'), 'relatorio.png');
  assert.equal(sanitizeDownloadFilename('captura'), 'captura.png');
  assert.equal(sanitizeDownloadFilename('screenshots/dashboard.png'), 'screenshots/dashboard.png');
  assert.equal(sanitizeDownloadFilename(`capturas${String.fromCharCode(92)}sub${String.fromCharCode(92)}f.jpg`), 'capturas/sub/f.jpg');
  assert.equal(sanitizeDownloadFilename('../../etc/passwd.png'), 'etc/passwd.png');
  assert.equal(sanitizeDownloadFilename('/tmp/x.png'), 'tmp/x.png');
  assert.equal(sanitizeDownloadFilename('rel:at*or?io"x.png'), 'relatoriox.png');
  assert.equal(sanitizeDownloadFilename('a.jpeg'), 'a.jpeg');
  assert.match(sanitizeDownloadFilename('   '), /^screenshot-\d+\.png$/);
});
