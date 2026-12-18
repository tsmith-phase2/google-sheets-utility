import { hexToRgb } from './a1.js';

/**
 * @typedef {object} FormatPlan
 * @property {number} sheetId
 * @property {number} dataRows     Populated rows (>= 1).
 * @property {number} dataColumns  Populated columns (>= 1).
 * @property {number} gridRows     Current grid rows.
 * @property {number} gridColumns  Current grid columns.
 * @property {boolean} crop        Whether to shrink the grid to the data bounds.
 * @property {number[]} [existingBandIds] Banded ranges on the tab, removed before the new one is added.
 */

/**
 * Build the standard-formatting request list, in the mandated order:
 * 1 freeze header, 2 font family, 3 font size, 4 crop, 5 auto-resize, 6 alternating colors.
 * Pure function: the same input always yields the same requests, and no request touches cell values.
 * @param {FormatPlan} plan
 * @param {object} spreadsheetConfig The `spreadsheet` section of the configuration.
 * @returns {object[]} Sheets API batchUpdate requests.
 */
export function buildFormatRequests(plan, spreadsheetConfig) {
  const { sheetId, dataRows, dataColumns, gridRows, gridColumns, crop, existingBandIds = [] } = plan;
  const cfg         = spreadsheetConfig;
  const finalRows   = crop ? dataRows : gridRows;
  const requests    = [];

  const frozenRowCount = Math.max(0, Math.min(cfg.frozenRows, finalRows - 1));
  requests.push({
    updateSheetProperties: {
      properties: { sheetId, gridProperties: { frozenRowCount } },
      fields:     'gridProperties.frozenRowCount',
    },
  });

  requests.push({
    repeatCells: {
      range:  { sheetId },
      cell:   { userEnteredFormat: { textFormat: { fontFamily: cfg.fontFamily, fontSize: cfg.fontSize } } },
      fields: 'userEnteredFormat.textFormat.fontFamily,userEnteredFormat.textFormat.fontSize',
    },
  });

  if (crop && (dataRows < gridRows || dataColumns < gridColumns)) {
    requests.push({
      updateSheetProperties: {
        properties: { sheetId, gridProperties: { rowCount: dataRows, columnCount: dataColumns } },
        fields:     'gridProperties.rowCount,gridProperties.columnCount',
      },
    });
  }

  if (cfg.autoResizeColumns) {
    requests.push({
      autoResizeDimensions: {
        dimensions: { sheetId, dimension: 'COLUMNS', startIndex: 0, endIndex: dataColumns },
      },
    });
  }

  if (cfg.alternatingColors.enabled) {
    const colors = cfg.alternatingColors;
    const style  = (hex) => ({ rgbColor: hexToRgb(hex) });
    for (const bandedRangeId of existingBandIds) requests.push({ deleteBanding: { bandedRangeId } });
    requests.push({
      addBanding: {
        bandedRange: {
          range:         { sheetId, startRowIndex: 0, endRowIndex: dataRows, startColumnIndex: 0, endColumnIndex: dataColumns },
          rowProperties: {
            headerColorStyle:     style(colors.headerColor),
            firstBandColorStyle:  style(colors.firstBandColor),
            secondBandColorStyle: style(colors.secondBandColor),
          },
        },
      },
    });
  }

  return requests;
}
