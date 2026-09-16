import type { AutomationStep } from '../shared/types.js';
import { generateUUID } from '../shared/uuid.js';

/** Moves a step by one position. Out-of-range moves return the list untouched. */
export function moveStep(steps: AutomationStep[], index: number, direction: -1 | 1): AutomationStep[] {
  const target = index + direction;
  if (index < 0 || index >= steps.length || target < 0 || target >= steps.length) return steps;

  const next = [...steps];
  [next[index], next[target]] = [next[target], next[index]];
  return next;
}

/** Moves a step to an arbitrary position, which is what a drag-and-drop reorder needs. */
export function reorderStep(steps: AutomationStep[], from: number, to: number): AutomationStep[] {
  if (from === to || from < 0 || from >= steps.length || to < 0 || to >= steps.length) return steps;

  const next = [...steps];
  const [moved] = next.splice(from, 1);
  next.splice(to, 0, moved);
  return next;
}

/**
 * Inserts a copy right after the original, with a new id.
 *
 * The copy keeps the step's target, so duplicating is the fast way to build "fill this
 * field, then the next one" without re-picking every selector.
 */
export function duplicateStep(steps: AutomationStep[], index: number): AutomationStep[] {
  if (index < 0 || index >= steps.length) return steps;

  const copy: AutomationStep = { ...steps[index], id: generateUUID() };
  const next = [...steps];
  next.splice(index + 1, 0, copy);
  return next;
}
