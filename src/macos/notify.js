import { run } from '../utils/process.js';

const OSASCRIPT = '/usr/bin/osascript';

/**
 * Show a macOS notification. Title and message are passed as script arguments, so arbitrary text
 * (including quotes) cannot alter the AppleScript. Failures are swallowed: a notification must never
 * change the exit status of the real work. No-op off macOS.
 * @param {string} title
 * @param {string} message
 * @param {{ platform?: string, runner?: typeof run }} [options]
 * @returns {Promise<void>}
 */
export async function notify(title, message, { platform = process.platform, runner = run } = {}) {
  if (platform !== 'darwin') return;
  const lines = [
    'on run argv',
    '  display notification (item 2 of argv) with title (item 1 of argv)',
    'end run',
  ];
  try {
    await runner(OSASCRIPT, [...lines.flatMap((line) => ['-e', line]), title, message.slice(0, 240)], { timeoutMs: 10_000 });
  } catch { /* ignore */ }
}
