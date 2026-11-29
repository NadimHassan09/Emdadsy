/**
 * M2-08 — the street / detailed address is optional in both portals.
 * Only trims (inner line breaks are kept). No length rule.
 */

/** New order: send the trimmed street, or nothing when it is blank. */
export function streetForCreate(typed: string | null | undefined): string | undefined {
  return typed?.trim() || undefined;
}

/** Edit: send the trimmed street, or null when it is blank so the saved street is cleared. */
export function streetForUpdate(typed: string | null | undefined): string | null {
  return typed?.trim() || null;
}
