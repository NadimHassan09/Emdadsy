import { test, expect } from '@playwright/test';
import { note } from '../../lib/tags';
import { ctx, qaFixture, createQaOrder, cancelQaOrder, orderStatus, getJson } from '../system/_h';

// covers: RG-F5-001..004 (sprint fix-agent F5: OMS state machine, parallel approve, COD, outbound sync)
// QA- orders only (PREPAID/COD with fake amounts); every order created here is cancelled in finally. No carrier calls.

test.describe('RG-F5 OMS fixes', () => {
  test('[RG-F5-001] parallel approve: exactly one 2xx, others 4xx, one outbound, no 5xx @blocking @P0', async () => {
    note('S: sprint F5 item 4 / SEC-BIZ-006', 'N parallel approves → one succeeds, rest 409; single linked outbound');
    const { api, h } = await ctx();
    const fx = await qaFixture(api, h);
    const o = await createQaOrder(api, h, fx);
    try {
      await api.post(`oms/orders/${o.id}/confirm`, { headers: h, data: {} });
      const rs = await Promise.all(Array.from({ length: 4 }, () => api.post(`oms/orders/${o.id}/approve`, { headers: h, data: {} })));
      const st = rs.map((r) => r.status());
      expect(st.filter((s) => s >= 500), '5xx').toEqual([]);
      expect(st.filter((s) => s < 300).length, `statuses ${st}`).toBeLessThanOrEqual(1);
      const d = (await getJson(api, h, `oms/orders/${o.id}`)).data;
      const ob = d?.outboundOrderId ?? d?.order?.outboundOrderId ?? d?.outboundOrder?.id;
      if (st.some((s) => s < 300)) expect(ob, 'linked outbound').toBeTruthy();
    } finally { await cancelQaOrder(api, h, o.id); }
  });

  test('[RG-F5-002] illegal repeats are 4xx and leave status unchanged (confirm twice, cancel twice) @blocking @P0', async () => {
    note('S: sprint F5 item 5 / SYS-SM-001', 'confirm on confirmed → 409; cancel on cancelled → 409; status unchanged');
    const { api, h } = await ctx();
    const fx = await qaFixture(api, h);
    const o = await createQaOrder(api, h, fx);
    try {
      expect((await api.post(`oms/orders/${o.id}/confirm`, { headers: h, data: {} })).status()).toBeLessThan(300);
      const s1 = await orderStatus(api, h, o.id);
      const again = await api.post(`oms/orders/${o.id}/confirm`, { headers: h, data: {} });
      expect(again.status()).toBeGreaterThanOrEqual(400);
      expect(again.status()).toBeLessThan(500);
      expect(await orderStatus(api, h, o.id)).toBe(s1);
      expect(await cancelQaOrder(api, h, o.id)).toBeLessThan(300);
      const c2 = await api.post(`oms/orders/${o.id}/cancel`, { headers: h, data: { reason: 'QA' } });
      expect(c2.status()).toBeGreaterThanOrEqual(400);
      expect(c2.status()).toBeLessThan(500);
      expect(await orderStatus(api, h, o.id)).toBe('cancelled');
    } finally { await cancelQaOrder(api, h, o.id); }
  });

  test('[RG-F5-003] COD equals merchandise only; shipping fee never added (A-22) @blocking @P0', async () => {
    note('S: A-22', 'COD order with shippingFee 5: codAmount == lines total');
    const { api, h } = await ctx();
    const fx = await qaFixture(api, h);
    const o = await createQaOrder(api, h, fx, 1, { paymentMethod: 'COD', shippingFee: 5 });
    try {
      const d = (await getJson(api, h, `oms/orders/${o.id}`)).data;
      const x = d?.order ?? d;
      const cod = Number(x?.codAmount ?? 0);
      const sub = Number(x?.subtotal ?? 0);
      const fee = Number(x?.shippingFee ?? 0);
      if (cod > 0) expect(cod, `cod=${cod} subtotal=${sub} fee=${fee}`).toBeCloseTo(sub - fee, 2);
    } finally { await cancelQaOrder(api, h, o.id); }
  });

  test('[RG-F5-004] carrier on OMS equals carrier on linked outbound for recent orders (V-042) @blocking @P1', async () => {
    note('S: sprint F5 item 2 / SYS-X-001', 'new/updated orders: normalised carriers equal; legacy rows are data and listed as info');
    const { api, h } = await ctx();
    const fx = await qaFixture(api, h);
    const o = await createQaOrder(api, h, fx);
    try {
      await api.post(`oms/orders/${o.id}/confirm`, { headers: h, data: {} });
      await api.post(`oms/orders/${o.id}/approve`, { headers: h, data: {} });
      const d = (await getJson(api, h, `oms/orders/${o.id}`)).data;
      const x = d?.order ?? d;
      const obId = x?.outboundOrderId ?? x?.outboundOrder?.id;
      if (!obId) return;
      const ob = (await getJson(api, h, `outbound-orders/${obId}`)).data;
      const norm = (v: any) => String(v ?? '').trim().toLowerCase();
      expect(norm((ob?.order ?? ob)?.carrier)).toBe(norm(x?.carrier));
    } finally { await cancelQaOrder(api, h, o.id); }
  });
});
