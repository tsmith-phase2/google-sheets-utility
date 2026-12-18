import { parseSheetUrl }       from '../utils/sheet-url.js';
import { InputError }          from '../utils/errors.js';
import { dataBounds }          from '../google/sheets.js';
import { buildFormatRequests } from '../google/format.js';
import { analyzeCropSafety }   from '../google/crop-safety.js';

/**
 * @typedef {object} FormatResult
 * @property {string} spreadsheetId
 * @property {string} sheetTitle
 * @property {number} gid
 * @property {boolean} cropped
 * @property {string[]} cropSkippedReasons Why cropping was skipped (empty when cropped or not needed).
 * @property {boolean} empty               The tab had no data; only freeze/font were applied.
 */

/**
 * Apply the standard formatting to one tab of an existing spreadsheet. Cell values and other tabs
 * are never modified. Cropping only happens when it is provably safe or explicitly confirmed.
 * @param {string} url Google Sheets URL (validated here).
 * @param {object} deps
 * @param {object} deps.config
 * @param {import('../google/sheets.js').SheetsApi} deps.sheets
 * @param {import('../utils/logger.js').Logger} deps.log
 * @param {'auto' | 'skip' | 'force'} [deps.cropMode]
 * @param {((reasons: string[]) => Promise<boolean>) | null} [deps.confirm] Asked when cropping is unsafe (auto mode).
 * @returns {Promise<FormatResult>}
 * @throws {InputError}
 */
export async function formatExistingSheet(url, { config, sheets, log, cropMode = 'auto', confirm = null }) {
  const ref       = parseSheetUrl(url);
  const structure = await sheets.getStructure(ref.spreadsheetId);
  const all       = structure.sheets ?? [];
  const target    = ref.gid === null ? all[0] : all.find((sheet) => sheet.properties.sheetId === ref.gid);
  if (!target) throw new InputError(`This spreadsheet has no tab with gid=${ref.gid}.`, { hint: 'Select the tab in Chrome and copy the address again.' });

  const { sheetId, title, gridProperties } = target.properties;
  const grid = { rows: gridProperties.rowCount, columns: gridProperties.columnCount };

  const [targetValues] = await sheets.readTabs(ref.spreadsheetId, [title]);
  const data           = dataBounds(targetValues);
  log.info('format.inspected', { spreadsheetId: ref.spreadsheetId, sheetId, dataRows: data.rows, dataColumns: data.columns });

  const bandIds = (target.bandedRanges ?? []).map((band) => band.bandedRangeId);
  const base    = { gid: sheetId, sheetTitle: title, spreadsheetId: ref.spreadsheetId, cropSkippedReasons: [] };

  if (data.rows === 0) {
    const minimal = {
      ...config.spreadsheet,
      autoResizeColumns: false,
      alternatingColors: { ...config.spreadsheet.alternatingColors, enabled: false },
    };
    await sheets.batchUpdate(ref.spreadsheetId, buildFormatRequests({
      sheetId, dataRows: 1, dataColumns: 1, gridRows: grid.rows, gridColumns: grid.columns, crop: false,
    }, minimal));
    return { ...base, cropped: false, empty: true };
  }

  let crop    = false;
  let reasons = [];
  if (config.spreadsheet.cropToData && cropMode !== 'skip' && (grid.rows > data.rows || grid.columns > data.columns)) {
    const others = all.map((sheet) => sheet.properties.title).filter((name) => name !== title);
    const otherValues = others.length ? await sheets.readTabs(ref.spreadsheetId, others) : [];
    const tabs = [{ title, values: targetValues }, ...others.map((name, index) => ({ title: name, values: otherValues[index] }))];
    const analysis = analyzeCropSafety({ structure, sheetId, data, tabs });

    if (analysis.safe || cropMode === 'force') {
      crop = true;
    } else if (confirm && await confirm(analysis.reasons)) {
      crop = true;
    } else {
      reasons = analysis.reasons;
    }
  }

  await sheets.batchUpdate(ref.spreadsheetId, buildFormatRequests({
    sheetId, dataRows: data.rows, dataColumns: data.columns, gridRows: grid.rows, gridColumns: grid.columns,
    crop, existingBandIds: bandIds,
  }, config.spreadsheet));
  log.info('format.applied', { spreadsheetId: ref.spreadsheetId, sheetId, cropped: crop });

  return { ...base, cropped: crop, cropSkippedReasons: reasons, empty: false };
}
