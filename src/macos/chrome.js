import { run }        from '../utils/process.js';
import { InputError, EnvironmentError } from '../utils/errors.js';
import { parseSheetUrl } from '../utils/sheet-url.js';

const OSASCRIPT = '/usr/bin/osascript';

const ACTIVE_TAB_SCRIPT = [
  'on run argv',
  '  set appName to item 1 of argv',
  '  using terms from application "Google Chrome"',
  '    tell application appName',
  '      if (count of windows) is 0 then error "No browser window is open."',
  '      return URL of active tab of front window',
  '    end tell',
  '  end using terms from',
  'end run',
];

/**
 * Read the URL of the frontmost tab of a Chromium-based browser via AppleScript.
 * The browser name is passed as an argument, never interpolated into the script.
 * @param {object} options
 * @param {string} options.browser Application name, e.g. "Google Chrome".
 * @param {string} [options.platform]
 * @param {typeof run} [options.runner]
 * @returns {Promise<string>}
 * @throws {EnvironmentError | InputError}
 */
export async function getActiveTabUrl({ browser, platform = process.platform, runner = run }) {
  if (platform !== 'darwin') throw new EnvironmentError('Reading the active browser tab is only supported on macOS.');
  const args   = [...ACTIVE_TAB_SCRIPT.flatMap((line) => ['-e', line]), browser];
  const result = await runner(OSASCRIPT, args, { timeoutMs: 15_000 });
  if (result.code !== 0) {
    if (/-1743|not authorized|not allowed/i.test(result.stderr)) {
      throw new EnvironmentError(`macOS blocked access to ${browser}.`, {
        hint: 'Allow it in System Settings → Privacy & Security → Automation (enable the app running the shortcut → Google Chrome).',
      });
    }
    if (/No browser window/i.test(result.stderr)) throw new InputError(`${browser} has no open window.`);
    throw new EnvironmentError(`Could not read the active ${browser} tab.`, { hint: `Is ${browser} installed and running?` });
  }
  return result.stdout.trim();
}

/**
 * Read and validate the Google Sheets tab currently open in the browser.
 * @param {Parameters<typeof getActiveTabUrl>[0]} options
 * @returns {Promise<string>} A validated Google Sheets URL.
 */
export async function getActiveSheetUrl(options) {
  const url = await getActiveTabUrl(options);
  parseSheetUrl(url);
  return url;
}
