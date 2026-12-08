import type { PageElement } from '../shared/types.js';
import { isSensitiveField } from '../shared/sensitive.js';

function isVisible(el: HTMLElement): boolean {
  const s = getComputedStyle(el);
  const r = el.getBoundingClientRect();
  return s.display !== 'none' && s.visibility !== 'hidden' && Number(s.opacity) > 0 && r.width > 0 && r.height > 0;
}

/**
 * Legacy Java stacks (JSF, PrimeFaces, GWT, Ext) and CSS-in-JS runtimes mint ids and
 * class names that change on every render, so anchoring a replay on them silently
 * breaks the next time the page is served.
 */
const GENERATED_PREFIX =
  /^(j_id|jsf|gwt-uid|gwt-debug|ext-gen|ext-comp|ext-element|yui_|ui-id|isc_|dijit_|ember|radix-|mui-|react-aria|css-|sc-|emotion-)/i;

function looksGenerated(value: string): boolean {
  if (!value) return true;
  if (GENERATED_PREFIX.test(value)) return true;
  if (/^\d+$/.test(value)) return true;
  if (/\d{4,}/.test(value)) return true;
  if (/^[0-9a-f]{12,}$/i.test(value)) return true;
  if (/^:r[0-9a-z]+:$/i.test(value)) return true;
  if (/_[0-9a-z]{5,}$/i.test(value) && /\d/.test(value)) return true;
  return false;
}

/** JSF composes ids as `form:field`, so every segment has to look authored. */
function isStableToken(value: string | null | undefined): value is string {
  if (!value) return false;
  return value.split(':').every((part) => part.length > 0 && !looksGenerated(part));
}

function stableClasses(el: HTMLElement): string[] {
  const raw = typeof el.className === 'string' ? el.className : '';
  return raw
    .trim()
    .split(/\s+/)
    .filter(
      (c) =>
        c.length > 1 &&
        !c.includes(':') &&
        !c.includes('/') &&
        !c.includes('[') &&
        !c.includes('(') &&
        !/^(ng|v)-/.test(c) &&
        !looksGenerated(c)
    )
    .slice(0, 3);
}

/**
 * The user-visible wording of a control. Old form markup captions its buttons through
 * `value` rather than child text, which is why submit inputs are read first.
 */
export function actionableText(el: HTMLElement): string | undefined {
  const fromValue =
    el instanceof HTMLInputElement && ['submit', 'button', 'reset'].includes(el.type) ? el.value : '';
  const raw =
    fromValue ||
    el.innerText ||
    el.getAttribute('aria-label') ||
    el.getAttribute('title') ||
    el.getAttribute('alt') ||
    '';
  const text = raw.trim().replace(/\s+/g, ' ');
  return text && text.length <= 80 ? text : undefined;
}

export function xpathFor(el: Element): string {
  const parts: string[] = [];
  let current: Element | null = el;

  while (current && current !== document.documentElement) {
    const parent: Element | null = current.parentElement;
    const tag = current.tagName.toLowerCase();
    if (!parent) {
      parts.unshift(tag);
      break;
    }
    const tagName = current.tagName;
    const twins = [...parent.children].filter((c) => c.tagName === tagName);
    parts.unshift(twins.length > 1 ? `${tag}[${twins.indexOf(current) + 1}]` : tag);
    current = parent;
  }

  return `/${['html', ...parts].join('/')}`;
}

export function validSelector(value: string): boolean {
  try {
    document.querySelectorAll(value);
    return !value.includes('javascript:');
  } catch {
    return false;
  }
}

export function selectorFor(el: Element): string | undefined {
  const h = el as HTMLElement;
  const tag = h.tagName.toLowerCase();

  if (isStableToken(h.id)) return `#${CSS.escape(h.id)}`;

  const testId = h.getAttribute('data-testid') || h.getAttribute('data-test') || h.getAttribute('data-cy');
  if (testId) return `[data-testid="${CSS.escape(testId)}"]`;

  const name = h.getAttribute('name');
  if (isStableToken(name)) return `${tag}[name="${CSS.escape(name)}"]`;

  const aria = h.getAttribute('aria-label');
  if (aria) return `${tag}[aria-label="${CSS.escape(aria)}"]`;

  // Old markup captions its submit buttons only through the value attribute
  if (h instanceof HTMLInputElement && ['submit', 'button', 'reset'].includes(h.type) && h.value) {
    const candidate = `input[type="${h.type}"][value="${CSS.escape(h.value)}"]`;
    if (validSelector(candidate)) return candidate;
  }

  const classes = stableClasses(h);
  if (classes.length > 0) {
    const classSelector = `${tag}.${classes.map((c) => CSS.escape(c)).join('.')}`;
    if (validSelector(classSelector)) return classSelector;
  }

  const role = h.getAttribute('role');
  if (role) return `${tag}[role="${CSS.escape(role)}"]`;

  // Hierarchical fallback path
  let path = '';
  let current: Element | null = h;
  while (current && current !== document.body && current !== document.documentElement) {
    let segment = current.tagName.toLowerCase();
    if (current.parentElement) {
      const tagName = current.tagName;
      const twins = Array.from(current.parentElement.children).filter((c) => c.tagName === tagName);
      if (twins.length > 1) segment += `:nth-of-type(${twins.indexOf(current) + 1})`;
    }
    path = path ? `${segment} > ${path}` : segment;
    current = current.parentElement;
    if (path.split('>').length >= 4) break;
  }

  return path || tag;
}

const CLICKABLE =
  'button, a, input[type="submit"], input[type="button"], input[type="reset"], [role="button"], [role="link"], [role="menuitem"], [role="tab"]';

/** Containers that behave as one record: a table row, a list item, a card. */
const ROW = 'tr, [role="row"], li, [role="listitem"]';

function preferUsable(candidates: HTMLElement[]): HTMLElement | null {
  return candidates.find((el) => isVisible(el) && !el.matches(':disabled')) ?? candidates[0] ?? null;
}

/** The text of the record this element belongs to, used to tell repeated controls apart. */
export function rowTextFor(el: HTMLElement): string | undefined {
  const row = el.closest<HTMLElement>(ROW);
  if (!row) return undefined;
  const text = row.innerText?.trim().replace(/\s+/g, ' ');
  return text && text.length > 0 && text.length <= 200 ? text : undefined;
}

function matchesRow(el: HTMLElement, wantedRow: string): boolean {
  const text = rowTextFor(el)?.toLowerCase();
  if (!text) return false;
  const wanted = wantedRow.toLowerCase().trim();
  return text.includes(wanted);
}

/**
 * Position of an element among everything a replay would treat as an equally good match.
 * Recorded so that "the Edit button of the third row" survives as more than a guess.
 */
export function occurrenceOf(el: HTMLElement, selector: string | undefined): number | undefined {
  if (!selector || !validSelector(selector)) return undefined;
  const matches = [...document.querySelectorAll<HTMLElement>(selector)];
  if (matches.length <= 1) return undefined;
  const index = matches.indexOf(el);
  return index >= 0 ? index + 1 : undefined;
}

/**
 * Picks one element out of several equal matches.
 *
 * Order matters: the row wins over the position, because table contents move around far
 * more often than they change wording. A negative occurrence counts from the end.
 */
function narrow(candidates: HTMLElement[], target: TargetRef): HTMLElement | null {
  if (candidates.length === 0) return null;
  if (candidates.length === 1) return candidates[0];

  let pool = candidates;

  if (target.targetRowText) {
    const sameRow = pool.filter((el) => matchesRow(el, target.targetRowText as string));
    if (sameRow.length > 0) pool = sameRow;
  }

  if (target.targetText) {
    const wanted = target.targetText.trim().toLowerCase();
    const sameText = pool.filter((el) => (actionableText(el) ?? '').toLowerCase() === wanted);
    if (sameText.length > 0) pool = sameText;
  }

  if (target.occurrence !== undefined && pool.length > 1) {
    const usable = pool.filter((el) => isVisible(el) && !el.matches(':disabled'));
    const ordered = usable.length > 0 ? usable : pool;
    const picked =
      target.occurrence < 0 ? ordered[ordered.length + target.occurrence] : ordered[target.occurrence - 1];
    if (picked) return picked;
  }

  return preferUsable(pool);
}

/**
 * Last-resort lookup by the control's visible wording. This is what keeps a recording
 * working when the page regenerates its ids between renders.
 */
export function findByText(text: string, target: TargetRef = {}): HTMLElement | null {
  const wanted = text.trim().toLowerCase();
  if (!wanted) return null;

  const labelled = [...document.querySelectorAll<HTMLElement>(CLICKABLE)]
    .map((el) => ({ el, label: (actionableText(el) ?? '').toLowerCase() }))
    .filter((entry) => entry.label.length > 0);

  const exact = labelled.filter((entry) => entry.label === wanted);
  if (exact.length > 0) return narrow(exact.map((entry) => entry.el), target);

  const partial = labelled.filter(
    (entry) => entry.label.includes(wanted) || (wanted.length > 3 && wanted.includes(entry.label))
  );
  return narrow(partial.map((entry) => entry.el), target);
}

export interface TargetRef {
  targetId?: string;
  selector?: string;
  xpath?: string;
  targetText?: string;
  /** Content of the table row / list item the element belongs to. */
  targetRowText?: string;
  /** 1-based position among equal matches; negative counts from the end. */
  occurrence?: number;
}

export function resolveTarget(
  target: TargetRef,
  elements: Map<string, Element>
): { element: HTMLElement | null; diagnostic?: string } {
  // 1. Temporary reference handed out with the page context of this same page load
  if (target.targetId && elements.has(target.targetId)) {
    const found = elements.get(target.targetId);
    if (found instanceof HTMLElement) return { element: found };
  }

  // 2. CSS selector, narrowed by row and position when it matches several nodes
  if (target.selector && validSelector(target.selector)) {
    const matches = [...document.querySelectorAll<HTMLElement>(target.selector)];
    const picked = narrow(matches, target);
    if (picked) return { element: picked };
  }

  // 3. XPath recorded alongside the selector
  if (target.xpath) {
    try {
      const result = document.evaluate(target.xpath, document, null, XPathResult.ORDERED_NODE_SNAPSHOT_TYPE, null);
      const nodes: HTMLElement[] = [];
      for (let i = 0; i < result.snapshotLength; i++) {
        const node = result.snapshotItem(i);
        if (node instanceof HTMLElement) nodes.push(node);
      }
      const picked = narrow(nodes, target);
      if (picked) return { element: picked };
    } catch {
      // A stale XPath is expected on re-rendered pages; fall through to the text lookup
    }
  }

  // 4. The control's own visible wording
  if (target.targetText) {
    const byText = findByText(target.targetText, target);
    if (byText) return { element: byText };
  }

  return {
    element: null,
    diagnostic: target.targetText
      ? `Nenhum elemento encontrado por seletor, XPath ou texto "${target.targetText}"`
      : target.selector
        ? `O seletor "${target.selector}" não encontrou nenhum elemento`
        : target.targetId
          ? `A referência ${target.targetId} não existe mais na página`
          : 'Nenhuma referência de destino pôde ser resolvida'
  };
}

function resolveIdRefs(value: string | null): string | undefined {
  if (!value) return undefined;
  const joined = value
    .trim()
    .split(/\s+/)
    .map((ref) => document.getElementById(ref)?.innerText?.trim())
    .filter((text): text is string => Boolean(text))
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim();
  return joined || undefined;
}

function nearbyText(value: string | null | undefined): string | undefined {
  const text = value?.trim().replace(/\s+/g, ' ');
  return text && text.length > 0 && text.length < 120 ? text : undefined;
}

function getLabelText(el: HTMLElement): string | undefined {
  if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement) {
    if (el.labels && el.labels.length > 0) {
      const t = el.labels[0]?.innerText?.trim();
      if (t) return t;
    }
  }

  // aria-labelledby may reference several ids, whose texts are concatenated
  const labelledBy = resolveIdRefs(el.getAttribute('aria-labelledby'));
  if (labelledBy) return labelledBy;

  const parentLabel = el.closest('label');
  if (parentLabel) {
    const clone = parentLabel.cloneNode(true) as HTMLElement;
    clone.querySelectorAll('input, select, textarea').forEach((n) => n.remove());
    const t = clone.innerText?.trim();
    if (t) return t;
  }

  return nearbyText(el.getAttribute('title'));
}

function getFormContext(el: HTMLElement): string | undefined {
  const form = el.closest('form');
  if (!form) return undefined;

  const heading = form.querySelector<HTMLElement>('legend, h1, h2, h3, h4');
  if (heading && !heading.contains(el)) {
    const t = nearbyText(heading.innerText);
    if (t) return t;
  }

  return nearbyText(form.getAttribute('aria-label') || form.getAttribute('name') || form.getAttribute('action'));
}

function getProximityText(el: HTMLElement): string | undefined {
  // 1. aria-describedby, which may reference several ids
  const describedBy = resolveIdRefs(el.getAttribute('aria-describedby'));
  if (describedBy) return describedBy;

  // 2. Previous element sibling (e.g. label div or span rendered immediately above the input)
  const prev = el.previousElementSibling;
  if (prev instanceof HTMLElement) {
    const text = nearbyText(prev.innerText);
    if (text) return text;
  }

  // 3. Label-like child of the closest form group / wrapper, ignoring the element's own subtree
  const wrapper = el.closest('div, p, [class*="field"], [class*="group"], [class*="input"], [class*="control"]');
  if (wrapper instanceof HTMLElement && wrapper !== el) {
    const labelLike = [...wrapper.querySelectorAll<HTMLElement>('label, span, p, h4, h5, h6, strong')].find(
      (node) => node !== el && !node.contains(el) && !el.contains(node)
    );
    const text = nearbyText(labelLike?.innerText);
    if (text) return text;
  }

  // 4. Enclosing form context
  return getFormContext(el);
}

/**
 * Whether this field holds a secret, and so must never have its value read.
 *
 * The label is part of the evidence: legacy markup names the input `j_idt42` and only the
 * `<label>` says "Senha".
 */
export function isSensitiveElement(el: HTMLElement): boolean {
  return isSensitiveField({
    type: el.getAttribute('type'),
    name: el.getAttribute('name'),
    id: el.getAttribute('id'),
    autocomplete: el.getAttribute('autocomplete'),
    placeholder: el.getAttribute('placeholder'),
    ariaLabel: el.getAttribute('aria-label'),
    label: getLabelText(el)
  });
}

export function pageElementFor(el: HTMLElement, id: string): PageElement {
  const selector = selectorFor(el);
  const placeholder = nearbyText(el.getAttribute('placeholder'));
  const text = (el.innerText || placeholder || '').trim().replace(/\s+/g, ' ').slice(0, 140);
  const label = getLabelText(el);
  // Proximity is only worth sending to the model when it adds something the label does not
  const nearby = getProximityText(el);
  const proximity = nearby && label && label.includes(nearby) ? undefined : nearby;

  return {
    id,
    role: el.getAttribute('role') || el.getAttribute('type') || el.tagName.toLowerCase(),
    tagName: el.tagName.toLowerCase(),
    text: text || undefined,
    label: label || undefined,
    proximityText: proximity || undefined,
    placeholder,
    ariaLabel: el.getAttribute('aria-label') || undefined,
    name: el.getAttribute('name') || undefined,
    type: el.getAttribute('type') || undefined,
    // The value of a password or token field never leaves the page: the context can be
    // handed to a remote provider, and knowing the secret helps no planner anyway.
    value:
      el instanceof HTMLInputElement &&
      ['text', 'search', 'email', 'url'].includes(el.type) &&
      !isSensitiveElement(el)
        ? el.value.slice(0, 100)
        : undefined,
    visible: true,
    enabled: !el.matches(':disabled'),
    checked:
      el instanceof HTMLInputElement && ['checkbox', 'radio'].includes(el.type) ? el.checked : undefined,
    rowText: rowTextFor(el),
    occurrence: occurrenceOf(el, selector),
    selector,
    xpath: xpathFor(el)
  };
}
