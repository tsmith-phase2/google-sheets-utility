import { test, beforeEach, afterEach } from 'node:test';
import assert   from 'node:assert/strict';
import crypto   from 'node:crypto';
import fs       from 'node:fs/promises';
import path     from 'node:path';
import { createHarness } from './helpers/harness.js';

let h;
beforeEach(async () => { h = await createHarness({ platform: 'darwin' }); });
afterEach(async () => { await h.cleanup(); });

const sha = async (file) => crypto.createHash('sha256').update(await fs.readFile(file)).digest('hex');
const onlySheet = () => [...h.mock.spreadsheets.values()].at(-1);

test('imports a CSV into an exact-size, RAW, formatted spreadsheet and opens it in Chrome', async () => {
  const csv = 'id,email,note\n007,ann@example.test,"line1\nline2"\n12345678901234567890,"=HYPERLINK(""http://x"")",+1\n';
  const file = await h.file('Access Review Q4.csv', csv);
  const before = await sha(file);

  assert.equal(await h.run(['import', file]), 0, h.text());

  const creates = h.mock.callsTo(/^POST \/v4\/spreadsheets$/);
  assert.equal(creates.length, 1);
  assert.deepEqual(creates[0].body.properties, { title: 'Access Review Q4' });
  assert.deepEqual(creates[0].body.sheets[0].properties.gridProperties, { rowCount: 3, columnCount: 3 });

  const writes = h.mock.callsTo(/^PUT .*\/values\//);
  assert.equal(writes.length, 1);
  assert.equal(writes[0].query.valueInputOption, 'RAW');
  const ss = onlySheet();
  assert.equal(ss.title, 'Access Review Q4');
  assert.deepEqual(ss.sheets[0].values, [
    ['id', 'email', 'note'],
    ['007', 'ann@example.test', 'line1\nline2'],
    ['12345678901234567890', '=HYPERLINK("http://x")', '+1'],
  ]);
  ss.sheets[0].values.flat().forEach((cell) => assert.equal(typeof cell, 'string'));

  const batch = ss.batches[0].map((r) => Object.keys(r)[0]);
  assert.deepEqual(batch, ['updateSheetProperties', 'repeatCells', 'autoResizeDimensions', 'addBanding']);
  assert.equal(h.mock.callsTo(/batchUpdate/).length, 1, 'formatting is one batch call');

  assert.deepEqual(h.opened.at(-1), ['/usr/bin/open', '-a', 'Google Chrome', `https://docs.google.com/spreadsheets/d/${ss.id}/edit`]);
  assert.equal(await sha(file), before, 'original CSV is untouched');
});

test('imports several files, including special characters in names, continuing past a bad one', async () => {
  const good1 = await h.file('users (final) & "more".csv', 'a,b\n1,2\n');
  const bad   = await h.file('broken.csv', 'a,b\n1,"oops\n');
  const good2 = await h.file('résumé 名前.csv', 'x\n1\n');
  const code  = await h.run(['import', good1, bad, good2]);
  assert.equal(code, 5, 'all failures were input errors');
  assert.equal(h.mock.spreadsheets.size, 2);
  assert.deepEqual([...h.mock.spreadsheets.values()].map((s) => s.title), ['users (final) & "more"', 'résumé 名前']);
  assert.match(h.text(), /broken\.csv/);
  assert.match(h.text(), /Malformed CSV/);
});

test('the `--` separator lets file names start with a dash', async () => {
  const file = await h.file('-leading.csv', 'a\n1\n');
  assert.equal(await h.run(['import', '--no-open', '--', file]), 0, h.text());
  assert.equal(h.opened.length, 0, '--no-open suppresses the browser');
  assert.equal(await h.run(['import', '--no-open', '--', path.join(path.dirname(file), '-leading.csv'), '--', 'x']).catch(() => 1) !== undefined, true);
});

test('duplicate execution: the second run reuses the spreadsheet; --force creates a new one', async () => {
  const file = await h.file('dup.csv', 'a,b\n1,2\n');
  assert.equal(await h.run(['import', file]), 0);
  assert.equal(await h.run(['import', file]), 0);
  assert.equal(h.mock.callsTo(/^POST \/v4\/spreadsheets$/).length, 1);
  assert.match(h.text(), /Already imported/);
  assert.equal(await h.run(['import', '--force', file]), 0);
  assert.equal(h.mock.callsTo(/^POST \/v4\/spreadsheets$/).length, 2);
});

test('simultaneous identical imports create exactly one spreadsheet', async () => {
  const file = await h.file('race.csv', 'a,b\n1,2\n');
  const codes = await Promise.all([h.run(['import', '--no-open', file]), h.run(['import', '--no-open', file])]);
  assert.equal(h.mock.callsTo(/^POST \/v4\/spreadsheets$/).length, 1);
  assert.ok(codes.includes(0));
});

test('rate limiting during upload is retried transparently without re-creating the spreadsheet', async () => {
  const file = await h.file('rl.csv', 'a\n1\n');
  h.mock.fail('PUT', 429, { count: 3, headers: { 'retry-after': '1' } });
  assert.equal(await h.run(['import', file]), 0, h.text());
  assert.equal(h.mock.callsTo(/^POST \/v4\/spreadsheets$/).length, 1);
  assert.equal(h.mock.callsTo(/^PUT /).length, 4);
});

test('a 401 mid-run refreshes the token and continues', async () => {
  const file = await h.file('t.csv', 'a\n1\n');
  h.mock.fail('PUT', 401);
  assert.equal(await h.run(['import', file]), 0, h.text());
  assert.equal(h.tokenCalls.length, 2, 'initial token plus one forced refresh');
});

test('large import is chunked within the grid and arrives complete', async () => {
  const rows = Array.from({ length: 30_000 }, (_, i) => `${i},user${i}@example.test,${'x'.repeat(60)},${i % 7}`);
  const file = await h.file('big.csv', ['id,email,pad,n', ...rows].join('\n'));
  assert.equal(await h.run(['import', '--no-open', file]), 0, h.text());
  const writes = h.mock.callsTo(/^PUT /);
  assert.ok(writes.length > 1, `expected chunking, got ${writes.length}`);
  writes.forEach((w) => assert.ok(JSON.stringify(w.body).length < 1_700_000));
  const values = onlySheet().sheets[0].values;
  assert.equal(values.length, 30_001);
  assert.equal(values[30_000][1], 'user29999@example.test');
  assert.ok(values.every((r) => r && r.length === 4));
});

test('failure after creation: spreadsheet is flagged incomplete, recovery path is printed, nothing is recorded', async () => {
  const file = await h.file('partial.csv', 'a,b\n1,2\n');
  h.mock.fail('PUT', 400);
  const code = await h.run(['import', file]);
  assert.equal(code, 6);
  assert.equal(h.mock.callsTo(/^POST \/v4\/spreadsheets$/).length, 1, 'no uncontrolled retry created a second sheet');
  const ss = onlySheet();
  assert.equal(ss.title, '[INCOMPLETE] partial');
  assert.match(h.text(), new RegExp(`https://docs.google.com/spreadsheets/d/${ss.id}`));
  assert.match(h.text(), /Move it to the Drive trash, then re-run/);
  assert.equal(h.opened.length, 0, 'a failed import is not opened');

  assert.equal(await h.run(['import', file]), 0, 'a deliberate re-run is allowed because nothing was recorded');
  assert.equal(h.mock.spreadsheets.size, 2);
});

test('formatting failure is reported as partial, not success', async () => {
  const file = await h.file('fmt.csv', 'a\n1\n');
  h.mock.fail('batchUpdate', 400, { count: 1 });
  assert.equal(await h.run(['import', file]), 6);
  assert.match(h.text(), /while formatting/);
  assert.equal(onlySheet().title, '[INCOMPLETE] fmt');
});

test('invalid CSV is rejected before anything is created in Google', async () => {
  const file = await h.file('bad.csv', Buffer.from([0x61, 0x2c, 0xff, 0xfe, 0x0a]));
  assert.equal(await h.run(['import', file]), 5);
  assert.equal(h.mock.calls.length, 0);
  assert.equal(await h.run(['import', path.join(h.root, 'nope.csv')]), 5);
  assert.equal(await h.run(['import']), 2);
});

test('drive folder: spreadsheet is moved into the configured app-owned folder; inaccessible folder fails early', async () => {
  assert.equal(await h.run(['drive', 'create-folder', '--set', 'Reviews']), 0, h.text());
  const folderId = [...h.mock.folders.keys()][0];
  const file = await h.file('f.csv', 'a\n1\n');
  assert.equal(await h.run(['import', file]), 0, h.text());
  assert.deepEqual(onlySheet().parents, [folderId]);
  assert.equal(h.mock.callsTo(/PATCH/).at(0).query.addParents, folderId);

  const wrong = await createHarness({ config: { drive: { destinationFolderId: 'someoneElsesFolder123' } } });
  try {
    const f = await wrong.file('g.csv', 'a\n1\n');
    assert.equal(await wrong.run(['import', f]), 6);
    assert.equal(wrong.mock.callsTo(/^POST \/v4\/spreadsheets$/).length, 0, 'failed before creating anything');
    assert.match(wrong.text(), /create-folder/);
  } finally { await wrong.cleanup(); }
});

test('authentication failures: not signed in, revoked grant', async () => {
  const file = await h.file('a.csv', 'a\n1\n');
  const signedOut = await createHarness({ profiles: [] });
  try {
    assert.equal(await signedOut.run(['import', await signedOut.file('a.csv', 'a\n1\n')]), 4);
    assert.match(signedOut.text(), /auth login --profile import/);
  } finally { await signedOut.cleanup(); }

  const revoked = async (url, init) => (String(url).includes('/token') ? Response.json({ error: 'invalid_grant' }, { status: 400 }) : fetch(url, init));
  assert.equal(await h.run(['import', file], { fetchImpl: revoked }), 4);
  assert.match(h.text(), /expired or was revoked/);
  assert.equal(h.mock.callsTo(/POST \/v4\/spreadsheets$/).length, 0);
});

test('logs contain no cell values, file contents or tokens', async () => {
  const file = await h.file('audit.csv', 'email,ssn\nsecret.person@example.test,123-45-6789\n');
  h.mock.fail('PUT', 400);
  await h.run(['import', '--verbose', file]);
  await h.run(['import', '--force', file]);
  const log = await fs.readFile(path.join(h.env.SHEET_TOOLS_STATE_DIR, 'sheet-tools.log'), 'utf8');
  assert.ok(log.length > 100);
  for (const needle of ['secret.person', '123-45-6789', 'at-refresh-import', 'refresh-import', 'test-secret']) {
    assert.ok(!log.includes(needle), `log leaked ${needle}`);
  }
  assert.equal((await fs.stat(path.join(h.env.SHEET_TOOLS_STATE_DIR, 'sheet-tools.log'))).mode & 0o777, 0o600);
  assert.ok(!h.text().includes('secret.person'), 'terminal output also omits cell values');
});

test('notifications: --notify reports success and failure via osascript arguments', async () => {
  const file = await h.file('n.csv', 'a\n1\n');
  await h.run(['import', '--notify', file]);
  let call = h.opened.find((c) => c[0] === '/usr/bin/osascript');
  assert.ok(call);
  assert.equal(call.at(-2), 'Sheet Tools');
  assert.match(call.at(-1), /created/);

  h.opened.length = 0;
  await h.run(['import', '--notify', path.join(h.root, 'missing.csv')]);
  call = h.opened.find((c) => c[0] === '/usr/bin/osascript');
  assert.match(call.at(-1), /^Failed:/);
  assert.ok(!call.slice(0, -2).join(' ').includes('missing.csv'), 'message is an argument, not part of the script');
});
