import type { ActionType, Automation, AutomationStep, LoopConfig, Variable } from '../shared/types.js';
import { generateUUID } from '../shared/uuid.js';

export const TRANSFER_FORMAT = 'localpilot.automations';
export const TRANSFER_VERSION = 1;

export interface TransferFile {
  format: typeof TRANSFER_FORMAT;
  version: number;
  exportedAt: string;
  automations: Automation[];
}

export interface ImportResult {
  automations: Automation[];
  warnings: string[];
  errors: string[];
}

const ACTIONS: ActionType[] = [
  'navigate', 'click', 'fill', 'select', 'check', 'uncheck', 'scroll', 'wait',
  'extract', 'screenshot', 'press_key', 'hover', 'go_back', 'go_forward', 'reload'
];

const VARIABLE_TYPES = ['text', 'number', 'date', 'boolean', 'select', 'secret'];

export function exportAutomations(automations: Automation[]): string {
  const payload: TransferFile = {
    format: TRANSFER_FORMAT,
    version: TRANSFER_VERSION,
    exportedAt: new Date().toISOString(),
    automations
  };
  return `${JSON.stringify(payload, null, 2)}\n`;
}

export function exportFilename(automations: Automation[]): string {
  const stamp = new Date().toISOString().slice(0, 10);
  if (automations.length === 1) {
    const slug = automations[0].name
      .toLowerCase()
      .normalize('NFD')
      .replace(/[̀-ͯ]/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 40);
    return `localpilot-${slug || 'automacao'}-${stamp}.json`;
  }
  return `localpilot-automacoes-${stamp}.json`;
}

/**
 * Reads an exported file back.
 *
 * An import file is data from outside this browser, so nothing in it is trusted: unknown
 * actions are rejected, unknown fields are dropped rather than carried along, and anything
 * that could smuggle script into a step — a `javascript:` selector or navigation target —
 * fails the automation instead of being cleaned up silently.
 */
export function parseImport(text: string): ImportResult {
  const warnings: string[] = [];
  const errors: string[] = [];

  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch (error) {
    return { automations: [], warnings, errors: [`Arquivo não é um JSON válido: ${message(error)}`] };
  }

  const list = asAutomationList(data);
  if (!list) {
    return {
      automations: [],
      warnings,
      errors: ['Arquivo não reconhecido. Esperava uma exportação do LocalPilot ou uma lista de automações.']
    };
  }

  if (isTransferFile(data) && data.version > TRANSFER_VERSION) {
    warnings.push(
      `O arquivo foi gerado por uma versão mais nova (v${data.version}); campos desconhecidos serão ignorados.`
    );
  }

  const automations: Automation[] = [];

  list.forEach((raw, index) => {
    const label = `Automação ${index + 1}`;
    const source = raw as Record<string, unknown>;

    const name = typeof source.name === 'string' && source.name.trim() ? source.name.trim() : '';
    if (!name) {
      errors.push(`${label}: sem nome.`);
      return;
    }

    const rawSteps = Array.isArray(source.steps) ? source.steps : null;
    if (!rawSteps) {
      errors.push(`${name}: sem lista de passos.`);
      return;
    }

    const steps: AutomationStep[] = [];
    let rejected = false;

    for (const [position, rawStep] of rawSteps.entries()) {
      const step = sanitizeStep(rawStep);
      if (!step) {
        errors.push(`${name}: passo ${position + 1} é inválido ou usa uma ação não permitida.`);
        rejected = true;
        break;
      }
      steps.push(step);
    }
    if (rejected) return;

    if (steps.length === 0) warnings.push(`${name}: importada sem nenhum passo.`);

    const startUrl = safeUrl(source.startUrl);
    if (source.startUrl !== undefined && startUrl === undefined) {
      warnings.push(`${name}: a URL inicial foi descartada por não ser http(s).`);
    }

    const now = Date.now();
    automations.push({
      // A fresh id keeps an import from overwriting an automation already saved here
      id: generateUUID(),
      name,
      goal: typeof source.goal === 'string' ? source.goal : '',
      startUrl,
      steps,
      variables: sanitizeVariables(source.variables),
      loop: sanitizeLoop(source.loop),
      createdAt: typeof source.createdAt === 'number' ? source.createdAt : now,
      updatedAt: now
    });
  });

  return { automations, warnings, errors };
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function isTransferFile(value: unknown): value is TransferFile {
  return (
    !!value &&
    typeof value === 'object' &&
    (value as TransferFile).format === TRANSFER_FORMAT &&
    Array.isArray((value as TransferFile).automations)
  );
}

function asAutomationList(data: unknown): unknown[] | null {
  if (isTransferFile(data)) return data.automations;
  // Also accept a bare array, or a single automation object, to be forgiving about hand edits
  if (Array.isArray(data)) return data;
  if (data && typeof data === 'object' && Array.isArray((data as { steps?: unknown }).steps)) return [data];
  return null;
}

function isUnsafe(value: string): boolean {
  return /^\s*(javascript|data|vbscript):/i.test(value) || value.toLowerCase().includes('javascript:');
}

function str(value: unknown, max = 2000): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.slice(0, max);
  return trimmed.length > 0 ? trimmed : undefined;
}

function num(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

function safeUrl(value: unknown): string | undefined {
  const text = str(value, 2000);
  if (!text) return undefined;
  return /^https?:\/\//i.test(text) ? text : undefined;
}

/** Rebuilds a step field by field, so nothing outside the known shape survives the import. */
function sanitizeStep(raw: unknown): AutomationStep | null {
  if (!raw || typeof raw !== 'object') return null;
  const source = raw as Record<string, unknown>;

  const action = source.action;
  if (typeof action !== 'string' || !ACTIONS.includes(action as ActionType)) return null;

  const selector = str(source.selector, 500);
  const xpath = str(source.xpath, 1000);
  const value = str(source.value);

  for (const field of [selector, xpath, value]) {
    if (field && isUnsafe(field)) return null;
  }

  if (action === 'navigate' && value && !/^https?:\/\//i.test(value)) return null;

  const occurrence = num(source.occurrence);

  return {
    id: typeof source.id === 'string' && source.id ? source.id : generateUUID(),
    action: action as ActionType,
    selector,
    xpath,
    targetText: str(source.targetText, 200),
    targetRowText: str(source.targetRowText, 300),
    occurrence: occurrence !== undefined ? Math.trunc(occurrence) : undefined,
    value,
    requiresSecret: source.requiresSecret === true ? true : undefined,
    filename: str(source.filename, 300),
    folder: str(source.folder, 300),
    saveAs: typeof source.saveAs === 'boolean' ? source.saveAs : undefined,
    durationMs: clamp(num(source.durationMs), 0, 600000),
    timeout: clamp(num(source.timeout), 1, 300000),
    retry: clamp(num(source.retry), 0, 5),
    waitAfter: clamp(num(source.waitAfter), 0, 600000),
    description: str(source.description, 500)
  };
}

function clamp(value: number | undefined, min: number, max: number): number | undefined {
  if (value === undefined) return undefined;
  return Math.min(Math.max(Math.trunc(value), min), max);
}

function sanitizeVariables(raw: unknown): Variable[] {
  if (!Array.isArray(raw)) return [];

  return raw.flatMap((item) => {
    if (!item || typeof item !== 'object') return [];
    const source = item as Record<string, unknown>;
    const name = str(source.name, 60);
    if (!name) return [];

    const type = typeof source.type === 'string' && VARIABLE_TYPES.includes(source.type) ? source.type : 'text';
    return [
      {
        name,
        type: type as Variable['type'],
        value: str(source.value, 500),
        options: Array.isArray(source.options)
          ? source.options.flatMap((option) => (typeof option === 'string' ? [option.slice(0, 200)] : []))
          : undefined,
        required: typeof source.required === 'boolean' ? source.required : undefined,
        secret: typeof source.secret === 'boolean' ? source.secret : undefined
      }
    ];
  });
}

function sanitizeLoop(raw: unknown): LoopConfig | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const source = raw as Record<string, unknown>;

  const variables = Array.isArray(source.variables)
    ? source.variables.flatMap((name) => (typeof name === 'string' ? [name.slice(0, 60)] : []))
    : [];
  if (variables.length === 0) return undefined;

  const rows = Array.isArray(source.rows)
    ? source.rows.flatMap((row) =>
        Array.isArray(row) ? [row.map((value) => (typeof value === 'string' ? value.slice(0, 500) : ''))] : []
      )
    : [];

  return {
    enabled: source.enabled === true,
    variables,
    rows,
    continueOnError: source.continueOnError === true,
    restartEachIteration: source.restartEachIteration !== false
  };
}

/** Clones an automation for "duplicate", giving every step a fresh id. */
export function duplicateAutomation(automation: Automation, nameSuffix = '(cópia)'): Automation {
  const now = Date.now();
  return {
    ...automation,
    id: generateUUID(),
    name: `${automation.name} ${nameSuffix}`.trim(),
    steps: automation.steps.map((step) => ({ ...step, id: generateUUID() })),
    loop: automation.loop ? { ...automation.loop, rows: automation.loop.rows.map((row) => [...row]) } : undefined,
    variables: automation.variables.map((variable) => ({ ...variable })),
    createdAt: now,
    updatedAt: now
  };
}
