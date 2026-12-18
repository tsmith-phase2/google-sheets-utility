import { test } from 'node:test';
import assert   from 'node:assert/strict';
import fs       from 'node:fs/promises';
import os       from 'node:os';
import path     from 'node:path';
import { sanitize, scrubText, isSensitiveKey } from '../src/utils/redact.js';
import { createLogger } from '../src/utils/logger.js';
import { parseSheetUrl } from '../src/utils/sheet-url.js';
import { expandHome, configDir, stateDir } from '../src/utils/paths.js';
import { formatError, exitCodeFor, ExitCode, InputError, ApiError } from '../src/utils/errors.js';

const ID = '1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789_-abcde';

test('scrubText removes token-shaped substrings', () => {
  const text = scrubText('Bearer ya29.a0AfH6SMB-secret and 1//0gAbCdEfGhIjKlMnOpQrStUv and GOCSPX-abc_123 ?code=4/0Abc&x=1');
  assert.doesNotMatch(text, /ya29\.a0|0gAbCd|GOCSPX-abc|4\/0Abc/);
});

test('sanitize masks sensitive keys, content keys, and errors', () => {
  const out = sanitize({
    refresh_token: 'x', clientSecret: 'y', Authorization: 'Bearer abc', rows: [['a']], values: [[1]], cell: 'secret@example.com',
    rowCount: 5, nested: { access_token: 'z', ok: 'fine' }, err: new Error('failed with ya29.TOKEN123'),
  });
  assert.equal(out.refresh_token, '[REDACTED]');
  assert.equal(out.clientSecret, '[REDACTED]');
  assert.equal(out.Authorization, '[REDACTED]');
  assert.equal(out.rows, '[REDACTED]');
  assert.equal(out.values, '[REDACTED]');
  assert.equal(out.cell, '[REDACTED]');
  assert.equal(out.rowCount, 5);
  assert.equal(out.nested.access_token, '[REDACTED]');
  assert.equal(out.nested.ok, 'fine');
  assert.doesNotMatch(JSON.stringify(out), /TOKEN123|secret@example/);
  assert.equal(isSensitiveKey('exitCode'), false);
});

test('logger writes sanitized JSON lines with 0600 permissions', async () => {
  const dir  = await fs.mkdtemp(path.join(os.tmpdir(), 'log-'));
  const file = path.join(dir, 'x', 'test.log');
  const log  = createLogger({ level: 'info', file, now: () => new Date('2026-01-01T00:00:00Z') });
  log.debug('hidden', {});
  log.info('evt', { token: 'abc', rowCount: 3, rows: [['pii@example.com']] });
  const lines = (await fs.readFile(file, 'utf8')).trim().split('\n');
  assert.equal(lines.length, 1);
  const entry = JSON.parse(lines[0]);
  assert.deepEqual(entry, { ts: '2026-01-01T00:00:00.000Z', level: 'info', event: 'evt', token: '[REDACTED]', rowCount: 3, rows: '[REDACTED]' });
  assert.equal((await fs.stat(file)).mode & 0o777, 0o600);
  await fs.rm(dir, { recursive: true });
});

test('parseSheetUrl extracts id and gid from hash, query and default forms', () => {
  assert.deepEqual(parseSheetUrl(`https://docs.google.com/spreadsheets/d/${ID}/edit#gid=123`).gid, 123);
  assert.equal(parseSheetUrl(`https://docs.google.com/spreadsheets/d/${ID}/edit?gid=7#gid=9`).gid, 9);
  assert.equal(parseSheetUrl(`https://docs.google.com/spreadsheets/d/${ID}/edit?gid=7`).gid, 7);
  assert.equal(parseSheetUrl(`https://docs.google.com/spreadsheets/d/${ID}/edit`).gid, null);
  assert.equal(parseSheetUrl(`https://docs.google.com/spreadsheets/u/1/d/${ID}/edit#gid=0`).spreadsheetId, ID);
  assert.equal(parseSheetUrl(`  https://docs.google.com/spreadsheets/d/${ID}/edit#gid=0\n`).gid, 0);
});

test('parseSheetUrl rejects non-Sheets, non-https, lookalike hosts and bad gid', () => {
  const bad = [
    'not a url', '', `http://docs.google.com/spreadsheets/d/${ID}/edit`,
    `https://docs.google.com.evil.example/spreadsheets/d/${ID}/edit`, `https://evil.example/spreadsheets/d/${ID}/edit`,
    `https://user:pw@docs.google.com/spreadsheets/d/${ID}/edit`, `https://docs.google.com/document/d/${ID}/edit`,
    'https://docs.google.com/spreadsheets/d/short/edit', `https://docs.google.com/spreadsheets/d/${ID}/edit#gid=abc`,
    `javascript:alert(1)`, `https://docs.google.com:8443/spreadsheets/d/${ID}/edit`,
  ];
  for (const input of bad) assert.throws(() => parseSheetUrl(input), InputError, input);
});

test('path helpers honor overrides and expand ~', () => {
  assert.equal(expandHome('~/Downloads', '/Users/x'), '/Users/x/Downloads');
  assert.equal(expandHome('/abs', '/Users/x'), '/abs');
  assert.equal(configDir({ SHEET_TOOLS_CONFIG_DIR: '/c' }, '/h'), '/c');
  assert.equal(configDir({ XDG_CONFIG_HOME: '/xdg' }, '/h'), '/xdg/sheet-tools');
  assert.equal(configDir({}, '/h'), '/h/.config/sheet-tools');
  assert.equal(stateDir({}, '/h'), '/h/.local/state/sheet-tools');
});

test('error formatting and exit codes', () => {
  const err = new ApiError('boom', { hint: 'try later' });
  assert.equal(formatError(err), 'Error: boom\ntry later');
  assert.equal(exitCodeFor(err), ExitCode.API);
  assert.equal(exitCodeFor(new Error('x')), ExitCode.GENERAL);
  assert.match(formatError(new Error('x')), /Unexpected error: x/);
});
