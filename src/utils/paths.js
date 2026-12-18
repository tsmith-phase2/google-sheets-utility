import os   from 'node:os';
import path from 'node:path';

/**
 * Expand a leading `~` to the user's home directory.
 * @param {string} input
 * @param {string} [home]
 * @returns {string}
 */
export function expandHome(input, home = os.homedir()) {
  if (input === '~') return home;
  if (input.startsWith('~/')) return path.join(home, input.slice(2));
  return input;
}

/**
 * Directory holding the user-level config file (outside the repository).
 * @param {NodeJS.ProcessEnv} [env]
 * @param {string} [home]
 * @returns {string}
 */
export function configDir(env = process.env, home = os.homedir()) {
  if (env.SHEET_TOOLS_CONFIG_DIR) return path.resolve(expandHome(env.SHEET_TOOLS_CONFIG_DIR, home));
  const base = env.XDG_CONFIG_HOME || path.join(home, '.config');
  return path.join(base, 'sheet-tools');
}

/**
 * Directory for logs, the import ledger and lock files.
 * @param {NodeJS.ProcessEnv} [env]
 * @param {string} [home]
 * @returns {string}
 */
export function stateDir(env = process.env, home = os.homedir()) {
  if (env.SHEET_TOOLS_STATE_DIR) return path.resolve(expandHome(env.SHEET_TOOLS_STATE_DIR, home));
  const base = env.XDG_STATE_HOME || path.join(home, '.local', 'state');
  return path.join(base, 'sheet-tools');
}

/**
 * Directory for generated launcher scripts used by Shortcuts and Quick Actions.
 * @param {NodeJS.ProcessEnv} [env]
 * @param {string} [home]
 * @returns {string}
 */
export function binDir(env = process.env, home = os.homedir()) {
  const base = env.XDG_DATA_HOME || path.join(home, '.local', 'share');
  return path.join(base, 'sheet-tools', 'bin');
}
