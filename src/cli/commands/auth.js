import fs from 'node:fs/promises';
import path from 'node:path';
import { parseClientFile } from '../../auth/oauth.js';
import { PROFILES, PROFILE_NAMES } from '../../auth/profiles.js';
import { openInBrowser } from '../../macos/open.js';
import { UsageError, InputError } from '../../utils/errors.js';
import { expandHome } from '../../utils/paths.js';

function resolveProfiles(value, fallback) {
  const chosen = value ?? fallback;
  if (chosen === 'all') return PROFILE_NAMES;
  if (!PROFILE_NAMES.includes(chosen)) throw new UsageError(`Unknown profile "${chosen}". Use ${PROFILE_NAMES.join(', ')} or all.`);
  return [chosen];
}

export const authLoginCommand = {
  name:    'auth login',
  summary: 'Authorize sheet-tools with Google (opens your browser).',
  usage:   'sheet-tools auth login [--profile import|format|all] [--client-file <client_secret.json>]',
  options: {
    profile:       { type: 'string', description: 'import = drive.file (default); format = spreadsheets (existing sheets); all.' },
    'client-file': { type: 'string', description: 'Desktop-app OAuth client JSON to store in the Keychain first.' },
  },
  async run(ctx, { values }) {
    const profiles = resolveProfiles(values.profile, 'import');

    if (values['client-file']) {
      const file = path.resolve(expandHome(values['client-file']));
      const text = await fs.readFile(file, 'utf8').catch((err) => { throw new InputError(`Cannot read ${file}: ${err.message}`); });
      await ctx.oauth.saveClient(parseClientFile(text));
      ctx.stdout('OAuth client saved to the macOS Keychain. You can delete the downloaded JSON file now.');
    }

    for (const profile of profiles) {
      ctx.stdout(`\nAuthorizing "${profile}": ${PROFILES[profile].summary}`);
      await ctx.oauth.login({
        profile,
        openUrl: async (url) => {
          ctx.stdout('If your browser does not open, visit:\n' + url);
          await openInBrowser(url, { browser: ctx.config.macos.browser, platform: ctx.platform, runner: ctx.runner }).catch(() => {});
        },
      });
      ctx.stdout(`✔ Signed in (${profile}).`);
    }
    return { exitCode: 0, summary: 'Signed in to Google.' };
  },
};

export const authStatusCommand = {
  name:    'auth status',
  summary: 'Show stored authorization (no secrets are printed).',
  usage:   'sheet-tools auth status [--verify]',
  options: { verify: { type: 'boolean', description: 'Also test that each refresh token still works.' } },
  async run(ctx, { values }) {
    const client = await ctx.oauth.loadClient();
    ctx.stdout(`OAuth client: ${client ? 'configured' : 'NOT configured (run `auth login --client-file <file>`)'}`);
    let signedIn = 0;
    for (const profile of PROFILE_NAMES) {
      const tokens = await ctx.oauth.loadTokens(profile);
      if (!tokens) { ctx.stdout(`  ${profile.padEnd(7)} not signed in`); continue; }
      signedIn += 1;
      let state = '';
      if (values.verify) {
        state = await ctx.oauth.getAccessToken(profile, { forceRefresh: true }).then(() => ' · token valid', (err) => ` · ${err.message}`);
      }
      ctx.stdout(`  ${profile.padEnd(7)} signed in ${tokens.obtainedAt.slice(0, 10)} · ${tokens.scopes.map((s) => s.split('/').pop()).join(', ')}${state}`);
    }
    return { exitCode: signedIn > 0 ? 0 : 4, summary: signedIn > 0 ? 'Signed in.' : 'Not signed in.' };
  },
};

export const authLogoutCommand = {
  name:    'auth logout',
  summary: 'Revoke and delete stored tokens (and optionally the OAuth client).',
  usage:   'sheet-tools auth logout [--profile import|format|all] [--client]',
  options: {
    profile: { type: 'string', description: 'Profile to sign out (default: all).' },
    client:  { type: 'boolean', description: 'Also delete the stored OAuth client credentials.' },
  },
  async run(ctx, { values }) {
    for (const profile of resolveProfiles(values.profile, 'all')) {
      const { removed, revoked } = await ctx.oauth.logout(profile);
      ctx.stdout(removed ? `✔ ${profile}: removed${revoked ? ' and revoked at Google' : ' (revocation failed; remove access at myaccount.google.com/permissions)'}` : `  ${profile}: nothing stored`);
    }
    if (values.client) {
      ctx.stdout((await ctx.oauth.removeClient()) ? '✔ OAuth client removed.' : '  No OAuth client stored.');
    }
    return { exitCode: 0, summary: 'Signed out.' };
  },
};
