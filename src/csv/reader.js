import fs         from 'node:fs';
import fsp        from 'node:fs/promises';
import path       from 'node:path';
import crypto     from 'node:crypto';
import { Readable } from 'node:stream';
import { parse }  from 'csv-parse';
import { InputError } from '../utils/errors.js';
import { LIMITS }     from './limits.js';

const PARSE_ERROR_TEXT = {
  CSV_QUOTE_NOT_CLOSED:                       'a quoted field is never closed',
  INVALID_OPENING_QUOTE:                      'a quote appears in the middle of an unquoted field',
  CSV_NON_TRIMABLE_CHAR_AFTER_CLOSING_QUOTE:  'unexpected characters follow a closing quote',
  CSV_MAX_RECORD_SIZE:                        'a single record is larger than the supported maximum',
  CSV_RECORD_INCONSISTENT_COLUMNS:            'inconsistent column count',
};

/**
 * Validate a candidate CSV path before reading it.
 * @param {string} file
 * @returns {Promise<import('node:fs').Stats>}
 * @throws {InputError}
 */
export async function validateCsvFile(file) {
  const name = path.basename(file);
  if (path.extname(name).toLowerCase() !== '.csv') {
    throw new InputError(`"${name}" is not a .csv file.`);
  }
  let stats;
  try {
    stats = await fsp.stat(file);
  } catch (err) {
    throw new InputError(`Cannot read "${name}": ${err.code === 'ENOENT' ? 'file not found' : err.message}.`);
  }
  if (!stats.isFile())  throw new InputError(`"${name}" is not a regular file.`);
  if (stats.size === 0) throw new InputError(`"${name}" is empty.`);
  if (stats.size > LIMITS.maxFileBytes) {
    throw new InputError(`"${name}" is larger than the supported maximum of ${LIMITS.maxFileBytes / 1024 ** 3} GiB.`);
  }

  const handle = await fsp.open(file, 'r');
  try {
    const { buffer, bytesRead } = await handle.read(Buffer.alloc(8192), 0, 8192, 0);
    const head = buffer.subarray(0, bytesRead);
    const utf16 = (head[0] === 0xff && head[1] === 0xfe) || (head[0] === 0xfe && head[1] === 0xff);
    if (utf16) {
      throw new InputError(`"${name}" is UTF-16 encoded.`, { hint: 'Re-export it as UTF-8 (or "CSV UTF-8" from Excel).' });
    }
    if (head.includes(0)) throw new InputError(`"${name}" looks like a binary file, not CSV text.`);
  } finally {
    await handle.close();
  }
  return stats;
}

async function* decodeUtf8(stream, name, onBytes) {
  const decoder = new TextDecoder('utf-8', { fatal: true });
  try {
    for await (const chunk of stream) {
      onBytes?.(chunk);
      const text = decoder.decode(chunk, { stream: true });
      if (text) yield text;
    }
    const tail = decoder.decode();
    if (tail) yield tail;
  } catch (err) {
    if (err instanceof TypeError) {
      throw new InputError(`"${name}" is not valid UTF-8.`, { hint: 'Re-export the file as UTF-8 (or "CSV UTF-8" from Excel).' });
    }
    throw err;
  }
}

/**
 * Stream parsed CSV records from a file. Handles UTF-8 (with or without BOM), quoted fields,
 * embedded commas and line breaks, empty fields and CRLF/LF endings.
 * Error messages never include field contents.
 * @param {string} file
 * @param {{ onBytes?: (chunk: Buffer) => void }} [options]
 * @returns {AsyncGenerator<string[]>}
 * @throws {InputError}
 */
export async function* readRecords(file, { onBytes } = {}) {
  const name   = path.basename(file);
  const parser = parse({
    bom:                true,
    relax_column_count: true,
    skip_empty_lines:   true,
    max_record_size:    LIMITS.maxRecordBytes,
  });
  const source = Readable.from(decodeUtf8(fs.createReadStream(file), name, onBytes));
  source.on('error', (err) => parser.destroy(err));
  source.pipe(parser);

  try {
    for await (const record of parser) yield record;
  } catch (err) {
    if (err instanceof InputError) throw err;
    if (typeof err.code === 'string' && err.code.startsWith('CSV_') || err.code === 'INVALID_OPENING_QUOTE') {
      const reason = PARSE_ERROR_TEXT[err.code] ?? 'the file is not well-formed CSV';
      throw new InputError(`Malformed CSV in "${name}" near line ${err.lines ?? '?'}: ${reason}.`);
    }
    throw err;
  } finally {
    source.destroy();
  }
}

/**
 * @typedef {object} CsvScan
 * @property {number} rowCount
 * @property {number} columnCount
 * @property {number} raggedRows   Rows whose length differed from the widest row (padded on upload).
 * @property {string} sha256       Hash of the exact bytes scanned.
 * @property {number} size
 * @property {number} mtimeMs
 */

/**
 * First pass: validate the whole file against Google Sheets limits and measure it, without
 * retaining any row. Fails before anything is created in Google.
 * @param {string} file
 * @returns {Promise<CsvScan>}
 * @throws {InputError}
 */
export async function scanCsv(file) {
  const stats = await validateCsvFile(file);
  const name  = path.basename(file);
  const hash  = crypto.createHash('sha256');
  let rowCount    = 0;
  let columnCount = 0;
  const lengths   = new Map();

  for await (const record of readRecords(file, { onBytes: (chunk) => hash.update(chunk) })) {
    rowCount += 1;
    if (record.length > LIMITS.maxColumns) {
      throw new InputError(`"${name}" has ${record.length} columns; Google Sheets supports at most ${LIMITS.maxColumns}.`);
    }
    for (let col = 0; col < record.length; col += 1) {
      if (record[col].length > LIMITS.maxCellChars) {
        throw new InputError(`"${name}" row ${rowCount}, column ${col + 1} exceeds the ${LIMITS.maxCellChars}-character cell limit.`);
      }
    }
    columnCount = Math.max(columnCount, record.length);
    lengths.set(record.length, (lengths.get(record.length) ?? 0) + 1);
    if (rowCount * columnCount > LIMITS.maxCells) {
      throw new InputError(`"${name}" exceeds the Google Sheets limit of ${LIMITS.maxCells.toLocaleString('en-US')} cells.`, {
        hint: 'Split the file into smaller CSVs.',
      });
    }
  }
  if (rowCount === 0) throw new InputError(`"${name}" contains no data rows.`);

  const raggedRows = rowCount - (lengths.get(columnCount) ?? 0);
  return { rowCount, columnCount, raggedRows, sha256: hash.digest('hex'), size: stats.size, mtimeMs: stats.mtimeMs };
}

/**
 * Second pass: stream the file as padded chunks sized for the Sheets API.
 * @param {string} file
 * @param {object} options
 * @param {number} options.columnCount Width to pad every row to.
 * @param {(cell: string) => string | number} [options.transform] Per-cell conversion (type inference).
 * @param {number} [options.chunkBytes]
 * @param {number} [options.chunkMaxRows]
 * @returns {AsyncGenerator<{startRow: number, values: Array<Array<string | number>>}>}
 */
export async function* streamChunks(file, { columnCount, transform = (cell) => cell,
  chunkBytes = LIMITS.chunkBytes, chunkMaxRows = LIMITS.chunkMaxRows }) {
  let values   = [];
  let bytes    = 0;
  let startRow = 0;
  let rowIndex = 0;

  for await (const record of readRecords(file)) {
    const row = new Array(columnCount);
    let rowBytes = 2;
    for (let col = 0; col < columnCount; col += 1) {
      const cell = col < record.length ? transform(record[col]) : '';
      row[col]   = cell;
      rowBytes  += (typeof cell === 'string' ? Buffer.byteLength(cell) : 16) + 3;
    }
    if (values.length > 0 && (bytes + rowBytes > chunkBytes || values.length >= chunkMaxRows)) {
      yield { startRow, values };
      startRow = rowIndex;
      values   = [];
      bytes    = 0;
    }
    values.push(row);
    bytes    += rowBytes;
    rowIndex += 1;
  }
  if (values.length) yield { startRow, values };
}
