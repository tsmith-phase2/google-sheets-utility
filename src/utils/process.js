import { spawn } from 'node:child_process';

/**
 * @typedef {object} RunResult
 * @property {number} code
 * @property {string} stdout
 * @property {string} stderr
 */

/**
 * Run an executable without a shell. Arguments are passed as an array, so file names with
 * spaces or special characters are never re-interpreted.
 * @param {string} file       Absolute path (or name resolved by the OS for system tools).
 * @param {string[]} [args]
 * @param {object} [options]
 * @param {string} [options.input]       Data written to stdin (keeps secrets out of argv).
 * @param {number} [options.timeoutMs]
 * @returns {Promise<RunResult>}
 */
export function run(file, args = [], { input, timeoutMs = 30_000 } = {}) {
  return new Promise((resolve, reject) => {
    const child  = spawn(file, args, { stdio: ['pipe', 'pipe', 'pipe'] });
    let stdout   = '';
    let stderr   = '';
    const timer  = setTimeout(() => child.kill('SIGKILL'), timeoutMs);

    child.stdout.on('data', (chunk) => { stdout += chunk; });
    child.stderr.on('data', (chunk) => { stderr += chunk; });
    child.on('error', (err) => { clearTimeout(timer); reject(err); });
    child.on('close', (code) => { clearTimeout(timer); resolve({ code: code ?? -1, stdout, stderr }); });
    child.stdin.on('error', () => {});
    child.stdin.end(input ?? '');
  });
}
