import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { note, blocked } from '../../lib/tags';
import { REPO, src, has, jestProblems, as, getJson } from './_rg';

// covers: RG-002, RG-003, RG-005, RG-007, RG-010, RG-011, RG-012, RG-013, RG-014, RG-015, RG-016, RG-017, RG-018, RG-019, RG-020, RG-022, RG-023, RG-033, RG-036
/**
 * Regression pack 06 §3 — defects D-001…D-048 that can be re-proven WITHOUT credentials:
 * backend unit suites (one cached jest run), data lint and source-level guards.
 * Source-level guards are weaker than behaviour tests; each note says what stronger test is still wanted.
 */
test.describe.configure({ timeout: 900_000 });

const HIERARCHY = [
  'shared/syria-locations/syria-address-hierarchy.json',
  'frontend/src/data/syria-address-hierarchy.json',
  'client-frontend/src/data/syria-address-hierarchy.json',
  'backend/src/modules/client-portal/external-api/syria-address-hierarchy.json',
  'backend/src/data/syria-locations/syria-address-hierarchy.json',
];

function strings(o: any, out: string[] = []): string[] {
  if (typeof o === 'string') out.push(o);
  else if (Array.isArray(o)) o.forEach((x) => strings(x, out));
  else if (o && typeof o === 'object') for (const [k, v] of Object.entries(o)) { out.push(k); strings(v, out); }
  return out;
}

test.describe('RG defects — static / unit', () => {
  test('[RG-002] bulk shipping: a carrier with no quote cannot be selected for an order (D-002) @blocking @P1', async () => {
    note('S: 06 RG-002 / QA_TRACKER D-002', 'bulk-shipping selection + eligibility unit suites pass; the service filters carriers without a quote');
    expect(await jestProblems(['shipping/bulk-shipping.selection', 'shipping/bulk-shipping.eligibility'])).toEqual([]);
    const s = src('backend/src/modules/shipping/bulk-shipping.service.ts');
    expect(/quote|price/i.test(s), 'bulk shipping service must reason about quotes').toBeTruthy();
  });

  test('[RG-003] Syria hierarchy JSON: no CRLF in keys/values, no leading/trailing spaces, all 5 copies identical (D-003) @blocking @P2', async () => {
    note('S: 06 RG-003 / D-003', 'every key and string value: no \\r \\n, no leading/trailing whitespace; copies byte-identical after JSON parse');
    const bad: string[] = [];
    const parsed: string[] = [];
    for (const f of HIERARCHY) {
      if (!has(f)) { bad.push(`${f}: missing`); continue; }
      const j = JSON.parse(src(f));
      parsed.push(JSON.stringify(j));
      for (const s of strings(j)) if (/[\r\n]/.test(s) || s !== s.trim()) bad.push(`${f}: ${JSON.stringify(s)}`);
    }
    expect(bad.slice(0, 20), 'dirty strings').toEqual([]);
    expect(new Set(parsed).size, 'the 5 copies of the hierarchy differ (drift)').toBe(1);
  });

  test('[RG-005] Babel rate error for an address without neighbourhood is human-readable (D-006) @blocking @P2', async () => {
    note('S: 06 RG-005 / D-006', 'shipping error classifier + babel suites pass; the raw adapter text is mapped by classifyShippingError to an actionable message');
    expect(await jestProblems(['shipping/shipping-error', 'providers/babel-express'])).toEqual([]);
    const err = src('backend/src/modules/shipping/shipping-error.ts');
    expect(/neighbourhood/i.test(err) && /requiredAction/.test(err), 'classifier must map neighbourhood failures to a requiredAction').toBeTruthy();
  });

  test('[RG-007] zero-priced quote is never recommended and sorts last; Sena out-of-zone not priced 0 (D-008/D-022) @blocking @P1', async () => {
    note('S: 06 RG-007 / D-008, D-022', 'sena mapper + bulk eligibility unit suites pass; matchSenaZone no longer falls back to zones[0] when several zones exist');
    expect(await jestProblems(['providers/sena-express', 'shipping/bulk-shipping.eligibility'])).toEqual([]);
    const m = src('backend/src/modules/shipping/providers/sena-express/sena-express.mapper.ts');
    expect(/zones\.length === 1 \? zones\[0\] : null/.test(m), 'source guard'.concat(' — expected ', String(/zones\.length === 1 \? zones\[0\] : null/))).toBeTruthy();
  });

  test('[RG-010] error toast stays 9 s, has a dismiss button and is wide (D-011) @blocking @P3', async () => {
    note('S: 06 RG-010 / D-011', 'ToastProvider: error duration 9000, ✕ dismiss, width class w-96 (component test still wanted)');
    const t = src('frontend/src/components/ToastProvider.tsx');
    expect(/error:\s*9000/.test(t), 'source guard'.concat(' — expected ', String(/error:\s*9000/))).toBeTruthy();
    expect(/w-96/.test(t), 'source guard'.concat(' — expected ', String(/w-96/))).toBeTruthy();
    expect(/dismiss\(/.test(t), 'dismiss (✕) control'.concat(' — expected ', String(/dismiss\(/))).toBeTruthy();
    expect(/✕|×|&times;|aria-label=.{0,20}(dismiss|close)/i.test(t), 'source guard'.concat(' — expected ', String(/✕|×|&times;|aria-label=.{0,20}(dismiss|close)/i))).toBeTruthy();
  });

  test('[RG-011] approve with no fee group → clear message; sidebar link + uncovered-governorates warning exist (D-012) @blocking @P1', async () => {
    note('S: 06 RG-011 / D-012', 'backend message names the fix; page shows amber warning counting governorates without an active rate; sidebar links to /shipping/fee-rates');
    const svc = src('backend/src/modules/shipping/shipping-fee.service.ts');
    expect(/No active shipping fee rate covers this destination\. Add it to a pricing group or activate/.test(svc), 'source guard'.concat(' — expected ', String(/No active shipping fee rate covers this destination\. Add it to a pricing group or activate/))).toBeTruthy();
    const page = src('frontend/src/pages/shipping/ShippingFeeRatePage.tsx');
    expect(/uncoveredGovs\.length > 0/.test(page), 'source guard'.concat(' — expected ', String(/uncoveredGovs\.length > 0/))).toBeTruthy();
    const nav = src('frontend/src/lib/rbac.ts');
    expect(/shipping\/fee-rates/.test(nav), 'sidebar link to /shipping/fee-rates'.concat(' — expected ', String(/shipping\/fee-rates/))).toBeTruthy();
  });

  test('[RG-011-API] fee preview for an uncovered destination fails with a readable 4xx, never 5xx (D-012) @blocking @P1', async () => {
    note('S: 06 RG-011', 'POST shipping/fee-rates/preview for a non-existent governorate → 400 with human message', ['no mutation: preview only']);
    const c = await as('SUPERADMIN');
    const r = await c.api.post('shipping/fee-rates/preview', { headers: c.h, data: { scope: 'local', governorate: 'QA-NO-SUCH-GOVERNORATE', weightKg: 1 } });
    expect(r.status(), await r.text()).toBeLessThan(500);
    expect([200, 400, 404, 422]).toContain(r.status());
    if (r.status() >= 400) expect(await r.text()).toMatch(/[A-Za-z؀-ۿ ]{12,}/);
  });

  test('[RG-012] rate request carries COD currency; Sena only if currency supported; carrier amounts keep their unit; new/old SYP 1:100 (D-013/D-017) @blocking @P0', async () => {
    note('S: 06 RG-012 / D-013, D-017; owner 15 Nov (new SYP only with carriers; carrier is source of truth for unit)', 'currency/COD/rate unit suites pass; the 100:1 constant exists');
    expect(await jestProblems(['shipping/carrier-currency', 'shipping/currency-conversion', 'shipping/provider-cod', 'shipping/shipping-rate.util'])).toEqual([]);
    const all = ['carrier-currency.ts', 'currency-conversion.ts'].map((f) => path.join(REPO, 'backend/src/modules/shipping', f)).filter((f) => fs.existsSync(f)).map((f) => fs.readFileSync(f, 'utf8')).join('\n');
    expect(/\b100\b/.test(all), 'old→new SYP factor 100'.concat(' — expected ', String(/\b100\b/))).toBeTruthy();
  });

  test('[RG-013] failed-send banner never shows the packed [[se:{…}]] JSON (D-014) @blocking @P2', async () => {
    note('S: 06 RG-013 / D-014', 'the UI component that receives the packed message strips/parses the [[se:…]] marker before rendering (component test still wanted)');
    const ui = src('frontend/src/components/shipping/ShipmentErrorActions.tsx');
    expect(ui.includes('\\[\\[se:'), 'ShipmentErrorActions must parse/strip the [[se:…]] block').toBeTruthy();
    const raw = ['frontend/src/components/orders/AdminOutboundOrderSummary.tsx', 'frontend/src/components/shipping/BulkShippingProcessingModal.tsx', 'frontend/src/components/orders/ShippingDetailsStageCard.tsx', 'frontend/src/components/oms/OmsSingleShippingModal.tsx', 'frontend/src/pages/shipping/ShippingCompaniesPage.tsx']
      .filter((f) => /lastErrorSafe/.test(src(f)) && !/parsePackedShipmentError|ShipmentErrorActions|unpackShippingError/.test(src(f)));
    expect(raw, 'components rendering lastErrorSafe without stripping the packed [[se:…]] block').toEqual([]);
    expect(await jestProblems(['shipping/shipping-error'])).toEqual([]);
  });

  test('[RG-014] COD FX uses the configured source with a CDN fallback, and the source is recorded (D-015) @blocking @P1', async () => {
    note('S: 06 RG-014 / D-015', 'FX_AUTO_URLS has ≥2 mirrors tried in order; fx-source/custom-config suites pass; shipment meta records the fx source');
    expect(await jestProblems(['shipping/fx-source', 'shipping/fx-custom-config'])).toEqual([]);
    const fx = src('backend/src/modules/shipping/fx-source.ts');
    expect((fx.match(/https:\/\/[^'"]+usd\.min\.json/g) ?? []).length).toBeGreaterThanOrEqual(2);
    const ship = src('backend/src/modules/shipping/shipping.service.ts');
    expect(/fx.?source|fxSource|rateSource/i.test(ship), 'shipping.service must record the FX source on the shipment').toBeTruthy();
  });

  test('[RG-015] carrier webhook events show "Carrier webhook", not an admin name (D-016) @blocking @P3', async () => {
    note('S: 06 RG-015 / D-016', 'oms-dashboard maps createdBy==null → "Carrier webhook"');
    expect(/createdBy == null \? 'Carrier webhook'/.test(src('backend/src/modules/oms/oms-dashboard.service.ts')), 'source guard'.concat(' — expected ', String(/createdBy == null \? 'Carrier webhook'/))).toBeTruthy();
  });

  test('[RG-016] mouse wheel over the new-order map does not zoom / trap page scroll (D-018) @blocking @P2', async () => {
    note('S: 06 RG-016 / D-018', 'DeliveryLocationMap (used by OmsOrderCreatePage + OmsOrderFormModal) has scrollWheelZoom={false}', ['ShippingReceiverLocationMap enables wheel zoom when not disabled — reported as annotation, see ResolvedDeliveryLocationPreview']);
    for (const f of ['frontend/src/components/DeliveryLocationMap.tsx', 'frontend/src/components/shipping/ResolvedDeliveryLocationPreview.tsx']) {
      expect(/scrollWheelZoom=\{false\}/.test(src(f)), f).toBeTruthy();
    }
    const other = src('frontend/src/components/shipping/ShippingReceiverLocationMap.tsx');
    if (/scrollWheelZoom=\{!disabled\}/.test(other)) test.info().annotations.push({ type: 'finding', description: 'ShippingReceiverLocationMap enables wheel zoom (scrollWheelZoom={!disabled}) — same trap class as D-018' });
  });

  test('[RG-017] shipping form dimensions come from the product (100×50×50), not 10×10×10 (D-019) @blocking @P2', async () => {
    note('S: 06 RG-017 / D-019', 'buildCarrierShippingFormFromOrder reads product dims first and only then falls back to 10 (vitest on the function still wanted)');
    const f = src('frontend/src/components/shipping/carrier-shipping-form.ts');
    expect(/Pick dimensions from the first product line that has them/.test(f), 'source guard'.concat(' — expected ', String(/Pick dimensions from the first product line that has them/))).toBeTruthy();
    expect(/Number\.isFinite\(widthCm\) && widthCm > 0 \? widthCm : 10/.test(f), 'source guard'.concat(' — expected ', String(/Number\.isFinite\(widthCm\) && widthCm > 0 \? widthCm : 10/))).toBeTruthy();
  });

  test('[RG-018] cancel (Babel) shows a yellow "cancelled locally" notice, not a red "send failed" banner (D-021) @blocking @P3', async () => {
    note('S: 06 RG-018 / D-021', 'both components render the warning variant for locally cancelled shipments');
    for (const f of ['frontend/src/components/oms/OmsSingleShippingModal.tsx', 'frontend/src/components/orders/ShippingDetailsStageCard.tsx']) {
      expect(/Cancelled locally/.test(src(f)), f).toBeTruthy();
    }
  });

  test('[RG-019] quote age chip + refresh; manual price override audited (D-023) @blocking @P2', async () => {
    note('S: 06 RG-019 / D-023', 'ShippingCarrierCards shows "Quoted N min ago" + refresh; quote-freshness suite passes; override audit asserted in IT');
    expect(/Quoted \{quoteAge\}/.test(src('frontend/src/components/shipping/ShippingCarrierCards.tsx')), 'source guard'.concat(' — expected ', String(/Quoted \{quoteAge\}/))).toBeTruthy();
    expect(await jestProblems(['shipping/quote-freshness'])).toEqual([]);
    const adj = src('backend/src/modules/oms/oms-orders.service.ts');
    expect(/adjustCarrierCost[\s\S]{0,4000}(audit|timeline|createEvent)/i.test(adj), 'carrier-cost / price override must be audited').toBeTruthy();
  });

  test('[RG-020] user text is escaped in waybill, GRN, DN, contract, invoice, instruction sheet, COD PDF (D-024/D-026) @blocking @P0', async () => {
    note('S: 06 RG-020 / D-024, D-026', 'PDF templates use Handlebars auto-escape ({{{ only in layout shell); waybill/instruction/COD unit suites pass', ['an injection round-trip IT (create order with <script> text, render PDF) is still wanted']);
    expect(await jestProblems(['oms/oms-waybill', 'oms/oms-instruction-sheet', 'oms/oms-batch-instruction', 'cod/cod-export'])).toEqual([]);
    const dir = path.join(REPO, 'backend/src/pdf/templates');
    const raw: string[] = [];
    for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.html') && x !== 'layout.html')) {
      if (/\{\{\{/.test(fs.readFileSync(path.join(dir, f), 'utf8'))) raw.push(f);
    }
    expect(raw, 'templates with unescaped {{{ }}} output').toEqual([]);
    expect(/export function esc\(/.test(src('backend/src/modules/oms/oms-instruction-sheet.ts')), 'source guard'.concat(' — expected ', String(/export function esc\(/))).toBeTruthy();
  });

  test('[RG-022] backend unit baseline is green: 158 suites / 990 tests, 4 GB heap (D-027/D-037/D-004) @blocking @P1', async () => {
    note('S: 06 RG-022 / D-004, D-027, D-037', 'package.json runs jest with --max-old-space-size=4096; ≥158 *.unit.spec.ts suites exist; the targeted suites run in this pack are green. Full run: QA_RUN_FULL_JEST=1', ['QA_RUN_FULL_JEST=1 executes the whole suite (slow)']);
    const pkg = JSON.parse(src('backend/package.json'));
    expect(pkg.scripts.test).toMatch(/max-old-space-size=4096/);
    let count = 0;
    const walk = (d: string) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else if (/\.unit\.spec\.ts$/.test(e.name)) count++; } };
    walk(path.join(REPO, 'backend/src'));
    expect(count, 'unit suites found').toBeGreaterThanOrEqual(158);
    expect(await jestProblems(['shipping/bulk-shipping', 'oms/oms-waybill', 'oms/oms-instruction-sheet', 'shipping/shipping-provider.registry'])).toEqual([]);
    if (process.env.QA_RUN_FULL_JEST === '1') {
      test.setTimeout(1_800_000);
      const { execFileSync } = await import('node:child_process');
      expect(() => execFileSync('npx', ['jest', '--runInBand'], { cwd: path.join(REPO, 'backend'), env: { ...process.env, NODE_OPTIONS: '--max-old-space-size=4096' }, stdio: 'pipe', timeout: 1_700_000 })).not.toThrow();
    }
  });

  test('[RG-023] putaway picker lists only valid location types; during putaway only destinations are editable (D-028/D-029) @blocking @P1', async () => {
    note('S: 06 RG-023 / D-028, D-029', 'putaway-destination suite passes (storage/fridge/quarantine/scrap of the plan warehouse only); backend has the putaway-open plan edit path');
    expect(await jestProblems(['orders/putaway-destination'])).toEqual([]);
    const util = src('backend/src/modules/orders/execution-plan.util.ts');
    const decl = util.match(/PUTAWAY_DESTINATION_LOCATION_TYPES[^\n]*?=\s*\[([^\]]*)\]/)?.[1] ?? '';
    expect(decl, 'allowed putaway destination types').not.toBe('');
    expect(/packing|staging|receiving/i.test(decl), `putaway destinations must not include packing/dock types: ${decl}`).toBeFalsy();
  });

  test('[RG-033] Delivery Joud: areas parsed from `response`, payer map exists, Sequence stored as AWB, all calls POST (D-044/D-045/D-046) @blocking @P1', async () => {
    note('S: 06 RG-033 / D-044, D-045, D-046', 'joud mapper suite passes; shipping-payer maps DELIVERY_JOUD and FATIH_CARGO to sender; adapter never issues GET');
    expect(await jestProblems(['providers/delivery-joud'])).toEqual([]);
    const payer = src('frontend/src/lib/shipping-payer.ts');
    expect(/case CARRIER_CODES\.DELIVERY_JOUD:/.test(payer), 'source guard'.concat(' — expected ', String(/case CARRIER_CODES\.DELIVERY_JOUD:/))).toBeTruthy();
    expect(/case CARRIER_CODES\.FATIH_CARGO:/.test(payer), 'source guard'.concat(' — expected ', String(/case CARRIER_CODES\.FATIH_CARGO:/))).toBeTruthy();
    const ad = src('backend/src/modules/shipping/providers/delivery-joud/delivery-joud.adapter.ts');
    expect(/method:\s*'GET'|\.get\(/.test(ad), 'Joud adapter must POST only').toBeFalsy();
  });

  test('[RG-036] every defect D-049+ in QA_TRACKER has its own regression row @nonblocking @P2', async () => {
    note('S: 06 RG-036', 'each tracker row with id > D-048 is referenced in docs/testing/06 or in a qa/tests/regression spec');
    const tracker = src('docs/handover/QA_TRACKER.md');
    const ids = [...new Set([...tracker.matchAll(/\| (D-(\d{3,4})) \|/g)].filter((m) => Number(m[2]) > 48).map((m) => m[1]))];
    const haystack = src('docs/testing/06-regression-testing.md') + fs.readdirSync(__dirname).map((f) => (f.endsWith('.ts') ? fs.readFileSync(path.join(__dirname, f), 'utf8') : '')).join('\n');
    const missing = ids.filter((id) => !haystack.includes(id));
    test.info().annotations.push({ type: 'info', description: `tracker rows beyond D-048: ${ids.length ? ids.join(', ') : 'none'}` });
    expect(missing, 'tracker defects without a regression row').toEqual([]);
  });
});
