/** A saved time in the reader's own format, or a dash. It is kept in one piece inside Arabic text (U+2066, U+2069). */
export function formatTimestamp(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return `\u2066${d.toLocaleString()}\u2069`;
}
