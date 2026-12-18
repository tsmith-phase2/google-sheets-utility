import fs   from 'node:fs/promises';
import path from 'node:path';
import { randomBytes } from 'node:crypto';

/**
 * Create a directory (and parents) readable only by the current user.
 * @param {string} dir
 * @returns {Promise<void>}
 */
export async function ensurePrivateDir(dir) {
  await fs.mkdir(dir, { recursive: true, mode: 0o700 });
}

/**
 * Atomically write a file with owner-only permissions.
 * @param {string} file
 * @param {string} contents
 * @returns {Promise<void>}
 */
export async function writePrivateFile(file, contents) {
  await ensurePrivateDir(path.dirname(file));
  const tmp = `${file}.${randomBytes(6).toString('hex')}.tmp`;
  await fs.writeFile(tmp, contents, { mode: 0o600 });
  await fs.rename(tmp, file);
}

/**
 * Read and parse a JSON file; returns `fallback` when the file does not exist.
 * @param {string} file
 * @param {any} [fallback]
 * @returns {Promise<any>}
 */
export async function readJsonFile(file, fallback = null) {
  try {
    return JSON.parse(await fs.readFile(file, 'utf8'));
  } catch (err) {
    if (err.code === 'ENOENT') return fallback;
    throw err;
  }
}
