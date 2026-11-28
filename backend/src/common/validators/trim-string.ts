import { Transform } from 'class-transformer';

/** Trims leading/trailing whitespace so whitespace-only required text fails `@Length(1, n)`. */
export function TrimString() {
  return Transform(({ value }) => (typeof value === 'string' ? value.trim() : value));
}
