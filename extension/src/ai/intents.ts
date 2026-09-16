import type { ActionType } from '../shared/types.js';

/**
 * Page-level intent parsing, shared by the live planner (which then has to find the
 * element on the page) and by the text composer (which only records what to look for).
 */

export interface DetectedAction {
  action: ActionType;
  value?: string;
  durationMs?: number;
  filename?: string;
}

/**
 * `\b` is defined over [A-Za-z0-9_], so it never matches next to an accented letter:
 * /\búltima\b/ simply does not fire on "da última linha". These lookarounds are the
 * accent-aware equivalent, and every pattern that can touch Portuguese text uses them.
 *
 * The class comes from a regex literal so the backslash is never at the mercy of string
 * escaping — '[\w]' written as a quoted string silently means "the letter w".
 */
const WORDISH = /[\wÀ-ÿ]/;
const OPEN = `(?<!${WORDISH.source})`;
const CLOSE = `(?!${WORDISH.source})`;

function word(body: string, flags = 'i'): RegExp {
  return new RegExp(`${OPEN}(?:${body})${CLOSE}`, flags);
}

const RELOAD = word('recarregar|atualizar|refresh|reload');
const GO_BACK = word('voltar|retroceder|go back|back');
const GO_FORWARD = word('avan[çc]ar|go forward|forward');
const SCREENSHOT = word('print|screenshot|capturar tela|tirar print|captura de tela|salvar tela|foto da tela');
const SCROLL = word('rolar|descer|subir|scroll');
const SCROLL_UP = word('cima|subir|up');
const NAVIGATE = word('abrir|acessar|ir para|navegar|open|go to|navigate');
const KEY_INTENT = word('tecla|pressionar tecla|press key|apertar tecla');
const EXTRACT_INTENT = word('extrair|copiar texto|ler valor|extract|read text');

const URL = /(https?:\/\/[^\s"'<>]+)/i;

export const FILL_INTENT = word(
  'preench(?:a|er|e)|digit(?:e|ar|a)|escrev(?:a|er|e)|insir(?:a|ir)|informe|fill|type|write|enter|insert'
);

export const CLICK_INTENT = word(
  'clic(?:ar|a|ue|que)|apert(?:ar|e)|pression(?:ar|e)|toqu(?:e|ar)|selecion(?:ar|e)|' +
    'entr(?:ar|e)|acess(?:ar|e)|abr(?:ir|a)|marcar|click|press|tap|select|hit'
);

const WAIT = new RegExp(
  OPEN +
    String.raw`(?:aguard(?:ar|e)|esper(?:ar|e)|pausa(?:r)?|wait|pause)` +
    String.raw`[^0-9]{0,20}(\d+(?:[.,]\d+)?)\s*` +
    String.raw`(ms|milissegundos?|milliseconds?|s|seg|segs|segundos?|seconds?|min|minutos?|minutes?)?`,
  'i'
);

/** "aguardar 3 segundos" -> 3000. Returns undefined when the phrase names no duration. */
export function parseWait(text: string): number | undefined {
  const match = text.match(WAIT);
  if (!match) return undefined;

  const amount = Number(match[1].replace(',', '.'));
  const unit = (match[2] || 's').toLowerCase();
  const factor =
    unit.startsWith('ms') || unit.startsWith('mili') || unit.startsWith('milli')
      ? 1
      : unit.startsWith('min')
        ? 60000
        : 1000;

  return Math.min(Math.max(Math.round(amount * factor), 100), 600000);
}

export function parseScreenshotFilename(text: string): string {
  const match = text.match(/(?:como|named|as|arquivo|file)\s+["']?([^\s"']+)/i);
  return match ? match[1] : `screenshot-${Date.now()}.png`;
}

const ORDINAL_BODIES: Array<[string, number]> = [
  ['primeir[ao]|1[ºoª°a]?|first', 1],
  ['segund[ao]|2[ºoª°a]?|second', 2],
  ['terceir[ao]|3[ºoª°a]?|third', 3],
  ['quart[ao]|4[ºoª°a]?|fourth', 4],
  ['quint[ao]|5[ºoª°a]?|fifth', 5],
  ['sext[ao]|6[ºoª°a]?|sixth', 6],
  ['s[eé]tim[ao]|7[ºoª°a]?|seventh', 7],
  ['oitav[ao]|8[ºoª°a]?|eighth', 8],
  ['non[ao]|9[ºoª°a]?|ninth', 9],
  ['d[eé]cim[ao]|10[ºoª°a]?|tenth', 10]
];

const ORDINALS: Array<[RegExp, number]> = ORDINAL_BODIES.map(([body, position]) => [word(body), position]);

const LAST_BODY = 'últim[ao]|ultim[ao]|last';
const LAST = word(LAST_BODY);

/**
 * "o segundo botão Excluir" -> 2, "a última linha" -> -1.
 *
 * A negative result counts from the end, which is how `resolveTarget` reads it.
 */
export function parseOccurrence(text: string): number | undefined {
  if (LAST.test(text)) return -1;
  for (const [pattern, position] of ORDINALS) {
    if (pattern.test(text)) return position;
  }
  return undefined;
}

/**
 * The clause that points at one record: "na linha do cliente ACME", "item com SP".
 *
 * The terminator is a lookahead, so the clause can be lifted out of a sentence without
 * swallowing the verb that follows it.
 */
const ROW_CLAUSE = new RegExp(
  OPEN +
    String.raw`(?:n[ao]\s+)?(?:linha|row|registro|item)\s+` +
    String.raw`(?:que\s+cont[eé]m\s+|com\s+|d[aeo]s?\s+)?` +
    String.raw`([\wÀ-ÿ][\wÀ-ÿ\s.@-]{1,60}?)` +
    // The terminators are word-bounded too, or the "e" of "cliente" would end the clause
    `(?=\\s*(?:[,.]|$|${OPEN}(?:clique|clicar|click|press|e)${CLOSE}))`,
  'i'
);

const ROW_QUOTED = new RegExp(
  OPEN + String.raw`(?:linha|row|registro|item)\s+(?:d[aeo]s?\s+)?["']([^"']+)["']`,
  'i'
);

export function parseRowReference(text: string): string | undefined {
  const quoted = text.match(ROW_QUOTED);
  if (quoted) return quoted[1].trim();

  const value = text.match(ROW_CLAUSE)?.[1]?.trim();
  if (!value) return undefined;

  // "linha 1" is a position, not a content reference
  if (/^\d+$/.test(value)) return undefined;
  if (ORDINALS.some(([pattern]) => pattern.test(value)) || LAST.test(value)) return undefined;
  return value;
}

/** Detects the actions that need no element on the page. */
export function detectPageAction(text: string): DetectedAction | null {
  if (RELOAD.test(text)) return { action: 'reload' };
  if (GO_BACK.test(text)) return { action: 'go_back' };
  if (GO_FORWARD.test(text)) return { action: 'go_forward' };

  if (SCREENSHOT.test(text)) {
    return { action: 'screenshot', filename: parseScreenshotFilename(text) };
  }

  const waitFor = parseWait(text);
  if (waitFor !== undefined) return { action: 'wait', durationMs: waitFor };

  const url = text.match(URL);
  if (url && NAVIGATE.test(text)) return { action: 'navigate', value: url[1] };

  if (SCROLL.test(text)) return { action: 'scroll', value: SCROLL_UP.test(text) ? 'up' : 'down' };

  if (KEY_INTENT.test(text)) {
    const key = text.match(/\b(enter|tab|escape|esc|space|backspace|delete|arrow\w*)\b/i);
    return { action: 'press_key', value: key ? key[1] : 'Enter' };
  }

  return null;
}

export function isFillIntent(text: string): boolean {
  return FILL_INTENT.test(text);
}

export function isExtractIntent(text: string): boolean {
  return EXTRACT_INTENT.test(text);
}

/** The value a fill step should type: a quoted string, or whatever follows "com"/"with". */
export function parseFillValue(text: string): string {
  const quoted = text.match(/["'“]([^"'“”]+)["'”]/);
  if (quoted) return quoted[1];

  const after = text.match(/(?:com|with|valor|value|texto|text|=)\s+([^\s,;]+)/i);
  return after ? after[1].replace(/[.,;:!?]+$/, '') : '';
}

const VALUE_SPLIT = word('com|with|valor|value|=');

const NOISE_BODIES = [
  'por favor|please',
  'n[ao]s?|d[aeo]s?|em|the|an|of|in|on|at|to|for',
  'bot[ãa]o|button|link|campo|field|input|caixa|box|menu|aba|tab|op[çc][ãa]o|option|[íi]cone|icon',
  'linhas?|rows?|registros?|itens|item'
];

/**
 * The wording that names the element, used as the replay's text fallback: the verb, the
 * value, the row clause and the filler words are all stripped away.
 */
export function parseTargetPhrase(text: string): string | undefined {
  const quoted = text.match(/["'“]([^"'“”]+)["'”]/);
  if (quoted && !isFillIntent(text)) return quoted[1].trim();

  let phrase = text;

  // For a fill, the element is named before the value
  if (isFillIntent(text)) {
    phrase = phrase.split(VALUE_SPLIT)[0] ?? phrase;
  }

  phrase = phrase.replace(ROW_CLAUSE, ' ').replace(FILL_INTENT, ' ').replace(CLICK_INTENT, ' ');

  for (const [body] of ORDINAL_BODIES) phrase = phrase.replace(word(body, 'gi'), ' ');
  phrase = phrase.replace(word(LAST_BODY, 'gi'), ' ');
  for (const body of NOISE_BODIES) phrase = phrase.replace(word(body, 'gi'), ' ');

  const cleaned = phrase
    .replace(/[^\wÀ-ÿ\s-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned.length > 1 ? cleaned : undefined;
}

export const STOP_WORDS = new Set([
  'o', 'a', 'os', 'as', 'um', 'uma', 'uns', 'umas',
  'de', 'do', 'da', 'dos', 'das', 'em', 'no', 'na', 'nos', 'nas',
  'por', 'para', 'com', 'que', 'se',
  'the', 'an', 'in', 'on', 'at', 'to', 'for', 'of', 'with', 'by', 'please',
  'clique', 'clicar', 'clica', 'click', 'aperte', 'pressione', 'press', 'tap',
  'botao', 'button', 'link', 'campo', 'input', 'area',
  'preencha', 'preencher', 'digite', 'digitar', 'escreva', 'fill', 'type', 'write'
]);

/** Meaningful words of a phrase, with accents kept but filler words dropped. */
export function keywordsOf(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/["'“”]/g, ' ')
    .replace(/[^\wÀ-ÿ\s]/g, ' ')
    .split(/\s+/)
    .filter((token) => token.length > 1 && !STOP_WORDS.has(token));
}
