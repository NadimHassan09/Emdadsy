import { clientSafeText, scrubInternalKeys } from './client-payload-scrub';

/**
 * A return as the client may see it (one return, a list of them, or a page with `items`).
 * - M1-05 (D-129, D-134): how many units came back good and damaged, never where the damaged units went.
 * - Owner rule: the client never learns of the carrier. The carrier fields go. When the carrier reported the
 *   return, `reason` is the courier's own text (shipping-auto-return.service.ts), so it is hidden (D-154); words the
 *   client typed in the portal stay, because the portal saves them in `notes` too.
 */
export function clientReturnView<T>(value: T): T {
  if (Array.isArray(value)) return value.map((v) => clientReturnView(v)) as unknown as T;
  if (!value || typeof value !== 'object') return value;
  const row = value as Record<string, unknown>;
  if (Array.isArray(row.items)) return { ...row, items: clientReturnView(row.items) } as unknown as T;

  const out = scrubInternalKeys(row);
  const awb = row.carrierAwb as string | null | undefined;
  if ('reason' in row) out.reason = row.carrierReturnCreatedAt ? null : clientSafeText(row.reason, awb);
  if ('notes' in row) out.notes = clientSafeText(row.notes, awb);
  if (Array.isArray(out.lines)) {
    out.lines = out.lines.map((line) => {
      if (!line || typeof line !== 'object') return line;
      const { damagedDisposition: _internal, ...rest } = line as Record<string, unknown>;
      return rest;
    });
  }
  return out as unknown as T;
}
