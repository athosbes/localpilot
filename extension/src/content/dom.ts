import type { AutomationStep, PageContext } from '../shared/types.js';
import { MAX_RECORDED_WAIT_MS, TARGET_WAIT_MS } from '../shared/constants.js';
import { pageElementFor, resolveTarget, xpathFor } from './selectors.js';
import { hasPlaceholder } from '../automation/loop.js';

const refs = new Map<string, Element>();

const NEEDS_TARGET = ['click', 'fill', 'select', 'check', 'uncheck', 'press_key', 'hover', 'extract'];

function visible(el: HTMLElement): boolean {
  const s = getComputedStyle(el);
  const r = el.getBoundingClientRect();
  return s.display !== 'none' && s.visibility !== 'hidden' && Number(s.opacity) > 0 && r.width > 0 && r.height > 0;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export function getPageContext(): PageContext {
  refs.clear();
  const elements = [...document.querySelectorAll<HTMLElement>('button,a,input,select,textarea,[role],form')]
    .filter(visible)
    .slice(0, 100)
    .map((el, i) => {
      const id = `el_${i + 1}`;
      refs.set(id, el);
      return pageElementFor(el, id);
    });

  const text =
    [...document.querySelectorAll<HTMLElement>('body main, body article, body [role="main"], body')]
      .find(visible)
      ?.innerText?.replace(/\s+/g, ' ')
      .trim()
      .slice(0, 5000) || '';

  const forms = [...document.querySelectorAll<HTMLFormElement>('form')]
    .filter(visible)
    .slice(0, 30)
    .map((form, i) => ({
      id: form.id || `form_${i + 1}`,
      name: form.getAttribute('name') || undefined,
      action: form.getAttribute('action') || undefined
    }));

  return {
    url: location.href,
    title: document.title,
    viewport: { width: innerWidth, height: innerHeight },
    scroll: { x: scrollX, y: scrollY },
    text,
    elements,
    forms,
    capturedAt: Date.now()
  };
}

/**
 * Legacy pages render controls late — after a form submit round-trip, an AJAX partial
 * refresh, or once a previous field enables them — so a target that is missing right
 * now is not necessarily a failure. Poll until it both exists and can be acted on.
 */
async function waitForTarget(
  step: AutomationStep,
  timeoutMs: number
): Promise<{ element: HTMLElement | null; diagnostic?: string }> {
  const deadline = Date.now() + Math.max(timeoutMs, 0);
  let last = resolveTarget(step, refs);

  while (Date.now() < deadline) {
    if (last.element && visible(last.element) && !last.element.matches(':disabled')) return last;
    await sleep(120);
    last = resolveTarget(step, refs);
  }

  if (!last.element) return last;
  if (!visible(last.element)) {
    return { element: null, diagnostic: `O elemento existe mas continua invisível após ${timeoutMs}ms` };
  }
  if (last.element.matches(':disabled')) {
    return { element: null, diagnostic: `O elemento continua desabilitado após ${timeoutMs}ms` };
  }
  return last;
}

/**
 * A step recorded against a password field carries no value, by design. Filling the field
 * with an empty string would quietly submit a blank credential, so the run stops instead
 * and says where to put the value.
 */
function assertSecretProvided(step: AutomationStep): void {
  if (!step.value) {
    throw new Error(
      'Este passo preenche um campo protegido e o valor não é gravado. Informe o valor no editor, ' +
        'ou use {{variavel}} e preencha a tabela de repetições.'
    );
  }
  if (hasPlaceholder(step.value)) {
    throw new Error(
      `O valor do campo protegido continua como "${step.value}": nenhuma variável com esse nome foi preenchida.`
    );
  }
}

function setInputValue(el: HTMLInputElement | HTMLTextAreaElement, value: string): void {
  const prototype = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(prototype, 'value')?.set;
  el.focus();
  setter?.call(el, value);
  el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: value }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
  el.dispatchEvent(new Event('blur', { bubbles: true }));
}

export async function executeDomAction(step: AutomationStep): Promise<unknown> {
  const started = Date.now();

  let el: HTMLElement | null = null;
  if (NEEDS_TARGET.includes(step.action)) {
    // Leave the background executor's timeout some headroom, so it never aborts the
    // step at the very moment the in-page wait would have succeeded.
    const budget = Math.max((step.timeout ?? TARGET_WAIT_MS) - 1500, 1000);
    const resolved = await waitForTarget(step, budget);
    if (!resolved.element) throw new Error(resolved.diagnostic || 'O destino não pôde ser resolvido');
    el = resolved.element;
    el.scrollIntoView({ block: 'center', inline: 'nearest' });
  }

  switch (step.action) {
    case 'click':
      el?.click();
      break;
    case 'fill':
      if (step.requiresSecret) assertSecretProvided(step);
      if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) setInputValue(el, step.value ?? '');
      else throw new Error('O destino não é um campo preenchível');
      break;
    case 'select':
      if (el instanceof HTMLSelectElement) {
        el.value = step.value ?? '';
        el.dispatchEvent(new Event('change', { bubbles: true }));
      } else throw new Error('O destino não é um campo de seleção');
      break;
    case 'check':
    case 'uncheck':
      if (el instanceof HTMLInputElement && ['checkbox', 'radio'].includes(el.type)) {
        el.checked = step.action === 'check';
        el.dispatchEvent(new Event('change', { bubbles: true }));
      } else throw new Error('O destino não é um checkbox ou radio');
      break;
    case 'scroll':
      scrollBy({ top: step.value === 'up' ? -500 : 500, behavior: 'smooth' });
      break;
    case 'wait':
      await sleep(step.durationMs ?? 500);
      break;
    case 'extract':
      return el?.textContent?.trim() || '';
    case 'screenshot':
      return { supported: true, note: 'Screenshot orchestration belongs to the background layer.' };
    case 'hover':
      el?.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
      break;
    case 'press_key':
      el?.dispatchEvent(new KeyboardEvent('keydown', { key: step.value ?? 'Enter', bubbles: true }));
      break;
    case 'go_back':
      history.back();
      break;
    case 'go_forward':
      history.forward();
      break;
    case 'reload':
      location.reload();
      break;
    case 'navigate':
      if (step.value && /^https?:\/\//.test(step.value)) location.href = step.value;
      else throw new Error('Navegar exige uma URL http(s)');
      break;
  }

  const waitAfter = step.waitAfter ?? 0;
  if (waitAfter > 0) await sleep(Math.min(waitAfter, MAX_RECORDED_WAIT_MS));
  return { action: step.action, duration: Date.now() - started };
}

export { xpathFor };
