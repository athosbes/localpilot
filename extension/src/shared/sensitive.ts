/**
 * Which fields hold a secret.
 *
 * A recording captures the value the user typed, so a login flow would otherwise persist
 * the password in `chrome.storage.local` — and carry it along in an export, and send it to
 * a remote provider inside the page context. Nothing here is worth that, so the value of a
 * field this module recognises is never read.
 *
 * The heuristic is deliberately broad: a false positive only costs the user retyping one
 * value in the editor, while a false negative writes a password to disk.
 *
 * It takes a plain descriptor rather than an element so it stays testable without a DOM;
 * `isSensitiveElement` in `content/selectors.ts` is the thin wrapper over a real field.
 */
export interface FieldDescriptor {
  type?: string | null;
  name?: string | null;
  id?: string | null;
  autocomplete?: string | null;
  placeholder?: string | null;
  ariaLabel?: string | null;
  label?: string | null;
}

/** `type="password"` needs no further evidence. */
const SENSITIVE_TYPES = ['password'];

/**
 * Autofill hints that name a credential outright. Card data is included: it is the other
 * thing a browser extension has no business writing to disk.
 */
const SENSITIVE_AUTOCOMPLETE = [
  'current-password',
  'new-password',
  'one-time-code',
  'cc-number',
  'cc-csc',
  'cc-exp',
  'cc-exp-month',
  'cc-exp-year'
];

/**
 * Matched anywhere in a field's wording, so "Confirmar nova senha" and "API key" both hit.
 * Only strings long enough not to collide with ordinary words belong here.
 */
const SENSITIVE_PHRASES = [
  'senha',
  'password',
  'passwd',
  'passphrase',
  'secret',
  'segredo',
  'api key',
  'apikey',
  'api-key',
  'api_key',
  'access token',
  'accesstoken',
  'access-token',
  'access_token',
  'auth token',
  'authtoken',
  'auth-token',
  'auth_token',
  'codigo de seguranca',
  'security code',
  'one time code',
  'one-time-code',
  'onetimecode',
  'authenticator',
  'autenticador',
  'cvv',
  'cvc'
];

/**
 * Matched only as a whole word. `pin` as a substring would also fire on "shipping", and a
 * PrimeFaces autocomplete carries `token` in its own class names.
 */
const SENSITIVE_WORDS = ['pwd', 'pin', 'otp', 'totp', 'mfa', '2fa', 'token'];

/** Lowercase and strip accents, so "Código" and "codigo" are the same word. */
function normalize(value: string): string {
  return value
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '');
}

function namesASecret(value: string | null | undefined): boolean {
  if (!value) return false;
  const text = normalize(value);
  if (SENSITIVE_PHRASES.some((phrase) => text.includes(phrase))) return true;

  const words = text.split(/[^a-z0-9]+/).filter(Boolean);
  return words.some((word) => SENSITIVE_WORDS.includes(word));
}

export function isSensitiveField(field: FieldDescriptor): boolean {
  if (field.type && SENSITIVE_TYPES.includes(normalize(field.type).trim())) return true;

  const hints = normalize(field.autocomplete ?? '')
    .split(/\s+/)
    .filter(Boolean);
  if (hints.some((hint) => SENSITIVE_AUTOCOMPLETE.includes(hint))) return true;

  return [field.name, field.id, field.placeholder, field.ariaLabel, field.label].some(namesASecret);
}
