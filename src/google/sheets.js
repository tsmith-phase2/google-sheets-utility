import { quoteSheetName } from './a1.js';

/**
 * @typedef {object} CreatedSpreadsheet
 * @property {string} spreadsheetId
 * @property {string} url
 * @property {number} sheetId
 * @property {string} sheetTitle
 */

/**
 * Thin wrapper over the Google Sheets REST API (v4).
 */
export class SheetsApi {
  /** @param {import('./http.js').GoogleApiClient} client */
  constructor(client) {
    this.client = client;
  }

  /**
   * Create a spreadsheet whose single tab already has the final grid size.
   * Not idempotent: never retried on ambiguous failures.
   * @param {{title: string, sheetTitle: string, rowCount: number, columnCount: number}} spec
   * @returns {Promise<CreatedSpreadsheet>}
   */
  async createSpreadsheet({ title, sheetTitle, rowCount, columnCount }) {
    const result = await this.client.request({
      op: 'spreadsheets.create', service: 'sheets', method: 'POST', path: '/v4/spreadsheets', idempotent: false,
      query: { fields: 'spreadsheetId,spreadsheetUrl,sheets.properties(sheetId,title)' },
      body:  {
        properties: { title },
        sheets:     [{ properties: { title: sheetTitle, gridProperties: { rowCount, columnCount } } }],
      },
    });
    const sheet = result.sheets[0].properties;
    return { spreadsheetId: result.spreadsheetId, url: result.spreadsheetUrl, sheetId: sheet.sheetId, sheetTitle: sheet.title };
  }

  /**
   * Write a block of values starting at column A of `startRow` (0-based) using RAW input.
   * Idempotent (fixed range), so safe to retry.
   * @param {object} options
   * @param {string} options.spreadsheetId
   * @param {string} options.sheetTitle
   * @param {number} options.startRow 0-based row index of the first row.
   * @param {Array<Array<string | number>>} options.values
   * @returns {Promise<void>}
   */
  async writeValues({ spreadsheetId, sheetTitle, startRow, values }) {
    const range = `${quoteSheetName(sheetTitle)}!A${startRow + 1}`;
    await this.client.request({
      op: 'values.update', service: 'sheets', method: 'PUT',
      path:  `/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(range)}`,
      query: { valueInputOption: 'RAW' },
      body:  { range, majorDimension: 'ROWS', values },
    });
  }

  /**
   * Apply requests atomically in one batch.
   * @param {string} spreadsheetId
   * @param {object[]} requests
   * @returns {Promise<void>}
   */
  async batchUpdate(spreadsheetId, requests) {
    await this.client.request({
      op: 'spreadsheets.batchUpdate', service: 'sheets', method: 'POST',
      path: `/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}:batchUpdate`,
      body: { requests },
    });
  }

  /**
   * Fetch structural metadata (no cell data) needed for safe formatting.
   * @param {string} spreadsheetId
   * @returns {Promise<object>}
   */
  async getStructure(spreadsheetId) {
    return this.client.request({
      op: 'spreadsheets.get', service: 'sheets',
      path:  `/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}`,
      query: {
        fields: 'spreadsheetId,namedRanges,sheets(properties,protectedRanges,bandedRanges,conditionalFormats,basicFilter,filterViews,merges,charts)',
      },
    });
  }

  /**
   * Read formulas/values of whole tabs. Used only to determine data bounds and dependencies;
   * results are never logged.
   * @param {string} spreadsheetId
   * @param {string[]} sheetTitles
   * @returns {Promise<Array<Array<Array<string | number | boolean>>>>} One 2-D array per title.
   */
  async readTabs(spreadsheetId, sheetTitles) {
    const params = new URLSearchParams({ valueRenderOption: 'FORMULA', majorDimension: 'ROWS' });
    for (const title of sheetTitles) params.append('ranges', quoteSheetName(title));
    const result = await this.client.request({
      op: 'values.batchGet', service: 'sheets', path: `/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values:batchGet?${params.toString()}`,
    });
    return (result.valueRanges ?? []).map((range) => range.values ?? []);
  }
}

/**
 * Compute the populated bounds of a 2-D value array returned by the Sheets API.
 * @param {Array<Array<unknown>>} values
 * @returns {{rows: number, columns: number}}
 */
export function dataBounds(values) {
  let rows = 0;
  let columns = 0;
  values.forEach((row, index) => {
    const lastFilled = row.reduce((acc, cell, col) => (cell === '' || cell === null ? acc : col + 1), 0);
    if (lastFilled > 0) { rows = index + 1; columns = Math.max(columns, lastFilled); }
  });
  return { rows, columns };
}
