import fs   from 'node:fs/promises';
import path from 'node:path';
import { InputError } from '../utils/errors.js';

const PARTIAL_SUFFIXES = ['.crdownload', '.download', '.part', '.partial', '.tmp', '.opdownload'];
const SETTLE_MS        = 2000;
const MAX_WAIT_MS      = 15_000;

const defaultSleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Whether a directory entry name could be a finished CSV download.
 * @param {string} name
 * @returns {boolean}
 */
export function isCandidateName(name) {
  const lower = name.toLowerCase();
  if (name.startsWith('.') || name.startsWith('~$')) return false;
  if (!lower.endsWith('.csv')) return false;
  return !PARTIAL_SUFFIXES.some((suffix) => lower.endsWith(suffix));
}

/**
 * Find the most recently downloaded, completed CSV in a directory (non-recursive).
 *
 * Excludes hidden/temporary files, files with a browser partial-download companion
 * (`name.csv.crdownload`, `name.csv.part`, `name.csv.download`), zero-byte placeholders, and files
 * still being written (modified within the settle window or growing between two checks).
 * @param {string} dir
 * @param {object} [options]
 * @param {() => number} [options.now]
 * @param {(ms: number) => Promise<void>} [options.sleep]
 * @param {number} [options.settleMs]
 * @param {number} [options.maxWaitMs]
 * @returns {Promise<{file: string, size: number, modifiedAt: Date}>}
 * @throws {InputError}
 */
export async function findLatestCsv(dir, { now = Date.now, sleep = defaultSleep, settleMs = SETTLE_MS, maxWaitMs = MAX_WAIT_MS } = {}) {
  let names;
  try {
    names = await fs.readdir(dir);
  } catch (err) {
    throw new InputError(`Cannot read the downloads directory "${dir}": ${err.code === 'ENOENT' ? 'not found' : err.message}.`, {
      hint: 'Set macos.downloadsDirectory with `sheet-tools config set macos.downloadsDirectory <path>`. macOS may also need to grant the app access to the Downloads folder.',
    });
  }
  const present = new Set(names.map((name) => name.toLowerCase()));

  const candidates = [];
  for (const name of names.filter(isCandidateName)) {
    const hasPartial = PARTIAL_SUFFIXES.some((suffix) => present.has(`${name.toLowerCase()}${suffix}`));
    if (hasPartial) continue;
    const full  = path.join(dir, name);
    const stats = await fs.stat(full).catch(() => null);
    if (!stats?.isFile() || stats.size === 0) continue;
    candidates.push({ file: full, stats, recency: Math.max(stats.mtimeMs, stats.birthtimeMs) });
  }
  if (candidates.length === 0) {
    throw new InputError(`No completed CSV files found in "${dir}".`, { hint: 'Finish or retry the download, then run the command again.' });
  }

  candidates.sort((a, b) => b.recency - a.recency);
  const latest   = candidates[0];
  const deadline = now() + maxWaitMs;
  let previous   = latest.stats;

  for (;;) {
    const age = now() - previous.mtimeMs;
    if (age >= settleMs) break;
    if (now() >= deadline) throw new InputError('The newest CSV is still being written.', { hint: 'Wait for the download to finish and retry.' });
    await sleep(settleMs - age + 100);
    previous = await fs.stat(latest.file);
  }
  return { file: latest.file, size: previous.size, modifiedAt: new Date(previous.mtimeMs) };
}
