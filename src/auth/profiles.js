/**
 * OAuth authorization profiles. Import and format authorization are deliberately separate so that
 * the common path (CSV import) only ever holds the narrow `drive.file` scope.
 * @type {Readonly<Record<string, {scopes: string[], summary: string}>>}
 */
export const PROFILES = Object.freeze({
  import: {
    scopes:  ['https://www.googleapis.com/auth/drive.file'],
    summary: 'Create and manage spreadsheets created by this tool (drive.file).',
  },
  format: {
    scopes:  ['https://www.googleapis.com/auth/spreadsheets'],
    summary: 'Read and edit any spreadsheet you can open, to format existing tabs (spreadsheets).',
  },
});

export const PROFILE_NAMES = Object.freeze(Object.keys(PROFILES));

export const CLIENT_ACCOUNT = 'oauth-client';

/**
 * Keychain account holding the tokens of a profile.
 * @param {string} profile
 * @returns {string}
 */
export const tokenAccount = (profile) => `tokens.${profile}`;
