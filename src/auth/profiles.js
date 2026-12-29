/**
 * OAuth authorization profiles. Only the narrow `drive.file` scope is used: it grants access solely
 * to spreadsheets this tool creates, never to the rest of the user's Drive.
 * @type {Readonly<Record<string, {scopes: string[], summary: string}>>}
 */
export const PROFILES = Object.freeze({
  import: {
    scopes:  ['https://www.googleapis.com/auth/drive.file'],
    summary: 'Create and manage spreadsheets created by this tool (drive.file).',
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
