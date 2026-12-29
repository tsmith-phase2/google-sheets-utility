import { test } from 'node:test';
import assert   from 'node:assert/strict';
import { GoogleApiClient, toApiError } from '../src/google/http.js';
import { buildFormatRequests } from '../src/google/format.js';
import { hexToRgb, quoteSheetName } from '../src/google/a1.js';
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
  assert.match(toApiError(404, { message: '' }, flags).hint, /created itself/);
  assert.match(toApiError(403, { message: 'Request had insufficient authentication scopes.', reason: 'insufficientPermissions' }, flags).hint, /auth login/);
  assert.match(toApiError(403, { message: 'Google Sheets API has not been used in project 1 before or it is disabled.' }, flags).hint, /Enable/);
  assert.match(toApiError(400, { message: 'Invalid value' }, flags).message, /HTTP 400/);
});

test('api errors scrub token-like text from Google messages', async () => {
  const { client } = makeClient([jsonResponse(400, { error: { message: 'bad Bearer ya29.LEAKED-TOKEN here', status: 'INVALID_ARGUMENT' } })]);
  await assert.rejects(client.request(req), (err) => !/LEAKED/.test(err.message));
});

test('format requests follow the mandated order and never write cell values', () => {
  const requests = buildFormatRequests({ sheetId: 7, rows: 50, columns: 6 }, DEFAULT_CONFIG.spreadsheet);
  assert.deepEqual(requests.map((r) => Object.keys(r)[0]), ['updateSheetProperties', 'repeatCells', 'autoResizeDimensions', 'addBanding']);
  assert.deepEqual(requests[0].updateSheetProperties.properties.gridProperties, { frozenRowCount: 1 });
  assert.deepEqual(requests[1].repeatCells.cell.userEnteredFormat.textFormat, { fontFamily: 'Roboto Mono', fontSize: 10 });
  assert.deepEqual(requests[2].autoResizeDimensions.dimensions, { sheetId: 7, dimension: 'COLUMNS', startIndex: 0, endIndex: 6 });
  const band = requests[3].addBanding.bandedRange;
  assert.deepEqual(band.range, { sheetId: 7, startRowIndex: 0, endRowIndex: 50, startColumnIndex: 0, endColumnIndex: 6 });
  assert.deepEqual(band.rowProperties.headerColorStyle.rgbColor, hexToRgb('#E0E0E0'));
  assert.doesNotMatch(JSON.stringify(requests), /updateCells|userEnteredValue|deleteDimension/);
});

test('freeze is clamped so a header-only sheet is not fully frozen; config toggles are honored', () => {
  const headerOnly = buildFormatRequests({ sheetId: 1, rows: 1, columns: 2 }, DEFAULT_CONFIG.spreadsheet);
  assert.equal(headerOnly[0].updateSheetProperties.properties.gridProperties.frozenRowCount, 0);
  const minimal = buildFormatRequests({ sheetId: 1, rows: 5, columns: 2 },
    { ...DEFAULT_CONFIG.spreadsheet, autoResizeColumns: false, alternatingColors: { ...DEFAULT_CONFIG.spreadsheet.alternatingColors, enabled: false }, fontSize: 12, frozenRows: 2 });
  assert.deepEqual(minimal.map((r) => Object.keys(r)[0]), ['updateSheetProperties', 'repeatCells']);
  assert.equal(minimal[0].updateSheetProperties.properties.gridProperties.frozenRowCount, 2);
  assert.equal(minimal[1].repeatCells.cell.userEnteredFormat.textFormat.fontSize, 12);
});

test('a1 helpers', () => {
  assert.equal(quoteSheetName("Bob's tab"), "'Bob''s tab'");
  assert.deepEqual(hexToRgb('#FF8000'), { red: 1, green: 0.501961, blue: 0 });
});
