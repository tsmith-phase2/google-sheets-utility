import fs   from 'node:fs/promises';
import path from 'node:path';
import { scanCsv, streamChunks } from '../csv/reader.js';
import { createCellTransform }   from '../csv/coerce.js';
import { buildFormatRequests }   from '../google/format.js';
import { PartialImportError, InputError } from '../utils/errors.js';

const SHEET_TAB_TITLE = 'Sheet1';

/**
 * Derive the spreadsheet title from a CSV path (file name without the .csv extension).
 * @param {string} file
 * @returns {string}
 */
export function titleFromFile(file) {
  const name = path.basename(file).normalize('NFC').replace(/\.csv$/i, '');
  // eslint-disable-next-line no-control-regex
  const clean = name.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 200);
  return clean || 'Imported CSV';
}

/**
 * @typedef {object} ImportResult
 * @property {'created' | 'duplicate'} status
 * @property {string} title
 * @property {string} spreadsheetId
 * @property {string} url
 * @property {number} rowCount
 * @property {number} columnCount
 * @property {number} raggedRows
 * @property {number} chunks
 */

/**
 * @typedef {object} ImportDependencies
 * @property {object} config                         Effective configuration.
 * @property {import('../google/sheets.js').SheetsApi} sheets
 * @property {import('../google/drive.js').DriveApi}   drive
 * @property {import('./ledger.js').ImportLedger}      ledger
 * @property {import('../utils/logger.js').Logger}     log
 * @property {boolean} [force]                       Bypass the duplicate guard.
 * @property {(event: {stage: string, current?: number, total?: number}) => void} [onProgress]
 */

/**
 * Import one CSV file into a new, fully formatted Google spreadsheet.
 *
 * Pass 1 validates and measures the file (no network). Only then is the spreadsheet created with
 * the exact grid size, data uploaded in chunks, formatting applied in a single batch, and the file
 * optionally moved to the configured Drive folder. If anything fails after creation the
 * spreadsheet is marked incomplete and a {@link PartialImportError} carries the recovery details.
 * The original CSV is only ever read.
 * @param {string} file
 * @param {ImportDependencies} deps
 * @returns {Promise<ImportResult>}
 * @throws {InputError | PartialImportError | import('../utils/errors.js').ApiError}
 */
export async function importCsv(file, deps) {
  const { config, sheets, drive, ledger, log, force = false, onProgress = () => {} } = deps;
  const title = titleFromFile(file);

  onProgress({ stage: 'validate' });
  const scan = await scanCsv(file);
  log.info('import.scanned', { rowCount: scan.rowCount, columnCount: scan.columnCount, raggedRows: scan.raggedRows });

  return ledger.withLock(scan.sha256, async () => {
    if (!force) {
      const previous = await ledger.findRecent(scan.sha256, config.import.duplicateWindowMinutes);
      if (previous) {
        log.info('import.duplicate', { spreadsheetId: previous.spreadsheetId });
        return {
          status: 'duplicate', title, spreadsheetId: previous.spreadsheetId, url: previous.url,
          rowCount: scan.rowCount, columnCount: scan.columnCount, raggedRows: scan.raggedRows, chunks: 0,
        };
      }
    }

    const folderId = config.drive.destinationFolderId;
    if (folderId) await drive.assertFolder(folderId);

    onProgress({ stage: 'create' });
    const created = await sheets.createSpreadsheet({
      title, sheetTitle: SHEET_TAB_TITLE, rowCount: scan.rowCount, columnCount: scan.columnCount,
    });
    log.info('import.created', { spreadsheetId: created.spreadsheetId });

    let stage  = 'write';
    let chunks = 0;
    try {
      const transform = createCellTransform(config.import);
      let written     = 0;
      for await (const chunk of streamChunks(file, { columnCount: scan.columnCount, transform })) {
        await sheets.writeValues({
          spreadsheetId: created.spreadsheetId, sheetTitle: created.sheetTitle, startRow: chunk.startRow, values: chunk.values,
        });
        chunks  += 1;
        written += chunk.values.length;
        onProgress({ stage: 'write', current: written, total: scan.rowCount });
      }
      await assertUnchanged(file, scan, written);

      stage = 'format';
      onProgress({ stage: 'format' });
      await sheets.batchUpdate(created.spreadsheetId, buildFormatRequests({
        sheetId: created.sheetId, dataRows: scan.rowCount, dataColumns: scan.columnCount,
        gridRows: scan.rowCount, gridColumns: scan.columnCount, crop: false,
      }, config.spreadsheet));

      if (folderId) {
        stage = 'move';
        onProgress({ stage: 'move' });
        await drive.moveToFolder(created.spreadsheetId, folderId);
      }
    } catch (err) {
      log.error('import.failed_after_create', { spreadsheetId: created.spreadsheetId, stage, error: err });
      if (stage !== 'move') await markIncomplete(sheets, created.spreadsheetId, title, log);
      throw new PartialImportError(
        stage === 'move'
          ? 'The spreadsheet was imported and formatted but could not be moved to the Drive folder.'
          : `Import failed while ${stage === 'write' ? 'writing data' : 'formatting'}: ${err.message}`,
        { spreadsheetId: created.spreadsheetId, url: created.url, stage, cause: err },
      );
    }

    await ledger.record({ sha256: scan.sha256, spreadsheetId: created.spreadsheetId, url: created.url });
    log.info('import.completed', { spreadsheetId: created.spreadsheetId, chunks });
    return {
      status: 'created', title, spreadsheetId: created.spreadsheetId, url: created.url,
      rowCount: scan.rowCount, columnCount: scan.columnCount, raggedRows: scan.raggedRows, chunks,
    };
  });
}

async function assertUnchanged(file, scan, writtenRows) {
  const stats = await fs.stat(file);
  if (stats.size !== scan.size || stats.mtimeMs !== scan.mtimeMs || writtenRows !== scan.rowCount) {
    throw new InputError('The CSV file changed while it was being imported.');
  }
}

async function markIncomplete(sheets, spreadsheetId, title, log) {
  try {
    await sheets.batchUpdate(spreadsheetId, [{
      updateSpreadsheetProperties: { properties: { title: `[INCOMPLETE] ${title}` }, fields: 'title' },
    }]);
  } catch (err) {
    log.warn('import.mark_incomplete_failed', { spreadsheetId, error: err });
  }
}
