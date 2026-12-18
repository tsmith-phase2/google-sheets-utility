import fs   from 'node:fs';
import path from 'node:path';
import { sanitize } from './redact.js';

const LEVELS        = { debug: 10, info: 20, warn: 30, error: 40, silent: 100 };
const MAX_LOG_BYTES = 1024 * 1024;

/**
 * @typedef {object} Logger
 * @property {(event: string, fields?: object) => void} debug
 * @property {(event: string, fields?: object) => void} info
 * @property {(event: string, fields?: object) => void} warn
 * @property {(event: string, fields?: object) => void} error
 */

/**
 * Create a structured JSON-lines logger. All fields pass through the sanitizer, so secrets and
 * spreadsheet content cannot be written even by mistake.
 * @param {object} [options]
 * @param {string} [options.level]            Minimum level (debug|info|warn|error|silent).
 * @param {string} [options.file]             Log file path (0600, rotated at 1 MiB). Omit to disable.
 * @param {NodeJS.WritableStream} [options.stream] Optional mirror stream (e.g. stderr for --verbose).
 * @param {() => Date} [options.now]
 * @returns {Logger}
 */
export function createLogger({ level = 'info', file, stream, now = () => new Date() } = {}) {
  const threshold = LEVELS[level] ?? LEVELS.info;
  let fileReady   = false;

  const prepareFile = () => {
    if (fileReady || !file) return;
    fileReady = true;
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
      if (fs.existsSync(file) && fs.statSync(file).size > MAX_LOG_BYTES) fs.renameSync(file, `${file}.1`);
    } catch { /* logging must never break the tool */ }
  };

  const write = (name, event, fields) => {
    if (LEVELS[name] < threshold) return;
    const line = `${JSON.stringify({ ts: now().toISOString(), level: name, event, ...sanitize(fields ?? {}) })}\n`;
    try {
      prepareFile();
      if (file) fs.appendFileSync(file, line, { mode: 0o600 });
      if (stream) stream.write(line);
    } catch { /* ignore */ }
  };

  return {
    debug: (event, fields) => write('debug', event, fields),
    info:  (event, fields) => write('info',  event, fields),
    warn:  (event, fields) => write('warn',  event, fields),
    error: (event, fields) => write('error', event, fields),
  };
}

/** @returns {Logger} A logger that discards everything. */
export function nullLogger() {
  return createLogger({ level: 'silent' });
}
