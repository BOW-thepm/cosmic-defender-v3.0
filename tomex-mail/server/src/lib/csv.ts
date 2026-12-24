/** Quotes every cell, and stops a spreadsheet from running text that starts like a formula. */
export function csv(rows: unknown[][]): string {
  const cell = (v: unknown) => {
    const text = v instanceof Date ? v.toISOString() : String(v ?? '');
    return `"${(/^[=+\-@\t\r]/.test(text) ? `'${text}` : text).replace(/"/g, '""')}"`;
  };
  return `\uFEFF${rows.map((r) => r.map(cell).join(',')).join('\r\n')}\r\n`;
}
