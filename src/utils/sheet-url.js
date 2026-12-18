import { InputError } from './errors.js';

const SPREADSHEET_PATH = /^\/spreadsheets\/(?:u\/\d+\/)?d\/([A-Za-z0-9_-]{15,})(?:\/|$)/;

/**
 * @typedef {object} SheetRef
 * @property {string} spreadsheetId
 * @property {number | null} gid  Tab ID, or null when the URL does not name a tab.
 * @property {string} url         Canonical URL of the tab.
 */

/**
 * Parse and strictly validate a Google Sheets URL. Only https://docs.google.com is accepted.
 * @param {string} input
 * @returns {SheetRef}
 * @throws {InputError}
 */
export function parseSheetUrl(input) {
  let url;
  try {
    url = new URL(String(input).trim());
  } catch {
    throw new InputError('Not a valid URL.', { hint: 'Pass a Google Sheets link such as https://docs.google.com/spreadsheets/d/<id>/edit#gid=0' });
  }
  if (url.protocol !== 'https:' || url.hostname !== 'docs.google.com' || url.username || url.password || url.port) {
    throw new InputError('Only https://docs.google.com/spreadsheets URLs are supported.');
  }
  const match = SPREADSHEET_PATH.exec(url.pathname);
  if (!match) {
    throw new InputError('The URL is not a Google Sheets spreadsheet link.', {
      hint: 'Open the spreadsheet tab in Chrome and copy its address.',
    });
  }

  const hashGid   = new URLSearchParams(url.hash.replace(/^#/, '')).get('gid');
  const rawGid    = hashGid ?? url.searchParams.get('gid');
  if (rawGid !== null && !/^\d+$/.test(rawGid)) throw new InputError('The URL contains an invalid gid.');

  const spreadsheetId = match[1];
  const gid           = rawGid === null ? null : Number(rawGid);
  return { spreadsheetId, gid, url: `https://docs.google.com/spreadsheets/d/${spreadsheetId}/edit${gid === null ? '' : `#gid=${gid}`}` };
}
