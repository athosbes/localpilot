import type { AutomationStep } from '../shared/types.js';

/**
 * Session secrets.
 *
 * A step recorded against a password field carries no value (see `shared/sensitive.ts`), and
 * the two ways of supplying one afterwards both write it to disk: typing it in the editor, or
 * putting it in a loop column. A session secret is the third way — asked for when the run
 * starts, carried in the message that starts it, applied to the steps in the service worker's
 * memory, and gone when the run returns. Nothing here ever touches `chrome.storage`.
 */
export interface SecretRequest {
  /** The name the value is asked under: a `{{placeholder}}` name, or the step itself. */
  key: string;
  /** What to call the field when asking for it. */
  label: string;
  /** The steps this one value fills. */
  stepIds: string[];
}

const PLACEHOLDER = /\{\{\s*([\w.-]+)\s*\}\}/;

/**
 * Two steps that read `{{senha}}` share one secret; a step with no placeholder of its own
 * gets a key nobody else can collide with.
 */
export function secretKeyFor(step: AutomationStep): string {
  const named = step.value?.match(PLACEHOLDER);
  return named ? named[1] : `step:${step.id}`;
}

function labelFor(step: AutomationStep): string {
  const named = step.value?.match(PLACEHOLDER);
  const field = step.targetText?.trim() || step.selector?.trim();
  if (named && field) return `${field} (${named[1]})`;
  return named ? named[1] : field || 'Campo protegido';
}

/**
 * What a run has to ask for before it can start.
 *
 * A step whose value the user already typed in the editor needs nothing, and neither does a
 * placeholder a loop column fills — both are stored values, which is the user's own call.
 */
export function collectSecretRequests(
  steps: AutomationStep[],
  providedNames: string[] = []
): SecretRequest[] {
  const provided = providedNames.map((name) => name.trim()).filter(Boolean);
  const requests: SecretRequest[] = [];

  for (const step of steps) {
    if (!step.requiresSecret) continue;
    // A literal value is already there; only a placeholder still needs filling
    if (step.value && !PLACEHOLDER.test(step.value)) continue;

    const key = secretKeyFor(step);
    if (provided.includes(key)) continue;

    const existing = requests.find((request) => request.key === key);
    if (existing) existing.stepIds.push(step.id);
    else requests.push({ key, label: labelFor(step), stepIds: [step.id] });
  }

  return requests;
}

/**
 * Resolves the values collected from the user against the steps that need them, by step id.
 *
 * Matching on the id rather than on the placeholder is what lets the secret be applied
 * *after* the loop has bound its own variables: binding may well have consumed the
 * placeholder the key came from.
 */
export function mapSecretsToSteps(
  steps: AutomationStep[],
  secrets: Record<string, string> | undefined,
  providedNames: string[] = []
): Record<string, string> {
  const byStepId: Record<string, string> = {};
  if (!secrets) return byStepId;

  for (const request of collectSecretRequests(steps, providedNames)) {
    const value = secrets[request.key];
    if (!value) continue;
    for (const stepId of request.stepIds) byStepId[stepId] = value;
  }

  return byStepId;
}

/** Puts each secret into its step, leaving every other step as it was. */
export function applySecrets(
  steps: AutomationStep[],
  byStepId: Record<string, string>
): AutomationStep[] {
  if (Object.keys(byStepId).length === 0) return steps;
  return steps.map((step) => (byStepId[step.id] ? { ...step, value: byStepId[step.id] } : step));
}
