import type { LoopConfig } from '../shared/types.js';

export interface DatasetResult {
  loop?: LoopConfig;
  /** Human-readable note about what shape was recognised, shown back to the user. */
  source?: string;
  warnings: string[];
}

export interface DatasetOptions {
  /** Kept so re-generating the data does not reset the loop's own switches. */
  existing?: LoopConfig;
  /** Placeholders the steps use, so a column that matches nothing can be flagged. */
  placeholders?: string[];
}

/** `cliente = ACME, Globex` / `cliente: [ACME, Globex]` — one variable per line. */
const ASSIGNMENT = /^\s*([\wÀ-ÿ_][\wÀ-ÿ_.-]*)\s*[=:]\s*(.+?)\s*$/;

/**
 * Turns a described dataset into loop rows.
 *
 * Accepts the shapes people actually have on hand — a JSON export, a spreadsheet paste, or
 * a couple of lines naming values — rather than demanding one format. The loop's own
 * switches survive, so replacing the data of an existing automation keeps its behaviour.
 */
export function parseDataset(text: string, options: DatasetOptions = {}): DatasetResult {
  const trimmed = text.trim();
  if (!trimmed) return { warnings: ['Nenhum dado informado.'] };

  const parsed =
    fromJson(trimmed) ?? fromAssignments(trimmed) ?? fromDelimited(trimmed) ?? null;

  if (!parsed) {
    return {
      warnings: [
        'Não reconheci o formato. Use JSON, uma tabela colada da planilha, ou linhas como: cliente = ACME, Globex'
      ]
    };
  }

  const warnings = [...parsed.warnings];
  const width = parsed.variables.length;
  const rows = parsed.rows
    .map((row) => {
      const padded = [...row];
      while (padded.length < width) padded.push('');
      return padded.slice(0, width);
    })
    .filter((row) => row.some((cell) => cell.trim().length > 0));

  if (rows.length === 0) return { warnings: [...warnings, 'Os dados não produziram nenhuma linha.'] };

  if (parsed.rows.some((row) => row.length !== width)) {
    warnings.push('Algumas linhas tinham um número diferente de colunas; foram completadas com vazio.');
  }

  const placeholders = options.placeholders ?? [];
  if (placeholders.length > 0) {
    const missing = placeholders.filter((name) => !parsed.variables.includes(name));
    const unused = parsed.variables.filter((name) => !placeholders.includes(name));

    if (missing.length > 0) {
      warnings.push(
        `Os passos usam ${missing.map((n) => `{{${n}}}`).join(', ')}, mas os dados não têm essa coluna. ` +
          'Renomeie a coluna para o mesmo nome, ou o valor ficará literal na execução.'
      );
    }
    if (unused.length > 0) {
      warnings.push(`As colunas ${unused.join(', ')} não são usadas por nenhum passo.`);
    }
  }

  const base = options.existing;

  return {
    loop: {
      enabled: true,
      variables: parsed.variables,
      rows,
      continueOnError: base?.continueOnError ?? false,
      restartEachIteration: base?.restartEachIteration ?? true
    },
    source: parsed.source,
    warnings
  };
}

interface Parsed {
  variables: string[];
  rows: string[][];
  source: string;
  warnings: string[];
}

function cell(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
}

function fromJson(text: string): Parsed | null {
  if (!/^[[{]/.test(text)) return null;

  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return null;
  }

  // { "cliente": ["ACME", "Globex"], "cc": ["1001", "1002"] } — parallel columns
  if (data && typeof data === 'object' && !Array.isArray(data)) {
    const entries = Object.entries(data as Record<string, unknown>).filter(([, v]) => Array.isArray(v));
    if (entries.length === 0) return null;

    const variables = entries.map(([name]) => name);
    const height = Math.max(...entries.map(([, values]) => (values as unknown[]).length));
    const rows = Array.from({ length: height }, (_, i) => entries.map(([, values]) => cell((values as unknown[])[i])));
    return { variables, rows, source: `objeto JSON com ${variables.length} coluna(s)`, warnings: [] };
  }

  if (!Array.isArray(data) || data.length === 0) return null;

  // [{ "cliente": "ACME" }, ...] — the union of keys becomes the columns
  if (data.every((item) => item && typeof item === 'object' && !Array.isArray(item))) {
    const variables: string[] = [];
    for (const item of data as Record<string, unknown>[]) {
      for (const key of Object.keys(item)) if (!variables.includes(key)) variables.push(key);
    }
    const rows = (data as Record<string, unknown>[]).map((item) => variables.map((name) => cell(item[name])));
    return { variables, rows, source: `JSON com ${rows.length} registro(s)`, warnings: [] };
  }

  // [["ACME", "1001"], ...] — positional, so the columns have to be named generically
  if (data.every((item) => Array.isArray(item))) {
    const width = Math.max(...(data as unknown[][]).map((row) => row.length));
    const variables = Array.from({ length: width }, (_, i) => `variavel${i + 1}`);
    const rows = (data as unknown[][]).map((row) => row.map(cell));
    return {
      variables,
      rows,
      source: `JSON posicional com ${rows.length} linha(s)`,
      warnings: ['A lista não traz nomes de coluna; renomeie as variáveis na tabela abaixo.']
    };
  }

  // ["ACME", "Globex"] — a single column
  const rows = (data as unknown[]).map((item) => [cell(item)]);
  return {
    variables: ['valor'],
    rows,
    source: `lista JSON com ${rows.length} valor(es)`,
    warnings: ['A lista é de valores simples; a coluna foi chamada de "valor".']
  };
}

function fromAssignments(text: string): Parsed | null {
  const lines = text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  if (lines.length === 0) return null;

  const columns: Array<{ name: string; values: string[] }> = [];
  for (const line of lines) {
    const match = line.match(ASSIGNMENT);
    if (!match) return null;

    const values = splitList(match[2]);
    if (values.length === 0) return null;
    columns.push({ name: match[1], values });
  }

  const height = Math.max(...columns.map((column) => column.values.length));
  const rows = Array.from({ length: height }, (_, i) => columns.map((column) => column.values[i] ?? ''));

  return {
    variables: columns.map((column) => column.name),
    rows,
    source: `${columns.length} variável(is) declarada(s)`,
    warnings:
      new Set(columns.map((column) => column.values.length)).size > 1
        ? ['As listas têm tamanhos diferentes; as menores foram completadas com vazio.']
        : []
  };
}

function splitList(raw: string): string[] {
  return raw
    .trim()
    .replace(/^\[|\]$/g, '')
    .split(/[,;|]/)
    .map((value) => value.trim().replace(/^["']|["']$/g, ''))
    .filter((value) => value.length > 0);
}

/** A spreadsheet paste: tab, semicolon or comma separated, first row is the header. */
function fromDelimited(text: string): Parsed | null {
  const lines = text.split(/\r?\n/).filter((line) => line.trim().length > 0);
  if (lines.length < 2) return null;

  const delimiter = ['\t', ';', ','].find((candidate) => lines[0].includes(candidate));
  if (!delimiter) return null;

  const header = splitRow(lines[0], delimiter);
  if (header.some((name) => name.length === 0)) return null;

  const rows = lines.slice(1).map((line) => splitRow(line, delimiter));
  return {
    variables: header,
    rows,
    source: `tabela com ${header.length} coluna(s) e ${rows.length} linha(s)`,
    warnings: []
  };
}

/** Minimal CSV field splitting: honours double quotes and doubled quotes inside them. */
function splitRow(line: string, delimiter: string): string[] {
  const fields: string[] = [];
  let current = '';
  let quoted = false;

  for (let i = 0; i < line.length; i++) {
    const char = line[i];

    if (quoted) {
      if (char === '"') {
        if (line[i + 1] === '"') {
          current += '"';
          i++;
        } else {
          quoted = false;
        }
      } else {
        current += char;
      }
      continue;
    }

    if (char === '"') {
      quoted = true;
      continue;
    }
    if (char === delimiter) {
      fields.push(current.trim());
      current = '';
      continue;
    }
    current += char;
  }

  fields.push(current.trim());
  return fields;
}
