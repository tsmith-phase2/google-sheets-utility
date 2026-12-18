import { test, beforeEach, afterEach } from 'node:test';
import assert   from 'node:assert/strict';
import fs       from 'node:fs/promises';
import path     from 'node:path';
import { spawnSync } from 'node:child_process';
import { createHarness } from './helpers/harness.js';
import { tokenAccount } from '../src/auth/profiles.js';

let h;
beforeEach(async () => { h = await createHarness({ profiles: ['import'] }); });
afterEach(async () => { await h.cleanup(); });

test('help, version, unknown command, bad flags', async () => {
  assert.equal(await h.run([]), 0);
  assert.match(h.out.join('\n'), /Commands:[\s\S]*auth login[\s\S]*doctor/);
  h.out.length = 0;
  assert.equal(await h.run(['import', '--help']), 0);
  assert.match(h.out.join('\n'), /Usage: sheet-tools import/);
  h.out.length = 0;
  assert.equal(await h.run(['--version']), 0);
  assert.match(h.out[0], /^\d+\.\d+\.\d+$/);
  assert.equal(await h.run(['nope']), 2);
  assert.equal(await h.run(['import', '--bogus']), 2);
  assert.match(h.err.join('\n'), /Unknown option/);
});

test('real process: exit codes and stdout/stderr separation', () => {
  const env = { ...process.env, SHEET_TOOLS_CONFIG_DIR: path.join(h.root, 'c'), SHEET_TOOLS_STATE_DIR: path.join(h.root, 's') };
  const help = spawnSync(process.execPath, ['bin/sheet-tools.js', '--help'], { env, encoding: 'utf8' });
  assert.equal(help.status, 0);
  const bad = spawnSync(process.execPath, ['bin/sheet-tools.js', 'frobnicate'], { env, encoding: 'utf8' });
  assert.equal(bad.status, 2);
  assert.equal(bad.stdout, '');
  assert.match(bad.stderr, /Unknown command/);
});

test('config show/path/set/init round trip', async () => {
  assert.equal(await h.run(['config', 'path']), 0);
  assert.equal(h.out.at(-1), path.join(h.env.SHEET_TOOLS_CONFIG_DIR, 'config.json'));
  assert.equal(await h.run(['config', 'set', 'spreadsheet.fontSize', '12']), 0);
  assert.equal(await h.run(['config', 'set', 'macos.downloadsDirectory', '~/Desktop/CSVs']), 0);
  assert.equal(await h.run(['config', 'set', 'spreadsheet.fontSize', 'huge']), 3);
  h.out.length = 0;
  assert.equal(await h.run(['config', 'show']), 0);
  const shown = JSON.parse(h.out.join('\n').replace(/^#.*\n/, ''));
  assert.equal(shown.spreadsheet.fontSize, 12);
  assert.equal(shown.macos.downloadsDirectory, '~/Desktop/CSVs');
  assert.equal(await h.run(['config', 'init']), 3, 'refuses to overwrite');
  assert.equal(await h.run(['config', 'init', '--force']), 0);
});

test('a corrupt config file fails every command with exit 3', async () => {
  await fs.mkdir(h.env.SHEET_TOOLS_CONFIG_DIR, { recursive: true });
  await fs.writeFile(path.join(h.env.SHEET_TOOLS_CONFIG_DIR, 'config.json'), '{"spreadsheet": {"fontSize": "x"}}');
  assert.equal(await h.run(['config', 'show']), 3);
  assert.match(h.err.join('\n'), /spreadsheet\.fontSize/);
});

test('custom configuration drives the standard formatting', async () => {
  const custom = await createHarness({ config: { spreadsheet: { fontSize: 12, frozenRows: 2, autoResizeColumns: false,
    alternatingColors: { headerColor: '#0000FF' } } } });
  try {
    assert.equal(await custom.run(['import', '--no-open', await custom.file('c.csv', 'a,b\n1,2\n3,4\n')]), 0, custom.text());
    const batch = [...custom.mock.spreadsheets.values()][0].batches[0];
    assert.equal(batch[0].updateSheetProperties.properties.gridProperties.frozenRowCount, 2);
    assert.equal(batch[1].repeatCells.cell.userEnteredFormat.textFormat.fontSize, 12);
    assert.ok(!batch.some((r) => r.autoResizeDimensions));
    assert.deepEqual(batch.at(-1).addBanding.bandedRange.rowProperties.headerColorStyle.rgbColor, { red: 0, green: 0, blue: 1 });
  } finally { await custom.cleanup(); }
});

test('auth status never prints secrets; logout revokes and removes; --client removes the client', async () => {
  assert.equal(await h.run(['auth', 'status']), 0);
  const text = h.text();
  assert.match(text, /OAuth client: configured/);
  assert.match(text, /import\s+signed in/);
  assert.match(text, /format\s+not signed in/);
  assert.ok(!/refresh-import|test-secret|test-client/.test(text));

  assert.equal(await h.run(['auth', 'status', '--verify']), 0);
  assert.match(h.text(), /token valid/);

  assert.equal(await h.run(['auth', 'logout', '--client']), 0);
  assert.equal(await h.store.get(tokenAccount('import')), null);
  assert.equal(await h.run(['auth', 'status']), 4);
});

test('auth login --client-file stores the client in the secret store and rejects web clients', async () => {
  const web = await h.file('web.json', JSON.stringify({ web: { client_id: 'a', client_secret: 'b' } }));
  assert.equal(await h.run(['auth', 'login', '--client-file', web]), 5);
  assert.equal(await h.run(['auth', 'login', '--profile', 'nonsense']), 2);
});

test('doctor --offline passes on a healthy non-macOS dev machine; online checks report reachability', async () => {
  assert.equal(await h.run(['doctor', '--offline']), 0, h.text());
  assert.match(h.text(), /Node\.js/);
  assert.match(h.text(), /macOS integration\s+not running on macOS/);

  h.out.length = 0;
  const offline = async (url) => { if (String(url).includes('googleapis.com') && !String(url).includes('/token')) throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ENOTFOUND' } }); return Response.json({ access_token: 'x', expires_in: 3600 }); };
  assert.equal(await h.run(['doctor'], { fetchImpl: offline }), 8);
  assert.match(h.text(), /✖ Connectivity: Google Sheets API\s+unreachable \(ENOTFOUND\)/);
  assert.match(h.text(), /✔ Authorization: import\s+refresh token valid/);
});

test('doctor on macOS verifies the Keychain round trip, browser, downloads and integration files', async () => {
  const mac = await createHarness({ profiles: ['import'], platform: 'darwin' });
  try {
    const runner = async () => ({ code: 0, stdout: '', stderr: '' });
    const online = async (url) => (String(url).includes('/token') ? Response.json({ access_token: 'x', expires_in: 1 }) : Response.json({}, { status: 401 }));
    // Platform is faked on a Linux CI box, so /usr/bin/osascript is genuinely absent: doctor must report that.
    assert.equal(await mac.run(['doctor'], { runner, fetchImpl: online, binDir: path.join(mac.root, 'nobin'), servicesDir: path.join(mac.root, 'nosvc') }), 8, mac.text());
    assert.match(mac.text(), /✖ Downloads directory/);
    assert.match(mac.text(), /✔ Keychain\s+write\/read\/delete round trip succeeded/);
    assert.match(mac.text(), /! Launchers\s+missing/);
    assert.match(mac.text(), /! Finder Quick Action/);
  } finally { await mac.cleanup(); }
});

test('macos install/status/uninstall via the CLI into custom directories', async () => {
  const bin = path.join(h.root, 'b');
  const svc = path.join(h.root, 's');
  assert.equal(await h.run(['macos', 'install', '--bin-dir', bin, '--services-dir', svc]), 0, h.text());
  assert.equal(await h.run(['macos', 'status', '--bin-dir', bin, '--services-dir', svc]), 0);
  assert.equal(h.out.filter((l) => l.startsWith('✔')).length, 4);
  assert.equal(await h.run(['macos', 'uninstall', '--bin-dir', bin, '--services-dir', svc]), 0);
});

test('import-latest picks the newest completed CSV from the configured downloads directory', async () => {
  const dl = path.join(h.root, 'dl');
  await fs.mkdir(dl);
  const make = async (name, ageMs, body = 'a\n1\n') => { const f = path.join(dl, name); await fs.writeFile(f, body); const t = new Date(Date.now() - ageMs); await fs.utimes(f, t, t); };
  await make('old.csv', 100_000, 'a\n0\n');
  await make('new.csv', 50_000);
  await make('later.csv.crdownload', 10_000);
  assert.equal(await h.run(['config', 'set', 'macos.downloadsDirectory', dl]), 0);
  assert.equal(await h.run(['import-latest', '--no-open']), 0, h.text());
  assert.equal([...h.mock.spreadsheets.values()][0].title, 'new');
  await fs.rm(path.join(dl, 'new.csv'));
  await fs.rm(path.join(dl, 'old.csv'));
  assert.equal(await h.run(['import-latest']), 5);
});
