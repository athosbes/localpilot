import type { AutomationStep, LoopConfig } from '../shared/types.js';
import {
  detectPageAction,
  isExtractIntent,
  isFillIntent,
  parseFillValue,
  parseOccurrence,
  parseRowReference,
  parseTargetPhrase
} from '../ai/intents.js';
import { generateUUID } from '../shared/uuid.js';

export interface ComposedAutomation {
  name: string;
  goal: string;
  startUrl?: string;
  steps: AutomationStep[];
  loop?: LoopConfig;
  warnings: string[];
}

/** "para cada cliente em [ACME, Globex]" and its variations. */
const LOOP_DIRECTIVE =
  /^\s*(?:para\s+cada|repetir\s+para\s+cada|repita\s+para\s+cada|repetir\s+para|for\s+each|loop)\s+([\wÀ-ÿ_]+)\s*(?:em|in|=|:)\s*(.+)$/i;

const LIST_MARKER = /^\s*(?:[-*•]|\d+[.)])\s*/;
// A loop directive may itself contain semicolons ("uf em SP; RJ; MG"), so lines are
// only split on connectors after the directive has had its chance to match.
const CONNECTOR_SPLIT = /;|\be\s+depois\b|\bdepois\b|\bent[ãa]o\b|\bthen\b/i;
const URL = /(https?:\/\/[^\s"'<>]+)/i;

function splitValues(raw: string): string[] {
  return raw
    .trim()
    .replace(/^\[|\]$/g, '')
    .split(/[,;|]/)
    .map((value) => value.trim().replace(/^["']|["']$/g, ''))
    .filter((value) => value.length > 0);
}

/**
 * Turns a plain-language description into a runnable automation.
 *
 * Steps are recorded by *wording* rather than by selector, because there is no page open
 * when the description is written. The replay's text lookup is what resolves them later,
 * which is also why every generated step keeps a readable `targetText`.
 */
export function composeAutomation(description: string, fallbackName = 'Automação gerada'): ComposedAutomation {
  const lines: string[] = [];
  for (const raw of description.split(/\r?\n/)) {
    const line = raw.replace(LIST_MARKER, '').trim();
    if (!line) continue;

    if (LOOP_DIRECTIVE.test(line)) {
      lines.push(line);
      continue;
    }

    for (const part of line.split(CONNECTOR_SPLIT)) {
      const cleaned = part.replace(LIST_MARKER, '').trim();
      if (cleaned) lines.push(cleaned);
    }
  }

  const steps: AutomationStep[] = [];
  const warnings: string[] = [];
  let loop: LoopConfig | undefined;
  let startUrl: string | undefined;

  for (const line of lines) {
    const loopMatch = line.match(LOOP_DIRECTIVE);
    if (loopMatch) {
      const variable = loopMatch[1].trim();
      const values = splitValues(loopMatch[2]);

      if (values.length === 0) {
        warnings.push(`A repetição "${variable}" não trouxe nenhum valor; informe uma lista como [A, B, C].`);
        continue;
      }

      loop = {
        enabled: true,
        variables: [variable],
        rows: values.map((value) => [value]),
        continueOnError: false,
        restartEachIteration: true
      };
      continue;
    }

    const step = composeStep(line);
    if (!step) {
      warnings.push(`Não entendi a linha: "${line}".`);
      continue;
    }

    if (step.action === 'navigate' && !startUrl && steps.length === 0) {
      startUrl = step.value;
    }

    steps.push(step);
  }

  if (steps.length === 0) {
    warnings.push('Nenhum passo pôde ser gerado. Descreva uma ação por linha, por exemplo: Clicar em Entrar.');
  }

  const name = lines[0] ? lines[0].slice(0, 60) : fallbackName;

  return { name, goal: description.trim().slice(0, 300), startUrl, steps, loop, warnings };
}

function composeStep(line: string): AutomationStep | null {
  const base = { id: generateUUID(), retry: 1, timeout: 10000 };

  const pageAction = detectPageAction(line);
  if (pageAction) {
    return {
      ...base,
      ...pageAction,
      description: line
    };
  }

  // A bare URL with no verb still means "go there"
  const url = line.match(URL);
  if (url) {
    return { ...base, action: 'navigate', value: url[1], description: line };
  }

  const targetText = parseTargetPhrase(line);
  const occurrence = parseOccurrence(line);
  const targetRowText = parseRowReference(line);

  if (isFillIntent(line)) {
    if (!targetText) return null;
    return {
      ...base,
      action: 'fill',
      targetText,
      targetRowText,
      occurrence,
      value: parseFillValue(line),
      description: line
    };
  }

  if (isExtractIntent(line)) {
    if (!targetText) return null;
    return { ...base, action: 'extract', targetText, targetRowText, occurrence, description: line };
  }

  if (!targetText) return null;
  return { ...base, action: 'click', targetText, targetRowText, occurrence, description: line };
}
