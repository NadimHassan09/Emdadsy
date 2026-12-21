/** D-151: the changes of an inbound or outbound edit, in words, for the "are you sure" alert. */
import type { EditChange } from '../components/oms/EditSaveAlert';
import { tr } from './ui-text';

export function changeOf(label: string, from: string, to: string): EditChange[] {
  return from.trim() === to.trim() ? [] : [{ label, from: from.trim() || '—', to: to.trim() || '—' }];
}

type Line = { productId: string; quantity: number };

export function lineChanges(before: Line[], now: Line[], productName: (id: string) => string): EditChange[] {
  const was = new Map(before.map((l) => [l.productId, l.quantity]));
  const out: EditChange[] = [];
  for (const l of now) {
    const old = was.get(l.productId);
    if (old !== l.quantity) out.push({ label: productName(l.productId), from: old == null ? '—' : String(old), to: String(l.quantity) });
    was.delete(l.productId);
  }
  for (const [id, old] of was) out.push({ label: productName(id), from: String(old), to: tr('removed', 'محذوف') });
  return out;
}

export const sameJson = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);
