import { test, expect } from '@playwright/test';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { canAccessPath, defaultHomePath, navItemsForRole, normalizeInternalRole, canManageTargetRole, canCreateTargetRole, creatableSystemRoles, isViewerRole } from '../../../frontend/src/lib/rbac';
import { REPORT_REGISTRY, getReportById } from '../../../frontend/src/lib/reports/registry';
import { buildReportChartData } from '../../../frontend/src/lib/reports/chart-data';
import { groupReportRows } from '../../../frontend/src/lib/reports/pivot-helpers';
import { buildInitialReportFilters, filtersToApiParams, filtersToExportParams, validateReportGeneration } from '../../../frontend/src/lib/reports/framework/report-filters';
import { formatMoney, convertMoney as feConvert, normalizeCurrency as feNorm } from '../../../frontend/src/lib/money';
import { humanizeInvoiceStatus, invoiceStatusClass, parseRateSnapshot as adminParseSnapshot, lineTotalByType } from '../../../frontend/src/lib/billing-invoice-display';
import { mapOmsCommercialDisplayStatus, omsCommercialStatusLabel, omsCommercialStatusBadgeKey } from '../../../frontend/src/lib/oms-commercial-status';
import { getReturnStatusDisplay, getReturnStatusOptions } from '../../../frontend/src/lib/oms-return-status';
import { ledgerMovementCategory, ledgerMovementLabel, fmtSignedDelta, fmtLedgerQty } from '../../../frontend/src/lib/ledger-display';
import { auditActionTone, auditLogSummaryText, formatAuditRole, truncateMiddle, formatAuditJson } from '../../../frontend/src/lib/audit-log-display';
import { normalizeExecutionMode, isAdminExecutionMode } from '../../../frontend/src/lib/execution-plan';
import { workflowTaskSequence, findNextRunnableTask, findNextTaskAfterCurrent, sortWorkflowTimelineTasks } from '../../../frontend/src/lib/workflow-next-task';
import { formatTaskDuration, taskDurationMs, isTaskTimingCompleteStatus, toTaskMs } from '../../../frontend/src/lib/task-timing';
import { isStorageLocationType, isAdjustmentStockLocationType, isPutawayDestinationLocationType, putawayDestinationTypes, NON_STORAGE_LOCATION_TYPES, locationTypeLabel } from '../../../frontend/src/lib/location-types';
import { COUNTRIES } from '../../../frontend/src/lib/geography';
import { stockHealthStatus, stockHealthProgress, stockHealthLabel } from '../../../frontend/src/lib/stock-health';
import { SECTION_SUB_NAV_CONFIGS, resolveSectionSubNav } from '../../../frontend/src/lib/section-sub-nav';
import { DEFAULT_SHIPPING_PAYMENT_MODE, mapPayerForCarrier } from '../../../frontend/src/lib/shipping-payer';
import { canAccessClientPath, clientNavForRole, redirectPathForDeniedRoute, defaultClientHomePath } from '../../../client-frontend/src/lib/rbac';
import { parseRateSnapshot as clientParseSnapshot, humanizeInvoiceStatus as clientHumanize, lineTotalByType as clientLineTotal, formatDecimal } from '../../../client-frontend/src/lib/billing-display';
import { buildBillingRestrictionCopy, roleAccessDeniedCopy } from '../../../client-frontend/src/lib/client-billing-restriction';
import { mapClientOmsCommercialDisplayStatus, clientOmsCommercialStatusLabel } from '../../../client-frontend/src/lib/client-oms-commercial-status';
import { clientOutboundStatusLabel, mapClientOutboundDisplayStatus, CLIENT_OUTBOUND_IN_PROGRESS_STATUSES } from '../../../client-frontend/src/lib/client-outbound-status';
import { clientInboundStatusLabel, mapClientInboundDisplayStatus } from '../../../client-frontend/src/lib/client-inbound-status';
import { resolveSectionSubNav as clientResolveSubNav } from '../../../client-frontend/src/lib/section-sub-nav';
import { note, blocked } from '../../lib/tags';

const ROOT = path.resolve(__dirname, '../../..');
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const walk = (dir: string, out: string[] = []): string[] => { for (const e of fs.readdirSync(dir, { withFileTypes: true })) { const p = path.join(dir, e.name); if (e.isDirectory()) { if (e.name !== 'node_modules') walk(p, out); } else if (/\.(ts|tsx)$/.test(e.name) && !/\.(unit\.)?spec\./.test(e.name)) out.push(p); } return out; };
const ROLES = ['super_admin', 'wh_manager', 'wh_operator', 'finance', 'viewer', 'inventory_controller'];

test.describe('UT frontend libs - admin (3)', () => {
  test('[UT-FE-001] rbac: per-role nav and route access; unknown role denied; custom-role resolution @blocking @P0', () => {
    note('C: frontend/src/lib/rbac.ts + backend rbac-policy ranks', 'operator home /tasks; billing/audit only for super_admin, wh_manager, finance, viewer; users/clients/backups/shipping admin-only; directed-outbound denied to all; unknown role denied everywhere; plan wants custom-role permission resolution', ['frontend rbac.ts has no custom-role (module x action) resolver']);
    expect(normalizeInternalRole('client_admin')).toBeNull();
    for (const p of ['/dashboard/overview', '/tasks', '/billing/invoices']) expect(canAccessPath('nobody', p), p).toBe(false);
    expect(canAccessPath(undefined, '/dashboard/overview')).toBe(false);
    expect(defaultHomePath('wh_operator')).toBe('/tasks');
    expect(defaultHomePath('super_admin')).toBe('/dashboard/overview');
    for (const r of ROLES) {
      expect(canAccessPath(r, '/orders/directed-outbound'), `${r} directed-outbound`).toBe(false);
      expect(canAccessPath(r, '/profile'), `${r} profile`).toBe(true);
      const admin = r === 'super_admin' || r === 'wh_manager';
      for (const p of ['/users', '/clients', '/backups', '/shipping/fee-rates', '/forms']) expect(canAccessPath(r, p), `${r} ${p}`).toBe(admin);
      expect(canAccessPath(r, '/billing/invoices'), `${r} billing`).toBe(['super_admin', 'wh_manager', 'finance', 'viewer'].includes(r));
      expect(navItemsForRole(r).length, `${r} nav`).toBeGreaterThan(0);
    }
    expect(canAccessPath('wh_operator', '/billing')).toBe(false);
    expect(canAccessPath('finance', '/tasks')).toBe(false);
    expect(canManageTargetRole('wh_manager', 'wh_operator')).toBe(true);
    expect(canCreateTargetRole('wh_manager', 'super_admin')).toBe(false);
    expect(creatableSystemRoles('wh_operator')).toEqual([]);
    expect(isViewerRole('viewer')).toBe(true);
    const customRoleResolver = /customRole|custom_role|permissions\.some|hasPermission/.test(read('frontend/src/lib/rbac.ts'));
    test.info().annotations.push({ type: 'observation', description: `frontend rbac.ts custom-role (module x action) resolver present=${customRoleResolver}; custom roles are enforced server-side (users.service) and absent from route guards` });
  });

  test('[UT-FE-002] reports: every report registered once with columns; filters -> API params; pivot totals = list totals; empty data @blocking @P1', () => {
    note('C: reports/registry, report-filters, pivot-helpers, chart-data', 'unique report ids; each has columns and exportFileName; blank filter strings dropped; offset=(page-1)*size; subtotals sum to the grand total; empty rows -> empty chart/pivot; warehouse required');
    const ids = REPORT_REGISTRY.map((r) => r.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const r of REPORT_REGISTRY) { expect(r.columns.length, r.id).toBeGreaterThan(0); expect(r.exportFileName, r.id).toBeTruthy(); expect(getReportById(r.id)).toBe(r); }
    expect(getReportById('nope')).toBeUndefined();
    const f = { ...buildInitialReportFilters(ids[0]), companyId: ' c1 ', status: '', sku: '  ' };
    const api = filtersToApiParams(f as any, 'w1', 3, 50);
    expect(api).toMatchObject({ warehouseId: 'w1', companyId: 'c1', limit: 50, offset: 100 });
    expect(api.status).toBeUndefined(); expect(api.sku).toBeUndefined();
    expect(Object.keys(filtersToExportParams(f as any, 'w1'))).not.toContain('limit');
    expect(validateReportGeneration('')).toMatch(/warehouse/i); expect(validateReportGeneration('w1')).toBeNull();
    const rows = [{ client: 'A', qty: '1,000' }, { client: 'A', qty: 5 }, { client: 'B', qty: '2.5' }, { client: '', qty: 'x' }];
    const groups = groupReportRows(rows as any, 'client', ['qty']);
    expect(groups.reduce((s, g) => s + g.subtotal.qty, 0)).toBeCloseTo(1007.5);
    expect(groups.find((g) => g.label === 'A')!.subtotal.qty).toBe(1005);
    expect(groups.some((g) => g.label === '—')).toBe(true);
    expect(groupReportRows([], 'client', ['qty'])).toEqual([]);
    expect(buildReportChartData([], 'client', 'qty', 'T').bars).toEqual([]);
    expect(buildReportChartData(rows as any, 'client', 'qty', 'T', 1).bars).toEqual([{ label: 'A', value: 1005 }]);
  });

  test('[UT-FE-003] billing display: USD currency format, status humanising, snapshot parsing, no raw enum @nonblocking @P2', () => {
    note('C: billing-invoice-display.ts + money.ts; A-19 pick one USD format', 'formatMoney USD -> "$1,234.50" (negative "-$5.00"); status humanised (open/overdue shown as Unpaid); partial rate snapshot rejected; line total default "0"', ['margin hidden for client: see UT-BIL-008 / UT-CFE-005']);
    expect(formatMoney(1234.5, 'USD')).toBe('$1,234.50');
    expect(formatMoney(-5, 'USD')).toMatch(/^-\$5\.00$/);
    expect(formatMoney(0, 'USD')).toBe('$0.00');
    for (const [raw, label] of [['draft', 'Draft'], ['unpaid', 'Unpaid'], ['open', 'Unpaid'], ['overdue', 'Unpaid'], ['paid', 'Paid'], ['cancelled', 'Cancelled']]) expect(humanizeInvoiceStatus(raw)).toBe(label);
    expect(invoiceStatusClass('paid')).toContain('badge-complete'); expect(invoiceStatusClass('overdue')).toBe(invoiceStatusClass('unpaid'));
    expect(adminParseSnapshot({ billingPlanId: 'x' })).toBeNull(); expect(adminParseSnapshot(null)).toBeNull();
    expect(lineTotalByType(undefined, 'storage_fee' as any)).toBe('0');
  });

  test('[UT-FE-004] OMS commercial status: label/badge map, legacy collapse, AR+EN, no raw enum @nonblocking @P2', () => {
    note('C: oms-commercial-status.ts + oms-return-status.ts; plan: no raw enum shown', 'every commercial status has EN and AR label; legacy statuses collapse to a bucket; failed_delivery reads "Failed Delivery" (not "Field Delivery")', ['EN label for failed_delivery is "Field Delivery" in code: typo candidate']);
    for (const s of ['waiting_for_confirmation', 'confirmed_waiting_for_admin_approval', 'processing', 'ready_to_ship', 'shipped', 'delivered', 'cancelled', 'failed_delivery', 'return_pending_receipt', 'returned']) {
      expect(omsCommercialStatusLabel(s, false), `${s} EN`).not.toMatch(/_/); expect(omsCommercialStatusLabel(s, true), `${s} AR`).toMatch(/[؀-ۿ]/);
    }
    expect(mapOmsCommercialDisplayStatus('picking')).toBe('processing'); expect(mapOmsCommercialDisplayStatus('out_for_delivery')).toBe('shipped');
    expect(mapOmsCommercialDisplayStatus('rejected')).toBe('cancelled'); expect(mapOmsCommercialDisplayStatus('weird')).toBe('legacy');
    expect(omsCommercialStatusLabel('weird', false)).toBe('Legacy: weird');
    expect(omsCommercialStatusBadgeKey('ready_to_ship')).toBe('ready to ship');
    expect(getReturnStatusOptions(false).length).toBeGreaterThan(0);
    expect(getReturnStatusDisplay).toBeTruthy();
    expect.soft(omsCommercialStatusLabel('failed_delivery', false), 'failed delivery label').toBe('Failed Delivery');
  });

  test('[UT-FE-005] ledger/audit display: movement categories, signed deltas, humanised summaries @blocking @P2', () => {
    note('C: ledger-display.ts, audit-log-display.ts', 'raw movement codes map to category labels; delta shows explicit sign; audit summary drops underscores; tone from keywords; JSON shown safely');
    expect(ledgerMovementCategory('inbound_receive')).toBe('inbound'); expect(ledgerMovementCategory('outbound_pick')).toBe('outbound');
    expect(ledgerMovementCategory('internal_transfer')).toBe('transfer'); expect(ledgerMovementCategory('something_new')).toBe('adjustment');
    expect(ledgerMovementLabel('inbound')).toBe('Inbound');
    expect(fmtSignedDelta(5)).toMatch(/^\+5/); expect(fmtSignedDelta(-3)).toMatch(/^-3/); expect(fmtSignedDelta(0)).toBe('0');
    expect(fmtLedgerQty(null)).toBeTruthy();
    expect(auditLogSummaryText('COD_CREDIT', 'oms_order')).toBe('cod credit · oms order');
    expect(auditActionTone('LOGIN_FAILED')).toBe('danger'); expect(auditActionTone('ORDER_CANCELLED')).toBe('warning'); expect(auditActionTone('TASK_COMPLETED')).toBe('success'); expect(auditActionTone('X')).toBe('neutral');
    expect(formatAuditRole('wh_manager')).toBe('Admin'); expect(formatAuditRole('viewer')).toBe('viewer');
    expect(truncateMiddle('abcdefghijklmnopqrstuvwxyz', 4, 3)).toMatch(/^abcd.+xyz$/);
    expect(formatAuditJson(undefined)).toBe('—');
    const circ: any = {}; circ.self = circ; expect(() => formatAuditJson(circ)).not.toThrow();
  });

  test('[UT-FE-006] execution plan / workflow / task timing helpers @blocking @P1', () => {
    note('C: execution-plan.ts, workflow-next-task.ts, task-timing.ts', 'default execution mode admin; workflow sequences fixed; next runnable prefers is_current_runnable; duration formatting; terminal statuses');
    expect(normalizeExecutionMode(undefined)).toBe('admin'); expect(normalizeExecutionMode('workers')).toBe('workers'); expect(isAdminExecutionMode('bogus')).toBe(true);
    expect(workflowTaskSequence('outbound_order')).toEqual(['pick', 'pack', 'shipping_details', 'dispatch', 'routing']);
    expect(workflowTaskSequence('inbound_order')[0]).toBe('receiving');
    const t: any[] = [{ id: 'b', taskType: 'pack', status: 'pending' }, { id: 'a', taskType: 'pick', status: 'completed' }, { id: 'c', taskType: 'dispatch', status: 'pending', is_current_runnable: true }];
    expect(sortWorkflowTimelineTasks(t, 'outbound_order').map((x) => x.id)).toEqual(['a', 'b', 'c']);
    expect(findNextRunnableTask(t, 'outbound_order')?.id).toBe('c');
    expect(findNextRunnableTask(t.map((x) => ({ ...x, is_current_runnable: false })), 'outbound_order')?.id).toBe('b');
    expect(findNextTaskAfterCurrent(t, 'outbound_order', 'a')?.id).toBe('b'); expect(findNextTaskAfterCurrent(t, 'outbound_order', 'zzz')).toBeUndefined();
    expect(toTaskMs(null)).toBeNull(); expect(typeof formatTaskDuration(90_000)).toBe('string');
    expect(formatTaskDuration(90_000)).toMatch(/1/); expect(isTaskTimingCompleteStatus('completed')).toBe(true); expect(isTaskTimingCompleteStatus('in_progress')).toBe(false);
    expect(taskDurationMs).toBeTruthy();
  });

  test('[UT-FE-007] location types: putaway only to storage/fridge/quarantine/scrap; non-storage list; geography list @blocking @P1', () => {
    note('C: location-types.ts, geography.ts; plan: type filter per context (putaway only Storage)', 'internal/fridge/quarantine/scrap valid putaway & adjustment destinations; warehouse/view/input/output/transit/iss non-storage; quarantine task only quarantine+scrap; country list present');
    for (const t of ['internal', 'fridge', 'quarantine', 'scrap']) { expect(isPutawayDestinationLocationType(t), t).toBe(true); expect(isAdjustmentStockLocationType(t), t).toBe(true); }
    for (const t of ['warehouse', 'view', 'input', 'output', 'transit', 'iss', 'packing', undefined, null, '']) expect(isPutawayDestinationLocationType(t as any), String(t)).toBe(false);
    for (const t of NON_STORAGE_LOCATION_TYPES) expect(isStorageLocationType(t), t).toBe(false);
    expect(isStorageLocationType('qc')).toBe(false); expect(isStorageLocationType('internal')).toBe(true);
    expect(putawayDestinationTypes('putaway_quarantine')).toEqual(['quarantine', 'scrap']);
    expect(putawayDestinationTypes('putaway')).toEqual(['internal', 'fridge', 'quarantine', 'scrap']);
    expect(locationTypeLabel('internal')).toBe('Storage');
    expect(COUNTRIES.length).toBeGreaterThan(5);
    test.info().annotations.push({ type: 'observation', description: `COUNTRIES (geography.ts) includes Syria=${COUNTRIES.some((c) => c.code === 'SY')}; Syrian addresses use the hierarchy JSON instead` });
    const syria = read('frontend/src/data/syria-address-hierarchy.json');
    expect(Object.keys(JSON.parse(syria))).toHaveLength(14);
  });

  test('[UT-FE-008] stock health: thresholds and progress @blocking @P1', () => {
    note('C: stock-health.ts (mirrors backend low-stock)', 'no threshold -> null; <=0 stock out; <50% critical; <100% low; >=100% healthy; progress capped at 100; labels EN+AR');
    expect(stockHealthStatus(2, 10)).toBe('critical'); expect(stockHealthStatus(5, 10)).toBe('low_stock'); expect(stockHealthStatus(10, 10)).toBe('healthy'); expect(stockHealthStatus(0, 10)).toBe('out_of_stock'); expect(stockHealthStatus(5, null)).toBeNull();
    expect(stockHealthProgress(5, 10)).toBe(50); expect(stockHealthProgress(50, 10)).toBe(100); expect(stockHealthProgress(5, 0)).toBeNull(); expect(stockHealthProgress(NaN as any, 10)).toBe(0);
    expect(stockHealthLabel('critical', false)).toBe('Critical'); expect(stockHealthLabel('healthy', true)).toBe('سليم'); expect(stockHealthLabel(null)).toBe('—');
  });

  test('[UT-FE-009] section sub-nav: tabs per section; billing sub-nav lacks Templates/Charge rules (decision pending) @nonblocking @P3', () => {
    note('C: section-sub-nav.ts; plan: billing sub-nav lacks Templates/Charge rules - decide', 'every config has aria label and unique target paths; resolve returns the right section; billing has Dashboard/Plans/Invoices only', ['decision on adding Templates/Charge rules is open']);
    for (const c of SECTION_SUB_NAV_CONFIGS) { expect(c.ariaLabelKey, 'aria').toBeTruthy(); const tos = c.items.map((i) => i.to); expect(new Set(tos).size, c.ariaLabelKey).toBe(tos.length); expect(c.items.length).toBeGreaterThan(0); }
    const billing = resolveSectionSubNav('/billing/plans')!;
    expect(billing.items.map((i) => i.labelKey)).toEqual(['Dashboard', 'Plans', 'Invoices']);
    expect(resolveSectionSubNav('/billing')!.items.find((i) => i.match('/billing'))!.labelKey).toBe('Dashboard');
    expect(resolveSectionSubNav('/definitely/not/a/section')).toBeNull();
    expect.soft(billing.items.some((i) => /template|charge/i.test(i.labelKey)), 'billing sub-nav should expose Templates / Charge rules').toBe(true);
  });

  test('[UT-FE-010] i18n/ui-labels: bilingual message resolution; AR sub-nav labels present @nonblocking @P2', () => {
    note('C: ui-i18n.ts + ui-labels + section-sub-nav AR dictionary', 'LocalizedMessage tuple/object/plain resolved by language; every sub-nav label key has an Arabic translation (no raw key rendered in AR)', ['plural forms and the React hook need a DOM (02 component tests)']);
    const src = read('frontend/src/lib/ui-i18n.ts');
    expect(src).toMatch(/Array\.isArray\(message\)/);
    const nav = read('frontend/src/lib/section-sub-nav.ts');
    const labels = [...nav.matchAll(/labelKey: '([^']+)'/g)].map((m) => m[1]);
    const arDictBlock = nav.slice(nav.indexOf('export function sectionSubNavLabel') - 4000);
    const missing = labels.filter((l) => !arDictBlock.includes(`'${l}':`) && !arDictBlock.includes(`${l}:`));
    expect(missing, 'sub-nav labels with no Arabic entry').toEqual([]);
    for (const l of fs.readdirSync(path.join(ROOT, 'frontend/src/lib/ui-labels'))) expect(read(`frontend/src/lib/ui-labels/${l}`)).toMatch(/[؀-ۿ]/);
  });

  test('[UT-FE-011] hooks: filters/pagination/notifications/update detector/backup polling behaviour @blocking @P2', () => {
    note('C: frontend/src/hooks/*', 'persistence (wms.listUi.*), reset clears persisted state, abort on unmount, retry/backoff, polling stop on unmount', ['hooks need React + DOM (renderHook); Playwright unit project runs in Node, so these belong to Vitest/jsdom (02)']);
    blocked('needs React/DOM renderer: hook behaviour is covered by CT-* component tests (02) or Vitest');
  });

  test('[UT-FE-012] money.ts parity with backend: conversion, redenomination, AR digits, rounding @blocking @P0', () => {
    note('C: frontend/src/lib/money.ts vs backend common/money/currency.ts', 'same normalizeCurrency spellings; 100:1 fixed; same results for the same rate; six-decimal rounding; Arabic digits in strings are NOT silently parsed as numbers', ['USD-only money oracle: clients see USD amounts']);
    const be = require('../../../backend/src/common/money/currency');
    for (const v of ['usd', 'SYP', 'syp_old', 'OLD SYP', 'NEW-SYP', ' SYP_NEW ', '', null, undefined, 'EUR']) expect(feNorm(v as any), String(v)).toBe(be.normalizeCurrency(v));
    for (const [amt, a, b, rate] of [[100, 'USD', 'SYP', 14500], [14500, 'SYP', 'USD', 14500], [145, 'SYP_NEW', 'USD', 14500], [1, 'USD', 'SYP_NEW', 13001], [5, 'SYP_NEW', 'SYP', 14500]] as const) {
      const fe = feConvert(amt, a, b, rate); const bk = be.convertMoney(amt, a, b, rate);
      expect(fe, `${amt} ${a}->${b}`).not.toBeNull(); expect(Number(bk.toFixed(6))).toBeCloseTo(fe as number, 5);
    }
    expect(feConvert(7, 'SYP_NEW', 'SYP', null)).toBe(700);
    expect(feConvert(1, 'USD', 'SYP', null)).toBeNull(); expect(feConvert(1, 'USD', 'SYP', 0)).toBeNull(); expect(feConvert(1, 'USD', 'SYP', -5)).toBeNull();
    expect(feConvert(NaN, 'USD', 'SYP', 14500)).toBeNull();
    expect(Number('١٢٣')).toBeNaN();
    expect(formatMoney(2.5, 'SYP_NEW', false)).toBe('3 SYP'); // D-160: one lira, called SYP
  });

  test('[UT-FE-013] shipping helpers: payer defaults and mapping stay consistent @blocking @P1', () => {
    note('S: owner 15 Nov A-22b (recipient pays only COD); frontend shipping-payer.ts', 'default EMDAD_PAYS; EMDAD_PAYS -> sender-equivalent; RECIPIENT_PAYS -> receiver; existing specs (shipping-compare, recipient-contact, company-filter-options) remain the regression set', ['search-clears-after-select helper not extracted yet']);
    expect(DEFAULT_SHIPPING_PAYMENT_MODE).toBe('EMDAD_PAYS');
    expect(mapPayerForCarrier('EMDAD_PAYS', 'SENA_EXPRESS')).toBe('sender');
    expect(mapPayerForCarrier('RECIPIENT_PAYS', 'SENA_EXPRESS')).toBe('receiver');
    for (const f of ['shipping-compare.unit.spec.ts', 'recipient-contact.unit.spec.ts', 'company-filter-options.unit.spec.ts']) expect(fs.existsSync(path.join(ROOT, 'frontend/src/lib', f)), f).toBe(true);
  });
});

test.describe('UT client-frontend libs (3)', () => {
  test('[UT-CFE-001] client rbac: client_staff cannot reach billing/APIs; client_admin can; unknown role denied @blocking @P0', () => {
    note('C: client-frontend/src/lib/rbac.ts + owner roles', 'billing + apis admin-only; staff redirected to /dashboard; unknown/undefined role denied; nav differs per role');
    expect(canAccessClientPath('client_admin', '/billing')).toBe(true);
    expect(canAccessClientPath('client_staff', '/billing')).toBe(false);
    expect(canAccessClientPath('client_staff', '/dashboard')).toBe(true);
    expect(canAccessClientPath('wh_manager', '/dashboard')).toBe(false);
    expect(canAccessClientPath(undefined, '/dashboard')).toBe(false);
    expect(redirectPathForDeniedRoute('client_staff', '/billing')).toBe('/dashboard');
    expect(redirectPathForDeniedRoute('nobody', '/billing')).toBe(defaultClientHomePath());
    const adminNav = clientNavForRole('client_admin').map((n) => n.to); const staffNav = clientNavForRole('client_staff').map((n) => n.to);
    expect(adminNav.some((t) => t.startsWith('/billing'))).toBe(true); expect(staffNav.some((t) => t.startsWith('/billing'))).toBe(false);
    expect(clientNavForRole('x')).toEqual([]);
  });

  test('[UT-CFE-002] client billing display: formatting, status humanising, snapshot parsing @blocking @P1', () => {
    note('C: client-frontend billing-display.ts', 'dash for null/NaN; decimals trimmed; status humanised; partial snapshot rejected; whitelisted keys only');
    expect(formatDecimal(null)).toBe('—'); expect(formatDecimal('x')).toBe('—'); expect(formatDecimal(12.345)).toMatch(/12\.3/);
    expect(clientHumanize('paid')).toBe('Paid'); expect(clientHumanize('weird_status')).toBe('weird status');
    test.info().annotations.push({ type: 'observation', description: `invoice status wording differs: admin unpaid='${humanizeInvoiceStatus('unpaid')}' vs client unpaid='${clientHumanize('unpaid')}'; admin overdue='${humanizeInvoiceStatus('overdue')}' vs client='${clientHumanize('overdue')}'` });
    expect(clientParseSnapshot({ billingPlanId: 'p' })).toBeNull();
    expect(clientLineTotal(undefined, 'storage_fee' as any)).toBe('0');
  });

  test('[UT-CFE-003] client billing restriction copy: restricted blocks creates; AR+EN; role-denied copy @blocking @P1', () => {
    note('C: client-billing-restriction.ts', 'restricted -> error banner with a blocked-action reason in both languages; no_plan handled; active -> no banner');
    for (const ar of [false, true]) {
      const r = buildBillingRestrictionCopy('restricted' as any, null, ar);
      expect(r.variant).toBe('error'); expect(r.showBanner).toBe(true); expect(r.actionBlockedReason.length).toBeGreaterThan(5);
      if (ar) expect(r.title).toMatch(/[؀-ۿ]/);
      expect(buildBillingRestrictionCopy('active' as any, null, ar).showBanner).toBe(false);
      expect(roleAccessDeniedCopy('/billing', ar).title.length).toBeGreaterThan(0);
    }
  });

  test('[UT-CFE-004] client OMS/outbound/inbound status maps mirror admin and are bilingual @nonblocking @P2', () => {
    note('C: client-oms-commercial-status.ts, client-outbound-status.ts, client-inbound-status.ts', 'same display bucket as admin for every OMS status; EN+AR labels; in-progress filter list has no cancelled/delivered', ['"Field Delivery" EN label typo also present on the client side']);
    for (const s of ['waiting_for_confirmation', 'processing', 'ready_to_ship', 'shipped', 'delivered', 'cancelled', 'failed_delivery', 'return_pending_receipt', 'returned', 'picking', 'completed', 'rejected', 'weird']) {
      expect(mapClientOmsCommercialDisplayStatus(s), s).toBe(mapOmsCommercialDisplayStatus(s));
      if (s !== 'weird') expect(clientOmsCommercialStatusLabel(s, true)).toMatch(/[؀-ۿ]/);
    }
    expect(clientOutboundStatusLabel('cancelled', true)).toBe('ملغي');
    expect(mapClientOutboundDisplayStatus('shipped')).toBeTruthy(); expect(mapClientInboundDisplayStatus('completed')).toBeTruthy(); expect(clientInboundStatusLabel('completed', false)).not.toMatch(/_/);
    for (const s of ['cancelled', 'delivered', 'shipped']) expect(CLIENT_OUTBOUND_IN_PROGRESS_STATUSES as readonly string[]).not.toContain(s);
    expect.soft(clientOmsCommercialStatusLabel('failed_delivery', false)).toBe('Failed Delivery');
  });

  test('[UT-CFE-005] client portal never exposes carrier cost / margin, even if present in a payload @blocking @P0', () => {
    note('S: owner (client sees USD only; carrier cost and margin are admin-only)', 'snapshot parser returns only whitelisted keys; no client-frontend source reads carrierCost/marginUsd/profit-margin fields; export columns exclude them');
    const payload = { billingPlanId: 'p', fixedSubscriptionFee: '1', inboundOrderFee: '1', outboundOrderFee: '1', packagingFee: '1', qualityCheckFee: '1', excessVolumeFeePerDay: '1', excessWeightFeePerDay: '1', reservedVolume: '1', reservedWeight: '1', carrierCostUsd: '3.00', marginUsd: '2.00' };
    const parsed = clientParseSnapshot(payload)!;
    expect(parsed).toBeTruthy();
    expect(JSON.stringify(parsed)).not.toMatch(/carrierCost|margin/i);
    const offenders = walk(path.join(ROOT, 'client-frontend/src')).filter((f) => /carrierCost|marginUsd|carrier_cost|margin_usd/i.test(fs.readFileSync(f, 'utf8')));
    expect(offenders.map((f) => path.relative(ROOT, f)), 'client-frontend files referencing carrier cost / margin').toEqual([]);
  });

  test('[UT-CFE-006] client section sub-nav: orders/online/COD/returns sections resolve; labels bilingual @blocking @P2', () => {
    note('C: client-frontend section-sub-nav.ts', 'every item has EN+AR label and a unique target; detail routes are excluded from the sub-nav; /ecommerce-orders resolves to the Store orders section');
    for (const p of ['/ecommerce-orders', '/outbound-orders']) { const c = clientResolveSubNav(p)!; expect(c.ariaLabel && c.ariaLabelAr, p).toBeTruthy(); const tos = c.items.map((i) => i.to); expect(new Set(tos).size).toBe(tos.length); for (const i of c.items) expect(i.labelAr).toMatch(/[\u0600-\u06FF]/); }
    expect(clientResolveSubNav('/ecommerce-orders')?.ariaLabel).toBe('Store orders navigation');
    expect(clientResolveSubNav('/outbound-orders')?.ariaLabel).toBe('Warehouse orders navigation');
    expect(clientResolveSubNav('/ecommerce-orders/123e4567-e89b-12d3-a456-426614174000')).toBeNull();
    expect(clientResolveSubNav('/billing')).toBeNull();
  });

  test('[UT-CFE-007] client syria-address data: same hierarchy as backend, 14 governorates @blocking @P1', () => {
    note('C: client-frontend/src/data/syria-address-hierarchy.json + syria-address.ts', 'identical to the backend hierarchy; helper module exists', ['the TS helper itself needs a JSON import attribute and is covered by the frontend Vitest copy']);
    const client = JSON.parse(read('client-frontend/src/data/syria-address-hierarchy.json'));
    const backend = JSON.parse(read('backend/src/data/syria-locations/syria-address-hierarchy.json'));
    expect(Object.keys(client)).toHaveLength(14);
    expect(client).toEqual(backend);
    expect(read('client-frontend/src/data/syria-address.ts').length).toBeGreaterThan(100);
  });

  test('[UT-CFE-008] client hooks: useFilters / useClientNotifications / useUpdateDetector @blocking @P2', () => {
    note('C: client-frontend/src/hooks/*', 'mirror of admin hook behaviour (persistence, reset, polling stop on unmount)', ['needs React + DOM renderer; belongs to the component/Vitest layer (02)']);
    for (const h of ['useFilters', 'useClientNotifications', 'useUpdateDetector']) expect(fs.existsSync(path.join(ROOT, `client-frontend/src/hooks/${h}.ts`)), h).toBe(true);
    blocked('needs React/DOM renderer: client-frontend has 0 unit specs today and no jsdom harness; see CT-UPD-001 / CT-FLT-001');
  });
});
