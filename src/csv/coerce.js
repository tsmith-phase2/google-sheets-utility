const PLAIN_NUMBER  = /^-?\d+(?:\.\d+)?$/;
const LEADING_ZERO  = /^-?0\d/;

/**
 * Build the per-cell conversion used during upload.
 *
 * With `inferDataTypes` off (default) every cell is sent as a string, which under RAW input is
 * stored as text: leading zeros, long identifiers and formula-looking values are preserved
 * verbatim. With inference on, only unambiguous plain decimals become numbers, honoring the
 * `preserveLeadingZeros` and `preserveIdentifiers` guards.
 * @param {{inferDataTypes: boolean, preserveLeadingZeros: boolean, preserveIdentifiers: boolean}} importConfig
 * @returns {(cell: string) => string | number}
 */
export function createCellTransform(importConfig) {
  if (!importConfig.inferDataTypes) return (cell) => cell;

  return (cell) => {
    if (!PLAIN_NUMBER.test(cell)) return cell;
    if (importConfig.preserveLeadingZeros && LEADING_ZERO.test(cell)) return cell;
    const digits = cell.replace(/\D/g, '').length;
    if (importConfig.preserveIdentifiers && digits > 15) return cell;
    const number = Number(cell);
    return Number.isFinite(number) ? number : cell;
  };
}
