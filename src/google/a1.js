/**
 * Quote a sheet title for use inside an A1 range.
 * @param {string} title
 * @returns {string}
 */
export function quoteSheetName(title) {
  return `'${title.replaceAll("'", "''")}'`;
}

/**
 * Convert a 1-based column number to letters (1 → A, 27 → AA).
 * @param {number} column
 * @returns {string}
 */
export function columnToLetters(column) {
  let n = column;
  let out = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    out = String.fromCharCode(65 + rem) + out;
    n   = Math.floor((n - 1) / 26);
  }
  return out;
}

/**
 * Convert column letters to a 1-based number (A → 1, AA → 27).
 * @param {string} letters
 * @returns {number}
 */
export function lettersToColumn(letters) {
  return [...letters.toUpperCase()].reduce((acc, ch) => acc * 26 + (ch.charCodeAt(0) - 64), 0);
}

/**
 * Convert `#RRGGBB` to a Sheets API color object (components 0–1).
 * @param {string} hex
 * @returns {{red: number, green: number, blue: number}}
 */
export function hexToRgb(hex) {
  const value = Number.parseInt(hex.slice(1), 16);
  const part  = (shift) => Number((((value >> shift) & 0xff) / 255).toFixed(6));
  return { red: part(16), green: part(8), blue: part(0) };
}
