/**
 * AI assistant PR 1: read-only tools, error input, free-text stripping, developer report, chat history
 * visibility, report design and confirmation.
 */
import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { UserRole } from '@prisma/client';
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { AuthPrincipal } from '../../common/auth/current-user.types';
import { PrismaService } from '../../common/prisma/prisma.service';
import { AiProviderRegistryService } from '../ai-providers/ai-provider-registry.service';
import { AiReportsService } from '../ai-reports/ai-reports.service';
import { ReportingQueryService } from '../ai-reports/reporting-query/reporting-query.service';
import { BUILTIN_REPORTS } from '../ai-reports/builtin-reports.catalog';
import { MONEY_REPORTING_ENTITIES } from '../ai-reports/reporting-query/reporting-money';
import { ASSISTANT_ALLOWED_ROLES, AssistantRoleGuard } from './ai-assistant.controller';
import { REPORT_ALLOWED_ROLES } from '../ai-reports/ai-reports.controller';
import { AiAssistantService } from './ai-assistant.service';
import { AssistantKbService } from './assistant-kb.service';
import { validateReportDraft } from './assistant-report-draft';
import { classifyHttpStatus, sanitizeClientErrors, stripPersonalData } from './assistant-text-safety';
import { ASSISTANT_TOOL_NAMES, ASSISTANT_TOOLS, toolsForRole } from './assistant-tools';

const SESSION_ID = '33333333-3333-4333-8333-333333333333';
const mk = (id: string, role: AuthPrincipal['role'], extra: Partial<AuthPrincipal> = {}): AuthPrincipal => ({
  id,
  role,
  companyId: null,
  tenantScope: 'all',
  authorizedCompanyIds: [],
  ...extra,
});
const owner = mk('00000000-0000-4000-8000-000000000001', UserRole.wh_manager);
const other = mk('00000000-0000-4000-8000-000000000002', UserRole.wh_manager);
const superAdmin = mk('00000000-0000-4000-8000-0000000000ab', UserRole.super_admin);
const invController = mk('00000000-0000-4000-8000-000000000003', UserRole.inventory_controller);

const kbConfig = { get: () => undefined } as unknown as ConfigService; // default: backend/assets/assistant-kb

interface SessionRow {
  id: string;
  userId: string;
  companyId: string | null;
  title: string | null;
  messagesJson: unknown;
  draftReportJson: unknown;
}

function setup(opts: { session?: Partial<SessionRow> | null; replies?: string[] } = {}) {
  const row: SessionRow = {
    id: SESSION_ID,
    userId: owner.id,
    companyId: null,
    title: null,
    messagesJson: [],
    draftReportJson: null,
    ...(opts.session ?? {}),
  };
  const store = { ...row };
  const model = {
    findUnique: jest.fn().mockImplementation(() => Promise.resolve(opts.session === null ? null : { ...store })),
    findMany: jest.fn().mockResolvedValue([]),
    create: jest.fn().mockImplementation(({ data }) => {
      Object.assign(store, data);
      return Promise.resolve({ ...store });
    }),
    update: jest.fn().mockImplementation(({ data }) => {
      Object.assign(store, data);
      return Promise.resolve({ ...store });
    }),
  };
  // Any model other than the assistant's own chat table is off limits: touching it throws.
  const prisma = new Proxy(
    { aiAssistantChatSession: model },
    {
      get: (t, k) => {
        if (k in t) return (t as Record<string | symbol, unknown>)[k];
        throw new Error(`unexpected prisma access: ${String(k)}`);
      },
    },
  ) as unknown as PrismaService;
  const replies = [...(opts.replies ?? [])];
  const complete = jest.fn().mockImplementation(() =>
    Promise.resolve({
      content: replies.shift() ?? '{"reply":"done"}',
      providerName: 'Test',
      providerType: 'custom',
      model: 'm',
      providerId: 'p',
    }),
  );
  const generateMulti = jest.fn().mockResolvedValue({ id: 'run-1' });
  const kb = new AssistantKbService(kbConfig);
  const svc = new AiAssistantService(
    prisma,
    { completeWithFallback: complete } as unknown as AiProviderRegistryService,
    kb,
    { generateMulti } as unknown as AiReportsService,
    { executeLive: jest.fn() } as unknown as ReportingQueryService,
  );
  return { svc, model, store, complete, generateMulti, kb };
}

const ctx = (extra: Record<string, unknown> = {}) => ({ sessionId: SESSION_ID, recentErrors: [], language: 'en' as const, ...extra });

const goodDraft = {
  title: 'Stock and carrier overview',
  instructions: 'Compare.',
  language: 'en',
  format: 'xlsx',
  sections: [
    {
      title: 'Stock by warehouse',
      querySpec: { entity: 'current_stock', groupBy: ['warehouseCode'], aggregations: [{ fn: 'sum', field: 'quantityOnHand', as: 'on_hand' }] },
      charts: [{ type: 'pie', labelField: 'warehouseCode', valueField: 'on_hand' }, { type: 'bar' }],
    },
    {
      title: 'Carrier costs',
      querySpec: { entity: 'carrier_costs', groupBy: ['providerCode'], aggregations: [{ fn: 'sum', field: 'amount', as: 'cost' }] },
      charts: [{ type: 'line' }],
    },
  ],
};

describe('text safety', () => {
  it('removes emails and phone numbers (also Arabic digits, +963) but keeps dates, order numbers and ids', () => {
    expect(stripPersonalData('mail a.b@x.com now')).toBe('mail [email removed] now');
    expect(stripPersonalData('call 0933 123 456 please')).toBe('call [phone removed] please');
    expect(stripPersonalData('call +963-933-123-456')).toBe('call [phone removed]');
    expect(stripPersonalData('call ٠٩٣٣١٢٣٤٥٦')).toBe('call [phone removed]');
    expect(stripPersonalData('on 2026-12-07 10:30:00 order ORD-2026-000123 id 00000000-0000-4000-8000-0000000000c1')).toBe(
      'on 2026-12-07 10:30:00 order ORD-2026-000123 id 00000000-0000-4000-8000-0000000000c1',
    );
    expect(stripPersonalData('quantity 120 and 3500 items')).toBe('quantity 120 and 3500 items');
  });
});

describe('error input (explain an error)', () => {
  const ok = { page: '/orders/oms/5?tab=1', apiPath: 'https://api.test/api/oms/orders/5?token=abc', status: 409, message: 'Order already shipped. Call 0933123456', time: '2026-12-07T10:00:00Z' };

  it('keeps only page, API path, status, message and time; drops the query string, origin and phone numbers', () => {
    const [e] = sanitizeClientErrors([{ ...ok, stack: 'secret stack', extra: 1 }]);
    expect(Object.keys(e).sort()).toEqual(['apiPath', 'message', 'page', 'status', 'time']);
    expect(e.apiPath).toBe('/api/oms/orders/5');
    expect(e.page).toBe('/orders/oms/5');
    expect(e.message).toBe('Order already shipped. Call [phone removed]');
    expect(e.time).toBe('2026-12-07T10:00:00.000Z');
  });

  it.each(['body', 'requestBody', 'Request_Body', 'data', 'payload', 'request', 'headers', 'params', 'query', 'formData'])(
    'refuses an entry that carries "%s" (a request body is never accepted)',
    (key) => {
      expect(() => sanitizeClientErrors([{ ...ok, [key]: { name: 'Customer', phone: '0933123456' } }])).toThrow(BadRequestException);
    },
  );

  it('refuses malformed input and keeps only the last 20', () => {
    expect(() => sanitizeClientErrors('x')).toThrow(BadRequestException);
    expect(() => sanitizeClientErrors([null])).toThrow(BadRequestException);
    expect(() => sanitizeClientErrors([{ ...ok, status: 'abc' }])).toThrow(BadRequestException);
    expect(() => sanitizeClientErrors([{ ...ok, apiPath: 'no-slash' }])).toThrow(BadRequestException);
    expect(sanitizeClientErrors(undefined)).toEqual([]);
    const many = Array.from({ length: 30 }, (_, i) => ({ ...ok, status: 400 + (i % 5) }));
    expect(sanitizeClientErrors(many)).toHaveLength(20);
  });

  it('classifies statuses (permission, validation, our system, dependency)', () => {
    expect(classifyHttpStatus(403).likelyCause).toBe('permission');
    expect(classifyHttpStatus(422).kind).toBe('validation');
    expect(classifyHttpStatus(500).likelyCause).toBe('our_system');
    expect(classifyHttpStatus(503).likelyCause).toBe('carrier_or_server');
  });

  it('a request body in the error list stops the whole message before the AI or the database is touched', async () => {
    const { svc, complete, model } = setup();
    await expect(
      svc.sendMessage(owner, { message: 'why?', recentErrors: [{ apiPath: '/x', status: 400, body: { name: 'A' } }] }),
    ).rejects.toThrow(BadRequestException);
    expect(complete).not.toHaveBeenCalled();
    expect(model.create).not.toHaveBeenCalled();
    expect(model.update).not.toHaveBeenCalled();
  });

  it('explain_error answers from the sent errors and never stores them in the chat', async () => {
    const { svc, complete, model } = setup({
      replies: ['{"tool":"explain_error","args":{}}', '{"reply":"That order already moved on."}'],
    });
    const res = await svc.sendMessage(owner, {
      message: 'what happened?',
      recentErrors: [{ page: '/orders/oms/1', apiPath: '/api/oms/orders/1/ship', status: 409, message: 'already shipped', time: '2026-12-07T10:00:00Z' }],
    });
    expect(res.reply).toBe('That order already moved on.');
    expect(res.toolsUsed).toEqual(['explain_error']);
    const second = JSON.stringify(complete.mock.calls[1][0].messages);
    expect(second).toContain('state_conflict');
    const saved = JSON.stringify(model.update.mock.calls.pop()?.[0].data);
    expect(saved).not.toContain('/api/oms/orders/1/ship');
    expect(saved).not.toContain('state_conflict');
  });
});

describe('read-only: the assistant has no tool that writes', () => {
  it('has exactly the allowed tools and none is named like a write', () => {
    expect([...ASSISTANT_TOOL_NAMES]).toEqual([
      'list_builtin_reports',
      'design_report',
      'search_manual',
      'explain_error',
      'developer_investigation',
      // Owner 2026-12-11: read-only live data.
      'get_data',
      'describe_data',
      'find_order',
    ]);
    expect(ASSISTANT_TOOLS.map((t) => t.name)).toEqual([...ASSISTANT_TOOL_NAMES]);
    for (const n of ASSISTANT_TOOL_NAMES) expect(n).not.toMatch(/create|update|delete|write|edit|insert|remove|set_|send|cancel|ship|approve|confirm/);
  });

  it('the module code writes only its own chat table (no other model write, no raw SQL, no file or process access)', async () => {
    const dir = __dirname;
    const files = (await readdir(dir)).filter((f) => f.endsWith('.ts') && !f.endsWith('.spec.ts'));
    expect(files.length).toBeGreaterThan(4);
    const writes = new Set<string>();
    for (const f of files) {
      const src = await readFile(join(dir, f), 'utf8');
      for (const m of src.matchAll(/prisma\.(\w+)\.(create|createMany|update|updateMany|upsert|delete|deleteMany)\(/g)) writes.add(m[1]);
      expect(src).not.toMatch(/\$executeRaw|\$queryRaw|\$transaction|child_process|writeFile|appendFile|unlink|rmSync|\.rm\(/);
    }
    expect([...writes]).toEqual(['aiAssistantChatSession']);
  });

  it('an unknown or write-like tool is refused and touches nothing', async () => {
    const { svc, model, generateMulti } = setup();
    for (const name of ['update_order', 'delete_stock', 'run_sql', 'generate_report', 'write_file']) {
      await expect(svc.executeTool(owner, name, {}, ctx())).rejects.toThrow(BadRequestException);
    }
    expect(model.update).not.toHaveBeenCalled();
    expect(generateMulti).not.toHaveBeenCalled();
  });

  it('chatting never builds a report file: only the confirm step does', async () => {
    const { svc, generateMulti } = setup({
      replies: [`{"tool":"design_report","args":${JSON.stringify(goodDraft)}}`, '{"reply":"Review and press Confirm."}'],
    });
    const res = await svc.sendMessage(owner, { message: 'build it' });
    expect(res.toolsUsed).toEqual(['design_report']);
    expect(generateMulti).not.toHaveBeenCalled();
  });

  it('the AI gets no tool result through other roads: tool errors come back as data, not as writes', async () => {
    const { svc, model } = setup({ replies: ['{"tool":"search_manual","args":{}}', '{"reply":"ok"}'] });
    const res = await svc.sendMessage(owner, { message: 'x' });
    expect(res.reply).toBe('ok');
    expect(res.toolsUsed).toEqual([]);
    expect(model.update).toHaveBeenCalledTimes(1);
  });
});

describe('free text sent to the AI and kept in the history', () => {
  it('phones and emails typed by the user are removed before the AI sees them and before they are saved', async () => {
    const { svc, complete, model } = setup({ replies: ['{"reply":"Contact [phone removed] is not needed."}'] });
    await svc.sendMessage(owner, { message: 'customer Ali 0933 123 456, ali@x.com returned it' });
    const sent = JSON.stringify(complete.mock.calls[0][0].messages);
    expect(sent).not.toMatch(/0933|ali@x\.com/);
    const saved = JSON.stringify(model.update.mock.calls.pop()?.[0].data);
    expect(saved).not.toMatch(/0933|ali@x\.com/);
  });

  it('a phone number in the AI reply is removed too', async () => {
    const { svc } = setup({ replies: ['{"reply":"Call 0933123456 now"}'] });
    const res = await svc.sendMessage(owner, { message: 'hi' });
    expect(res.reply).toBe('Call [phone removed] now');
  });

  it('text in a saved report design (title, instructions, section names) is stripped', () => {
    const d = validateReportDraft(owner, { ...goodDraft, title: 'For 0933123456', instructions: 'mail a@b.com' });
    expect(d.title).toBe('For [phone removed]');
    expect(d.instructions).toBe('mail [email removed]');
  });
});

describe('developer investigation report (super admin only)', () => {
  const report = JSON.stringify({
    where: 'shipping module / ShippingCompaniesPage',
    affectedPages: ['/shipping/companies'],
    affectedWorkflows: ['OMS order shipment'],
    cause: 'carrier',
    causeReason: 'HTTP 503 from the carrier API. Contact 0933123456.',
    safeFix: 'Retry later; add a test for the timeout path first.',
    decisions: ['D-023: carrier updates by webhook only'],
  });

  it.each([owner, invController, mk('x1', UserRole.finance), mk('x2', UserRole.client_admin), mk('x3', UserRole.viewer)])(
    'is refused for $role, by the tool gate and by the function itself, and the AI is never called',
    async (user) => {
      const { svc, complete } = setup({ replies: [report] });
      await expect(svc.executeTool(user, 'developer_investigation', { problem: 'x' }, ctx())).rejects.toThrow(ForbiddenException);
      await expect(svc.developerInvestigation(user, 'x', [])).rejects.toThrow(ForbiddenException);
      expect(complete).not.toHaveBeenCalled();
      expect(toolsForRole(user.role).map((t) => t.name)).not.toContain('developer_investigation');
      expect(svc.buildSystemPrompt(user, 'en', null, 0)).not.toContain('developer_investigation');
    },
  );

  it('a super admin gets a text report built from the written system map', async () => {
    const { svc, complete } = setup({ replies: [report] });
    expect(toolsForRole('super_admin').map((t) => t.name)).toContain('developer_investigation');
    const r = await svc.developerInvestigation(superAdmin, 'Shipment creation fails with 503', [
      { page: '/shipping/companies', apiPath: '/api/shipping/x', status: 503, message: 'timeout', time: '' },
    ]);
    expect(r.cause).toBe('carrier');
    expect(r.where).toContain('shipping');
    expect(r.decisions).toEqual(['D-023: carrier updates by webhook only']);
    expect(r.causeReason).not.toContain('0933');
    const prompt = complete.mock.calls[0][0].systemPrompt as string;
    expect(prompt).toContain('SYSTEM MAP');
    expect(prompt).toContain('/shipping/companies');
    expect(prompt).toContain('D-136');
    expect(prompt).toMatch(/no access to source code/i);
  });

  it('an unknown cause value becomes "unknown"; an empty problem is refused', async () => {
    const { svc } = setup({ replies: ['{"cause":"aliens","where":"x"}'] });
    expect((await svc.developerInvestigation(superAdmin, 'p', [])).cause).toBe('unknown');
    await expect(svc.developerInvestigation(superAdmin, '  ', [])).rejects.toThrow(BadRequestException);
  });

  it('through the chat, a normal user asking the AI for it gets an error back as data and no report', async () => {
    const { svc, complete } = setup({
      replies: ['{"tool":"developer_investigation","args":{"problem":"x"}}', '{"reply":"Only super admins can do that."}'],
    });
    const res = await svc.sendMessage(owner, { message: 'investigate the system' });
    expect(res.toolsUsed).toEqual([]);
    expect(JSON.stringify(complete.mock.calls[1][0].messages)).toContain('super admin');
    expect(complete).toHaveBeenCalledTimes(2);
  });
});

describe('chat history visibility', () => {
  it('only the owner or a super admin can read a chat', async () => {
    const { svc } = setup();
    await expect(svc.getSession(owner, SESSION_ID)).resolves.toMatchObject({ id: SESSION_ID });
    await expect(svc.getSession(superAdmin, SESSION_ID)).resolves.toMatchObject({ id: SESSION_ID });
    await expect(svc.getSession(other, SESSION_ID)).rejects.toThrow(ForbiddenException);
    await expect(svc.getSession(invController, SESSION_ID)).rejects.toThrow(ForbiddenException);
  });

  it('a missing chat is 404', async () => {
    const { svc } = setup({ session: null });
    await expect(svc.getSession(owner, SESSION_ID)).rejects.toThrow(NotFoundException);
  });

  it('the list holds only the caller\'s own chats (a super admin too)', async () => {
    const { svc, model } = setup();
    await svc.listSessions(superAdmin);
    expect(model.findMany.mock.calls[0][0].where).toEqual({ userId: superAdmin.id });
    await svc.listSessions(owner);
    expect(model.findMany.mock.calls[1][0].where).toEqual({ userId: owner.id });
  });

  it('a super admin can read but not continue or confirm another user\'s chat; another user cannot even read', async () => {
    const { svc, complete, generateMulti } = setup({ session: { draftReportJson: goodDraft } });
    await expect(svc.sendMessage(superAdmin, { sessionId: SESSION_ID, message: 'hi' })).rejects.toThrow(ForbiddenException);
    await expect(svc.sendMessage(other, { sessionId: SESSION_ID, message: 'hi' })).rejects.toThrow(ForbiddenException);
    await expect(svc.confirmReport(superAdmin, SESSION_ID, {})).rejects.toThrow(ForbiddenException);
    await expect(svc.confirmReport(other, SESSION_ID, {})).rejects.toThrow(ForbiddenException);
    expect(complete).not.toHaveBeenCalled();
    expect(generateMulti).not.toHaveBeenCalled();
  });

  it('a new chat is created for the caller with their company; messages are saved per user', async () => {
    const tenant = mk(owner.id, UserRole.wh_manager, { companyId: '00000000-0000-4000-8000-0000000000c1', tenantScope: 'restricted' });
    const { svc, model, store } = setup({ replies: ['{"reply":"Hello"}'] });
    const res = await svc.sendMessage(tenant, { message: 'hello there' });
    expect(model.create.mock.calls[0][0].data).toMatchObject({ userId: tenant.id, companyId: '00000000-0000-4000-8000-0000000000c1' });
    const msgs = store.messagesJson as Array<{ role: string; content: string }>;
    expect(msgs.map((m) => `${m.role}:${m.content}`)).toEqual(['user:hello there', 'assistant:Hello']);
    expect(res.session.title).toBe('hello there');
  });
});

describe('search the manual', () => {
  it('returns passages with their source file; the README and the system map are not searched', async () => {
    const { kb } = setup();
    const hits = await kb.search('edit price quantity after the order leaves the warehouse');
    expect(hits.length).toBeGreaterThan(0);
    expect(hits[0].source).toBe('getting-started.md');
    expect(hits[0].text).toMatch(/Price, product and quantity/);
    const all = await kb.search('system map pages APIs modules decision numbers authors');
    for (const h of all) expect(['readme.md', 'system-map.md']).not.toContain(h.source.toLowerCase());
    expect(await kb.search('   ')).toEqual([]);
    expect(await kb.search('zzzqqqxxx')).toEqual([]);
  });

  it('the tool returns passages and the source; the AI can use them', async () => {
    const { svc } = setup();
    const out = await svc.executeTool(owner, 'search_manual', { query: 'built-in reports PDF Excel CSV' }, ctx());
    const passages = (out.result as { passages: Array<{ source: string }> }).passages;
    expect(passages[0].source).toBe('reports-and-ai.md');
    await expect(svc.executeTool(owner, 'search_manual', { query: ' ' }, ctx())).rejects.toThrow(BadRequestException);
  });

  it('reads any markdown file placed in the folder (PR 3 fills the manual), ranks by matches and headings', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'kb-'));
    try {
      await writeFile(join(dir, 'a.md'), '# Returns\nHow to receive a returned parcel back into stock.\n');
      await writeFile(join(dir, 'b.md'), '# Billing\nUnrelated text about invoices.\n');
      await writeFile(join(dir, 'system-map.md'), '# Map\nreturned parcel secret map\n');
      const kb = new AssistantKbService({ get: (k: string) => (k === 'ASSISTANT_KB_DIR' ? dir : undefined) } as unknown as ConfigService);
      const hits = await kb.search('returned parcel');
      expect(hits.map((h) => h.source)).toEqual(['a.md']);
      expect(await kb.readSystemMap()).toContain('secret map');
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('the knowledge base ships a README, an index and the system map with real routes and decisions', async () => {
    const kb = new AssistantKbService(kbConfig);
    const dir = kb.getKbDir();
    const names = await readdir(dir);
    expect(names).toEqual(expect.arrayContaining(['README.md', 'index.md', 'system-map.md']));
    const map = await kb.readSystemMap();
    for (const needle of ['/api/shipping', '/api/oms', '/shipping/fee-rates', 'modules/ai-reports', 'D-124', 'D-131', 'D-136']) {
      expect(map).toContain(needle);
    }
  });
});

describe('list the built-in reports', () => {
  it('a money-hidden role does not see money reports; others see them all', () => {
    const { svc } = setup();
    const all = svc.listBuiltinReports(superAdmin);
    expect(all).toHaveLength(BUILTIN_REPORTS.length);
    const limited = svc.listBuiltinReports(invController);
    expect(limited.length).toBeLessThan(all.length);
    const keys = limited.map((r) => r.key);
    for (const r of BUILTIN_REPORTS) {
      if (MONEY_REPORTING_ENTITIES.has(r.querySpec.entity)) expect(keys).not.toContain(r.key);
    }
    expect(keys).toContain('returns_analysis');
  });
});

describe('design a report (several tables, several charts) and confirm it', () => {
  it('saves a draft with several tables and charts for the user to confirm; nothing is generated', async () => {
    const { svc, store, generateMulti } = setup();
    const out = await svc.executeTool(owner, 'design_report', goodDraft, ctx());
    expect(out.draft?.sections).toHaveLength(2);
    expect(out.draft?.sections.reduce((n, s) => n + s.charts.length, 0)).toBe(3);
    expect(JSON.stringify(out.result)).toMatch(/NOT generated/);
    expect((store.draftReportJson as { sections: unknown[] }).sections).toHaveLength(2);
    expect(generateMulti).not.toHaveBeenCalled();
  });

  it.each([
    ['raw SQL key', { ...goodDraft, sections: [{ title: 'a', querySpec: { entity: 'oms_orders', sql: 'DROP TABLE x' }, charts: [] }] }],
    ['a restricted entity', { ...goodDraft, sections: [{ title: 'a', querySpec: { entity: 'users' }, charts: [] }] }],
    ['a blocked field', { ...goodDraft, sections: [{ title: 'a', querySpec: { entity: 'warehouses', fields: ['address'] }, charts: [] }] }],
    ['more than 4 charts', { ...goodDraft, sections: [{ title: 'a', querySpec: { entity: 'warehouses' }, charts: Array(5).fill({ type: 'bar' }) }] }],
    ['more than 5 tables', { ...goodDraft, sections: Array(6).fill({ title: 'a', querySpec: { entity: 'warehouses' }, charts: [] }) }],
    ['a bad chart type', { ...goodDraft, sections: [{ title: 'a', querySpec: { entity: 'warehouses' }, charts: [{ type: 'radar' }] }] }],
    ['an unknown key', { ...goodDraft, mutate: true }],
    ['no tables', { ...goodDraft, sections: [] }],
  ])('refuses a design with %s', async (_n, bad) => {
    const { svc, model } = setup();
    await expect(svc.executeTool(owner, 'design_report', bad, ctx())).rejects.toThrow(BadRequestException);
    expect(model.update).not.toHaveBeenCalled();
  });

  it('a money-hidden role cannot design a report on money tables or money columns', async () => {
    const { svc, model } = setup();
    await expect(svc.executeTool(invController, 'design_report', goodDraft, ctx())).rejects.toThrow(ForbiddenException);
    const moneyColumn = { ...goodDraft, sections: [{ title: 'a', querySpec: { entity: 'oms_orders', fields: ['status', 'subtotal'] }, charts: [] }] };
    await expect(svc.executeTool(invController, 'design_report', moneyColumn, ctx())).rejects.toThrow(ForbiddenException);
    expect(model.update).not.toHaveBeenCalled();
  });

  it('through the chat a refused money design comes back to the AI as an error and no draft is saved', async () => {
    const { svc, store } = setup({
      session: { userId: invController.id },
      replies: [`{"tool":"design_report","args":${JSON.stringify(goodDraft)}}`, '{"reply":"Your role cannot report on money."}'],
    });
    const res = await svc.sendMessage(invController, { sessionId: SESSION_ID, message: 'carrier cost report' });
    expect(res.toolsUsed).toEqual([]);
    expect(res.draftReport).toBeNull();
    expect(store.draftReportJson).toBeNull();
  });

  it('the schema in the prompt for a money-hidden role has no money table', () => {
    const { svc } = setup();
    const p = svc.buildSystemPrompt(invController, 'en', null, 0);
    expect(p).not.toMatch(/entity "(carrier_costs|billing_plans|shipping_fee_rates|cod_records|invoices|settlements)"|carrier_costs|billing_plans|shipping_fee_rates/);
    expect(p).toMatch(/READ-ONLY POLICY/);
    expect(p).toMatch(/SYP/);
    expect(p).toMatch(/Settlements/);
    expect(svc.buildSystemPrompt(superAdmin, 'en', null, 0)).toContain('carrier_costs');
  });

  it('confirm: the owner builds the saved design through the report builder, with the chosen format', async () => {
    const { svc, generateMulti } = setup({ session: { draftReportJson: goodDraft } });
    const run = await svc.confirmReport(owner, SESSION_ID, { outputFormat: 'pdf', language: 'ar' });
    expect(run).toEqual({ id: 'run-1' });
    const [user, args] = generateMulti.mock.calls[0];
    expect(user).toBe(owner);
    expect(args.outputFormat).toBe('pdf');
    expect(args.isArabic).toBe(true);
    expect(args.chatSessionId).toBe(SESSION_ID);
    expect(args.spec.sections).toHaveLength(2);
    expect(args.spec.sections[0].charts).toHaveLength(2);
  });

  it('confirm: uses the design format when none is sent; refuses when there is no design', async () => {
    const a = setup({ session: { draftReportJson: goodDraft } });
    await a.svc.confirmReport(owner, SESSION_ID, {});
    expect(a.generateMulti.mock.calls[0][1].outputFormat).toBe('xlsx');
    const b = setup();
    await expect(b.svc.confirmReport(owner, SESSION_ID, {})).rejects.toThrow(BadRequestException);
    expect(b.generateMulti).not.toHaveBeenCalled();
  });

  it('confirm re-checks the role: a stored money design is refused for a money-hidden role', async () => {
    const { svc, generateMulti } = setup({ session: { userId: invController.id, draftReportJson: goodDraft } });
    await expect(svc.confirmReport(invController, SESSION_ID, {})).rejects.toThrow(ForbiddenException);
    expect(generateMulti).not.toHaveBeenCalled();
  });
});

describe('tool loop limits', () => {
  it('stops after a few tool steps instead of looping', async () => {
    const loop = Array(10).fill('{"tool":"list_builtin_reports","args":{}}');
    const { svc, complete } = setup({ replies: loop });
    const res = await svc.sendMessage(owner, { message: 'again' });
    expect(complete.mock.calls.length).toBeLessThanOrEqual(5);
    expect(res.reply).toMatch(/narrow/i);
  });

  it('a plain (non-JSON) model answer is used as the reply', async () => {
    const { svc } = setup({ replies: ['Just text'] });
    expect((await svc.sendMessage(owner, { message: 'hi' })).reply).toBe('Just text');
  });
});

describe('system prompt: money and formatting rules', () => {
  // D-160, D-184: the rule was "USD only"; now COD is in the order's currency.
  it("says COD is in the order's currency and two currencies are never added", () => {
    const { svc } = setup();
    for (const user of [superAdmin, owner]) {
      const p = svc.buildSystemPrompt(user, 'en', null, 0);
      expect(p).toContain("COD is in the order's currency, USD or SYP");
      expect(p).toContain('never add two currencies');
      expect(p).toContain('give one amount per currency');
      expect(p).toContain('fees of a SYP order are on its settlement');
      expect(p).not.toMatch(/USD only|There is no other COD currency/);
    }
  });

  it('tells everyone but a super admin that dollars and profit of SYP orders are not for them', () => {
    const { svc } = setup();
    const rule = 'Only a super admin sees dollar prices, carrier cost and profit of SYP orders';
    expect(svc.buildSystemPrompt({ ...superAdmin, role: UserRole.wh_manager }, 'en', null, 0)).toContain(`${rule}: this user is not one`);
    expect(svc.buildSystemPrompt(superAdmin, 'en', null, 0)).toContain(`${rule}: this user is one`);
  });

  it('asks for simple Markdown and forbids LaTeX, HTML, images and links', () => {
    const { svc } = setup();
    const p = svc.buildSystemPrompt(superAdmin, 'en', null, 0);
    expect(p).toContain('reply in simple Markdown only');
    expect(p).toContain('## or ### headings, **bold**, bullet or numbered lists, and small tables');
    expect(p).toContain('Never use LaTeX or math notation, never HTML, no images and no links');
    expect(p).not.toContain('reply in plain text');
  });

  // Was "you have no tools" (added for Groq native tool errors). The assistant now has read-only tools,
  // so the rule is: tools only through the JSON reply, never native function calling.
  it('tells the model to use tools only through the JSON reply, never native function calling', () => {
    const { svc } = setup();
    const p = svc.buildSystemPrompt(superAdmin, 'en', null, 0);
    expect(p).toContain('Never use native function calling');
    expect(p).not.toMatch(/you have no tools/i);
  });

  it('names the assistant Emdad AI', () => {
    const { svc } = setup();
    const p = svc.buildSystemPrompt(superAdmin, 'en', null, 0);
    expect(p).toContain('You are Emdad AI (إمداد الذكي), the EMDAD 3PL assistant');
  });
});

describe('assistant routes are super admin only', () => {
  const guard = new AssistantRoleGuard();
  const ctx = (role?: UserRole) =>
    ({ switchToHttp: () => ({ getRequest: () => ({ user: role ? { role } : undefined }) }) }) as never;

  it('allows super_admin', () => {
    expect(guard.canActivate(ctx(UserRole.super_admin))).toBe(true);
  });

  it.each([...REPORT_ALLOWED_ROLES].filter((r) => r !== UserRole.super_admin))('refuses %s with 403', (role) => {
    expect(() => guard.canActivate(ctx(role))).toThrow(ForbiddenException);
  });

  it('refuses a missing user and keeps the allowed set to super_admin', () => {
    expect(() => guard.canActivate(ctx(undefined))).toThrow(ForbiddenException);
    expect([...ASSISTANT_ALLOWED_ROLES]).toEqual([UserRole.super_admin]);
  });

  it('does not change the AI Reports roles', () => {
    expect(REPORT_ALLOWED_ROLES.has(UserRole.wh_manager)).toBe(true);
  });
});
