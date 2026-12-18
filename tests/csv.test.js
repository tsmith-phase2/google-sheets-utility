import { test, before, after } from 'node:test';
import assert   from 'node:assert/strict';
import fs       from 'node:fs/promises';
import os       from 'node:os';
import path     from 'node:path';
import { scanCsv, streamChunks, readRecords, validateCsvFile } from '../src/csv/reader.js';
import { createCellTransform } from '../src/csv/coerce.js';
import { LIMITS }  from '../src/csv/limits.js';
import { InputError } from '../src/utils/errors.js';

let dir;
before(async () => { dir = await fs.mkdtemp(path.join(os.tmpdir(), 'csv-')); });
after(async () => { await fs.rm(dir, { recursive: true, force: true }); });

const write = async (name, content) => { const file = path.join(dir, name); await fs.writeFile(file, content); return file; };
const all   = async (file) => { const rows = []; for await (const r of readRecords(file)) rows.push(r); return rows; };

test('parses quotes, embedded commas, embedded newlines, empty fields', async () => {
  const file = await write('a.csv', 'id,name,note\n1,"Smith, Jane","line1\nline2"\n2,,"say ""hi"""\n');
  assert.deepEqual(await all(file), [['id', 'name', 'note'], ['1', 'Smith, Jane', 'line1\nline2'], ['2', '', 'say "hi"']]);
});

test('handles CRLF, LF and a trailing line without newline', async () => {
  assert.deepEqual(await all(await write('crlf.csv', 'a,b\r\n1,2\r\n3,4')), [['a', 'b'], ['1', '2'], ['3', '4']]);
  assert.deepEqual(await all(await write('lf.csv', 'a,b\n1,2\n')), [['a', 'b'], ['1', '2']]);
});

test('strips a UTF-8 BOM and preserves multibyte text', async () => {
  const file = await write('bom.csv', Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from('Nämé,名前\nÅsa,日本\n')]));
  assert.deepEqual(await all(file), [['Nämé', '名前'], ['Åsa', '日本']]);
});

test('multibyte characters split across read chunks decode correctly', async () => {
  const row = `${'名'.repeat(30_000)},x\n`;
  const file = await write('chunks.csv', row.repeat(10));
  const records = await all(file);
  assert.equal(records.length, 10);
  assert.equal(records[9][0].length, 30_000);
});

test('rejects invalid UTF-8, UTF-16, binary, empty, non-csv and missing files with clear messages', async () => {
  await assert.rejects(scanCsv(await write('bad.csv', Buffer.from([0x61, 0x2c, 0xff, 0xfe, 0x0a, 0x62]))), /not valid UTF-8/);
  await assert.rejects(scanCsv(await write('u16.csv', Buffer.from([0xff, 0xfe, 0x61, 0x00]))), /UTF-16/);
  await assert.rejects(scanCsv(await write('bin.csv', Buffer.from([0x61, 0x00, 0x62]))), /binary/);
  await assert.rejects(scanCsv(await write('empty.csv', '')), /empty/);
  await assert.rejects(scanCsv(await write('blank.csv', '\n\n')), /no data rows/);
  await assert.rejects(validateCsvFile(await write('x.txt', 'a,b')), /not a \.csv/);
  await assert.rejects(validateCsvFile(path.join(dir, 'missing.csv')), /not found/);
  await assert.rejects(validateCsvFile(dir + '.csv'), InputError);
});

test('malformed CSV errors name the line but never echo cell contents', async () => {
  const secret = 'TOPSECRET-VALUE';
  await assert.rejects(scanCsv(await write('q1.csv', `a,b\n1,"${secret}\n2,3\n`)), (err) => {
    assert.match(err.message, /Malformed CSV.*near line/);
    assert.doesNotMatch(err.message, new RegExp(secret));
    return err instanceof InputError;
  });
  await assert.rejects(scanCsv(await write('q2.csv', `a,b\nx"${secret}",2\n`)), (err) => {
    assert.doesNotMatch(err.message, new RegExp(secret));
    return err instanceof InputError;
  });
});

test('scanCsv measures dimensions, ragged rows and hashes the exact bytes', async () => {
  const file = await write('ragged.csv', 'a,b,c\n1,2\n3,4,5\n6\n');
  const scan = await scanCsv(file);
  assert.deepEqual([scan.rowCount, scan.columnCount, scan.raggedRows], [4, 3, 2]);
  assert.match(scan.sha256, /^[0-9a-f]{64}$/);
  const again = await scanCsv(file);
  assert.equal(scan.sha256, again.sha256);
});

test('enforces Sheets limits: cell length, column count, total cells', async () => {
  await assert.rejects(scanCsv(await write('long.csv', `a\n${'x'.repeat(LIMITS.maxCellChars + 1)}\n`)), /50000-character/);
  await assert.rejects(scanCsv(await write('wide.csv', `${Array(LIMITS.maxColumns + 1).fill('c').join(',')}\n`)), /18278/);
  // 4,000 columns x 2,501 rows > 10M cells; stops early.
  const row = `${Array(4000).fill('v').join(',')}\n`;
  await assert.rejects(scanCsv(await write('cells.csv', row.repeat(2501))), /10,000,000 cells/);
});

test('streamChunks pads ragged rows, preserves order, and respects byte/row bounds', async () => {
  const lines = ['h1,h2,h3'];
  for (let i = 0; i < 1000; i += 1) lines.push(`${i},${'x'.repeat(100)}`);
  const file = await write('chunky.csv', lines.join('\n'));
  const chunks = [];
  for await (const chunk of streamChunks(file, { columnCount: 3, chunkBytes: 20_000, chunkMaxRows: 400 })) chunks.push(chunk);
  assert.ok(chunks.length > 5);
  let expected = 0;
  for (const chunk of chunks) {
    assert.equal(chunk.startRow, expected);
    assert.ok(chunk.values.length <= 400);
    assert.ok(JSON.stringify(chunk.values).length < 20_000 + 400);
    chunk.values.forEach((row) => assert.equal(row.length, 3));
    expected += chunk.values.length;
  }
  assert.equal(expected, 1001);
  assert.deepEqual(chunks[0].values[1], ['0', 'x'.repeat(100), '']);
});

test('large file: 200k rows stream without retaining rows', async () => {
  const header = 'id,email,amount\n';
  const body   = Array.from({ length: 200_000 }, (_, i) => `${i},user${i}@example.test,${i % 97}.5`).join('\n');
  const file   = await write('large.csv', header + body);
  const scan   = await scanCsv(file);
  assert.equal(scan.rowCount, 200_001);
  let rows = 0;
  let maxChunk = 0;
  for await (const chunk of streamChunks(file, { columnCount: 3 })) { rows += chunk.values.length; maxChunk = Math.max(maxChunk, JSON.stringify(chunk.values).length); }
  assert.equal(rows, 200_001);
  assert.ok(maxChunk < 2_000_000, `chunk ${maxChunk} bytes`);
});

test('file names with spaces, quotes, unicode and leading dashes work', async () => {
  for (const name of ['my users (final).csv', "it's \"quoted\".csv", 'résumé 名前.csv', '-dash.csv', 'UPPER.CSV', 'a;b&c$d.csv']) {
    const scan = await scanCsv(await write(name, 'a,b\n1,2\n'));
    assert.equal(scan.rowCount, 2, name);
  }
});

test('cell transform: default keeps strings; inference preserves zeros/identifiers; RAW-safe for formulas', () => {
  const off = createCellTransform({ inferDataTypes: false, preserveLeadingZeros: true, preserveIdentifiers: true });
  assert.equal(off('007'), '007');
  assert.equal(off('=HYPERLINK("http://evil","x")'), '=HYPERLINK("http://evil","x")');

  const on = createCellTransform({ inferDataTypes: true, preserveLeadingZeros: true, preserveIdentifiers: true });
  assert.equal(on('42'), 42);
  assert.equal(on('-3.5'), -3.5);
  assert.equal(on('007'), '007');
  assert.equal(on('12345678901234567890'), '12345678901234567890');
  assert.equal(on('1e5'), '1e5');
  assert.equal(on('+1'), '+1');
  assert.equal(on('a@b.co'), 'a@b.co');
  assert.equal(on(''), '');
  const loose = createCellTransform({ inferDataTypes: true, preserveLeadingZeros: false, preserveIdentifiers: false });
  assert.equal(loose('007'), 7);
});
