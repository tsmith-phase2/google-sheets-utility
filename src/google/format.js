import { hexToRgb } from './a1.js';

/**
 * Build the standard-formatting requests for a newly created, exactly-sized tab, in order:
 * 1 freeze header, 2 font family, 3 font size, 4 auto-resize populated columns, 5 alternating colors
 * with a distinct header. There is no crop step: the grid is created at exactly the data size.
 * Pure function; no request touches cell values.
 * @param {{sheetId: number, rows: number, columns: number}} plan Populated size of the tab.
 * @param {object} spreadsheetConfig The `spreadsheet` section of the configuration.
 * @returns {object[]} Sheets API batchUpdate requests.
 */
export function buildFormatRequests({ sheetId, rows, columns }, spreadsheetConfig) {
  const cfg      = spreadsheetConfig;
  const requests = [];

  requests.push({
    updateSheetProperties: {
      properties: { sheetId, gridProperties: { frozenRowCount: Math.max(0, Math.min(cfg.frozenRows, rows - 1)) } },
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

  if (cfg.autoResizeColumns) {
    requests.push({
      autoResizeDimensions: { dimensions: { sheetId, dimension: 'COLUMNS', startIndex: 0, endIndex: columns } },
    });
  }

  if (cfg.alternatingColors.enabled) {
    const colors = cfg.alternatingColors;
    const style  = (hex) => ({ rgbColor: hexToRgb(hex) });
    requests.push({
      addBanding: {
        bandedRange: {
          range:         { sheetId, startRowIndex: 0, endRowIndex: rows, startColumnIndex: 0, endColumnIndex: columns },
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
