import fs   from 'node:fs/promises';
import path from 'node:path';
import { readJsonFile, writePrivateFile, ensurePrivateDir } from '../utils/fs-safe.js';
import { InputError } from '../utils/errors.js';

const RETENTION_MS = 24 * 60 * 60 * 1000;
const LOCK_STALE_MS = 30 * 60 * 1000;

/**
 * Local record of recent imports keyed by the SHA-256 of the CSV bytes. It stores no file names
 * and no content, only the hash, resulting spreadsheet reference and a timestamp. Used to stop a
 * double keypress or retry from creating duplicate spreadsheets.
 */
export class ImportLedger {
  /**
   * @param {object} options
   * @param {string} options.dir State directory.
   * @param {() => number} [options.now]
   */
  constructor({ dir, now = Date.now }) {
    this.dir  = dir;
    this.file = path.join(dir, 'imports.json');
    this.now  = now;
  }

  /**
   * @param {string} sha256
   * @param {number} windowMinutes 0 disables the guard.
   * @returns {Promise<{spreadsheetId: string, url: string, at: number} | null>}
   */
  async findRecent(sha256, windowMinutes) {
    if (windowMinutes <= 0) return null;
    const entries = await readJsonFile(this.file, []);
    const hit = entries.find((entry) => entry.sha256 === sha256 && this.now() - entry.at < windowMinutes * 60_000);
    return hit ?? null;
  }

  /**
   * @param {{sha256: string, spreadsheetId: string, url: string}} entry
   * @returns {Promise<void>}
   */
  async record({ sha256, spreadsheetId, url }) {
    const entries = (await readJsonFile(this.file, [])).filter((e) => this.now() - e.at < RETENTION_MS && e.sha256 !== sha256);
    entries.push({ sha256, spreadsheetId, url, at: this.now() });
    await writePrivateFile(this.file, JSON.stringify(entries));
  }

  /**
   * Run `fn` while holding an exclusive lock for `key`. A second process importing the same file
   * fails fast instead of racing. Stale locks (dead owner or older than 30 minutes) are reclaimed.
   * @template T
   * @param {string} key
   * @param {() => Promise<T>} fn
   * @returns {Promise<T>}
   * @throws {InputError}
   */
  async withLock(key, fn) {
    await ensurePrivateDir(this.dir);
    const lockFile = path.join(this.dir, `import-${key.slice(0, 16)}.lock`);
    const handle   = await this.#acquire(lockFile);
    try {
      return await fn();
    } finally {
      await handle.close();
      await fs.rm(lockFile, { force: true });
    }
  }

  async #acquire(lockFile, retried = false) {
    try {
      const handle = await fs.open(lockFile, 'wx', 0o600);
      await handle.writeFile(String(process.pid));
      return handle;
    } catch (err) {
      if (err.code !== 'EEXIST') throw err;
      if (!retried && await this.#isStale(lockFile)) {
        await fs.rm(lockFile, { force: true });
        return this.#acquire(lockFile, true);
      }
      throw new InputError('This file is already being imported by another sheet-tools process.', {
        hint: 'Wait for it to finish, or delete the stale lock file if no import is running.',
      });
    }
  }

  async #isStale(lockFile) {
    try {
      const [stats, pidText] = await Promise.all([fs.stat(lockFile), fs.readFile(lockFile, 'utf8')]);
      if (this.now() - stats.mtimeMs > LOCK_STALE_MS) return true;
      const pid = Number(pidText);
      if (!Number.isInteger(pid) || pid <= 0) return true;
      try { process.kill(pid, 0); return false; } catch (err) { return err.code === 'ESRCH'; }
    } catch {
      return true;
    }
  }
}
