/** 1-based column index → Excel column letters (1 → A, 27 → AA). */
export function excelColumnLetter(index1Based: number): string {
  let n = index1Based;
  let s = '';
  while (n > 0) {
    const r = (n - 1) % 26;
    s = String.fromCharCode(65 + r) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}
