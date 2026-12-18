import { run }               from '../utils/process.js';
import { EnvironmentError }  from '../utils/errors.js';

const SECURITY_BIN          = '/usr/bin/security';
const ITEM_NOT_FOUND_STATUS = 44;
const ENCODING_PREFIX       = 'v1.';

/**
 * @typedef {object} SecretStore
 * @property {(account: string) => Promise<string | null>} get
 * @property {(account: string, value: string) => Promise<void>} set
 * @property {(account: string) => Promise<boolean>} delete
 */

/**
 * Secret store backed by the macOS Keychain (generic passwords).
 *
 * Secrets are written through `security -i` (commands on stdin) so they never appear in the
 * process argument list, where other local users could read them with `ps`. Values are
 * base64url-encoded so quoting and leading dashes cannot alter the command.
 * @implements {SecretStore}
 */
export class KeychainStore {
  /**
   * @param {object} [options]
   * @param {string} [options.service]  Keychain service name.
   * @param {typeof run} [options.runner] Process runner (injectable for tests).
   * @param {string} [options.platform]
   */
  constructor({ service = 'com.phase2.sheet-tools', runner = run, platform = process.platform } = {}) {
    this.service  = service;
    this.runner   = runner;
    this.platform = platform;
  }

  #assertSupported() {
    if (this.platform !== 'darwin') {
      throw new EnvironmentError('The macOS Keychain is only available on macOS.', {
        hint: 'sheet-tools stores credentials exclusively in the macOS Keychain.',
      });
    }
  }

  static #assertSafeAccount(account) {
    if (!/^[A-Za-z0-9:._-]+$/.test(account)) throw new Error('Invalid keychain account name.');
  }

  /**
   * @param {string} account
   * @returns {Promise<string | null>} The secret, or null when absent.
   */
  async get(account) {
    this.#assertSupported();
    KeychainStore.#assertSafeAccount(account);
    const result = await this.runner(SECURITY_BIN, ['find-generic-password', '-s', this.service, '-a', account, '-w']);
    if (result.code === ITEM_NOT_FOUND_STATUS) return null;
    if (result.code !== 0) throw new EnvironmentError(`Keychain read failed (exit ${result.code}).`);
    const raw = result.stdout.trim();
    return raw.startsWith(ENCODING_PREFIX) ? Buffer.from(raw.slice(ENCODING_PREFIX.length), 'base64url').toString('utf8') : raw;
  }

  /**
   * @param {string} account
   * @param {string} value
   * @returns {Promise<void>}
   */
  async set(account, value) {
    this.#assertSupported();
    KeychainStore.#assertSafeAccount(account);
    const encoded = ENCODING_PREFIX + Buffer.from(value, 'utf8').toString('base64url');
    const command = `add-generic-password -U -s ${this.service} -a ${account} -w ${encoded}\n`;
    const result  = await this.runner(SECURITY_BIN, ['-i'], { input: command });
    if (result.code !== 0 || /\b(error|failed)\b/i.test(result.stderr)) {
      throw new EnvironmentError(`Keychain write failed (exit ${result.code}).`, {
        hint: 'Unlock the login keychain and approve any macOS prompt, then retry.',
      });
    }
  }

  /**
   * @param {string} account
   * @returns {Promise<boolean>} True when an item was removed.
   */
  async delete(account) {
    this.#assertSupported();
    KeychainStore.#assertSafeAccount(account);
    const result = await this.runner(SECURITY_BIN, ['delete-generic-password', '-s', this.service, '-a', account]);
    if (result.code === ITEM_NOT_FOUND_STATUS) return false;
    if (result.code !== 0) throw new EnvironmentError(`Keychain delete failed (exit ${result.code}).`);
    return true;
  }
}

/**
 * In-memory store for tests. Never use in production code paths.
 * @implements {SecretStore}
 */
export class MemorySecretStore {
  constructor() { this.items = new Map(); }
  async get(account)        { return this.items.get(account) ?? null; }
  async set(account, value) { this.items.set(account, value); }
  async delete(account)     { return this.items.delete(account); }
}
