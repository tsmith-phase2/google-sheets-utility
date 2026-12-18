/**
 * Google Sheets hard limits and the tool's own safety bounds.
 * @readonly
 */
export const LIMITS = Object.freeze({
  maxCells:        10_000_000,
  maxColumns:      18_278,
  maxCellChars:    50_000,
  maxFileBytes:    2 * 1024 ** 3,
  maxRecordBytes:  16 * 1024 ** 2,
  chunkBytes:      1_500_000,
  chunkMaxRows:    50_000,
});
