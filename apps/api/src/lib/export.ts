/** RFC 4180 CSV cell; also neutralises spreadsheet formula injection (=, +, -, @ at start of text). */
export function csvCell(v: unknown): string {
  if (v === null || v === undefined) return '';
  let s = typeof v === 'number' ? String(v) : String(v);
  // Plain numbers (including negatives like -150.00) stay numeric; anything else starting with a formula character is defused.
  if (typeof v !== 'number' && !/^-?\d+(\.\d+)?$/.test(s) && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export const csvRow = (cells: unknown[]) => cells.map(csvCell).join(',');

export function xmlEscape(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');
}

/** Rupees with exactly two decimals, computed from paise to avoid float drift. */
export const money = (v: number) => (Math.round(v * 100) / 100).toFixed(2);
export const toPaise = (v: number) => Math.round(v * 100);
