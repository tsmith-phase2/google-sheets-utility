import fs   from 'node:fs/promises';
import { constants as fsConstants } from 'node:fs';
import { PROFILES, PROFILE_NAMES } from '../../auth/profiles.js';
import { macosStatus } from '../../macos/installer.js';
import { expandHome }  from '../../utils/paths.js';
import { ensurePrivateDir } from '../../utils/fs-safe.js';
import { ExitCode }    from '../../utils/errors.js';

const MIN_NODE = [22, 12];
const ICONS    = { ok: '✔', warn: '!', fail: '✖', skip: '-' };

/**
 * @typedef {{name: string, status: 'ok'|'warn'|'fail'|'skip', detail: string}} Check
 */

async function checkConnectivity(ctx) {
  const probes = [
    ['Google Sheets API', 'https://sheets.googleapis.com/v4/spreadsheets/sheet-tools-doctor'],
    ['Google Drive API',  'https://www.googleapis.com/drive/v3/about'],
    ['Google OAuth',      'https://oauth2.googleapis.com/tokeninfo'],
  ];
  const checks = [];
  for (const [name, url] of probes) {
    try {
      const response = await ctx.fetch(url, { signal: AbortSignal.timeout(10_000) });
      checks.push({ name: `Connectivity: ${name}`, status: response.status < 500 ? 'ok' : 'warn', detail: `reachable (HTTP ${response.status})` });
    } catch (err) {
      checks.push({ name: `Connectivity: ${name}`, status: 'fail', detail: `unreachable (${err.cause?.code ?? err.message})` });
    }
  }
  return checks;
}

async function checkKeychain(ctx) {
  if (ctx.platform !== 'darwin') return { name: 'Keychain', status: 'skip', detail: 'only available on macOS' };
  try {
    await ctx.store.set('doctor-probe', 'ok');
    const value = await ctx.store.get('doctor-probe');
    await ctx.store.delete('doctor-probe');
    return value === 'ok'
      ? { name: 'Keychain', status: 'ok', detail: 'write/read/delete round trip succeeded' }
      : { name: 'Keychain', status: 'fail', detail: 'read-back mismatch' };
  } catch (err) {
    return { name: 'Keychain', status: 'fail', detail: err.message };
  }
}

async function checkAuth(ctx) {
  const checks = [];
  const client = await ctx.oauth.loadClient().catch(() => null);
  checks.push(client
    ? { name: 'OAuth client', status: 'ok', detail: 'stored in Keychain' }
    : { name: 'OAuth client', status: 'fail', detail: 'missing: run `sheet-tools auth login --client-file <file>`' });
  for (const profile of PROFILE_NAMES) {
    const tokens = client ? await ctx.oauth.loadTokens(profile).catch(() => null) : null;
    if (!tokens) {
      checks.push({ name: `Authorization: ${profile}`, status: profile === 'import' ? 'fail' : 'warn',
        detail: `not signed in (${PROFILES[profile].summary})` });
      continue;
    }
    const outcome = await ctx.oauth.getAccessToken(profile, { forceRefresh: true }).then(() => null, (err) => err);
    checks.push(outcome
      ? { name: `Authorization: ${profile}`, status: 'fail', detail: outcome.message }
      : { name: `Authorization: ${profile}`, status: 'ok', detail: 'refresh token valid' });
  }
  return checks;
}

async function checkMacos(ctx) {
  if (ctx.platform !== 'darwin') return [{ name: 'macOS integration', status: 'skip', detail: 'not running on macOS' }];
  const checks  = [];
  const exists  = (file, mode = fsConstants.R_OK) => fs.access(file, mode).then(() => true, () => false);

  checks.push({ name: 'osascript', status: await exists('/usr/bin/osascript', fsConstants.X_OK) ? 'ok' : 'fail', detail: '/usr/bin/osascript' });
  const browser = await ctx.runner('/usr/bin/open', ['-Ra', ctx.config.macos.browser]).catch(() => ({ code: 1 }));
  checks.push({ name: `Browser "${ctx.config.macos.browser}"`, status: browser.code === 0 ? 'ok' : 'fail', detail: browser.code === 0 ? 'installed' : 'not found' });

  const downloads = expandHome(ctx.config.macos.downloadsDirectory);
  checks.push({ name: 'Downloads directory', status: await exists(downloads) ? 'ok' : 'fail', detail: `${downloads}${await exists(downloads) ? '' : ' (missing or macOS has not granted access)'}` });

  const status   = await macosStatus({ binDir: ctx.binDir, servicesDir: ctx.servicesDir });
  const missing  = Object.entries(status.launchers).filter(([, present]) => !present).map(([name]) => name);
  const detail = missing.length ? `missing: ${missing.join(', ')} (run \`sheet-tools macos install\`)` : ctx.binDir;
  checks.push({ name: 'Launchers', status: missing.length ? 'warn' : 'ok', detail });
  if (status.brokenNode.length) {
    checks.push({ name: 'Launcher node binary', status: 'fail', detail: `${status.brokenNode[0]} no longer exists; re-run \`sheet-tools macos install\`` });
  }
  checks.push({ name: 'Finder Quick Action', status: status.quickAction ? 'ok' : 'warn', detail: status.quickAction ? 'installed' : 'not installed (run `sheet-tools macos install`)' });
  return checks;
}

export const doctorCommand = {
  name:    'doctor',
  summary: 'Check dependencies, configuration, authentication, API connectivity and macOS integration.',
  usage:   'sheet-tools doctor [--offline]',
  options: { offline: { type: 'boolean', description: 'Skip checks that contact Google.' } },
  async run(ctx, { values }) {
    /** @type {Check[]} */
    const checks = [];
    const [major, minor] = process.versions.node.split('.').map(Number);
    const nodeOk = major > MIN_NODE[0] || (major === MIN_NODE[0] && minor >= MIN_NODE[1]);
    checks.push({ name: 'Node.js', status: nodeOk ? 'ok' : 'fail', detail: `v${process.versions.node} (requires >= ${MIN_NODE.join('.')})` });
    checks.push({ name: 'Platform', status: ctx.platform === 'darwin' ? 'ok' : 'warn', detail: ctx.platform === 'darwin' ? 'macOS' : `${ctx.platform} (macOS features unavailable)` });
    checks.push({ name: 'Configuration', status: 'ok', detail: `${ctx.configFile}${ctx.configExists ? '' : ' (defaults in use)'}` });

    try {
      await ensurePrivateDir(ctx.stateDir);
      await fs.access(ctx.stateDir, fsConstants.W_OK);
      checks.push({ name: 'State directory', status: 'ok', detail: ctx.stateDir });
    } catch (err) {
      checks.push({ name: 'State directory', status: 'fail', detail: err.message });
    }

    checks.push(await checkKeychain(ctx));
    if (values.offline) {
      checks.push({ name: 'Authorization', status: 'skip', detail: 'skipped (--offline)' });
      checks.push({ name: 'Connectivity', status: 'skip', detail: 'skipped (--offline)' });
    } else {
      checks.push(...await checkAuth(ctx), ...await checkConnectivity(ctx));
    }
    checks.push(...await checkMacos(ctx));

    for (const check of checks) ctx.stdout(`${ICONS[check.status]} ${check.name.padEnd(34)} ${check.detail}`);
    const failed = checks.filter((check) => check.status === 'fail').length;
    const warned = checks.filter((check) => check.status === 'warn').length;
    ctx.stdout(failed ? `\n${failed} check(s) failed.` : `\nAll required checks passed${warned ? ` (${warned} warning(s))` : ''}.`);
    return { exitCode: failed ? ExitCode.ENVIRONMENT : ExitCode.OK, summary: failed ? `${failed} doctor check(s) failed.` : 'Doctor: all good.' };
  },
};
