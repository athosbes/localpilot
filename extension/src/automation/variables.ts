import type { AutomationStep, LoopConfig } from '../shared/types.js';

/** Names the loop always provides, so they never need a column of their own. */
export const BUILTIN_BINDINGS = ['iteracao', 'iteration', 'total'];

const PLACEHOLDER = /\{\{\s*([\w.-]+)\s*\}\}/g;

/** Every field of a step whose text is placeholder-aware at run time. */
const BOUND_FIELDS = ['selector', 'targetText', 'targetRowText', 'value', 'folder', 'filename', 'description'] as const;

/**
 * The variable names a set of steps actually uses, in the order they first appear.
 *
 * This is what lets the editor offer to create the loop columns for you: the steps already
 * say which variables exist, so asking the user to retype them is busywork.
 */
export function collectPlaceholders(steps: AutomationStep[]): string[] {
  const found: string[] = [];

  for (const step of steps) {
    for (const field of BOUND_FIELDS) {
      const text = step[field];
      if (typeof text !== 'string') continue;

      PLACEHOLDER.lastIndex = 0;
      let match: RegExpExecArray | null;
      while ((match = PLACEHOLDER.exec(text)) !== null) {
        const name = match[1];
        if (BUILTIN_BINDINGS.includes(name)) continue;
        if (!found.includes(name)) found.push(name);
      }
    }
  }

  return found;
}

export interface VariableReport {
  /** Used by a step and backed by a loop column. */
  bound: string[];
  /** Used by a step with no column to fill it — these stay literal in the run. */
  missing: string[];
  /** A column no step reads; harmless, but usually a rename gone wrong. */
  unused: string[];
}

export function reportVariables(steps: AutomationStep[], loop: LoopConfig | undefined): VariableReport {
  const used = collectPlaceholders(steps);
  const columns = (loop?.variables ?? []).map((name) => name.trim()).filter(Boolean);

  return {
    bound: used.filter((name) => columns.includes(name)),
    missing: used.filter((name) => !columns.includes(name)),
    unused: columns.filter((name) => !used.includes(name))
  };
}

/**
 * Adds a column for every placeholder the steps use but the loop does not define, keeping
 * the columns already there and widening the existing rows to match.
 */
export function withDetectedVariables(steps: AutomationStep[], loop: LoopConfig | undefined): LoopConfig {
  const base: LoopConfig = loop ?? {
    enabled: false,
    variables: [],
    rows: [],
    continueOnError: false,
    restartEachIteration: true
  };

  const { missing } = reportVariables(steps, base);
  if (missing.length === 0) return base;

  const variables = [...base.variables.map((name) => name.trim()).filter(Boolean), ...missing];
  const rows = base.rows.length > 0 ? base.rows.map((row) => pad(row, variables.length)) : [pad([], variables.length)];

  return { ...base, variables, rows };
}

function pad(row: string[], width: number): string[] {
  const next = [...row];
  while (next.length < width) next.push('');
  return next.slice(0, width);
}
