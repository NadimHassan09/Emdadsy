/**
 * M2-08 — the street / detailed address is optional everywhere.
 * Text is trimmed (inner line breaks kept); a blank street becomes null so it is stored as
 * NULL, never as ''. Anything that is not a string is passed through so validators still
 * refuse it.
 */
export function normalizeOptionalStreet(value: unknown): unknown {
  if (typeof value !== 'string') return value;
  return value.trim() || null;
}

/** class-transformer adapter: `@Transform(optionalStreetTransform)`. */
export const optionalStreetTransform = ({ value }: { value: unknown }): unknown =>
  normalizeOptionalStreet(value);
