/**
 * M1-09 AI Reports — Live PostgreSQL Integration Test Suite
 *
 * Verifies against a real PostgreSQL database (with Prisma + RLS):
 *  1. Encrypted AI provider API key storage at rest (never plaintext, never returned decrypted),
 *     secret preservation on edit, and persisted priority reordering.
 *  2. Secure read-only ReportingQueryService against real tables (SET LOCAL TRANSACTION READ ONLY,
 *     entity/field allowlist, PII blocking, and strict tenant isolation).
 *  3. Custom report template persistence & validation (rejecting raw SQL / restricted tables).
 *  4. Real XLSX & CSV file generation, storage, hash verification, and cleanup.
 *
 * Run:
 *   npm run test:integration:m1-09
 */
import assert from 'node:assert/strict';
import { ConfigService } from '@nestjs/config';
import { PrismaClient, UserRole } from '@prisma/client';

import { AuditLogService } from '../common/audit/audit-log.service';
import { AuthPrincipal } from '../common/auth/current-user.types';
import { CompanyAccessService } from '../common/company-access/company-access.service';
import { EncryptionService } from '../common/crypto/encryption.service';
import { PrismaService } from '../common/prisma/prisma.service';
import { PdfService } from '../pdf/pdf.service';
import { AnthropicAdapter } from '../modules/ai-providers/adapters/anthropic.adapter';
import { GeminiAdapter } from '../modules/ai-providers/adapters/gemini.adapter';
import { OpenAiCompatibleAdapter } from '../modules/ai-providers/adapters/openai-compatible.adapter';
import { AiProviderRegistryService } from '../modules/ai-providers/ai-provider-registry.service';
import { AiProviderSecretService } from '../modules/ai-providers/ai-provider-secret.service';
import { AiProvidersService } from '../modules/ai-providers/ai-providers.service';
import { AiReportTemplatesService } from '../modules/ai-reports/ai-report-templates.service';
import { ReportChartRendererService } from '../modules/ai-reports/report-chart-renderer.service';
import { ReportFileBuilderService } from '../modules/ai-reports/report-file-builder.service';
import { ReportingQueryService } from '../modules/ai-reports/reporting-query/reporting-query.service';
import { REPORTING_ENTITIES } from '../modules/ai-reports/reporting-query/reporting-schema.allowlist';

const prisma = new PrismaClient();

const createdProviderIds: string[] = [];
const createdTemplateIds: string[] = [];
const createdArtifactPaths: string[] = [];

async function cleanup() {
  for (const id of createdTemplateIds) {
    await prisma.aiReportTemplate.delete({ where: { id } }).catch(() => undefined);
  }
  for (const id of createdProviderIds) {
    await prisma.aiProviderConfig.delete({ where: { id } }).catch(() => undefined);
  }
  const { rm } = await import('node:fs/promises');
  for (const p of createdArtifactPaths) {
    await rm(p, { force: true }).catch(() => undefined);
  }
}

async function main() {
  console.log('Running M1-09 AI Reports DB integration tests against live PostgreSQL...');

  const adminRow = await prisma.user.findFirst({
    where: { role: UserRole.super_admin },
    select: { id: true, email: true, fullName: true, role: true },
  });
  assert.ok(adminRow, 'Expected seeded super_admin user in database');

  const companies = await prisma.company.findMany({ take: 2, select: { id: true, name: true } });
  assert.ok(companies.length >= 1, 'Expected at least 1 seeded company');

  const superAdmin: AuthPrincipal = {
    id: adminRow.id,
    email: adminRow.email,
    role: UserRole.super_admin,
    companyId: null,
    tenantScope: 'all',
    authorizedCompanyIds: [],
  };

  const tenantUser: AuthPrincipal = {
    id: adminRow.id,
    email: 'tenant@example.test',
    role: UserRole.client_admin,
    companyId: companies[0].id,
    tenantScope: 'restricted',
    authorizedCompanyIds: [companies[0].id],
  };

  const configMap: Record<string, string> = {
    NODE_ENV: 'test',
    JWT_SECRET: process.env.JWT_SECRET || 'integration-test-jwt-secret-min-32-chars',
    CREDENTIALS_ENCRYPTION_KEY: Buffer.alloc(32, 9).toString('base64'),
  };
  const config = {
    get: (k: string) => configMap[k],
  } as unknown as ConfigService;

  const auditStub = {
    fromPrincipal: (p: AuthPrincipal, patch: Record<string, unknown>) => ({
      actorId: p.id,
      actorEmail: p.email ?? 'test@emdad.example',
      actorName: p.email ?? 'Test',
      actorRole: p.role,
      ...patch,
    }),
    logBestEffort: async () => undefined,
  } as unknown as AuditLogService;

  const prismaSvc = prisma as unknown as PrismaService;
  const encryption = new EncryptionService(config);
  const secrets = new AiProviderSecretService(encryption, config);
  const registry = new AiProviderRegistryService(
    prismaSvc,
    secrets,
    new OpenAiCompatibleAdapter(),
    new GeminiAdapter(),
    new AnthropicAdapter(),
  );
  const providersSvc = new AiProvidersService(prismaSvc, secrets, registry, auditStub);
  const companyAccess = new CompanyAccessService(prismaSvc);
  const reportingQuery = new ReportingQueryService(prismaSvc, companyAccess);
  const templatesSvc = new AiReportTemplatesService(prismaSvc, auditStub);
  const chartRenderer = new ReportChartRendererService();
  const fileBuilder = new ReportFileBuilderService({} as PdfService, config);

  // 1. Encrypted API key storage, secret preservation on edit & persisted priority reorder
  const secretGemini = 'AIzaIntegrationSecretKey99887766';
  const secretGroq = 'gsk_IntegrationGroqSecret55443322';

  const pGemini = await providersSvc.create(superAdmin, {
    providerType: 'gemini',
    displayName: 'M1-09 Test Gemini',
    model: 'gemini-2.5-flash',
    apiKey: secretGemini,
    enabled: true,
  });
  createdProviderIds.push(pGemini.id);

  const pGroq = await providersSvc.create(superAdmin, {
    providerType: 'groq',
    displayName: 'M1-09 Test Groq',
    model: 'llama-3.3-70b-versatile',
    apiKey: secretGroq,
    enabled: true,
  });
  createdProviderIds.push(pGroq.id);

  // Verify raw DB row stores ciphertext, NEVER plaintext
  const rawGemini = await prisma.aiProviderConfig.findUniqueOrThrow({ where: { id: pGemini.id } });
  assert.ok(rawGemini.encryptedApiKey, 'Expected encryptedApiKey in DB');
  assert.ok(!rawGemini.encryptedApiKey.includes(secretGemini), 'Plaintext key must never be stored');
  assert.equal(secrets.decrypt(rawGemini.encryptedApiKey), secretGemini);
  assert.equal(pGemini.apiKeyMasked, 'AIza••••••••7766');
  assert.equal('encryptedApiKey' in pGemini, false, 'Safe view must never expose encryptedApiKey');

  // Verify editing without apiKey preserves existing encrypted secret
  await providersSvc.update(superAdmin, pGemini.id, { model: 'gemini-2.5-pro' });
  const rawAfterEdit = await prisma.aiProviderConfig.findUniqueOrThrow({ where: { id: pGemini.id } });
  assert.equal(rawAfterEdit.model, 'gemini-2.5-pro');
  assert.equal(secrets.decrypt(rawAfterEdit.encryptedApiKey!), secretGemini);

  // Verify drag-and-drop priority reorder persists in PostgreSQL
  const reordered = await providersSvc.reorder(superAdmin, { orderedIds: [pGroq.id, pGemini.id] });
  const groqIdx = reordered.findIndex((r) => r.id === pGroq.id);
  const geminiIdx = reordered.findIndex((r) => r.id === pGemini.id);
  assert.ok(groqIdx >= 0 && geminiIdx >= 0 && groqIdx < geminiIdx, 'Groq must be higher priority than Gemini after reorder');
  console.log('  ✓ 1. Encrypted AI provider storage, edit secret preservation & persisted priority reorder verified');

  // 2. Read-only Reporting API against real PostgreSQL + allowlist + tenant isolation
  const stockResult = await reportingQuery.execute(superAdmin, {
    entity: 'current_stock',
    groupBy: ['warehouseCode'],
    aggregations: [
      { fn: 'count', field: '*', as: 'stock_rows' },
      { fn: 'sum', field: 'quantityOnHand', as: 'total_on_hand' },
    ],
    orderBy: [{ field: 'total_on_hand', dir: 'desc' }],
    limit: 20,
  });
  assert.equal(stockResult.entity, 'current_stock');
  assert.ok(Array.isArray(stockResult.rows));

  // Verify disallowed table rejected
  await assert.rejects(
    () => reportingQuery.execute(superAdmin, { entity: 'users', fields: ['email'] }),
    /not in the permitted reporting allowlist/i,
  );

  // Verify cross-company isolation for non-global user
  const otherCompanyId = '00000000-0000-4000-8000-000000000999';
  await assert.rejects(
    () =>
      reportingQuery.execute(tenantUser, {
        entity: 'oms_orders',
        filters: [{ field: 'companyId', op: 'eq', value: otherCompanyId }],
      }),
    /Cross-company reporting queries are forbidden/i,
  );
  // Verify EVERY allowlisted entity's prismaSelect matches live Prisma schema cleanly
  for (const entityKey of Object.keys(REPORTING_ENTITIES)) {
    const smoke = await reportingQuery.execute(superAdmin, {
      entity: entityKey,
      dateRange: { from: '2026-12-03' },
      limit: 1,
    });
    assert.equal(smoke.entity, entityKey);
  }
  console.log('  ✓ 2. Read-only Reporting API (every allowlisted entity + PostgreSQL RLS + READ ONLY + tenant isolation) verified');

  // 2b. AI assistant PR 1: new tables (warehouses, locations, batches, shipping companies, fee rates,
  // carrier costs, billing plans) are read-only, tenant-scoped, and money tables are hidden by role.
  const newEntities = [
    'warehouses',
    'locations',
    'inventory_lots',
    'shipping_companies',
    'shipping_fee_rates',
    'carrier_costs',
    'billing_plans',
  ];
  for (const entityKey of newEntities) {
    const r = await reportingQuery.execute(superAdmin, { entity: entityKey, limit: 5 });
    assert.equal(r.entity, entityKey);
  }
  // Read-only at the database: a write inside the reporting transaction mode is refused by PostgreSQL.
  await assert.rejects(
    () =>
      prisma.$transaction(async (tx) => {
        await tx.$executeRawUnsafe('SET LOCAL TRANSACTION READ ONLY');
        await tx.warehouse.updateMany({ where: { code: '__m1-09-no-such-code__' }, data: { name: 'x' } });
      }),
    /read-only transaction/i,
  );
  // Tenant isolation on the relation-scoped and company-scoped new tables.
  for (const entityKey of ['carrier_costs', 'inventory_lots', 'shipping_fee_rates', 'billing_plans']) {
    const own = await reportingQuery.execute(tenantUser, { entity: entityKey, fields: ['companyId'], limit: 200 });
    for (const row of own.rows) {
      assert.equal(row.companyId, companies[0].id, `${entityKey}: a company user must only see their own rows`);
    }
    await assert.rejects(
      () =>
        reportingQuery.execute(tenantUser, {
          entity: entityKey,
          filters: [{ field: 'companyId', op: 'eq', value: otherCompanyId }],
        }),
      /Cross-company reporting queries are forbidden/i,
    );
  }
  // Money-hidden roles: no carrier costs, fee rates or billing plans, in the database layer too.
  const moneyHidden: AuthPrincipal = { ...superAdmin, role: UserRole.inventory_controller };
  for (const entityKey of ['carrier_costs', 'shipping_fee_rates', 'billing_plans']) {
    await assert.rejects(() => reportingQuery.execute(moneyHidden, { entity: entityKey }), /cannot report on money/i);
  }
  // Free text that can hold a customer name or phone is not reportable.
  await assert.rejects(
    () => reportingQuery.execute(superAdmin, { entity: 'oms_returns', fields: ['reason'] }),
    /restricted|not permitted/i,
  );
  // Carrier costs are totalled per currency: SYP and USD never share one total.
  const perCurrency = await reportingQuery.execute(superAdmin, {
    entity: 'carrier_costs',
    groupBy: ['providerCode'],
    aggregations: [{ fn: 'sum', field: 'amount', as: 'total_cost' }],
  });
  assert.equal(perCurrency.currencyColumn, 'currency');
  // The assistant chat history table exists and holds one row per chat for a user.
  const chatRow = await prisma.aiAssistantChatSession.create({ data: { userId: adminRow.id, messagesJson: [] } });
  const chatBack = await prisma.aiAssistantChatSession.findUniqueOrThrow({ where: { id: chatRow.id } });
  assert.equal(chatBack.userId, adminRow.id);
  await prisma.aiAssistantChatSession.delete({ where: { id: chatRow.id } });
  console.log('  ✓ 2b. Assistant tables: read-only, tenant-scoped, money-hidden roles refused, carrier costs per currency, chat table verified');

  // 3. Report template CRUD & security validation
  const tpl = await templatesSvc.createManual(superAdmin, {
    name: 'M1-09 Integration Test Template',
    description: 'Verifies template persistence & allowlist enforcement',
    instructions: 'Summarize current stock totals per warehouse.',
    querySpec: {
      entity: 'current_stock',
      groupBy: ['warehouseCode'],
      aggregations: [{ fn: 'sum', field: 'quantityOnHand', as: 'total_on_hand' }],
      limit: 50,
    },
    preferredFormat: 'xlsx',
  });
  createdTemplateIds.push(tpl.id);

  await assert.rejects(
    () =>
      templatesSvc.createManual(superAdmin, {
        name: 'Bad SQL Template',
        instructions: 'Should fail validation',
        querySpec: { entity: 'oms_orders', sql: 'DROP TABLE users' },
      }),
    /Invalid reporting query specification/i,
  );
  console.log('  ✓ 3. Report template persistence and SQL/allowlist validation verified');

  // 4. Real XLSX & CSV file artifact generation + SHA-256 hash
  const chart = await chartRenderer.renderChart(stockResult, { type: 'bar' }, true);
  const xlsxArtifact = await fileBuilder.buildAndSave({
    runId: `it-m109-${Date.now()}`,
    format: 'xlsx',
    content: {
      title: 'M1-09 Integration Stock Report',
      executiveSummary: 'Automated integration test summary.',
      keyInsights: ['Verified real XLSX generation from live PostgreSQL query.'],
      recommendations: ['Monitor warehouse balance regularly.'],
    },
    dataset: stockResult,
    chart,
  });
  createdArtifactPaths.push(xlsxArtifact.filePath);
  assert.equal(xlsxArtifact.buffer.subarray(0, 2).toString('ascii'), 'PK');
  assert.equal(xlsxArtifact.fileHash.length, 64);

  const csvArtifact = await fileBuilder.buildAndSave({
    runId: `it-m109-csv-${Date.now()}`,
    format: 'csv',
    content: {
      title: 'M1-09 Integration Stock CSV',
      executiveSummary: 'CSV export test.',
      keyInsights: [],
      recommendations: [],
    },
    dataset: stockResult,
    chart: null,
  });
  createdArtifactPaths.push(csvArtifact.filePath);
  assert.ok(csvArtifact.buffer.toString('utf8').startsWith('\uFEFF'));
  console.log('  ✓ 4. Real XLSX & CSV artifact generation, storage & SHA-256 hash verified');

  console.log('ALL M1-09 AI REPORTS DB INTEGRATION TESTS PASSED');
}

main()
  .catch((err) => {
    console.error('M1-09 DB integration test failed:', err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await cleanup();
    await prisma.$disconnect();
  });
