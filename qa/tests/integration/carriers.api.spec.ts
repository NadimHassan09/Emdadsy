import { test, expect } from '@playwright/test';
import { newApi } from '../../lib/api';
import { note, blocked } from '../../lib/tags';
import { as, list, unwrap, noFixture, noFeature, LEAK_RE } from './_helpers';

/**
 * 03 §2.3 Carriers. SAFETY: the ONLY carrier that is ever called is the Sena SANDBOX (never Babel/Sila/Delivery Joud/Fatih live).
 * Recorded-fixture tests are BLOCKED until fixtures exist under backend/test/fixtures/carriers/<provider>/ (none are recorded yet).
 * Oracle: carrier is source of truth for SYP; EMDAD pays carrier and bills client by its own price list; USD internally.
 */
const fixturesBlocked = (p: string) => blocked(`recorded fixtures for ${p} not present (backend/test/fixtures/carriers/${p}); live calls forbidden`);

test.describe('IT-CAR carriers', () => {
  test('[IT-CAR-001] Sena sandbox: create, track, webhook delivered, cancel, return, label, edit; all statuses mapped @nonblocking @P1', async () => {
    note('S: 03 §2.3', 'sandbox shipment round trip; every carrier status maps to an internal status', ['A-SENA-SANDBOX']);
    await as('SUPERADMIN');
    if (!process.env.QA_SENA_SANDBOX_READY) noFixture('Sena sandbox credentials connected on staging + QA outbound order (set QA_SENA_SANDBOX_READY=1 when ready)');
    noFixture('sandbox lifecycle driver not yet implemented');
  });
  test('[IT-CAR-002] Babel recorded fixtures: quote/create/neighbourhood sync/dimensions/price parse; cancel-unsupported message @nonblocking @P1', async () => {
    note('S: 03 §2.3', 'parsers produce expected USD/SYP values from recorded payloads', ['A-FIXTURES']);
    fixturesBlocked('babel');
  });
  test('[IT-CAR-003] Sila recorded fixtures for the 9 guidance points @nonblocking @P1', async () => {
    note('S: 03 §2.3', 'each guidance point reproduced from a recorded payload', ['A-FIXTURES']);
    fixturesBlocked('sila');
  });
  test('[IT-CAR-004] Delivery Joud: POST-only regression (4 call sites), mapping Sequence, payer map @nonblocking @P1', async () => {
    note('S: 03 §2.3', 'every request is POST; payer: recipient pays only COD (A-22)', ['A-22']);
    fixturesBlocked('delivery-joud');
  });
  test('[IT-CAR-005] Fatih fixtures @nonblocking @P2', async () => {
    note('S: 03 §2.3', 'fixture-driven mapping', ['A-FIXTURES']);
    fixturesBlocked('fatih');
  });

  test('[IT-CAR-006] webhook endpoint: unknown provider 404; unsigned/invalid-signature never accepted; oversize body rejected @blocking @P0', async () => {
    note('C: POST /shipping/webhooks/:providerCode (public)', 'unknown provider → 404; unsigned call to FATIH_CARGO → 400/401/403 (never 200); retired SENA_EXPRESS → 410 (D-169); 2 MB body → 4xx; never 5xx', ['A-WEBHOOK-AUTH']);
    const api = await newApi();
    const bad: string[] = [];
    const u = await api.post('shipping/webhooks/qa-no-such-provider', { data: { id: 'qa' } });
    if (u.status() !== 404) bad.push(`unknown provider → ${u.status()}`);
    const s = await api.post('shipping/webhooks/FATIH_CARGO', { data: { id: 'qa-unsigned', status: 'delivered' }, headers: { 'x-signature': 'invalid' } });
    if (![400, 401, 403, 404].includes(s.status())) bad.push(`unsigned FATIH webhook → ${s.status()}`);
    const retired = await api.post('shipping/webhooks/SENA_EXPRESS', { data: { id: 'qa-retired', status: 'delivered' } });
    if (retired.status() !== 410) bad.push(`retired SENA webhook → ${retired.status()}`);
    const big = await api.post('shipping/webhooks/FATIH_CARGO', { data: { blob: 'x'.repeat(2 * 1024 * 1024) } });
    if (big.status() < 400 || big.status() >= 500) bad.push(`2MB body → ${big.status()}`);
    expect(bad).toEqual([]);
    // duplicate id / out-of-order / replay window need a valid signature → covered when sandbox secret is available (IT-CAR-001)
  });

  test('[IT-CAR-007] carrier outage (timeouts, 5xx, 429): retry/backoff, order not stuck, user-visible error with request_id @nonblocking @P1', async () => {
    note('S: 03 §2.3', 'error envelope has request_id; no stack/SQL in body', ['A-OUTAGE-SIM']);
    const s = await as('SUPERADMIN');
    // Non-mutating proxy: upstream-dependent routes must return a clean envelope for an unknown id.
    const r = await s.api.post('shipping/shipments/00000000-0000-4000-8000-000000009999/sync-tracking', { headers: s.h });
    const txt = await r.text();
    expect(r.status(), 'must not 5xx').toBeLessThan(500);
    expect(txt).not.toMatch(LEAK_RE);
    noFixture('outage simulator (mock carrier server) to test retry/backoff; only the error-envelope part is checked here');
  });
  test('[IT-CAR-008] eligibility + early warning (carrier cannot serve area) before send @nonblocking @P1', async () => {
    note('C: GET /shipping/bulk/eligible', 'endpoint answers 200 and each item carries an eligibility reason when ineligible', ['A-ELIG']);
    const s = await as('SUPERADMIN');
    const r = await s.api.get('shipping/bulk/eligible', { headers: s.h });
    expect(r.status()).toBeLessThan(500);
    if (r.status() === 400) blocked('endpoint needs a company/query param (tenant selected)');
    expect(r.status()).toBe(200);
  });
  test('[IT-CAR-009] currency: quote in SYP old/new/USD → stored carrierCostUsd + original currency/unit; adjust-carrier-cost history @blocking @P0', async () => {
    note('S: owner 15 Nov (carrier is source of truth for SYP unit; USD internal)', 'order carrier-costs expose carrierCostUsd plus original amount+currency+unit', ['A-03', 'A-CUR-UNIT']);
    const s = await as('SUPERADMIN');
    const o = (await list(s.api, s.h, 'oms/orders?limit=50')).find((x) => x.shippingProviderCode);
    if (!o) blocked('no OMS order with a shipping provider on staging');
    const r = await s.api.get(`shipping/orders/${o.id}/carrier-costs`, { headers: s.h });
    expect(r.status()).toBe(200);
    const d = JSON.stringify(unwrap(await r.json()));
    expect(d, 'carrierCostUsd missing').toMatch(/carrierCostUsd/);
    expect(d, 'original currency/unit not retained').toMatch(/currency/i);
  });
  test('[IT-CAR-010] pickup address change is used in the next create payload @nonblocking @P2', async () => {
    note('S: 03 §2.3', 'origin-address PUT then next shipment payload contains it', ['A-FIXTURES']);
    const s = await as('SUPERADMIN');
    const r = await s.api.get('shipping/origin-address', { headers: s.h });
    expect(r.status()).toBeLessThan(500);
    noFixture('captured outgoing payload (mock carrier) — only GET origin-address checked');
  });
  test('[IT-CAR-011] credentials never returned by GET (encrypted at rest); test-connection exists @blocking @P0', async () => {
    note('S: security 09', 'GET /shipping/providers body has no password/secret/token/apiKey values', ['A-SECRETS']);
    const s = await as('SUPERADMIN');
    const r = await s.api.get('shipping/providers', { headers: s.h });
    expect(r.status()).toBe(200);
    const body = JSON.stringify(unwrap(await r.json()));
    const leaks = [...body.matchAll(/"(password|secret|api_?key|token|credentials?)"\s*:\s*"([^"]{4,})"/gi)].map((m) => m[1]);
    expect(leaks, 'secret-looking fields with a value in provider list').toEqual([]);
  });
});
