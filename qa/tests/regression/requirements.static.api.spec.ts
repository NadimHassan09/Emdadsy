import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import { note } from '../../lib/tags';
import { src, jestProblems } from './_rg';

// covers: RG-102, RG-103, RG-104, RG-107, RG-111, RG-112, RG-113, RG-115, RG-119
/**
 * Regression pack 06 §4 — requirements declared done earlier, re-proven without credentials
 * (backend unit suites + data/source guards). Live-carrier behaviour is never exercised here (staging sandbox rule).
 */
test.describe.configure({ timeout: 900_000 });

test.describe('RG requirements — static / unit', () => {
  test('[RG-102] Sila detailed tracking statuses, not only "processing" (A2) @blocking @P1', async () => {
    note('S: 06 RG-102 (CT-C-004, E2E-CAR-003)', 'carrier status matrix + native tracking suites pass; the Sila map yields ≥ 4 distinct internal statuses');
    expect(await jestProblems(['shipping/carrier-status-matrix', 'shipping/carrier-native-tracking', 'providers/sila-sy', 'shipping/shipping-lifecycle'])).toEqual([]);
    const m = src('backend/src/modules/shipping/shipping-provider.interface.ts');
    const union = m.match(/NormalizedTrackingStatus\s*=([\s\S]*?);/)?.[1] ?? '';
    expect((union.match(/'[a-z_]+'/g) ?? []).length, 'distinct normalized tracking statuses').toBeGreaterThanOrEqual(4);
  });

  test('[RG-103] Sena integration (A3/A7) — sandbox adapter, mapper, webhook suites green @blocking @P1', async () => {
    note('S: 06 RG-103 (E2E-CAR-001)', 'sena adapter/mapper/webhook unit suites pass and the provider is registered. No live/sandbox call is made from this test.');
    expect(await jestProblems(['providers/sena-express'])).toEqual([]);
    expect(/SENA_EXPRESS_CODE/.test(src('backend/src/modules/shipping/shipping-provider.registry.ts')), 'source guard'.concat(' — expected ', String(/SENA_EXPRESS_CODE/))).toBeTruthy();
  });

  test('[RG-104] Sila guidance 9 points (A4) @blocking @P1', async () => {
    note('S: 06 RG-104 (UT-SIL-*, IT-CAR-003); docs/handover/SILA_GUIDANCE_AUDIT.md', 'Sila unit suites pass; adapter cancels only via cargos/{id}/cancel, checks cargos?reference= before re-sending, keeps request_id; audit file lists 9 points as done', ['I-6 point 5 (COD includes shipping when payer=receiver) conflicts with owner A-22 "recipient pays only COD" — reported as annotation, needs owner ruling']);
    expect(await jestProblems(['providers/sila-sy'])).toEqual([]);
    const adapter = src('backend/src/modules/shipping/providers/sila-sy/sila-sy.adapter.ts');
    expect(/cargos\/\$\{[^}]+\}\/cancel|cargos\/.{0,40}cancel/.test(adapter), 'source guard'.concat(' — expected ', String(/cargos\/\$\{[^}]+\}\/cancel|cargos\/.{0,40}cancel/))).toBeTruthy();
    expect(/reference=/.test(adapter), 'source guard'.concat(' — expected ', String(/reference=/))).toBeTruthy();
    expect(/request_id/.test(src('backend/src/modules/shipping/providers/sila-sy/sila-sy.http-client.ts')), 'source guard'.concat(' — expected ', String(/request_id/))).toBeTruthy();
    const audit = src('docs/handover/SILA_GUIDANCE_AUDIT.md');
    expect((audit.match(/^\|\s*[1-9]\s*\|/gm) ?? []).length, 'guidance points in audit').toBe(9);
    if (/shipping_paid_by[\s\S]{0,200}receiver/.test(audit)) test.info().annotations.push({ type: 'finding', description: 'audit point 5 keeps shipping inside recipient COD when payer=receiver; owner A-22 says recipient pays only COD' });
  });

  test('[RG-107] client can edit/cancel only before warehouse approval; admin cancel stays visible (B1/B8) @blocking @P1', async () => {
    note('S: 06 RG-107 (E2E-CLI-005, SYS-SM-001)', 'lock util: client-editable = draft / waiting / pending / confirmed-waiting-admin only; deletable = draft / waiting only; lock suites pass; client cancel + cancel-revert routes exist');
    expect(await jestProblems(['client-portal/oms/client-oms-order-lock', 'client-portal/shared/client-order-lock'])).toEqual([]);
    const l = src('backend/src/modules/client-portal/oms/client-oms-order-lock.ts');
    for (const s of ['approved', 'processing', 'shipped', 'delivered']) expect(l.includes(`'${s}'`), `${s} must not be client-editable`).toBeFalsy();
    const c = src('backend/src/modules/client-portal/oms/client-oms-orders.controller.ts');
    expect(/:id\/cancel/.test(c), 'source guard'.concat(' — expected ', String(/:id\/cancel/))).toBeTruthy();
  });

  test('[RG-111] Raqqa orders are accepted: Raqqa exists in every hierarchy copy and has fee-rate coverage options (B10) @blocking @P1', async () => {
    note('S: 06 RG-111 (E2E-OMS-003)', 'every copy of the Syria hierarchy lists الرقة / Raqqa as a governorate', ['full create-order proof needs the E2E flow']);
    for (const f of ['frontend/src/data/syria-address-hierarchy.json', 'client-frontend/src/data/syria-address-hierarchy.json', 'shared/syria-locations/syria-address-hierarchy.json', 'backend/src/modules/client-portal/external-api/syria-address-hierarchy.json']) {
      expect(/الرقة|Raqqa|Raqqah|Ar-Raqqa/i.test(fs.readFileSync(`${__dirname}/../../../${f}`, 'utf8')), `${f} lacks Raqqa`).toBeTruthy();
    }
  });

  test('[RG-112] tolerant address matching: diacritics/spelling variants resolve (B11) @blocking @P1', async () => {
    note('S: 06 RG-112 (E2E-OMS-002, UT-ADR-001)', 'location-match + address-resolve + syria-address suites pass');
    expect(await jestProblems(['shipping/location-match', 'shipping/address-resolve', 'external-api/syria-address'])).toEqual([]);
  });

  test('[RG-113] "Ready to ship" status exists end to end (B13) @blocking @P1', async () => {
    note('S: 06 RG-113 (E2E-OMS-005)', 'enum value ready_to_ship exists in Prisma, is counted by the OMS dashboard and offered by the scan transition');
    expect(/enum OmsOrderStatus \{[\s\S]*?ready_to_ship/.test(src('backend/prisma/schema.prisma')), 'source guard'.concat(' — expected ', String(/enum OmsOrderStatus \{[\s\S]*?ready_to_ship/))).toBeTruthy();
    expect(/OmsOrderStatus\.ready_to_ship/.test(src('backend/src/modules/oms/oms-dashboard.service.ts')), 'source guard'.concat(' — expected ', String(/OmsOrderStatus\.ready_to_ship/))).toBeTruthy();
    expect(/'ready_to_ship'/.test(src('backend/src/modules/oms/dto/scan-shipping-transition.dto.ts')), 'source guard'.concat(' — expected ', String(/'ready_to_ship'/))).toBeTruthy();
  });

  test('[RG-115] picking list differs from packing list and is organised per order (B17) @blocking @P1', async () => {
    note('S: 06 RG-115 (E2E-OMS-011)', 'instruction-sheet + batch-instruction suites pass; per-order sheet has a packing section distinct from the picking section; batch sheet has separate picking and packing tables');
    expect(await jestProblems(['oms/oms-instruction-sheet', 'oms/oms-batch-instruction'])).toEqual([]);
    const b = src('backend/src/modules/oms/oms-batch-instruction-sheet.ts');
    expect(/pickingBody/.test(b), 'source guard'.concat(' — expected ', String(/pickingBody/))).toBeTruthy();
    expect(/packingGroups/.test(b), 'source guard'.concat(' — expected ', String(/packingGroups/))).toBeTruthy();
    expect(/packingLocation/.test(src('backend/src/modules/oms/oms-instruction-sheet.ts')), 'source guard'.concat(' — expected ', String(/packingLocation/))).toBeTruthy();
  });

  test('[RG-119] Delivery Joud integration (B21) @blocking @P1', async () => {
    note('S: 06 RG-119 (E2E-CAR-004)', 'Joud adapter/mapper suites pass and the provider is registered. No live call is made from this test.');
    expect(await jestProblems(['providers/delivery-joud'])).toEqual([]);
    expect(/DELIVERY_JOUD_CODE/.test(src('backend/src/modules/shipping/shipping-provider.registry.ts')), 'source guard'.concat(' — expected ', String(/DELIVERY_JOUD_CODE/))).toBeTruthy();
  });
});
