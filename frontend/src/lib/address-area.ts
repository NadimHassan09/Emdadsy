/**
 * Owner 2026-12-12: a map pin belongs to the area it was placed in. When the staff or client picks a
 * different governorate, city/region or town in the dropdowns, the old pin points to the old address,
 * so the form removes it (the server then uses the new area's point, or a new pin placed on the map).
 */
export type AddressArea = { city: string; district: string; addressLine1: string };

const norm = (v: string | null | undefined) => (v ?? '').trim().toLowerCase();

export function addressAreaChanged(prev: AddressArea, next: AddressArea): boolean {
  return (
    norm(prev.city) !== norm(next.city) ||
    norm(prev.district) !== norm(next.district) ||
    norm(prev.addressLine1) !== norm(next.addressLine1)
  );
}
