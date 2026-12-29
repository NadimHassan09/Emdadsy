/**
 * AI assistant PR 1 (reporting layer): new tables, money-hidden roles, tenant scope, free-text gaps,
 * carrier-cost totals per currency, and multi-table / multi-chart reports.
 */
import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { UserRole } from '@prisma/client';
import ExcelJS from 'exceljs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { AuthPrincipal } from '../../common/auth/current-user.types';
import { CompanyAccessService } from '../../common/company-access/company-access.service';
import { PrismaService } from '../../common/prisma/prisma.service';
import { PdfService } from '../../pdf/pdf.service';
import { AiProviderRegistryService } from '../ai-providers/ai-provider-registry.service';
import { AiReportChatService } from './ai-report-chat.service';
import { AiReportsService } from './ai-reports.service';
import { BUILTIN_REPORTS } from './builtin-reports.catalog';
import { ReportChartRendererService } from './report-chart-renderer.service';
import { ReportFileBuilderService } from './report-file-builder.service';
import {
  MONEY_REPORTING_ENTITIES,
  entityDefForRole,
  reportingEntitiesForRole,
  reportingEntityVisible,
} from './reporting-query/reporting-money';
import { ReportingQueryResult, ReportingQueryService } from './reporting-query/reporting-query.service';
import {
  BLOCKED_SENSITIVE_FIELDS,
  REPORTING_ENTITIES,
  buildReportingSchemaSummaryForPrompt,
  validateReportingQuerySpec,
} from './reporting-query/reporting-schema.allowlist';

const C1 = '00000000-0000-4000-8000-0000000000c1';
const tenantUser: AuthPrincipal = {
  id: '00000000-0000-4000-8000-000000000101',
  role: UserRole.client_admin,
  companyId: C1,
  tenantScope: 'restricted',
  authorizedCompanyIds: [C1],
};
const superAdmin: AuthPrincipal = {
  id: '00000000-0000-4000-8000-0000000000ab',
  role: UserRole.super_admin,
  companyId: null,
  tenantScope: 'all',
  authorizedCompanyIds: [],
};

const NEW_ENTITIES = [
  'warehouses',
  'locations',
  'inventory_lots',
  'shipping_companies',
  'shipping_fee_rates',
  'carrier_costs',
  'billing_plans',
];
const NEW_MONEY_ENTITIES = ['shipping_fee_rates', 'carrier_costs', 'billing_plans'];

function selectKeys(node: unknown, out: string[] = []): string[] {
  if (node && typeof node === 'object') {
    for (const [k, v] of Object.entries(node as Record<string, unknown>)) {
      out.push(k);
      selectKeys(v, out);
    }
  }
  return out;
}
const norm = (k: string) => k.toLowerCase().replace(/[^a-z0-9]/g, '');

/** A fake transaction that has ONLY findMany on one model, so any write call would throw. */
function readOnlyPrisma(model: string, rows: unknown[]) {
  const executed: string[] = [];
  const findMany = jest.fn().mockResolvedValue(rows);
  const tx = {
    $executeRaw: jest.fn().mockResolvedValue(1),
    $executeRawUnsafe: jest.fn().mockImplementation((sql: string) => {
      executed.push(sql);
      return Promise.resolve(1);
    }),
    [model]: { findMany },
  };
  const prisma = {
    $transaction: jest.fn().mockImplementation((cb: (t: typeof tx) => unknown) => cb(tx)),
    moneySettings: { findUnique: jest.fn().mockResolvedValue({ orderCurrency: 'USD' }) },
  };
  const svc = new ReportingQueryService(
    prisma as unknown as PrismaService,
    { getReadFilterCompanyId: jest.fn(() => undefined) } as unknown as CompanyAccessService,
  );
  return { svc, findMany, executed, tx };
}

describe('AI assistant PR 1: allowlist of new tables', () => {
  it('adds warehouses, locations, batches, shipping companies, fee rates, carrier costs and billing plans', () => {
    for (const e of NEW_ENTITIES) expect(REPORTING_ENTITIES[e]).toBeDefined();
    expect(REPORTING_ENTITIES.inventory_lots.label).toMatch(/batch/i);
  });

  it('PII blocklist: no new (or old) entity exposes a blocked, phone, email, address, secret or free-text field', () => {
    const bad = /phone|email|password|secret|token|apikey|address|recipient|webhook|credential/;
    for (const def of Object.values(REPORTING_ENTITIES)) {
      for (const key of [...Object.keys(def.fields), ...selectKeys(def.prismaSelect)]) {
        expect(BLOCKED_SENSITIVE_FIELDS.has(norm(key))).toBe(false);
        expect(bad.test(norm(key))).toBe(false);
      }
    }
  });

  it('PII blocklist: the new tables cannot be asked for blocked fields', () => {
    for (const [entity, field] of [
      ['warehouses', 'address'],
      ['locations', 'address'],
      ['shipping_companies', 'webhookSecret'],
      ['shipping_companies', 'encryptedPassword'],
      ['billing_plans', 'email'],
      ['carrier_costs', 'rawResultMeta'],
    ]) {
      expect(() => validateReportingQuerySpec({ entity, fields: [field] })).toThrow(BadRequestException);
    }
  });

  it('every built-in report still validates against the allowlist', () => {
    for (const r of BUILTIN_REPORTS) expect(() => validateReportingQuerySpec(r.querySpec)).not.toThrow();
  });
});

describe('AI assistant PR 1: free text that can hold a customer name or phone', () => {
  it('OMS return reason is no longer in the allowlist (field, select, filters, groupBy, built-in report)', () => {
    expect(REPORTING_ENTITIES.oms_returns.fields.reason).toBeUndefined();
    expect(REPORTING_ENTITIES.oms_returns.prismaSelect.reason).toBeUndefined();
    expect(() => validateReportingQuerySpec({ entity: 'oms_returns', fields: ['reason'] })).toThrow(BadRequestException);
    expect(() => validateReportingQuerySpec({ entity: 'oms_returns', groupBy: ['reason'] })).toThrow(BadRequestException);
    const returns = BUILTIN_REPORTS.find((r) => r.key === 'returns_analysis')!;
    expect(returns.querySpec.groupBy).not.toContain('reason');
  });

  it('notes, comments and similar free-text names are blocked on every entity', () => {
    for (const entity of Object.keys(REPORTING_ENTITIES)) {
      for (const f of ['notes', 'note', 'comment', 'remarks', 'customerName', 'cancelReason', 'internalNotes']) {
        expect(() => validateReportingQuerySpec({ entity, fields: [f] })).toThrow(BadRequestException);
      }
    }
    for (const def of Object.values(REPORTING_ENTITIES)) {
      expect(Object.keys(def.fields).filter((k) => /notes?$|comments?$|reason$/i.test(k))).toEqual([]);
    }
  });
});

describe('AI assistant PR 1: money-hidden roles', () => {
  it('carrier costs, shipping fee rates and billing plans are money tables', () => {
    for (const e of NEW_MONEY_ENTITIES) expect(MONEY_REPORTING_ENTITIES.has(e)).toBe(true);
  });

  it('inventory_controller is refused every money table; managers and finance are not', () => {
    for (const e of NEW_MONEY_ENTITIES) {
      expect(reportingEntityVisible('inventory_controller', e)).toBe(false);
      expect(reportingEntityVisible('oms_readonly', e)).toBe(false);
      expect(reportingEntityVisible('wh_manager', e)).toBe(true);
      const v = validateReportingQuerySpec({ entity: e });
      expect(() => entityDefForRole('inventory_controller', v.spec, v.entityDef)).toThrow(ForbiddenException);
      expect(entityDefForRole('super_admin', v.spec, v.entityDef)).toBe(v.entityDef);
    }
  });

  it('the schema the assistant sees for a money-hidden role has no money table and no money column', () => {
    const defs = reportingEntitiesForRole('inventory_controller');
    const names = defs.map((d) => d.entity);
    for (const e of [...NEW_MONEY_ENTITIES, 'cod_records', 'invoices', 'settlements']) expect(names).not.toContain(e);
    for (const e of ['warehouses', 'locations', 'inventory_lots', 'shipping_companies']) expect(names).toContain(e);
    const shipments = defs.find((d) => d.entity === 'carrier_shipments')!;
    expect(Object.keys(shipments.fields)).not.toContain('shippingCost');
    const summary = buildReportingSchemaSummaryForPrompt(defs);
    expect(summary).not.toMatch(/carrier_costs|shipping_fee_rates|billing_plans|shippingCost|subtotal|codAmount/);
    const full = buildReportingSchemaSummaryForPrompt(reportingEntitiesForRole('super_admin'));
    expect(full).toMatch(/carrier_costs/);
  });

  it('the reporting service itself refuses a money table for inventory_controller (not only the schema list)', async () => {
    const { svc, findMany } = readOnlyPrisma('carrierCostChange', []);
    const ic: AuthPrincipal = { ...superAdmin, role: UserRole.inventory_controller };
    await expect(svc.execute(ic, { entity: 'carrier_costs' })).rejects.toThrow(ForbiddenException);
    await expect(svc.execute(ic, { entity: 'billing_plans' })).rejects.toThrow(ForbiddenException);
    await expect(svc.execute(ic, { entity: 'carrier_shipments', fields: ['providerCode', 'shippingCost'] })).rejects.toThrow(
      ForbiddenException,
    );
    expect(findMany).not.toHaveBeenCalled();
  });

  it('the old report chat also hides money tables from the prompt of a money-hidden role', async () => {
    const prisma = {
      aiReportChatSession: {
        create: jest.fn().mockResolvedValue({ id: 's', userId: 'u', messagesJson: [], draftSpecJson: null, preferredFormat: 'pdf' }),
        update: jest.fn().mockResolvedValue({}),
      },
    };
    const complete = jest.fn().mockResolvedValue({ content: '{"reply":"ok"}', providerName: 'p', providerType: 'custom', model: 'm' });
    const chat = new AiReportChatService(prisma as unknown as PrismaService, { completeWithFallback: complete } as unknown as AiProviderRegistryService);
    await chat.sendMessage({ ...superAdmin, role: UserRole.inventory_controller }, { message: 'hi' });
    const prompt = complete.mock.calls[0][0].systemPrompt as string;
    expect(prompt).not.toMatch(/carrier_costs|billing_plans|"cod_records"/);
  });
});

describe('AI assistant PR 1: read-only access and tenant scope on the new tables', () => {
  const MODELS: Record<string, string> = {
    warehouses: 'warehouse',
    locations: 'location',
    inventory_lots: 'lot',
    shipping_companies: 'shippingProvider',
    shipping_fee_rates: 'shippingFeeGroup',
    carrier_costs: 'carrierCostChange',
    billing_plans: 'billingPlan',
  };

  it.each(NEW_ENTITIES)('%s: runs read-only with an explicit select and only findMany', async (entity) => {
    const { svc, findMany, executed } = readOnlyPrisma(MODELS[entity], []);
    const res = await svc.execute(superAdmin, { entity, limit: 5 });
    expect(res.entity).toBe(entity);
    expect(executed.some((s) => s.includes('TRANSACTION READ ONLY'))).toBe(true);
    expect(executed.some((s) => s.includes('statement_timeout'))).toBe(true);
    expect(findMany).toHaveBeenCalledTimes(1);
    expect(findMany.mock.calls[0][0].select).toBe(REPORTING_ENTITIES[entity].prismaSelect);
  });

  it.each([
    ['carrier_costs', { carrierShipment: { outboundOrder: { companyId: C1 } } }],
    ['inventory_lots', { product: { companyId: C1 } }],
    ['shipping_fee_rates', { companyId: C1 }],
    ['billing_plans', { companyId: C1 }],
  ])('%s: a company user is scoped to their own company in the database query', async (entity, expected) => {
    const { svc, findMany } = readOnlyPrisma(MODELS[entity], []);
    await svc.execute(tenantUser, { entity });
    expect(findMany.mock.calls[0][0].where).toEqual(expected);
  });

  it('a company user cannot name another company on the new tables', async () => {
    const { svc, findMany } = readOnlyPrisma('carrierCostChange', []);
    await expect(
      svc.execute(tenantUser, {
        entity: 'carrier_costs',
        filters: [{ field: 'companyId', op: 'eq', value: '00000000-0000-4000-8000-0000000000c2' }],
      }),
    ).rejects.toThrow(ForbiddenException);
    expect(findMany).not.toHaveBeenCalled();
  });

  it('a relation-scoped entity without a company path fails closed', async () => {
    const original = REPORTING_ENTITIES.inventory_lots.companyPath;
    REPORTING_ENTITIES.inventory_lots.companyPath = undefined;
    try {
      const { svc, findMany } = readOnlyPrisma('lot', []);
      await expect(svc.execute(tenantUser, { entity: 'inventory_lots' })).rejects.toThrow(ForbiddenException);
      expect(findMany).not.toHaveBeenCalled();
    } finally {
      REPORTING_ENTITIES.inventory_lots.companyPath = original;
    }
  });
});

describe('AI assistant PR 1: carrier-cost totals per currency (SYP and USD never added)', () => {
  const rows = [
    { id: '1', providerCode: 'babel', source: 'webhook', applied: true, amount: 1000, currency: 'SYP', createdAt: new Date('2026-12-01') },
    { id: '2', providerCode: 'babel', source: 'webhook', applied: true, amount: 500, currency: 'SYP', createdAt: new Date('2026-12-02') },
    { id: '3', providerCode: 'babel', source: 'manual', applied: true, amount: 20, currency: 'USD', createdAt: new Date('2026-12-03') },
  ];

  it('summing a carrier cost adds the currency to the grouping and gives one total per currency', async () => {
    const { svc } = readOnlyPrisma('carrierCostChange', rows);
    const res = await svc.execute(superAdmin, {
      entity: 'carrier_costs',
      groupBy: ['providerCode'],
      aggregations: [{ fn: 'sum', field: 'amount', as: 'total_cost' }],
    });
    expect(res.currencyColumn).toBe('currency');
    expect(res.perCurrencyColumns).toContain('total_cost');
    expect(res.rows).toHaveLength(2);
    expect(res.rows).toEqual(
      expect.arrayContaining([
        { providerCode: 'babel', currency: 'SYP', total_cost: 1500 },
        { providerCode: 'babel', currency: 'USD', total_cost: 20 },
      ]),
    );
    const labels = res.summaryStats.map((s) => `${s.label}=${s.value}`);
    expect(labels).toEqual(expect.arrayContaining(['Total Total Cost (SYP)=1500', 'Total Total Cost (USD)=20']));
    expect(res.summaryStats.some((s) => s.value === 1520)).toBe(false);
  });

  it('a plain list of carrier costs always carries the currency column and per-currency totals', async () => {
    const { svc } = readOnlyPrisma('carrierCostChange', rows);
    const res = await svc.execute(superAdmin, { entity: 'carrier_costs', fields: ['providerCode', 'amount'] });
    expect(res.columns.map((c) => c.key)).toEqual(['providerCode', 'amount', 'currency']);
    const totals = res.summaryStats.filter((s) => s.label.startsWith('Total Carrier Cost'));
    expect(totals.map((s) => s.label).sort()).toEqual(['Total Carrier Cost (SYP)', 'Total Carrier Cost (USD)']);
  });

  it('shipment costs (carrier_shipments.shippingCost) are split the same way', async () => {
    const { svc } = readOnlyPrisma('carrierShipment', [
      { id: 'a', providerCode: 'sila', status: 'x', shippingCost: 10, currency: 'USD', createdAt: new Date('2026-12-01'), outboundOrder: { companyId: 'c', company: { name: 'n' } } },
      { id: 'b', providerCode: 'sila', status: 'x', shippingCost: 90000, currency: 'SYP', createdAt: new Date('2026-12-01'), outboundOrder: { companyId: 'c', company: { name: 'n' } } },
    ]);
    const res = await svc.execute(superAdmin, {
      entity: 'carrier_shipments',
      aggregations: [{ fn: 'sum', field: 'shippingCost', as: 'cost' }],
    });
    expect(res.rows).toHaveLength(2);
    expect(res.summaryStats.map((s) => s.label)).toEqual(expect.arrayContaining(['Total Cost (USD)', 'Total Cost (SYP)']));
  });

  it('COD is not split by currency (USD only): its totals stay a single number', async () => {
    const { svc } = readOnlyPrisma('codRecord', [
      { id: '1', companyId: 'c', originalAmount: 5, accountAmount: 5, currency: 'USD', status: 'pending', createdAt: new Date('2026-12-01'), company: { name: 'n' }, omsOrder: { city: 'a', carrier: 'b' } },
    ]);
    const res = await svc.execute(superAdmin, {
      entity: 'cod_records',
      groupBy: ['status'],
      aggregations: [{ fn: 'sum', field: 'accountAmount', as: 'usd' }],
    });
    expect(res.currencyColumn).toBeUndefined();
    expect(res.columns.map((c) => c.key)).toEqual(['status', 'usd']);
  });

  it('charts keep SYP and USD as separate bars, never one summed bar', async () => {
    const renderer = new ReportChartRendererService();
    const dataset: ReportingQueryResult = {
      entity: 'carrier_costs',
      entityLabel: 'Carrier Costs',
      columns: [
        { key: 'providerCode', label: 'Carrier', type: 'string' },
        { key: 'currency', label: 'Currency', type: 'string' },
        { key: 'total_cost', label: 'Total Cost', type: 'number' },
      ],
      rows: [
        { providerCode: 'babel', currency: 'SYP', total_cost: 1500 },
        { providerCode: 'babel', currency: 'USD', total_cost: 20 },
      ],
      totalMatched: 3,
      truncated: false,
      summaryStats: [],
      currencyColumn: 'currency',
      perCurrencyColumns: ['total_cost'],
    };
    const chart = await renderer.renderChart(dataset, { type: 'bar', labelField: 'providerCode', valueField: 'total_cost' });
    expect(chart?.svg).toContain('babel (SYP)');
    expect(chart?.svg).toContain('babel (USD)');
  });
});

describe('AI assistant PR 1: reports with several tables and several charts', () => {
  const t1: ReportingQueryResult = {
    entity: 'carrier_costs',
    entityLabel: 'Carrier Costs',
    columns: [
      { key: 'providerCode', label: 'Carrier', type: 'string' },
      { key: 'currency', label: 'Currency', type: 'string' },
      { key: 'total_cost', label: 'Total Cost', type: 'number' },
    ],
    rows: [
      { providerCode: 'babel', currency: 'SYP', total_cost: 1500 },
      { providerCode: 'sila', currency: 'SYP', total_cost: 700 },
      { providerCode: 'sila', currency: 'USD', total_cost: 20 },
    ],
    totalMatched: 5,
    truncated: false,
    summaryStats: [{ label: 'Records Analyzed', value: 5 }],
    currencyColumn: 'currency',
    perCurrencyColumns: ['total_cost'],
  };
  const t2: ReportingQueryResult = {
    entity: 'warehouses',
    entityLabel: 'Warehouses',
    columns: [
      { key: 'city', label: 'City', type: 'string' },
      { key: 'n', label: 'Warehouses', type: 'number' },
    ],
    rows: [
      { city: 'Damascus', n: 3 },
      { city: 'Aleppo', n: 2 },
    ],
    totalMatched: 5,
    truncated: false,
    summaryStats: [],
  };
  const content = { title: 'Multi', executiveSummary: 'Summary', keyInsights: [], recommendations: [] };

  it('renderCharts draws a pie and a bar for one table (several charts), skipping what cannot be drawn', async () => {
    const renderer = new ReportChartRendererService();
    const charts = await renderer.renderCharts(t2, [{ type: 'pie' }, { type: 'bar' }, { type: 'line' }]);
    expect(charts.map((c) => c.type)).toEqual(['pie', 'bar', 'line']);
    const one = await renderer.renderCharts({ ...t2, rows: [t2.rows[0]] }, [{ type: 'bar' }]);
    expect(one).toEqual([]);
  });

  it('CSV holds every table in one file, with a title line between them; one table stays as before', () => {
    const builder = new ReportFileBuilderService({} as PdfService, { get: () => undefined } as unknown as ConfigService);
    const single = builder.buildCsv(t2).toString('utf8');
    expect(single).toBe(builder.buildCsv(t2, undefined).toString('utf8'));
    expect(single.split('\r\n')).toHaveLength(3);
    const multi = builder.buildCsv(t2, { sections: [{ title: 'Carrier costs', dataset: t1, charts: [] }] }).toString('utf8');
    expect(multi).toContain('Carrier costs');
    expect(multi).toContain('Damascus');
    expect(multi).toContain('babel,SYP,1500');
  });

  it('XLSX has one sheet per table, charts as images, and totals per currency for carrier costs', async () => {
    const renderer = new ReportChartRendererService();
    const builder = new ReportFileBuilderService({} as PdfService, { get: () => undefined } as unknown as ConfigService);
    const c1 = await renderer.renderCharts(t2, [{ type: 'pie' }, { type: 'bar' }], true);
    const c2 = await renderer.renderCharts(t1, [{ type: 'bar', labelField: 'providerCode', valueField: 'total_cost' }], true);
    const buf = await builder.buildXlsx(content, t2, c1[0], { charts: [c1[1]], sections: [{ title: 'Carrier costs', dataset: t1, charts: c2 }] });
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buf as unknown as ArrayBuffer);
    expect(wb.worksheets.map((w) => w.name)).toEqual(['Summary', 'Report Data', '2. Carrier costs']);
    expect(wb.worksheets[0].getImages().length).toBe(2);
    expect(wb.worksheets[2].getImages().length).toBe(1);
    const sheet = wb.worksheets[2];
    const firstCells: string[] = [];
    sheet.eachRow((r) => firstCells.push(String(r.getCell(1).value ?? '')));
    expect(firstCells).toEqual(expect.arrayContaining(['Total (SYP)', 'Total (USD)']));
    const syp = sheet.getRow(firstCells.indexOf('Total (SYP)') + 1);
    const usd = sheet.getRow(firstCells.indexOf('Total (USD)') + 1);
    expect(syp.getCell(3).value).toBe(2200);
    expect(usd.getCell(3).value).toBe(20);
    // The plain "Total" row leaves the carrier-cost column empty (no SYP + USD sum).
    const plain = sheet.getRow(firstCells.indexOf('Total') + 1);
    expect(plain.getCell(3).value).toBe('');
  }, 60_000);

  it('PDF shows every chart and every table', async () => {
    const renderer = new ReportChartRendererService();
    let html = '';
    const pdf = {
      fontFaceCss: '',
      logo: null,
      renderHtml: jest.fn().mockImplementation((h: string) => {
        html = h;
        return Promise.resolve(Buffer.from('pdf'));
      }),
    } as unknown as PdfService;
    const builder = new ReportFileBuilderService(pdf, { get: () => undefined } as unknown as ConfigService);
    const c1 = await renderer.renderCharts(t2, [{ type: 'pie' }, { type: 'bar' }]);
    const c2 = await renderer.renderCharts(t1, [{ type: 'bar', labelField: 'providerCode', valueField: 'total_cost' }]);
    await builder.buildPdf(content, t2, c1[0], { charts: [c1[1]], sections: [{ title: 'Carrier costs section', dataset: t1, charts: c2 }] });
    expect((html.match(/<svg/g) ?? []).length).toBe(3);
    expect(html).toContain('Damascus');
    expect(html).toContain('Carrier costs section');
    expect(html).toContain('babel');
  });

  describe('AiReportsService.generateMulti', () => {
    let dir: string;
    beforeEach(async () => {
      dir = await mkdtemp(join(tmpdir(), 'assistant-pr1-'));
    });
    afterEach(async () => {
      await rm(dir, { recursive: true, force: true });
    });

    function build(execute: jest.Mock) {
      const run = { id: '11111111-1111-4111-8111-111111111111' };
      const prisma = {
        aiReportRun: {
          create: jest.fn().mockResolvedValue(run),
          update: jest.fn().mockImplementation(({ data }) => Promise.resolve({ ...run, ...data })),
          findMany: jest.fn().mockResolvedValue([]),
          deleteMany: jest.fn(),
        },
      };
      const registry = {
        completeWithFallback: jest.fn().mockResolvedValue({
          content: JSON.stringify({ executiveSummary: 'ok', keyInsights: [], recommendations: [] }),
          providerId: null,
          providerType: 'custom',
          providerName: 'p',
          model: 'm',
        }),
      };
      const config = { get: (k: string) => (k === 'AI_REPORT_STORAGE_DIR' ? dir : undefined) } as unknown as ConfigService;
      const svc = new AiReportsService(
        prisma as unknown as PrismaService,
        { execute } as unknown as ReportingQueryService,
        registry as unknown as AiProviderRegistryService,
        new ReportChartRendererService(),
        new ReportFileBuilderService({} as PdfService, config),
        {} as never,
        {} as never,
        { fromPrincipal: (_u: unknown, p: unknown) => p, logBestEffort: jest.fn() } as never,
        config,
      );
      return { svc, prisma, registry };
    }

    it('runs every table through the reading layer with the caller role, then builds one multi-sheet file', async () => {
      const execute = jest.fn().mockResolvedValueOnce(t2).mockResolvedValueOnce(t1);
      const { svc, prisma, registry } = build(execute);
      const run = await svc.generateMulti(superAdmin, {
        chatSessionId: '22222222-2222-4222-8222-222222222222',
        outputFormat: 'xlsx',
        isArabic: false,
        spec: {
          title: 'Multi',
          instructions: 'x',
          sections: [
            { title: 'Warehouses', querySpec: { entity: 'warehouses' }, charts: [{ type: 'pie' }, { type: 'bar' }] },
            { title: 'Carrier costs', querySpec: { entity: 'carrier_costs' }, charts: [{ type: 'bar', labelField: 'providerCode', valueField: 'total_cost' }] },
          ],
        },
      });
      expect(execute).toHaveBeenCalledTimes(2);
      expect(execute.mock.calls[0][0]).toBe(superAdmin);
      expect(execute.mock.calls[1][0]).toBe(superAdmin);
      expect(prisma.aiReportRun.create.mock.calls[0][0].data.sourceType).toBe('assistant_chat');
      // The AI saw both tables.
      const prompt = registry.completeWithFallback.mock.calls[0][0].messages[0].content as string;
      expect(prompt).toContain('additionalTables');
      expect(prompt).toContain('Carrier costs');
      expect(run.fileName).toMatch(/\.xlsx$/);
      const wb = new ExcelJS.Workbook();
      await wb.xlsx.readFile(run.filePath as string);
      expect(wb.worksheets).toHaveLength(3);
      expect(run.rowCount).toBe(5);
    }, 60_000);

    it('a failing table (money refused for the role) fails the whole run and marks it failed', async () => {
      const execute = jest.fn().mockResolvedValueOnce(t2).mockRejectedValueOnce(new ForbiddenException('money'));
      const { svc, prisma } = build(execute);
      await expect(
        svc.generateMulti(superAdmin, {
          chatSessionId: '22222222-2222-4222-8222-222222222222',
          outputFormat: 'csv',
          isArabic: false,
          spec: {
            title: 'M',
            instructions: 'x',
            sections: [
              { title: 'A', querySpec: { entity: 'warehouses' }, charts: [] },
              { title: 'B', querySpec: { entity: 'carrier_costs' }, charts: [] },
            ],
          },
        }),
      ).rejects.toThrow(ForbiddenException);
      expect(prisma.aiReportRun.update.mock.calls.pop()?.[0].data.status).toBe('failed');
    });

    it('a design with no tables is refused', async () => {
      const { svc } = build(jest.fn());
      await expect(
        svc.generateMulti(superAdmin, { chatSessionId: 'x', outputFormat: 'csv', isArabic: false, spec: { title: 't', instructions: '', sections: [] } }),
      ).rejects.toThrow(BadRequestException);
    });
  });
});
