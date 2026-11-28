import { test, expect } from '@playwright/test';
import { note } from '../../lib/tags';
import { as, type Ctx } from './_rg';

// covers: RG-F6-001 .. RG-F6-004 (fix-agent F6: users create 5xx, absurd quantities, whitespace-only names)
const RUN = Date.now().toString(36);
const post = async (c: Ctx, p: string, body: unknown) => {
  const r = await c.api.post(p, { headers: c.h, data: body as any });
  const text = await r.text();
  let data: any = null;
  try { const j = JSON.parse(text); data = j && 'data' in j ? j.data : j; } catch { /* not json */ }
  return { status: r.status(), data, text };
};
const del = async (c: Ctx, p: string) => { try { await c.api.delete(p, { headers: c.h }); } catch { /* best effort */ } };

test.describe('F6 fixes', () => {
  test('[RG-F6-001] creating a viewer / inventory system user never answers 5xx @blocking @P0', async () => {
    note('F6 users', 'viewer and inventory roles are created (201) once the DB CHECK is migrated; before that they answer a clear 4xx, never 500');
    const c = await as('SUPERADMIN');
    for (const role of ['viewer', 'inventory']) {
      const email = `qa-f6-${role}-${RUN}@example.test`;
      const r = await post(c, 'users', { kind: 'system', email, fullName: `QA F6 ${role}`, password: `Zq9!${RUN}pwd`, systemRole: role });
      if (r.data?.id) await del(c, `users/${r.data.id}`);
      expect(r.status, `${role}: ${r.text.slice(0, 200)}`).toBeLessThan(500);
    }
  });

  test('[RG-F6-002] absurd quantity 1e9 is refused with a 4xx message (inbound/outbound/transfer) @blocking @P0', async () => {
    note('F6 validation', 'quantity above 1,000,000 → 400 VALIDATION_ERROR naming the field, never 5xx');
    const c = await as('SUPERADMIN');
    const z = '00000000-0000-4000-8000-000000009999';
    const a = await post(c, 'inventory/internal-transfer', { companyId: z, productId: z, fromLocationId: z, toLocationId: z, quantity: 1e9 });
    expect(a.status, a.text.slice(0, 200)).toBe(400);
    expect(a.text).toMatch(/quantity/i);
    const b = await post(c, 'inbound-orders', { companyId: z, expectedArrivalDate: new Date(Date.now() + 864e5).toISOString().slice(0, 10), lines: [{ productId: z, expectedQuantity: 1e9 }] });
    expect(b.status, b.text.slice(0, 200)).toBe(400);
    expect(b.text).toMatch(/expectedQuantity|quantity/i);
  });

  test('[RG-F6-003] whitespace-only warehouse name is refused (FB-03) @blocking @P0', async () => {
    note('F6 validation', 'POST warehouses with name "   " → 400; nothing is created');
    const c = await as('SUPERADMIN');
    const r = await post(c, 'warehouses', { name: '   ', code: `QA${RUN}`.slice(0, 10).toUpperCase() });
    if (r.data?.id) await del(c, `warehouses/${r.data.id}`);
    expect(r.status, r.text.slice(0, 200)).toBe(400);
  });

  test('[RG-F6-004] whitespace-only product name is refused (FB-03) @blocking @P0', async () => {
    note('F6 validation', 'POST products with name "   " → 400');
    const c = await as('SUPERADMIN');
    const z = '00000000-0000-4000-8000-000000009999';
    const r = await post(c, 'products', { companyId: z, name: '   ', sku: `QA-F6-${RUN}`.toUpperCase(), uom: 'piece' });
    if (r.data?.id) await del(c, `products/${r.data.id}`);
    expect(r.status, r.text.slice(0, 200)).toBe(400);
  });
});
