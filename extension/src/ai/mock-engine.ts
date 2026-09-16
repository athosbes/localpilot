import type { AIEngine } from './inference.js';
import { validatePlan } from './schemas.js';
import {
  detectPageAction,
  isExtractIntent,
  isFillIntent,
  keywordsOf,
  parseFillValue,
  parseOccurrence,
  parseRowReference
} from './intents.js';
import type { ActionResult, AIPlanResult, AutomationStep, PageContext, PageElement } from '../shared/types.js';
import { generateUUID } from '../shared/uuid.js';

const FILLABLE_TAGS = ['input', 'textarea', 'select'];
const FILLABLE_ROLES = ['textbox', 'searchbox', 'combobox'];

interface Ranked {
  element: PageElement;
  score: number;
}

/**
 * Rule-based planner that turns one Portuguese or English instruction into one step.
 *
 * It is the default engine and the fallback for every other provider, so it has to fail
 * with a readable explanation rather than guess when nothing matches.
 */
export class SmartActionPlanner implements AIEngine {
  async initialize(): Promise<void> {
    return Promise.resolve();
  }

  async planAction(input: {
    goal: string;
    pageContext: PageContext;
    previousAction?: AutomationStep;
    previousResult?: ActionResult;
  }): Promise<AIPlanResult> {
    const goal = input.goal.trim();
    const context = input.pageContext;

    if (input.previousResult?.success && input.previousAction?.action === 'extract') {
      return { type: 'complete', reason: 'The requested information was extracted.' };
    }

    // 1. Actions that need no element: reload, navigation, screenshot, wait, scroll, keys
    const pageAction = detectPageAction(goal);
    if (pageAction) {
      return validatePlan(
        {
          type: 'action',
          action: {
            id: generateUUID(),
            ...pageAction,
            ...(pageAction.action === 'screenshot' ? { value: pageAction.filename } : {}),
            description: describePageAction(pageAction)
          }
        },
        context
      );
    }

    // 2. Anything else acts on an element, possibly one of many repeated ones
    const occurrence = parseOccurrence(goal);
    const rowText = parseRowReference(goal);

    if (isFillIntent(goal)) {
      const inputs = context.elements.filter(
        (el) => FILLABLE_TAGS.includes(el.tagName) || FILLABLE_ROLES.includes(el.role)
      );
      const target = this.pick(goal, inputs.length > 0 ? inputs : context.elements, rowText, occurrence);

      if (target) {
        const value = parseFillValue(goal);
        return validatePlan(
          {
            type: 'action',
            action: {
              id: generateUUID(),
              action: 'fill',
              ...targetRef(target, rowText, occurrence),
              value,
              description: `Preencher "${value || 'texto'}" em ${describeElement(target)}`
            }
          },
          context
        );
      }
    }

    if (isExtractIntent(goal)) {
      const target = this.pick(goal, context.elements, rowText, occurrence);
      if (target) {
        return validatePlan(
          {
            type: 'action',
            action: {
              id: generateUUID(),
              action: 'extract',
              ...targetRef(target, rowText, occurrence),
              description: `Extrair texto de ${describeElement(target)}`
            }
          },
          context
        );
      }
    }

    const target = this.pick(goal, context.elements, rowText, occurrence);
    if (target) {
      return validatePlan(
        {
          type: 'action',
          action: {
            id: generateUUID(),
            action: 'click',
            ...targetRef(target, rowText, occurrence),
            description: `Clicar em ${describeElement(target)}`
          }
        },
        context
      );
    }

    return {
      type: 'error',
      message: rowText
        ? `Não encontrei nenhuma linha contendo "${rowText}" com um elemento que corresponda a "${goal}".`
        : `Não foi possível identificar um elemento correspondente para o comando: "${goal}". Verifique se o texto do botão ou campo confere com o que está visível na tela.`
    };
  }

  /**
   * Scores every candidate and then resolves ties deliberately.
   *
   * Picking the single best score is wrong when a page repeats the same control once per
   * table row: all of them score identically, and silently taking the first is what makes
   * a command look like it hit the wrong row.
   */
  private pick(
    goal: string,
    elements: PageElement[],
    rowText: string | undefined,
    occurrence: number | undefined
  ): PageElement | null {
    if (!rowText) return this.best(goal, elements, occurrence);

    // A named row is a hard constraint: falling back to the whole page here is what makes
    // "na linha do Globex" quietly act on some other record.
    const scoped = elements.filter((el) => (el.rowText ?? '').toLowerCase().includes(rowText.toLowerCase()));
    if (scoped.length === 0) return null;
    return this.best(goal, scoped, occurrence);
  }

  private best(goal: string, elements: PageElement[], occurrence: number | undefined): PageElement | null {
    const ranked = this.rank(goal, elements);
    if (ranked.length === 0) return null;

    // Everything within a point of the leader is an equally plausible match
    const best = ranked[0].score;
    const tied = ranked.filter((entry) => entry.score >= best - 1).map((entry) => entry.element);

    if (occurrence !== undefined) {
      const chosen = occurrence < 0 ? tied[tied.length + occurrence] : tied[occurrence - 1];
      if (chosen) return chosen;
    }

    return tied[0];
  }

  private rank(goal: string, elements: PageElement[]): Ranked[] {
    const goalClean = goal.toLowerCase();
    const keywords = keywordsOf(goal);
    const wantsFill = isFillIntent(goal);

    const ranked: Ranked[] = [];

    for (const el of elements) {
      if (!el.visible || !el.enabled) continue;

      const text = (el.text ?? '').toLowerCase().trim();
      const aria = (el.ariaLabel ?? '').toLowerCase().trim();
      const label = (el.label ?? '').toLowerCase().trim();
      const proximity = (el.proximityText ?? '').toLowerCase().trim();
      const placeholder = (el.placeholder ?? '').toLowerCase().trim();
      const name = (el.name ?? '').toLowerCase().trim();

      if (!`${text}${aria}${label}${proximity}${placeholder}${name}`.trim()) continue;

      let score = 0;

      if (text && goalClean.includes(text)) score += 50 + text.length;
      if (aria && goalClean.includes(aria)) score += 45 + aria.length;
      if (label && goalClean.includes(label)) score += 42 + label.length;
      if (proximity && goalClean.includes(proximity)) score += 38 + proximity.length;

      for (const kw of keywords) {
        if (text === kw) score += 40;
        else if (text.includes(kw)) score += 20;

        if (aria === kw) score += 35;
        else if (aria.includes(kw)) score += 15;

        if (label === kw) score += 30;
        else if (label.includes(kw)) score += 25;

        if (proximity === kw) score += 28;
        else if (proximity.includes(kw)) score += 18;

        if (placeholder === kw) score += 22;
        else if (placeholder.includes(kw)) score += 16;

        if (name === kw) score += 20;
        else if (name.includes(kw)) score += 15;
      }

      if (['button', 'a'].includes(el.tagName) || el.role === 'button' || el.role === 'link') score += 5;

      if (FILLABLE_TAGS.includes(el.tagName) || FILLABLE_ROLES.includes(el.role)) {
        if (wantsFill) score += 8;
      }

      if (score >= 15) ranked.push({ element: el, score });
    }

    // Stable order: best score first, then the page order the elements arrived in
    return ranked.sort((a, b) => b.score - a.score);
  }

  async plan(goal: string, context: PageContext): Promise<AutomationStep | null> {
    const result = await this.planAction({ goal, pageContext: context });
    return result.type === 'action' ? result.action : null;
  }

  async dispose(): Promise<void> {
    return Promise.resolve();
  }
}

function targetRef(
  element: PageElement,
  rowText: string | undefined,
  occurrence: number | undefined
): Partial<AutomationStep> {
  return {
    targetId: element.id,
    selector: element.selector,
    targetText: element.text ?? element.ariaLabel ?? element.label,
    targetRowText: rowText ?? element.rowText,
    // Prefer what the user asked for; fall back to where the element actually sits
    occurrence: occurrence ?? element.occurrence
  };
}

function describeElement(element: PageElement): string {
  const name = element.text || element.ariaLabel || element.label || element.name || element.role;
  return element.rowText && element.rowText !== name ? `${name} (linha: ${element.rowText.slice(0, 40)})` : name;
}

function describePageAction(action: { action: string; value?: string; durationMs?: number; filename?: string }): string {
  switch (action.action) {
    case 'reload':
      return 'Recarregar a página';
    case 'go_back':
      return 'Voltar à página anterior';
    case 'go_forward':
      return 'Avançar para a próxima página';
    case 'screenshot':
      return `Tirar print da tela e salvar como "${action.filename}"`;
    case 'wait':
      return `Aguardar ${((action.durationMs ?? 1000) / 1000).toFixed(1)}s`;
    case 'scroll':
      return action.value === 'up' ? 'Rolar para cima' : 'Rolar para baixo';
    case 'navigate':
      return `Navegar para ${action.value}`;
    case 'press_key':
      return `Pressionar a tecla ${action.value}`;
    default:
      return action.action;
  }
}
