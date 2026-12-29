import fs from 'node:fs/promises';
import path from 'node:path';
import { parseClientFile } from '../../auth/oauth.js';
import { PROFILES } from '../../auth/profiles.js';
import { openInBrowser } from '../../macos/open.js';
import { InputError } from '../../utils/errors.js';
import { expandHome } from '../../utils/paths.js';

const PROFILE = 'import';

export const authLoginCommand = {
  name:    'auth login',
  summary: 'Authorize sheet-tools with Google (opens your browser).',
  usage:   'sheet-tools auth login [--client-file <client_secret.json>]',
  options: {
    'client-file': { type: 'string', description: 'Desktop-app OAuth client JSON to store in the Keychain first.' },
  },
  async run(ctx, { values }) {
    if (values['client-file']) {
      const file = path.resolve(expandHome(values['client-file']));
      const text = await fs.readFile(file, 'utf8').catch((err) => { throw new InputError(`Cannot read ${file}: ${err.message}`); });
      await ctx.oauth.saveClient(parseClientFile(text));
      ctx.stdout('OAuth client saved to the macOS Keychain. You can delete the downloaded JSON file now.');
    }
    ctx.stdout(`Authorizing: ${PROFILES[PROFILE].summary}`);
    await ctx.oauth.login({
      profile: PROFILE,
      openUrl: async (url) => {
        ctx.stdout(`If your browser does not open, visit:\n${url}`);
        await openInBrowser(url, { browser: ctx.config.macos.browser, platform: ctx.platform, runner: ctx.runner }).catch(() => {});
      },
    });
    ctx.stdout('✔ Signed in.');
    return { exitCode: 0, summary: 'Signed in to Google.' };
  },
};

export const authStatusCommand = {
  name:    'auth status',
  summary: 'Show stored authorization (no secrets are printed).',
  usage:   'sheet-tools auth status [--verify]',
  options: { verify: { type: 'boolean', description: 'Also test that the refresh token still works.' } },
  async run(ctx, { values }) {
    const client = await ctx.oauth.loadClient();
    ctx.stdout(`OAuth client: ${client ? 'configured' : 'NOT configured (run `auth login --client-file <file>`)'}`);
    const tokens = await ctx.oauth.loadTokens(PROFILE);
    if (!tokens) {
      ctx.stdout('Signed in: no');
      return { exitCode: 4, summary: 'Not signed in.' };
    }
    let state = '';
    if (values.verify) {
      state = await ctx.oauth.getAccessToken(PROFILE, { forceRefresh: true }).then(() => ' · token valid', (err) => ` · ${err.message}`);
    }
    ctx.stdout(`Signed in: yes (${tokens.obtainedAt.slice(0, 10)}, ${tokens.scopes.map((s) => s.split('/').pop()).join(', ')})${state}`);
    return { exitCode: 0, summary: 'Signed in.' };
  },
};

export const authLogoutCommand = {
  name:    'auth logout',
  summary: 'Revoke and delete stored tokens (and optionally the OAuth client).',
  usage:   'sheet-tools auth logout [--client]',
  options: { client: { type: 'boolean', description: 'Also delete the stored OAuth client credentials.' } },
  async run(ctx, { values }) {
    const { removed, revoked } = await ctx.oauth.logout(PROFILE);
    ctx.stdout(removed
      ? `✔ Tokens removed${revoked ? ' and revoked at Google' : ' (revocation failed; remove access at myaccount.google.com/permissions)'}`
      : '  No tokens stored.');
    if (values.client) ctx.stdout((await ctx.oauth.removeClient()) ? '✔ OAuth client removed.' : '  No OAuth client stored.');
    return { exitCode: 0, summary: 'Signed out.' };
  },
};
