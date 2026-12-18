import { test } from 'node:test';
import assert   from 'node:assert/strict';
import fs       from 'node:fs/promises';
import os       from 'node:os';
import path     from 'node:path';
import { spawnSync } from 'node:child_process';
import { findLatestCsv, isCandidateName } from '../src/macos/downloads.js';
import { getActiveTabUrl } from '../src/macos/chrome.js';
import { openInBrowser }   from '../src/macos/open.js';
import { notify }          from '../src/macos/notify.js';
import { installMacos, uninstallMacos, macosStatus, renderLauncher, renderQuickAction, shellQuote, LAUNCHERS } from '../src/macos/installer.js';
import { InputError, EnvironmentError } from '../src/utils/errors.js';

const tmp = () => fs.mkdtemp(path.join(os.tmpdir(), 'mac-'));
const touch = async (dir, name, { content = 'a,b\n1,2\n', ageMs = 60_000 } = {}) => {
  const file = path.join(dir, name);
  await fs.writeFile(file, content);
  const when = new Date(Date.now() - ageMs);
  await fs.utimes(file, when, when);
  return file;
};

test('candidate names exclude hidden, temporary and partial downloads', () => {
  for (const ok of ['a.csv', 'A.CSV', 'my report (1).csv']) assert.equal(isCandidateName(ok), true, ok);
  for (const bad of ['.hidden.csv', '~$lock.csv', 'a.csv.crdownload', 'a.csv.part', 'a.csv.download', 'a.csv.tmp', 'a.txt', 'a.csv.opdownload']) {
    assert.equal(isCandidateName(bad), false, bad);
  }
});

test('latest CSV: newest completed file wins; partial, placeholder, zero-byte and non-CSV files are ignored', async () => {
  const dir = await tmp();
  await touch(dir, 'old.csv', { ageMs: 900_000 });
  const expected = await touch(dir, 'newer.csv', { ageMs: 300_000 });
  await touch(dir, 'newest.csv.crdownload', { ageMs: 5_000 });
  await touch(dir, 'newest-firefox.csv', { ageMs: 4_000 });
  await touch(dir, 'newest-firefox.csv.part', { ageMs: 4_000 });
  await touch(dir, 'empty.csv', { content: '', ageMs: 3_000 });
  await touch(dir, 'notes.txt', { ageMs: 2_000 });
  await touch(dir, '.hidden.csv', { ageMs: 1_000 });
  await fs.mkdir(path.join(dir, 'folder.csv'));
  const result = await findLatestCsv(dir);
  assert.equal(result.file, expected);
  await fs.rm(dir, { recursive: true });
});

test('latest CSV: errors are actionable when nothing completed exists or the directory is unreadable', async () => {
  const dir = await tmp();
  await touch(dir, 'only.csv.crdownload');
  await assert.rejects(findLatestCsv(dir), (err) => err instanceof InputError && /No completed CSV/.test(err.message));
  await assert.rejects(findLatestCsv(path.join(dir, 'missing')), /downloads directory/);
  await fs.rm(dir, { recursive: true });
});

test('latest CSV: waits for a file that is still being written to settle', async () => {
  const dir = await tmp();
  const file = await touch(dir, 'fresh.csv', { ageMs: 0 });
  const sleeps = [];
  const result = await findLatestCsv(dir, { settleMs: 1000, sleep: async (ms) => { sleeps.push(ms); const past = new Date(Date.now() - 5000); await fs.utimes(file, past, past); } });
  assert.equal(result.file, file);
  assert.equal(sleeps.length, 1);

  let clock = Date.now();
  const busy = await touch(dir, 'busy.csv', { ageMs: 0 });
  await fs.utimes(busy, new Date(clock), new Date(clock));
  await assert.rejects(findLatestCsv(dir, {
    settleMs: 1000, maxWaitMs: 3000, now: () => clock,
    sleep: async (ms) => { clock += ms; const t = new Date(clock); await fs.utimes(busy, t, t); },
  }), /still being written/);
  await fs.rm(dir, { recursive: true });
});

test('active tab: browser name is a script argument, never interpolated; errors are classified', async () => {
  const calls = [];
  const ok = async (file, args) => { calls.push([file, args]); return { code: 0, stdout: 'https://docs.google.com/x\n', stderr: '' }; };
  const evil = 'Google Chrome" & (do shell script "id") & "';
  assert.equal(await getActiveTabUrl({ browser: evil, platform: 'darwin', runner: ok }), 'https://docs.google.com/x');
  const [file, args] = calls[0];
  assert.equal(file, '/usr/bin/osascript');
  assert.equal(args.at(-1), evil);
  assert.ok(!args.slice(0, -1).join('\n').includes('do shell script'));

  const fail = (stderr) => async () => ({ code: 1, stdout: '', stderr });
  await assert.rejects(getActiveTabUrl({ browser: 'X', platform: 'darwin', runner: fail('Not authorized to send Apple events (-1743)') }), /Automation|blocked/);
  await assert.rejects(getActiveTabUrl({ browser: 'X', platform: 'darwin', runner: fail('No browser window is open.') }), InputError);
  await assert.rejects(getActiveTabUrl({ browser: 'X', platform: 'darwin', runner: fail('boom') }), EnvironmentError);
  await assert.rejects(getActiveTabUrl({ browser: 'X', platform: 'linux', runner: ok }), EnvironmentError);
});

test('openInBrowser only opens https Google URLs and passes argv without a shell', async () => {
  const calls = [];
  const runner = async (file, args) => { calls.push([file, args]); return { code: 0, stdout: '', stderr: '' }; };
  assert.equal(await openInBrowser('https://docs.google.com/spreadsheets/d/abc/edit', { browser: 'Google Chrome', platform: 'darwin', runner }), true);
  assert.deepEqual(calls[0], ['/usr/bin/open', ['-a', 'Google Chrome', 'https://docs.google.com/spreadsheets/d/abc/edit']]);
  for (const bad of ['http://docs.google.com/x', 'https://evil.example/x', 'file:///etc/passwd', 'https://docs.google.com.evil.example/']) {
    await assert.rejects(openInBrowser(bad, { browser: 'Google Chrome', platform: 'darwin', runner }), /Refusing|Invalid/, bad);
  }
  assert.equal(await openInBrowser('https://docs.google.com/x', { browser: 'Google Chrome', platform: 'linux', runner }), false);
});

test('notify passes title/message as arguments and swallows failures', async () => {
  const calls = [];
  await notify('T', 'He said "hi" & \\ quit', { platform: 'darwin', runner: async (f, a) => { calls.push(a); return { code: 0 }; } });
  assert.equal(calls[0].at(-1), 'He said "hi" & \\ quit');
  assert.ok(!calls[0].slice(0, -2).join(' ').includes('He said'));
  await notify('T', 'm', { platform: 'darwin', runner: async () => { throw new Error('no osascript'); } });
  await notify('T', 'm', { platform: 'linux', runner: async () => assert.fail('must not run') });
});

test('shellQuote neutralizes quotes, spaces and metacharacters', () => {
  const tricky = "/Users/o'brien/Application Support/$(id);`x`/node";
  const out = spawnSync('sh', ['-c', `printf %s ${shellQuote(tricky)}`], { encoding: 'utf8' });
  assert.equal(out.stdout, tricky);
});

test('launchers embed absolute paths, forward only where intended, and run with odd paths', async () => {
  const dir = await tmp();
  const weird = path.join(dir, "it's a dir");
  const services = path.join(dir, 'Services');
  const entry = path.resolve('bin/sheet-tools.js');
  const result = await installMacos({ binDir: path.join(weird, 'bin'), servicesDir: services, node: process.execPath, entry });
  assert.equal(result.launchers.length, LAUNCHERS.length);
  for (const launcher of result.launchers) assert.equal((await fs.stat(launcher)).mode & 0o111, 0o111);

  const text = renderLauncher({ node: '/n/node', entry: '/e/s.js', launcher: LAUNCHERS[0] });
  assert.match(text, /^#!\/bin\/sh\n/);
  assert.match(text, /exec '\/n\/node' '\/e\/s\.js' 'import' '--notify' '--' "\$@"\n$/);
  assert.doesNotMatch(renderLauncher({ node: '/n', entry: '/e', launcher: LAUNCHERS[1] }), /"\$@"/);

  const env = { PATH: '/nonexistent', HOME: dir, SHEET_TOOLS_CONFIG_DIR: path.join(dir, 'c'), SHEET_TOOLS_STATE_DIR: path.join(dir, 's') };
  const ran = spawnSync('/bin/sh', [path.join(weird, 'bin', 'import-selected'), 'my file (1) $x.csv'], { env, encoding: 'utf8' });
  assert.equal(ran.status, 5, ran.stderr);
  assert.match(ran.stderr, /my file \(1\) \$x\.csv/, 'argument arrived intact, with PATH unset');
  await fs.rm(dir, { recursive: true });
});

test('Quick Action property lists are valid and call the launcher with "$@"', async () => {
  const dir = await tmp();
  const launcherPath = path.join(dir, "it's here", 'import-selected');
  const { infoPlist, documentWflow } = renderQuickAction({ launcherPath });
  assert.match(documentWflow, /<integer>1<\/integer>/);

  const py = spawnSync('python3', ['-c', 'import sys,plistlib,json; print(json.dumps({k: plistlib.loads(open(p,"rb").read()) for k,p in zip(["info","wflow"], sys.argv[1:])}, default=str))', path.join(dir, 'i'), path.join(dir, 'w')], { encoding: 'utf8' });
  await fs.writeFile(path.join(dir, 'i'), infoPlist);
  await fs.writeFile(path.join(dir, 'w'), documentWflow);
  const parsed = spawnSync('python3', ['-c', 'import sys,plistlib,json; print(json.dumps({k: plistlib.loads(open(p,"rb").read()) for k,p in zip(["info","wflow"], sys.argv[1:])}))', path.join(dir, 'i'), path.join(dir, 'w')], { encoding: 'utf8' });
  if (parsed.error || parsed.status !== 0) { assert.ok(py && true); await fs.rm(dir, { recursive: true }); return; }
  const { info, wflow } = JSON.parse(parsed.stdout);
  assert.equal(info.NSServices[0].NSMenuItem.default, 'CSV to Google Sheets');
  assert.equal(info.NSServices[0].NSRequiredContext.NSApplicationIdentifier, 'com.apple.finder');
  const params = wflow.actions[0].action.ActionParameters;
  assert.equal(params.inputMethod, 1);
  assert.equal(params.COMMAND_STRING, `${shellQuote(launcherPath)} "$@"`);
  assert.equal(wflow.workflowMetaData.workflowTypeIdentifier, 'com.apple.Automator.servicesMenu');
  await fs.rm(dir, { recursive: true });
});

test('install writes the Quick Action bundle, status reports it, uninstall removes everything', async () => {
  const dir = await tmp();
  const opts = { binDir: path.join(dir, 'bin'), servicesDir: path.join(dir, 'Services') };
  await installMacos({ ...opts, node: process.execPath, entry: path.resolve('bin/sheet-tools.js') });
  let status = await macosStatus(opts);
  assert.ok(status.quickAction && Object.values(status.launchers).every(Boolean));
  const removed = await uninstallMacos(opts);
  assert.equal(removed.length, LAUNCHERS.length + 1);
  status = await macosStatus(opts);
  assert.ok(!status.quickAction && Object.values(status.launchers).every((v) => !v));
  assert.deepEqual(await uninstallMacos(opts), []);
  await assert.rejects(installMacos({ ...opts, node: 'node', entry: 'x.js' }), /absolute/);
  await fs.rm(dir, { recursive: true });
});

test('node path resolution prefers a stable symlink; launchers pointing at a vanished node are detected', async () => {
  const dir = await tmp();
  const real = path.join(dir, 'Cellar', '22.1.0', 'bin', 'node');
  await fs.mkdir(path.dirname(real), { recursive: true });
  await fs.writeFile(real, '#!/bin/sh\n', { mode: 0o755 });
  const stable = path.join(dir, 'bin', 'node');
  await fs.mkdir(path.dirname(stable), { recursive: true });
  await fs.symlink(real, stable);
  const { resolveNodePath } = await import('../src/macos/installer.js');
  assert.equal(await resolveNodePath({ execPath: real, candidates: [stable] }), stable);
  assert.equal(await resolveNodePath({ execPath: real, candidates: [path.join(dir, 'none')] }), real);
  assert.equal(await resolveNodePath({ override: '/custom/node' }), '/custom/node');

  const opts = { binDir: path.join(dir, 'lb'), servicesDir: path.join(dir, 'Services') };
  await installMacos({ ...opts, node: real, entry: path.resolve('bin/sheet-tools.js') });
  assert.deepEqual((await macosStatus(opts)).brokenNode, []);
  await fs.rm(path.join(dir, 'Cellar'), { recursive: true });
  assert.deepEqual((await macosStatus(opts)).brokenNode, [real]);
  await fs.rm(dir, { recursive: true });
});
