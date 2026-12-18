import { run }          from '../utils/process.js';
import { InputError }   from '../utils/errors.js';

const OPEN_BIN = '/usr/bin/open';

/**
 * Open a URL in a specific browser. Only https URLs on Google hosts are accepted, so the tool can
 * never be coerced into launching arbitrary targets. No-op (returns false) off macOS.
 * @param {string} url
 * @param {object} options
 * @param {string} options.browser
 * @param {string[]} [options.allowedHosts]
 * @param {string} [options.platform]
 * @param {typeof run} [options.runner]
 * @returns {Promise<boolean>} Whether a browser was launched.
 */
export async function openInBrowser(url, { browser, allowedHosts = ['docs.google.com', 'accounts.google.com'],
  platform = process.platform, runner = run }) {
  const parsed = new URL(url);
  if (parsed.protocol !== 'https:' || !allowedHosts.includes(parsed.hostname)) {
    throw new InputError('Refusing to open a URL outside Google.');
  }
  if (platform !== 'darwin') return false;
  const result = await runner(OPEN_BIN, ['-a', browser, url]);
  return result.code === 0;
}
