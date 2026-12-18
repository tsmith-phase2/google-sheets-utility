const KEY_SUFFIXES  = ['token', 'secret', 'password', 'passwd', 'authorization', 'credential', 'credentials', 'cookie',
  'verifier', 'apikey', 'clientsecret', 'authcode'];
const CONTENT_KEYS  = new Set(['cell', 'cells', 'value', 'values', 'row', 'rows', 'record', 'records', 'content',
  'contents', 'data', 'body', 'text', 'formula', 'formulas']);

const VALUE_PATTERNS = [
  [/\bya29\.[\w-]+/g,                                      'ya29.[REDACTED]'],
  [/\b1\/\/[\w-]{20,}/g,                                   '1//[REDACTED]'],
  [/\bGOCSPX-[\w-]+/g,                                     'GOCSPX-[REDACTED]'],
  [/\bBearer\s+[\w.~+/=-]+/gi,                             'Bearer [REDACTED]'],
  [/\beyJ[\w-]+\.[\w-]+\.[\w-]+/g,                         '[REDACTED_JWT]'],
  [/([?&](?:code|access_token|refresh_token|client_secret|code_verifier|state)=)[^&\s]+/gi, '$1[REDACTED]'],
];

/**
 * Remove token-like substrings from free text.
 * @param {string} text
 * @returns {string}
 */
export function scrubText(text) {
  return VALUE_PATTERNS.reduce((acc, [pattern, replacement]) => acc.replace(pattern, replacement), String(text));
}

/**
 * Whether a field name denotes a secret or spreadsheet content that must never be logged.
 * @param {string} key
 * @returns {boolean}
 */
export function isSensitiveKey(key) {
  const normalized = key.toLowerCase().replace(/[^a-z0-9]/g, '');
  return CONTENT_KEYS.has(normalized) || KEY_SUFFIXES.some((suffix) => normalized.endsWith(suffix));
}

/**
 * Produce a log-safe copy of an arbitrary value: sensitive keys are masked, strings scrubbed,
 * errors reduced to name/code/message, depth and size bounded.
 * @param {unknown} value
 * @param {number} [depth]
 * @returns {unknown}
 */
export function sanitize(value, depth = 0) {
  if (value === null || value === undefined) return value;
  if (typeof value === 'string')  return scrubText(value).slice(0, 500);
  if (typeof value === 'number' || typeof value === 'boolean') return value;
  if (value instanceof Error) {
    return { name: value.name, code: value.code, message: scrubText(value.message).slice(0, 500) };
  }
  if (depth >= 4) return '[TRUNCATED]';
  if (Array.isArray(value)) {
    const items = value.slice(0, 20).map((item) => sanitize(item, depth + 1));
    return value.length > 20 ? [...items, `[+${value.length - 20} more]`] : items;
  }
  if (typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([key, inner]) => [
      key,
      isSensitiveKey(key) ? '[REDACTED]' : sanitize(inner, depth + 1),
    ]));
  }
  return String(typeof value);
}
