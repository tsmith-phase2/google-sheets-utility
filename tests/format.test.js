import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { createHarness } from './helpers/harness.js';

let h;
beforeEach(async () => { h = await createHarness({ profiles: ['import', 'format'], platform: 'darwin' }); });
afterEach(async () => { await h.cleanup(); });

const data  = (rows, cols) => Array.from({ length: rows }, (_, r) => Array.from({ length: cols }, (_, c) => `r${r}c${c}`));
const url   = (id, gid = 0) => `https://docs.google.com/spreadsheets/d/${id}/edit#gid=${gid}`;
const kinds = (batch) => batch.map((r) => Object.keys(r)[0]);

const seed = (extra = {}) => h.mock.seedSpreadsheet({
  sheets: [
    { sheetId: 0, title: 'Data', rows: 1000, columns: 26, values: data(20, 4), ...extra },
    { sheetId: 55, title: 'Other', rows: 100, columns: 10, values: [['keep']] },
  ],
});

test('formats the tab named by gid: ordered batch, values untouched, other tab untouched', async () => {
  const id = seed();
  const original = structuredClone(h.mock.spreadsheets.get(id).sheets.map((s) => s.values));
  assert.equal(await h.run(['format', url(id, 0)]), 0, h.text());

  const ss    = h.mock.spreadsheets.get(id);
  const batch = ss.batches[0];
  assert.deepEqual(kinds(batch), ['updateSheetProperties', 'repeatCells', 'updateSheetProperties', 'autoResizeDimensions', 'addBanding']);
  assert.deepEqual(ss.sheets[0].properties.gridProperties, { rowCount: 20, columnCount: 4, frozenRowCount: 1 });
  assert.deepEqual(ss.sheets[1].properties.gridProperties, { rowCount: 100, columnCount: 10 }, 'other tab not modified');
  assert.deepEqual(ss.sheets.map((s) => s.values), original, 'cell values unchanged');
  assert.ok(JSON.stringify(batch).indexOf('"sheetId":55') === -1, 'no request references the other tab');
  assert.equal(h.mock.callsTo(/PUT|values\.update/).length, 0);
  assert.equal(batch.at(-1).addBanding.bandedRange.range.endRowIndex, 20);
});

test('selects another tab by gid, and the first tab when no gid is present', async () => {
  const id = seed();
  assert.equal(await h.run(['format', url(id, 55)]), 0, h.text());
  assert.equal(h.mock.spreadsheets.get(id).sheets[1].properties.gridProperties.rowCount, 1);
  assert.equal(await h.run(['format', `https://docs.google.com/spreadsheets/d/${id}/edit`]), 0, h.text());
});

test('replaces existing banding instead of failing on overlap', async () => {
  const id = seed({ bandedRanges: [{ bandedRangeId: 321, range: { sheetId: 0 } }] });
  assert.equal(await h.run(['format', url(id)]), 0, h.text());
  const batch = h.mock.spreadsheets.get(id).batches[0];
  assert.ok(kinds(batch).indexOf('deleteBanding') < kinds(batch).indexOf('addBanding'));
  assert.equal(batch.find((r) => r.deleteBanding).deleteBanding.bandedRangeId, 321);
});

test('unsafe crop (protected range): skipped without confirmation, applied with --yes, exit 7 for format-active', async () => {
  const protectedRanges = [{ range: { sheetId: 0, startRowIndex: 0, endRowIndex: 500, startColumnIndex: 0, endColumnIndex: 4 } }];
  const id = seed({ protectedRanges });
  assert.equal(await h.run(['format', url(id)]), 0);
  assert.match(h.text(), /Cropping skipped.*protected range/s);
  let ss = h.mock.spreadsheets.get(id);
  assert.deepEqual(kinds(ss.batches[0]), ['updateSheetProperties', 'repeatCells', 'autoResizeDimensions', 'addBanding']);
  assert.equal(ss.sheets[0].properties.gridProperties.rowCount, 1000, 'grid preserved');

  assert.equal(await h.run(['format', '--yes', url(id)], { }), 0);
  ss = h.mock.spreadsheets.get(id);
  assert.equal(ss.sheets[0].properties.gridProperties.rowCount, 20);
});

test('unsafe crop prompts when interactive; declining skips it', async () => {
  const id = seed({ protectedRanges: [{ range: { sheetId: 0, endRowIndex: 500, endColumnIndex: 4 } }] });
  const asked = [];
  const decline = { interactive: true, confirm: async (q) => { asked.push(q); return false; } };
  assert.equal(await h.run(['format', url(id)], decline), 0);
  assert.equal(asked.length, 1);
  assert.equal(h.mock.spreadsheets.get(id).sheets[0].properties.gridProperties.rowCount, 1000);
  const accept = { interactive: true, confirm: async () => true };
  assert.equal(await h.run(['format', url(id)], accept), 0);
  assert.equal(h.mock.spreadsheets.get(id).sheets[0].properties.gridProperties.rowCount, 20);
});

test('formulas elsewhere that reference the cropped area prevent automatic crop', async () => {
  const id = h.mock.seedSpreadsheet({ sheets: [
    { sheetId: 0, title: 'Data', rows: 1000, columns: 26, values: data(20, 4) },
    { sheetId: 1, title: 'Summary', rows: 10, columns: 5, values: [['=SUM(Data!A1:A900)']] },
  ] });
  assert.equal(await h.run(['format', url(id)]), 0);
  assert.equal(h.mock.spreadsheets.get(id).sheets[0].properties.gridProperties.rowCount, 1000);
  assert.match(h.text(), /formula in Summary/);
});

test('--crop skip and cropToData=false never crop', async () => {
  const id = seed();
  assert.equal(await h.run(['format', '--crop', 'skip', url(id)]), 0);
  assert.equal(h.mock.spreadsheets.get(id).sheets[0].properties.gridProperties.rowCount, 1000);
  assert.equal(await h.run(['format', '--crop', 'bogus', url(id)]), 2);
});

test('empty tab: only freeze and font are applied', async () => {
  const id = h.mock.seedSpreadsheet({ sheets: [{ sheetId: 0, title: 'Empty', rows: 100, columns: 10, values: [] }] });
  assert.equal(await h.run(['format', url(id)]), 0, h.text());
  assert.deepEqual(kinds(h.mock.spreadsheets.get(id).batches[0]), ['updateSheetProperties', 'repeatCells']);
  assert.match(h.text(), /empty tab/);
});

test('validates the URL before any API call, and unknown tabs are reported', async () => {
  for (const bad of ['https://example.com/x', 'not-a-url', 'https://docs.google.com/document/d/abcdefghijklmnopqrstu/edit']) {
    assert.equal(await h.run(['format', bad]), 5, bad);
  }
  assert.equal(h.mock.calls.length, 0);
  const id = seed();
  assert.equal(await h.run(['format', url(id, 9999)]), 5);
  assert.match(h.text(), /no tab with gid=9999/);
  assert.equal(await h.run(['format']), 2);
});

test('least privilege: tries the import authorization first, falls back to format when Google hides the file', async () => {
  const id = seed();
  h.mock.deny = (auth, path) => auth === 'Bearer at-refresh-import' && path.includes(id);
  assert.equal(await h.run(['format', url(id)]), 0, h.text());
  const auths = h.mock.calls.map((c) => c.auth);
  assert.equal(auths[0], 'Bearer at-refresh-import');
  assert.ok(auths.includes('Bearer at-refresh-format'));
});

test('only the import profile signed in and file not visible: actionable hint to authorize format', async () => {
  const only = await createHarness({ profiles: ['import'] });
  try {
    const id = only.mock.seedSpreadsheet({ sheets: [{ sheetId: 0, title: 'Data', rows: 10, columns: 3, values: data(3, 3) }] });
    only.mock.deny = () => true;
    assert.equal(await only.run(['format', url(id)]), 6);
    assert.match(only.text(), /auth login --profile format/);
  } finally { await only.cleanup(); }
  const none = await createHarness({ profiles: [] });
  try {
    assert.equal(await none.run(['format', url('a'.repeat(30))]), 4);
  } finally { await none.cleanup(); }
});

test('format-active reads the Chrome tab via AppleScript, validates it, and flags skipped cropping with exit 7', async () => {
  const id = seed({ protectedRanges: [{ range: { sheetId: 0, endRowIndex: 500, endColumnIndex: 4 } }] });
  const runner = async (file, args) => {
    h.opened.push([file, ...args]);
    return { code: 0, stdout: `${url(id)}\n`, stderr: '' };
  };
  assert.equal(await h.run(['format-active', '--notify'], { runner }), 7);
  const script = h.opened.find((c) => c[0] === '/usr/bin/osascript' && c.includes('Google Chrome'));
  assert.ok(script, 'osascript invoked with the browser name as an argument');
  assert.ok(!script.slice(0, -1).some((line) => line.includes('Google Chrome') && line.includes('tell application "Google Chrome"')));

  const evil = async () => ({ code: 0, stdout: 'https://evil.example/spreadsheets/d/aaaaaaaaaaaaaaaaaaaa/edit\n', stderr: '' });
  assert.equal(await h.run(['format-active'], { runner: evil }), 5);

  const denied = async () => ({ code: 1, stdout: '', stderr: 'execution error: Not authorized to send Apple events to Google Chrome. (-1743)' });
  assert.equal(await h.run(['format-active'], { runner: denied }), 8);
  assert.match(h.text(), /Automation/);

  const clean = seed();
  const good = async () => ({ code: 0, stdout: `${url(clean)}\n`, stderr: '' });
  assert.equal(await h.run(['format-active'], { runner: good }), 0, h.text());
});
