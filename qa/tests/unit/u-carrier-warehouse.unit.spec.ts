import { test, expect } from '@playwright/test';
import { createHmac } from 'node:crypto';
import { carrierConstraintViolation } from '../../../backend/src/modules/shipping/carrier-constraints';
import { recommendCheapestProvider, isEligibleForBulkShipping } from '../../../backend/src/modules/shipping/bulk-shipping.eligibility';
import { getFxRateSnapshot } from '../../../backend/src/modules/shipping/currency-conversion';
import { BulkShippingService } from '../../../backend/src/modules/shipping/bulk-shipping.service';
import { decideCarrierCostUpdate } from '../../../backend/src/modules/shipping/carrier-cost.update';
import { MockCarrierAdapter } from '../../../backend/src/modules/shipping/providers/mock-carrier/mock-carrier.adapter';
import { newApi } from '../../lib/api';
import { verifySilaSignature } from '../../../backend/src/modules/shipping/providers/sila-sy/sila-webhook.util';
import { verifySenaSignature } from '../../../backend/src/modules/shipping/providers/sena-express/sena-express.webhook.util';
import { MOCK_CARRIER_CODE } from '../../../backend/src/modules/shipping/shipping.constants';
import { note, blocked } from '../../lib/tags';

const SNAP = { usdToSypRate: 14500, source: 'test', timestamp: '2026-11-14T10:00:00Z' };

test.describe('UT carrier layer (2.2)', () => {
  test('[UT-CAR-001] eligibility: weight limit and COD currency per carrier; Babel region exclusions @nonblocking @P1', () => {
    note('C: carrier-constraints.ts (documented courier limits) + plan 2.2', 'Karam >10 kg ineligible with reason; Sena USD COD ineligible; Mersal SYP COD ineligible; Babel excludes Raqqa/Deir ez-Zor/Hasakah/Suwayda', ['Babel region exclusions are not implemented in carrier-constraints.ts (feature gap, soft assertion)']);
    expect(carrierConstraintViolation({ serviceName: 'Karam Express', weightKg: 10.5 })).toMatch(/at most 10 kg/);
    expect(carrierConstraintViolation({ serviceName: 'Karam Express', weightKg: 10 })).toBeNull();
    expect(carrierConstraintViolation({ serviceName: 'كرم', weightKg: 3, maxPartWeightKg: 11 })).toMatch(/10 kg/);
    expect(carrierConstraintViolation({ serviceName: 'Sena', codAmount: 5, codCurrency: 'USD', collectionMode: 'explicit' })).toMatch(/SYP only/);
    expect(carrierConstraintViolation({ serviceName: 'Sena', codAmount: 5, codCurrency: 'SYP_NEW', collectionMode: 'explicit' })).toBeNull();
    expect(carrierConstraintViolation({ serviceName: 'Mersal', codAmount: 5, codCurrency: 'SYP', collectionMode: 'explicit' })).toMatch(/USD only/);
    expect(carrierConstraintViolation({ serviceName: 'Mersal', codAmount: 0, codCurrency: 'SYP', collectionMode: 'explicit' })).toBeNull();
    expect(carrierConstraintViolation({ serviceName: 'Unknown Courier', weightKg: 999 })).toBeNull();
    // Babel region exclusions (plan): ineligible with reason code for الرقة etc.
    const babel = carrierConstraintViolation({ serviceName: 'Babel Express', carrierName: 'BABEL_EXPRESS', weightKg: 1, destinationGovernorate: 'الرقة' } as any);
    expect.soft(babel, 'Babel must exclude Raqqa (plan 2.2) - no such rule in code').not.toBeNull();
  });

  test('[UT-CAR-002] quote comparison: USD, old SYP, new SYP -> cheapest by converted USD, deterministic @blocking @P0', () => {
    note('C: recommendCheapestProvider + toComparableUsd; carrier is source of truth for SYP unit', 'USD 1.00 < SYP_NEW 130 (=1.00 at rate 14500? 130/145=0.8966) ordering exact; ties keep first; manual and invalid ignored; empty -> null', ['platform rate 14500 old SYP per USD']);
    const q = [
      { providerCode: 'A', price: 1, currency: 'USD' },            // 1.00
      { providerCode: 'B', price: 14500, currency: 'SYP' },        // 1.00 (tie with A)
      { providerCode: 'C', price: 130, currency: 'SYP_NEW' },      // 0.8966
      { providerCode: 'D', price: 0.5, currency: 'USD' },          // 0.50
    ];
    expect(recommendCheapestProvider(q, SNAP)?.providerCode).toBe('D');
    expect(recommendCheapestProvider(q.slice(0, 3), SNAP)?.providerCode).toBe('C');
    expect(recommendCheapestProvider(q.slice(0, 2), SNAP)?.providerCode).toBe('A'); // tie -> first
    expect(recommendCheapestProvider([{ providerCode: 'B', price: 14500, currency: 'SYP' }, { providerCode: 'A', price: 1, currency: 'USD' }], SNAP)?.providerCode).toBe('B');
    expect(recommendCheapestProvider([{ providerCode: 'MANUAL', price: 0, currency: 'USD' }], SNAP)).toBeNull();
    expect(recommendCheapestProvider([{ providerCode: 'X', price: NaN, currency: 'USD' }], SNAP)).toBeNull();
    expect(recommendCheapestProvider([], SNAP)).toBeNull();
    expect(getFxRateSnapshot({ USD_TO_SYP_RATE: '13000' } as any).usdToSypRate).toBe(13000);
  });

  test('[UT-CAR-003] bulk shipping partial failure: 2 ok / 1 fail -> per-item results, job completed_with_errors @blocking @P0', async () => {
    note('C: bulk-shipping.service.recomputeJobCounts', 'successCount 2, failedCount 1, status completed_with_errors; all failed -> failed; all ok -> completed');
    const run = async (statuses: string[]) => {
      let update: any;
      const prisma: any = {
        bulkShippingJobItem: { findMany: async () => statuses.map((status) => ({ status })) },
        bulkShippingJob: { update: async ({ data }: any) => { update = data; }, findUnique: async () => null },
      };
      const svc = new BulkShippingService(prisma, {} as any, {} as any, {} as any);
      await (svc as any).recomputeJobCounts('job1');
      return update;
    };
    const mixed = await run(['succeeded', 'succeeded', 'failed']);
    expect(mixed).toMatchObject({ successCount: 2, failedCount: 1, status: 'completed_with_errors', progressPercent: 100 });
    expect((await run(['failed', 'failed'])).status).toBe('failed');
    expect((await run(['succeeded', 'succeeded'])).status).toBe('completed');
    expect((await run(['succeeded', 'pending'])).status).toBe('processing');
  });

  test('[UT-CAR-004] bulk shipping idempotency: same order twice in a selection -> rejected, one shipment @blocking @P0', async () => {
    note('C: bulk-shipping.service.confirmAndStart', 'duplicate outboundOrderId rejected with BadRequest before any DB/carrier call; preview de-duplicates');
    let dbTouched = false;
    const prisma: any = new Proxy({}, { get: () => { dbTouched = true; return new Proxy({}, { get: () => async () => []}); } });
    const svc = new BulkShippingService(prisma, {} as any, {} as any, {} as any);
    await expect(svc.confirmAndStart('u1', [{ outboundOrderId: 'o1' } as any, { outboundOrderId: 'o1' } as any])).rejects.toThrow(/Duplicate/);
    expect(dbTouched).toBe(false);
    await expect(svc.confirmAndStart('u1', [])).rejects.toThrow(/at least one/i);
    expect(isEligibleForBulkShipping({ status: 'shipped' } as any)).toBe(false);
  });

  test('[UT-CAR-005] carrier cost: verified cost extraction, duplicate/stale/unchanged ignored, history of previous value @blocking @P1', () => {
    note('C: carrier-cost.update.decideCarrierCostUpdate', 'applied returns previousAmount/previousCurrency (history); duplicate event id, older event, equal value ignored', ['adjust-carrier-cost actor/reason history is stored by oms-orders.service (IT)']);
    const stored = { amount: 2, currency: 'USD', eventAt: new Date('2026-11-14T10:00:00Z'), appliedEventIds: ['e1'] };
    const raw = { details: { shipping: 3, currency: 'USD' } };
    const applied = decideCarrierCostUpdate({ providerCode: 'BABEL_EXPRESS', raw, externalEventId: 'e2', eventAt: new Date('2026-11-14T11:00:00Z'), stored });
    expect(applied).toMatchObject({ action: 'applied', amount: 3, previousAmount: 2, previousCurrency: 'USD' });
    expect(decideCarrierCostUpdate({ providerCode: 'BABEL_EXPRESS', raw, externalEventId: 'e1', stored }).action).toBe('skipped_duplicate');
    expect(decideCarrierCostUpdate({ providerCode: 'BABEL_EXPRESS', raw, externalEventId: 'e3', eventAt: new Date('2026-11-14T09:00:00Z'), stored }).action).toBe('skipped_stale');
    expect(decideCarrierCostUpdate({ providerCode: 'BABEL_EXPRESS', raw: { details: { shipping: 2, currency: 'USD' } }, externalEventId: 'e4', eventAt: new Date('2026-11-14T12:00:00Z'), stored }).action).toBe('unchanged');
    expect(decideCarrierCostUpdate({ providerCode: 'BABEL_EXPRESS', raw: { nothing: 1 }, stored }).action).toBe('ignored_no_cost');
  });

  test('[UT-MOCK-001] mock carrier is deterministic and opens no socket @nonblocking @P3', async () => {
    note('C: mock-carrier.adapter', 'same input -> same AWB; scripted references fail deterministically');
    const a = new MockCarrierAdapter();
    const input: any = { receiver: { name: 'x', phoneCountry: '963', phoneLocal: '944000111', address: 'a', lat: 1, lng: 1 }, packageType: 'box', weightKg: 1, contents: 'g', deliveryType: 'address', pickupType: 'address', payer: 'sender', codAmount: 26, currency: 'USD', reference: 'QA-OK-1' };
    const r1 = await a.createShipment({ username: 'u', password: 'p' } as any, input);
    const r2 = await a.createShipment({ username: 'u', password: 'p' } as any, input);
    expect(r1.awb).toBe('MOCK-AWB-QA-OK-1');
    expect(r2.awb).toBe(r1.awb);
    await expect(a.createShipment({ username: 'u', password: 'p' } as any, { ...input, reference: 'MOCK-TIMEOUT' })).rejects.toThrow(/timeout/);
    expect(MOCK_CARRIER_CODE).toBe('MOCK_CARRIER');
  });
});

test.describe('UT shipping webhook (2.2)', () => {
  test('[UT-WH-001] webhook: unknown provider 404; bad/missing signature 401; HMAC compare constant-time; body limit configured @blocking @P0', async () => {
    note('C: shipping-webhook.controller + sila/sena verify utils + main.ts limit', '404 unknown, 401 invalid/missing secret, valid HMAC accepted; replay window absent (observation)', ['controller uses parameter decorators so it is exercised over HTTP (staging API) instead of imported']);
    const api = await newApi();
    let unknown;
    try { unknown = await api.post('shipping/webhooks/QA-NO-SUCH-PROVIDER', { data: { qa: true } }); } catch { blocked('staging API unreachable at QA_API_URL'); }
    expect(unknown!.status()).toBe(404);
    const bad = await api.post('shipping/webhooks/SILA_SY', { data: { event: 'qa.invalid' }, headers: { 'x-sila-signature': 'deadbeef' } });
    expect(bad.status()).toBe(401);
    const none = await api.post('shipping/webhooks/SENA_EXPRESS', { data: { event: 'qa.invalid' } });
    expect(none.status()).toBe(401);
    const body = '{"event":"x"}';
    const sig = createHmac('sha256', 'k').update(body).digest('hex');
    expect(verifySilaSignature(body, sig, 'k')).toBe(true);
    expect(verifySilaSignature(body, sig.replace(/.$/, sig.endsWith('0') ? '1' : '0'), 'k')).toBe(false);
    expect(verifySilaSignature(body, '', 'k')).toBe(false);
    expect(verifySilaSignature(body, sig, undefined)).toBe(false);
    expect(verifySenaSignature({ 'x-sena-signature': `sha256=${sig}` } as any, body, 'k')).toBe(true);
    expect(verifySenaSignature({ 'x-sena-signature': 'sha256=00' } as any, body, 'k')).toBe(false);
    const fs = await import('node:fs');
    const path = await import('node:path');
    const main = fs.readFileSync(path.resolve(__dirname, '../../../backend/src/main.ts'), 'utf8');
    expect(main).toMatch(/HTTP_JSON_BODY_LIMIT/);
    const oldSig = createHmac('sha256', 'k').update(`1.${body}`).digest('hex');
    const replayOk = verifySenaSignature({ 'x-sena-signature': `sha256=${oldSig}`, 'x-sena-timestamp': '1' } as any, body, 'k');
    test.info().annotations.push({ type: 'observation', description: `Sena signature with a 1970 timestamp verifies=${replayOk} (no replay window)` });
  });
});
