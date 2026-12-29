/**
 * Quote a sheet title for use inside an A1 range.
 * @param {string} title
 * @returns {string}
 */
export function quoteSheetName(title) {
  return `'${title.replaceAll("'", "''")}'`;
}

/**
 * Convert `#RRGGBB` to a Sheets API color object (components 0-1).
 * @param {string} hex
 * @returns {{red: number, green: number, blue: number}}
 */
export function hexToRgb(hex) {
  const value = Number.parseInt(hex.slice(1), 16);
  const part  = (shift) => Number((((value >> shift) & 0xff) / 255).toFixed(6));
  return { red: part(16), green: part(8), blue: part(0) };
}
