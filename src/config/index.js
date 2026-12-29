import path from 'node:path';
import { DEFAULT_CONFIG }   from './defaults.js';
import { deepMerge, validateConfig } from './schema.js';
import { ConfigError }      from '../utils/errors.js';
import { configDir }        from '../utils/paths.js';
import { readJsonFile } from '../utils/fs-safe.js';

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
      hint: 'Fix or delete the file (see `sheet-tools config path`).',
    });
  }
  const exists = overrides !== null;
  const merged = deepMerge(DEFAULT_CONFIG, overrides ?? {});
  validateConfig(merged, DEFAULT_CONFIG, file);
  return { config: merged, file, exists, overrides: overrides ?? {} };
}
