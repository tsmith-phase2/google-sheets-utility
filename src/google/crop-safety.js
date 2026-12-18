import { lettersToColumn } from './a1.js';

/**
 * @typedef {object} GridRange
 * @property {number} [sheetId]
 * @property {number} [startRowIndex]
 * @property {number} [endRowIndex]
 * @property {number} [startColumnIndex]
 * @property {number} [endColumnIndex]
 */

const CELL = String.raw`\$?[A-Za-z]{1,3}\$?\d+`;
const COL  = String.raw`\$?[A-Za-z]{1,3}`;
const ROW  = String.raw`\$?\d+`;
const REF_PATTERN = new RegExp(
  String.raw`(?<![\w.])(?:(?:'((?:[^']|'')+)'|([A-Za-z0-9_.]+))!)?(?:(${CELL})(?::(${CELL}))?|(${COL}):(${COL})|(${ROW}):(${ROW}))(?![\w(])`,
  'g',
);

/**
 * Whether a range reaches into the area that cropping would delete.
 * @param {GridRange} range
 * @param {{rows: number, columns: number}} data Populated bounds.
 * @param {{rows: number, columns: number}} grid Current grid size.
 * @param {boolean} openEndedOk Treat axes without an explicit end as harmless (they are clamped, not deleted).
 * @returns {boolean}
 */
export function overlapsRemoved(range, data, grid, openEndedOk = false) {
  const rowEnd  = range.endRowIndex    ?? (openEndedOk ? 0 : grid.rows);
  const colEnd  = range.endColumnIndex ?? (openEndedOk ? 0 : grid.columns);
  const rowHit  = Math.min(rowEnd, grid.rows)    > data.rows    && (range.startRowIndex    ?? 0) < grid.rows;
  const colHit  = Math.min(colEnd, grid.columns) > data.columns && (range.startColumnIndex ?? 0) < grid.columns;
  return rowHit || colHit;
}

/**
 * Extract the highest explicit row/column referenced by each A1 reference in a formula that
 * points at `targetTitle`. `local` formulas (inside the target tab) also count unqualified refs.
 * Over-approximates on purpose: a false positive only asks for confirmation.
 * @param {string} formula
 * @param {string} targetTitle
 * @param {boolean} local
 * @returns {Array<{maxRow: number | null, maxColumn: number | null}>}
 */
export function referencedExtents(formula, targetTitle, local) {
  const stripped = formula.replace(/"(?:[^"]|"")*"/g, '""');
  const found    = [];
  for (const match of stripped.matchAll(REF_PATTERN)) {
    const sheet = match[1] !== undefined ? match[1].replaceAll("''", "'") : match[2];
    if (sheet === undefined ? !local : sheet !== targetTitle) continue;
    const tokens  = [match[3], match[4] ?? match[3], match[5], match[6], match[7], match[8]].filter(Boolean);
    const extents = tokens.map(parseCellToken);
    found.push({
      maxRow:    extents.some((e) => e.row === null)    ? null : Math.max(...extents.map((e) => e.row)),
      maxColumn: extents.some((e) => e.column === null) ? null : Math.max(...extents.map((e) => e.column)),
    });
  }
  return found;
}

function parseCellToken(token) {
  const clean = token.replaceAll('$', '');
  const split = /^([A-Za-z]*)(\d*)$/.exec(clean);
  return {
    column: split[1] ? lettersToColumn(split[1]) : null,
    row:    split[2] ? Number(split[2]) : null,
  };
}

/** Recursively collect GridRange objects from `sources` arrays inside a chart spec. */
function collectChartRanges(node, out = []) {
  if (Array.isArray(node)) {
    node.forEach((item) => collectChartRanges(item, out));
  } else if (node && typeof node === 'object') {
    for (const [key, value] of Object.entries(node)) {
      if (key === 'sources' && Array.isArray(value)) out.push(...value);
      else collectChartRanges(value, out);
    }
  }
  return out;
}

/**
 * @typedef {object} CropAnalysis
 * @property {boolean} needed   True when the grid is larger than the data.
 * @property {boolean} safe     True when no dependency on the removed area was found.
 * @property {string[]} reasons Human-readable findings (never contain cell contents).
 */

/**
 * Decide whether shrinking a tab to its data bounds could damage formulas, named ranges,
 * protected ranges, filters, merges, charts or other dependencies.
 * @param {object} input
 * @param {object} input.structure     Result of spreadsheets.get (metadata only).
 * @param {number} input.sheetId       Target tab.
 * @param {{rows: number, columns: number}} input.data Populated bounds of the target tab.
 * @param {Array<{title: string, values: Array<Array<unknown>>}>} input.tabs Formula contents of every tab.
 * @returns {CropAnalysis}
 */
export function analyzeCropSafety({ structure, sheetId, data, tabs }) {
  const sheets  = structure.sheets ?? [];
  const target  = sheets.find((sheet) => sheet.properties.sheetId === sheetId);
  const grid    = { rows: target.properties.gridProperties.rowCount, columns: target.properties.gridProperties.columnCount };
  const needed  = grid.rows > data.rows || grid.columns > data.columns;
  if (!needed) return { needed: false, safe: true, reasons: [] };

  const reasons = [];
  const hits    = (range, openEndedOk = false) => range?.sheetId === sheetId && overlapsRemoved(range, data, grid, openEndedOk);

  for (const named of structure.namedRanges ?? []) {
    if (hits(named.range)) reasons.push(`named range "${named.name}" extends into the area to be removed`);
  }
  for (const protectedRange of target.protectedRanges ?? []) {
    if (hits(protectedRange.range)) reasons.push('a protected range extends into the area to be removed');
    if (protectedRange.namedRangeId && !protectedRange.range) reasons.push('a protected named range exists on this tab');
  }
  for (const rule of target.conditionalFormats ?? []) {
    if ((rule.ranges ?? []).some((range) => hits(range, true))) reasons.push('a conditional-format rule is bounded inside the area to be removed');
  }
  if (target.basicFilter && hits(target.basicFilter.range, true)) reasons.push('the basic filter extends into the area to be removed');
  for (const view of target.filterViews ?? []) {
    if (hits(view.range, true)) reasons.push(`filter view "${view.title ?? view.filterViewId}" extends into the area to be removed`);
  }
  for (const merge of target.merges ?? []) {
    if (hits(merge)) reasons.push('a merged range extends into the area to be removed');
  }
  for (const sheet of sheets) {
    for (const chart of sheet.charts ?? []) {
      const anchor = chart.position?.overlayPosition?.anchorCell;
      const anchored = sheet.properties.sheetId === sheetId && anchor
        && (anchor.rowIndex >= data.rows || anchor.columnIndex >= data.columns);
      const sourced  = collectChartRanges(chart.spec).some((range) => hits(range));
      if (anchored || sourced) reasons.push('a chart is anchored in, or reads from, the area to be removed');
    }
  }

  for (const tab of tabs) {
    const local = tab.title === target.properties.title;
    tab.values.forEach((row, rowIndex) => row.forEach((cell, colIndex) => {
      if (typeof cell !== 'string' || !cell.startsWith('=')) return;
      const exceeds = referencedExtents(cell, target.properties.title, local)
        .some((ext) => (ext.maxRow !== null && ext.maxRow > data.rows) || (ext.maxColumn !== null && ext.maxColumn > data.columns));
      if (exceeds) reasons.push(`a formula in ${tab.title} row ${rowIndex + 1}, column ${colIndex + 1} references cells in the area to be removed`);
    }));
  }

  return { needed: true, safe: reasons.length === 0, reasons: [...new Set(reasons)].slice(0, 10) };
}
