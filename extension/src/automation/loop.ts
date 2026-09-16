import type { AutomationStep, LoopConfig, Variable } from '../shared/types.js';

export interface LoopIteration {
  index: number;
  total: number;
  bindings: Record<string, string>;
  steps: AutomationStep[];
}

const PLACEHOLDER = /\{\{\s*([\w.-]+)\s*\}\}/g;

/**
 * Substitutes `{{name}}` placeholders. Unknown names are deliberately left in place so a
 * typo surfaces as a visible token in the log instead of silently becoming an empty value.
 */
export function applyBindings(value: string | undefined, bindings: Record<string, string>): string | undefined {
  if (!value) return value;
  return value.replace(PLACEHOLDER, (token, name: string) => bindings[name] ?? token);
}

export function hasPlaceholder(value: string | undefined): boolean {
  if (!value) return false;
  PLACEHOLDER.lastIndex = 0;
  return PLACEHOLDER.test(value);
}

/** Adds a suffix before the file extension: `relatorio.png` -> `relatorio-2.png`. */
export function suffixFilename(filename: string, suffix: string): string {
  const dot = filename.lastIndexOf('.');
  if (dot <= 0) return `${filename}-${suffix}`;
  return `${filename.slice(0, dot)}-${suffix}${filename.slice(dot)}`;
}

function defaultsFrom(variables: Variable[] | undefined): Record<string, string> {
  const result: Record<string, string> = {};
  for (const variable of variables ?? []) {
    if (variable.value !== undefined) result[variable.name] = variable.value;
  }
  return result;
}

export function loopRows(loop: LoopConfig | undefined): string[][] {
  if (!loop?.enabled) return [];
  const names = loop.variables.filter((name) => name.trim().length > 0);
  if (names.length === 0) return [];
  return loop.rows.filter((row) => row.some((cell) => cell.trim().length > 0));
}

/**
 * Expands an automation into one run per loop row, binding that row's values to the
 * loop variables. Without a loop this yields exactly one iteration of the original steps.
 *
 * Screenshot filenames that carry no placeholder get the iteration number appended, so a
 * loop of ten rows produces ten files instead of overwriting one.
 */
export function expandLoop(
  steps: AutomationStep[],
  loop: LoopConfig | undefined,
  variables?: Variable[]
): LoopIteration[] {
  const defaults = defaultsFrom(variables);
  const rows = loopRows(loop);

  if (rows.length === 0) {
    return [{ index: 1, total: 1, bindings: defaults, steps: steps.map((step) => bind(step, defaults, 1, 1)) }];
  }

  const names = (loop as LoopConfig).variables.filter((name) => name.trim().length > 0);

  return rows.map((row, i) => {
    const bindings: Record<string, string> = { ...defaults };
    names.forEach((name, column) => {
      bindings[name.trim()] = row[column] ?? '';
    });

    const index = i + 1;
    bindings.iteracao = String(index);
    bindings.iteration = String(index);
    bindings.total = String(rows.length);

    return {
      index,
      total: rows.length,
      bindings,
      steps: steps.map((step) => bind(step, bindings, index, rows.length))
    };
  });
}

function bind(
  step: AutomationStep,
  bindings: Record<string, string>,
  index: number,
  total: number
): AutomationStep {
  const bound: AutomationStep = {
    ...step,
    selector: applyBindings(step.selector, bindings),
    targetText: applyBindings(step.targetText, bindings),
    value: applyBindings(step.value, bindings),
    folder: applyBindings(step.folder, bindings),
    filename: applyBindings(step.filename, bindings),
    description: applyBindings(step.description, bindings)
  };

  if (bound.action === 'screenshot' && total > 1) {
    const base = bound.filename || 'captura.png';
    bound.filename = hasPlaceholder(step.filename) ? base : suffixFilename(base, String(index));
  }

  return bound;
}
