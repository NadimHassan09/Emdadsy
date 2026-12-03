import { test, expect } from '@playwright/test';
import { newApi } from '../../lib/api';
import { note } from '../../lib/tags';
import { as } from './_rg';

// covers: RG-F3-001 .. RG-F3-006
/**
 * Fix pack F3 — body limits, webhook signatures, SSRF. Payloads bounded (<= 6 MB), QA- data only, no real carriers.
 */
const big = (mb: number) => 'x'.repeat(Math.floor(mb * 1024 * 1024));
const envelope = (b: any) => b && b.success === false && b.error && typeof b.error.code === 'string';

test.describe('RG F3 — hardening', () => {
  test('[RG-F3-001] oversized JSON body on a public route returns 413/400 envelope, not 500 @blocking @P0', async () => {
    note('S: sprint F3 #1', '5 MB body → 413 (or 400) with {success:false,error}');
    const api = await newApi();
    const r = await api.post('forms/submit', { data: { name: 'QA-big', notes: big(5) } });
    expect([400, 413]).toContain(r.status());
    expect(envelope(await r.json().catch(() => null))).toBe(true);
  });

  test('[RG-F3-002] malformed JSON returns 400 envelope, not 500 @blocking @P0', async () => {
    note('S: sprint F3 #5', 'broken JSON → 400');
    const api = await newApi();
    const r = await api.post('forms/submit', { headers: { 'content-type': 'application/json' }, data: '{"a":' });
    expect(r.status()).toBe(400);
    expect(envelope(await r.json().catch(() => null))).toBe(true);
  });

  test('[RG-F3-003] oversized body on an authenticated route returns 413/400 @blocking @P0', async () => {
    note('S: sprint F3 #1 (IT-CAR-006 / SEC-INP)', '2 MB body → 413/400, never 500');
    const c = await as('SUPERADMIN');
    const r = await c.api.post('shipping/fx/test-source', { headers: c.h, data: { customJsonPath: big(2) } });
    expect([400, 413]).toContain(r.status());
  });

  test('[RG-F3-004] unsigned Delivery Joud webhook is rejected @blocking @P0', async () => {
    note('S: sprint F3 #3', 'no signature → 401/403');
    const api = await newApi();
    const r = await api.post('shipping/webhooks/delivery_joud', { data: { awb: 'QA-0', status: 'delivered' } });
    expect([401, 403]).toContain(r.status());
    const bad = await api.post('shipping/webhooks/delivery_joud', {
      headers: { 'x-signature': 'deadbeef' },
      data: { awb: 'QA-0', status: 'delivered' },
    });
    expect([401, 403]).toContain(bad.status());
  });

  test('[RG-F3-005] FX test-source rejects loopback / private / metadata / non-https URLs with 400 @blocking @P0', async () => {
    note('S: sprint F3 #4 (SSRF); FIN-0221 / D-061 removed the test-source endpoint', 'each blocked URL → 400, or 404 now that the endpoint is retired; never fetched');
    const c = await as('SUPERADMIN');
    for (const u of [
      'https://127.0.0.1/rate', 'https://localhost/rate', 'https://169.254.169.254/latest/meta-data',
      'https://10.0.0.1/x', 'https://172.16.0.1/x', 'https://192.168.1.1/x', 'https://[::1]/x', 'https://[fd00::1]/x',
      'http://example.com/x',
    ]) {
      const r = await c.api.post('shipping/fx/test-source', {
        headers: c.h,
        data: { autoSourceKind: 'custom', customUrl: u },
      });
      expect([400, 404], u).toContain(r.status());
    }
  });

  test('[RG-F3-006] client webhook URL pointing to private/localhost is rejected with 400 @blocking @P0', async () => {
    note('S: sprint F3 #4', 'POST client/webhooks with private URL → 400 (or 403 if role cannot manage webhooks)');
    const c = await as('CLIENTADMIN');
    for (const u of ['https://127.0.0.1/hook', 'https://localhost/hook', 'https://169.254.169.254/', 'http://example.com/hook']) {
      const r = await c.api.post('client/webhooks', { headers: c.h, data: { url: u } });
      expect([400, 403], u).toContain(r.status());
      expect(r.status(), u).not.toBe(201);
    }
  });
});
