import fs   from 'node:fs/promises';
import path from 'node:path';
import { DEFAULT_CONFIG }   from './defaults.js';
import { deepMerge, validateConfig, getPath, setPath } from './schema.js';
import { ConfigError }      from '../utils/errors.js';
import { configDir }        from '../utils/paths.js';
import { readJsonFile, writePrivateFile } from '../utils/fs-safe.js';

/**
 * @typedef {object} LoadedConfig
 * @property {object}  config     Effective (merged and validated) configuration.
 * @property {string}  file       Path of the user config file.
 * @property {boolean} exists     Whether the file exists.
 * @property {object}  overrides  Contents of the user file (empty when absent).
 */

/**
 * Location of the user-level config file.
 * @param {NodeJS.ProcessEnv} [env]
 * @returns {string}
 */
export function configFilePath(env = process.env) {
  return path.join(configDir(env), 'config.json');
}

/**
 * Load the user configuration merged over defaults and validate it.
 * @param {NodeJS.ProcessEnv} [env]
 * @returns {Promise<LoadedConfig>}
 * @throws {ConfigError} For unreadable, malformed or invalid files.
 */
export async function loadConfig(env = process.env) {
  const file = configFilePath(env);
  let overrides;
  try {
    overrides = await readJsonFile(file, null);
  } catch (err) {
    throw new ConfigError(`Cannot read ${file}: ${err instanceof SyntaxError ? 'invalid JSON' : err.message}`, {
      hint: 'Fix or delete the file, or run `sheet-tools config init` to regenerate it.',
    });
  }
  const exists = overrides !== null;
  const merged = deepMerge(DEFAULT_CONFIG, overrides ?? {});
  validateConfig(merged, DEFAULT_CONFIG, file);
  return { config: merged, file, exists, overrides: overrides ?? {} };
}

/**
 * Write the full default configuration to the user config file.
 * @param {NodeJS.ProcessEnv} [env]
 * @param {{ overwrite?: boolean }} [options]
 * @returns {Promise<string>} The file path.
 * @throws {ConfigError} When the file exists and `overwrite` is false.
 */
export async function initConfig(env = process.env, { overwrite = false } = {}) {
  const file = configFilePath(env);
  const present = await fs.access(file).then(() => true, () => false);
  if (present && !overwrite) throw new ConfigError(`${file} already exists.`, { hint: 'Pass --force to overwrite it.' });
  await writePrivateFile(file, `${JSON.stringify(DEFAULT_CONFIG, null, 2)}\n`);
  return file;
}

/**
 * Set one setting (validated) in the user config file, preserving other overrides.
 * @param {string} dotted Dotted key, e.g. `spreadsheet.fontSize`.
 * @param {any} value
 * @param {NodeJS.ProcessEnv} [env]
 * @returns {Promise<string>} The file path.
 * @throws {ConfigError}
 */
export async function setConfigValue(dotted, value, env = process.env) {
  if (getPath(DEFAULT_CONFIG, dotted) === undefined) throw new ConfigError(`Unknown setting: ${dotted}`);
  const { overrides, file } = await loadConfig(env);
  const next = setPath(overrides, dotted, value);
  validateConfig(deepMerge(DEFAULT_CONFIG, next), DEFAULT_CONFIG, 'new configuration');
  await writePrivateFile(file, `${JSON.stringify(next, null, 2)}\n`);
  return file;
}
