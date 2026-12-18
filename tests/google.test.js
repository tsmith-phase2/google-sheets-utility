import { test } from 'node:test';
import assert   from 'node:assert/strict';
import { GoogleApiClient, toApiError } from '../src/google/http.js';
import { buildFormatRequests } from '../src/google/format.js';
import { analyzeCropSafety, overlapsRemoved, referencedExtents } from '../src/google/crop-safety.js';
import { dataBounds } from '../src/google/sheets.js';
import { hexToRgb, columnToLetters, lettersToColumn, quoteSheetName } from '../src/google/a1.js';
import { DEFAULT_CONFIG } from '../src/config/defaults.js';
import { nullLogger }     from '../src/utils/logger.js';
import { ApiError, AuthError } from '../src/utils/errors.js';

const jsonResponse = (status, body, headers = {}) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });

const makeClient = (responses, overrides = {}) => {
  const calls = [];
  const waits = [];
  let token = 'tok-1';
  const client = new GoogleApiClient({
    getToken: async (opts) => { if (opts?.forceRefresh) token = 'tok-2'; return token; },
    log: nullLogger(),
    fetchImpl: async (url, init) => {
      calls.push({ url: String(url), init });
      const next = responses.shift();
      if (next instanceof Error) throw next;
      return next;
    },
    sleep: async (ms) => { waits.push(ms); }, random: () => 0,
    ...overrides,
  });
  return { client, calls, waits };
};

const req = { op: 'test', service: 'sheets', path: '/v4/x' };

test('retries 429 with Retry-After, then succeeds (API rate limiting)', async () => {
  const { client, calls, waits } = makeClient([
    jsonResponse(429, { error: { status: 'RESOURCE_EXHAUSTED' } }, { 'retry-after': '7' }),
    jsonResponse(429, { error: { status: 'RESOURCE_EXHAUSTED' } }),
    jsonResponse(200, { ok: true }),
  ]);
  assert.deepEqual(await client.request(req), { ok: true });
  assert.equal(calls.length, 3);
  assert.deepEqual(waits, [7000, 2000]);
});

test('creates are retried on 429 (rejected before processing) but never on 5xx or network errors', async () => {
  const rateLimited = makeClient([jsonResponse(429, {}), jsonResponse(200, { id: 1 })]);
  assert.deepEqual(await rateLimited.client.request({ ...req, method: 'POST', idempotent: false }), { id: 1 });

  const serverError = makeClient([jsonResponse(503, { error: { message: 'backend' } }), jsonResponse(200, {})]);
  await assert.rejects(serverError.client.request({ ...req, method: 'POST', idempotent: false }), ApiError);
  assert.equal(serverError.calls.length, 1, 'no duplicate creation attempt');

  const network = makeClient([new TypeError('fetch failed'), jsonResponse(200, {})]);
  await assert.rejects(network.client.request({ ...req, method: 'POST', idempotent: false }), /Could not reach Google/);
  assert.equal(network.calls.length, 1);
});

test('idempotent requests retry 5xx and network errors with exponential backoff, then give up', async () => {
  const { client, waits } = makeClient([new TypeError('x'), jsonResponse(500, {}), jsonResponse(502, {}), jsonResponse(200, { a: 1 })]);
  assert.deepEqual(await client.request(req), { a: 1 });
  assert.deepEqual(waits, [1000, 2000, 4000]);
  const failing = makeClient(Array.from({ length: 10 }, () => jsonResponse(503, {})), { maxRetries: 2 });
  await assert.rejects(failing.client.request(req), (err) => err instanceof ApiError && err.retryable);
  assert.equal(failing.calls.length, 3);
});

test('403 rateLimitExceeded is treated as rate limiting', async () => {
  const { client, calls } = makeClient([jsonResponse(403, { error: { errors: [{ reason: 'rateLimitExceeded' }] } }), jsonResponse(200, {})]);
  await client.request(req);
  assert.equal(calls.length, 2);
});

test('401 refreshes the token once and replays; persistent 401 becomes AuthError', async () => {
  const ok = makeClient([jsonResponse(401, {}), jsonResponse(200, { fine: true })]);
  assert.deepEqual(await ok.client.request(req), { fine: true });
  assert.equal(ok.calls[0].init.headers.authorization, 'Bearer tok-1');
  assert.equal(ok.calls[1].init.headers.authorization, 'Bearer tok-2');

  const bad = makeClient([jsonResponse(401, {}), jsonResponse(401, {})]);
  await assert.rejects(bad.client.request(req), AuthError);
});

test('error mapping gives actionable hints and never leaks tokens from messages', () => {
  const flags = { rateLimited: false, transient: false };
  assert.match(toApiError(404, { message: '' }, flags).hint, /format/);
  assert.match(toApiError(403, { message: 'Request had insufficient authentication scopes.', reason: 'insufficientPermissions' }, flags).hint, /--profile format/);
  assert.match(toApiError(403, { message: 'Google Sheets API has not been used in project 1 before or it is disabled.' }, flags).hint, /Enable/);
  assert.match(toApiError(400, { message: 'Invalid value' }, flags).message, /HTTP 400/);
});

test('api errors scrub token-like text from Google messages', async () => {
  const { client } = makeClient([jsonResponse(400, { error: { message: 'bad Bearer ya29.LEAKED-TOKEN here', status: 'INVALID_ARGUMENT' } })]);
  await assert.rejects(client.request(req), (err) => !/LEAKED/.test(err.message));
});

test('format requests follow the mandated order for an existing, croppable sheet', () => {
  const requests = buildFormatRequests({
    sheetId: 7, dataRows: 50, dataColumns: 6, gridRows: 1000, gridColumns: 26, crop: true, existingBandIds: [11],
  }, DEFAULT_CONFIG.spreadsheet);
  const kinds = requests.map((r) => Object.keys(r)[0]);
  assert.deepEqual(kinds, ['updateSheetProperties', 'repeatCells', 'updateSheetProperties', 'autoResizeDimensions', 'deleteBanding', 'addBanding']);
  assert.deepEqual(requests[0].updateSheetProperties.properties.gridProperties, { frozenRowCount: 1 });
  assert.deepEqual(requests[1].repeatCells.cell.userEnteredFormat.textFormat, { fontFamily: 'Roboto Mono', fontSize: 10 });
  assert.equal(requests[1].repeatCells.fields.includes('fontFamily') && requests[1].repeatCells.fields.includes('fontSize'), true);
  assert.deepEqual(requests[2].updateSheetProperties.properties.gridProperties, { rowCount: 50, columnCount: 6 });
  assert.deepEqual(requests[3].autoResizeDimensions.dimensions, { sheetId: 7, dimension: 'COLUMNS', startIndex: 0, endIndex: 6 });
  const band = requests[5].addBanding.bandedRange;
  assert.deepEqual(band.range, { sheetId: 7, startRowIndex: 0, endRowIndex: 50, startColumnIndex: 0, endColumnIndex: 6 });
  assert.deepEqual(band.rowProperties.headerColorStyle.rgbColor, hexToRgb('#E0E0E0'));
});

test('format requests never write cell values and skip crop for exact-size (new) grids', () => {
  const requests = buildFormatRequests({ sheetId: 1, dataRows: 10, dataColumns: 3, gridRows: 10, gridColumns: 3, crop: false }, DEFAULT_CONFIG.spreadsheet);
  const text = JSON.stringify(requests);
  assert.doesNotMatch(text, /updateCells|values|userEnteredValue|deleteDimension/);
  assert.equal(requests.filter((r) => r.updateSheetProperties).length, 1, 'only the freeze; grid is already exact');
});

test('freeze is clamped so a header-only sheet is not fully frozen; config toggles are honored', () => {
  const headerOnly = buildFormatRequests({ sheetId: 1, dataRows: 1, dataColumns: 2, gridRows: 1, gridColumns: 2, crop: false }, DEFAULT_CONFIG.spreadsheet);
  assert.equal(headerOnly[0].updateSheetProperties.properties.gridProperties.frozenRowCount, 0);
  const minimal = buildFormatRequests({ sheetId: 1, dataRows: 5, dataColumns: 2, gridRows: 5, gridColumns: 2, crop: false },
    { ...DEFAULT_CONFIG.spreadsheet, autoResizeColumns: false, alternatingColors: { ...DEFAULT_CONFIG.spreadsheet.alternatingColors, enabled: false }, fontSize: 12, frozenRows: 2 });
  assert.deepEqual(minimal.map((r) => Object.keys(r)[0]), ['updateSheetProperties', 'repeatCells']);
  assert.equal(minimal[0].updateSheetProperties.properties.gridProperties.frozenRowCount, 2);
  assert.equal(minimal[1].repeatCells.cell.userEnteredFormat.textFormat.fontSize, 12);
});

test('a1 helpers', () => {
  assert.equal(columnToLetters(1), 'A');
  assert.equal(columnToLetters(27), 'AA');
  assert.equal(columnToLetters(18278), 'ZZZ');
  assert.equal(lettersToColumn('ZZZ'), 18278);
  assert.equal(quoteSheetName("Bob's tab"), "'Bob''s tab'");
  assert.deepEqual(hexToRgb('#FF8000'), { red: 1, green: 0.501961, blue: 0 });
});

test('dataBounds ignores trailing blanks and ragged rows', () => {
  assert.deepEqual(dataBounds([['a', 'b'], ['', '', 'c'], ['', ''], []]), { rows: 2, columns: 3 });
  assert.deepEqual(dataBounds([]), { rows: 0, columns: 0 });
});

const tab = (over = {}) => ({
  properties: { sheetId: 1, title: 'Data', gridProperties: { rowCount: 1000, columnCount: 26 } },
  ...over,
});
const analyze = (structure, tabs = [{ title: 'Data', values: [] }], data = { rows: 50, columns: 5 }) =>
  analyzeCropSafety({ structure: { namedRanges: [], ...structure }, sheetId: 1, data, tabs });

test('crop safety: clean sheet is safe; exact-size sheet needs no crop', () => {
  assert.deepEqual(analyze({ sheets: [tab()] }), { needed: true, safe: true, reasons: [] });
  const exact = analyze({ sheets: [tab({ properties: { sheetId: 1, title: 'Data', gridProperties: { rowCount: 50, columnCount: 5 } } })] });
  assert.equal(exact.needed, false);
});

test('crop safety flags named ranges, protected ranges, merges, charts, filters, bounded conditional formats', () => {
  const r = (extra) => ({ sheetId: 1, startRowIndex: 0, startColumnIndex: 0, ...extra });
  const result = analyze({
    namedRanges: [{ name: 'Totals', range: r({ endRowIndex: 500, endColumnIndex: 3 }) }],
    sheets: [tab({
      protectedRanges: [{ range: r({ endRowIndex: 100, endColumnIndex: 5 }) }],
      merges: [r({ startRowIndex: 200, endRowIndex: 202, startColumnIndex: 0, endColumnIndex: 2 })],
      conditionalFormats: [{ ranges: [r({ startRowIndex: 300, endRowIndex: 310, endColumnIndex: 5 })] }],
      basicFilter: { range: r({ endRowIndex: 900, endColumnIndex: 5 }) },
      charts: [{ position: { overlayPosition: { anchorCell: { sheetId: 1, rowIndex: 10, columnIndex: 12 } } }, spec: {} }],
    })],
  });
  assert.equal(result.safe, false);
  const text = result.reasons.join('\n');
  for (const word of [/named range "Totals"/, /protected range/, /merged range/, /conditional-format/, /basic filter/, /chart/]) assert.match(text, word);
});

test('crop safety: open-ended conditional formats and filters are tolerated; ranges inside data are fine', () => {
  const result = analyze({ sheets: [tab({
    conditionalFormats: [{ ranges: [{ sheetId: 1, startRowIndex: 1, startColumnIndex: 0, endColumnIndex: 3 }] }],
    basicFilter: { range: { sheetId: 1, startRowIndex: 0, startColumnIndex: 0, endColumnIndex: 5 } },
    protectedRanges: [{ range: { sheetId: 1, startRowIndex: 0, endRowIndex: 10, startColumnIndex: 0, endColumnIndex: 2 } }],
  })] });
  assert.equal(result.safe, true);
});

test('crop safety: chart sources deep inside spec are discovered; other tabs are ignored', () => {
  const chart = { position: { overlayPosition: { anchorCell: { sheetId: 1, rowIndex: 0, columnIndex: 0 } } },
    spec: { basicChart: { series: [{ series: { sourceRange: { sources: [{ sheetId: 1, startRowIndex: 0, endRowIndex: 400, startColumnIndex: 1, endColumnIndex: 2 }] } } }] } } };
  assert.equal(analyze({ sheets: [tab({ charts: [chart] })] }).safe, false);
  const other = { properties: { sheetId: 2, title: 'Other', gridProperties: { rowCount: 1000, columnCount: 26 } }, protectedRanges: [{ range: { sheetId: 2, endRowIndex: 900, endColumnIndex: 5 } }] };
  assert.equal(analyze({ sheets: [tab(), other] }).safe, true);
});

test('crop safety: formulas referencing the removed area, locally or from other tabs, block cropping', () => {
  const local = analyze({ sheets: [tab()] }, [{ title: 'Data', values: [['x'], ['=SUM(A2:A1000)']] }]);
  assert.equal(local.safe, false);
  assert.match(local.reasons[0], /Data row 2, column 1/);
  assert.doesNotMatch(local.reasons.join(), /SUM/, 'formula text is not echoed');

  const remote = analyze({ sheets: [tab(), { properties: { sheetId: 2, title: 'Summary', gridProperties: { rowCount: 10, columnCount: 5 } } }] },
    [{ title: 'Data', values: [] }, { title: 'Summary', values: [['=VLOOKUP(A1,Data!A1:Z2000,2,FALSE)']] }]);
  assert.equal(remote.safe, false);

  const harmless = analyze({ sheets: [tab()] }, [{ title: 'Data', values: [['=SUM(A2:A40)*100', '=B2+LOG10(C2)', '="A9999"&A1']] }]);
  assert.equal(harmless.safe, true);
  const unrelated = analyze({ sheets: [tab()] }, [{ title: 'Data', values: [] }, { title: 'Other', values: [['=SUM(A1:A5000)']] }]);
  assert.equal(unrelated.safe, true, 'unqualified refs on another tab point at that tab');
});

test('referencedExtents handles quoted sheet names, absolute refs, column/row ranges', () => {
  assert.deepEqual(referencedExtents("=SUM('My Tab'!$A$2:$C$40)", 'My Tab', false), [{ maxRow: 40, maxColumn: 3 }]);
  assert.deepEqual(referencedExtents("=SUM('It''s'!A1)", "It's", false), [{ maxRow: 1, maxColumn: 1 }]);
  assert.deepEqual(referencedExtents('=SUM(Data!A:A)', 'Data', false), [{ maxRow: null, maxColumn: 1 }]);
  assert.deepEqual(referencedExtents('=SUM(1:5)', 'Data', true), [{ maxRow: 5, maxColumn: null }]);
  assert.deepEqual(referencedExtents('=Other!A5', 'Data', true), []);
});

test('overlapsRemoved semantics', () => {
  const data = { rows: 10, columns: 3 };
  const grid = { rows: 100, columns: 10 };
  assert.equal(overlapsRemoved({ endRowIndex: 5, endColumnIndex: 3 }, data, grid), false);
  assert.equal(overlapsRemoved({ endRowIndex: 11, endColumnIndex: 3 }, data, grid), true);
  assert.equal(overlapsRemoved({ startRowIndex: 0, startColumnIndex: 0 }, data, grid), true);
  assert.equal(overlapsRemoved({ startRowIndex: 0, startColumnIndex: 0, endColumnIndex: 3 }, data, grid, true), false);
});
