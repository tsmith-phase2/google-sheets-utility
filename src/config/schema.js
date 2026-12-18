import { ConfigError } from '../utils/errors.js';

const HEX_COLOR   = /^#[0-9a-fA-F]{6}$/;
const FOLDER_ID   = /^[A-Za-z0-9_-]{10,}$/;
const SECRET_KEY  = /(token|secret|password|credential|api[_-]?key|client[_-]?id)/i;
// eslint-disable-next-line no-control-regex
const CONTROL_RE  = /[\u0000-\u001f\u007f]/;

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

/** @type {Record<string, (v: any) => string | null>} Validators keyed by dotted path; return an error or null. */
const VALIDATORS = {
  'spreadsheet.fontFamily':        (v) => (typeof v === 'string' && v.trim() && !CONTROL_RE.test(v) ? null : 'must be a non-empty string'),
  'spreadsheet.fontSize':          (v) => (Number.isInteger(v) && v >= 1 && v <= 400 ? null : 'must be an integer between 1 and 400'),
  'spreadsheet.frozenRows':        (v) => (Number.isInteger(v) && v >= 0 && v <= 100 ? null : 'must be an integer between 0 and 100'),
  'spreadsheet.cropToData':        (v) => (typeof v === 'boolean' ? null : 'must be true or false'),
  'spreadsheet.autoResizeColumns': (v) => (typeof v === 'boolean' ? null : 'must be true or false'),
  'spreadsheet.alternatingColors.enabled':         (v) => (typeof v === 'boolean' ? null : 'must be true or false'),
  'spreadsheet.alternatingColors.headerColor':     (v) => (HEX_COLOR.test(v) ? null : 'must be a #RRGGBB color'),
  'spreadsheet.alternatingColors.firstBandColor':  (v) => (HEX_COLOR.test(v) ? null : 'must be a #RRGGBB color'),
  'spreadsheet.alternatingColors.secondBandColor': (v) => (HEX_COLOR.test(v) ? null : 'must be a #RRGGBB color'),
  'import.valueInputOption':       (v) => (v === 'RAW' ? null : 'must be "RAW" (USER_ENTERED would enable CSV formula injection)'),
  'import.preserveLeadingZeros':   (v) => (typeof v === 'boolean' ? null : 'must be true or false'),
  'import.preserveIdentifiers':    (v) => (typeof v === 'boolean' ? null : 'must be true or false'),
  'import.inferDataTypes':         (v) => (typeof v === 'boolean' ? null : 'must be true or false'),
  'import.duplicateWindowMinutes': (v) => (Number.isInteger(v) && v >= 0 && v <= 1440 ? null : 'must be an integer between 0 and 1440 (0 disables the guard)'),
  'drive.destinationFolderId':     (v) => (v === null || (typeof v === 'string' && FOLDER_ID.test(v)) ? null : 'must be null or a Drive folder ID'),
  'macos.downloadsDirectory':      (v) => (typeof v === 'string' && v.trim() && !CONTROL_RE.test(v) ? null : 'must be a non-empty path'),
  'macos.browser':                 (v) => (typeof v === 'string' && /^[\w .+-]{1,80}$/.test(v) ? null : 'must be an application name such as "Google Chrome"'),
  'macos.openAfterImport':         (v) => (typeof v === 'boolean' ? null : 'must be true or false'),
};

/**
 * Deep-merge `override` onto `base` (plain objects only). Neither input is mutated.
 * @param {object} base
 * @param {object} override
 * @returns {object}
 */
export function deepMerge(base, override) {
  const result = structuredClone(base);
  for (const [key, value] of Object.entries(override ?? {})) {
    result[key] = isObject(value) && isObject(result[key]) ? deepMerge(result[key], value) : structuredClone(value);
  }
  return result;
}

/**
 * Validate a fully merged configuration against the schema implied by `defaults`.
 * Rejects unknown keys, wrong types and anything that looks like a credential.
 * @param {object} config
 * @param {object} defaults
 * @param {string} [source] Path shown in error messages.
 * @returns {object} The same config, when valid.
 * @throws {ConfigError}
 */
export function validateConfig(config, defaults, source = 'configuration') {
  const problems = [];

  const walk = (node, reference, prefix) => {
    if (!isObject(node)) { problems.push(`${prefix || 'root'}: must be an object`); return; }
    for (const key of Object.keys(node)) {
      const dotted = prefix ? `${prefix}.${key}` : key;
      if (SECRET_KEY.test(key)) {
        problems.push(`${dotted}: credentials and tokens must not be stored in the config file (use the Keychain)`);
      } else if (!(key in reference)) {
        problems.push(`${dotted}: unknown setting`);
      } else if (isObject(reference[key])) {
        walk(node[key], reference[key], dotted);
      } else {
        const error = VALIDATORS[dotted]?.(node[key]);
        if (error) problems.push(`${dotted}: ${error}`);
      }
    }
  };
  walk(config, defaults, '');

  if (problems.length) {
    throw new ConfigError(`Invalid ${source}:\n  - ${problems.join('\n  - ')}`, {
      hint: 'Fix the listed settings, or run `sheet-tools config show` to inspect the effective configuration.',
    });
  }
  return config;
}

/**
 * Read a value by dotted path.
 * @param {object} config
 * @param {string} dotted
 * @returns {any}
 */
export function getPath(config, dotted) {
  return dotted.split('.').reduce((node, key) => (isObject(node) ? node[key] : undefined), config);
}

/**
 * Return a copy of `config` with the dotted path set.
 * @param {object} config
 * @param {string} dotted
 * @param {any} value
 * @returns {object}
 */
export function setPath(config, dotted, value) {
  const copy  = structuredClone(config);
  const parts = dotted.split('.');
  const last  = parts.pop();
  let node    = copy;
  for (const part of parts) {
    if (!isObject(node[part])) node[part] = {};
    node = node[part];
  }
  node[last] = value;
  return copy;
}
