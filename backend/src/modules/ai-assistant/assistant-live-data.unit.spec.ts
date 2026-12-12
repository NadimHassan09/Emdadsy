/**
 * Owner 2026-12-11: the assistant answers questions with live data ("the last 10 OMS orders"), read only,
 * with sensible details when the user gives few, short token-saving instructions, recipient contact allowed,
 * emails and passwords never.
 */
import { ConfigService } from '@nestjs/config';
import { UserRole } from '@prisma/client';

import { AuthPrincipal } from '../../common/auth/current-user.types';
import { PrismaService } from '../../common/prisma/prisma.service';
import { AiProviderRegistryService } from '../ai-providers/ai-provider-registry.service';
import { AiReportsService } from '../ai-reports/ai-reports.service';
import { ReportingQueryService } from '../ai-reports/reporting-query/reporting-query.service';
import { AiAssistantService } from './ai-assistant.service';
import { AssistantKbService } from './assistant-kb.service';
import { ASSISTANT_TOOL_NAMES, toolsForRole } from './assistant-tools';

const SESSION_ID = '44444444-4444-4444-8444-444444444444';
const superAdmin: AuthPrincipal = {
  id: '00000000-0000-4000-8000-0000000000ab',
  role: UserRole.super_admin,
  companyId: null,
  tenantScope: 'all',
  authorizedCompanyIds: [],
};

const liveResult = (n = 2) => ({
  entity: 'oms_orders',
  entityLabel: 'OMS Orders',
  total: 4645,
  returned: n,
  truncated: false,
  grouped: false,
  columns: [
    { key: 'orderNumber', label: 'Order Number' },
    { key: 'status', label: 'Status' },
    { key: 'recipientPhone', label: 'Recipient Phone' },
  ],
  rows: Array.from({ length: n }, (_, i) => ({ orderNumber: `OMS-2026-0${1000 + i}`, status: 'delivered', recipientPhone: `09${String(10000000 + i)}` })),
});

function setup(replies: string[], live: unknown = liveResult()) {
  const store: Record<string, unknown> = { id: SESSION_ID, userId: superAdmin.id, companyId: null, title: null, messagesJson: [], draftReportJson: null };
  const model = {
    findUnique: jest.fn().mockImplementation(() => Promise.resolve({ ...store })),
    create: jest.fn().mockImplementation(({ data }) => Promise.resolve(Object.assign(store, data))),
    update: jest.fn().mockImplementation(({ data }) => Promise.resolve({ ...Object.assign(store, data) })),
  };
  const prisma = { aiAssistantChatSession: model } as unknown as PrismaService;
  const queue = [...replies];
  const complete = jest.fn().mockImplementation(() =>
    Promise.resolve({ content: queue.shift() ?? '{"reply":"done"}', providerName: 'T', providerType: 'custom', model: 'm', providerId: 'p' }),
  );
  const executeLive = jest.fn().mockResolvedValue(live);
  const svc = new AiAssistantService(
    prisma,
    { completeWithFallback: complete } as unknown as AiProviderRegistryService,
    new AssistantKbService({ get: () => undefined } as unknown as ConfigService),
    {} as AiReportsService,
    { executeLive } as unknown as ReportingQueryService,
  );
  return { svc, complete, executeLive, model };
}

describe('assistant live data tools', () => {
  it('has read-only data tools, none named like a write', () => {
    for (const t of ['get_data', 'describe_data', 'find_order']) {
      expect(ASSISTANT_TOOL_NAMES).toContain(t);
      expect(toolsForRole('super_admin').map((x) => x.name)).toContain(t);
      expect(t).not.toMatch(/create|update|delete|write|edit|insert|remove|set_|send|cancel|ship|approve|confirm/);
    }
  });

  it('"latest 10 OMS orders": calls the live reader with contact allowed and answers from the data', async () => {
    const { svc, complete, executeLive } = setup([
      '{"tool":"get_data","args":{"entity":"oms_orders","limit":10}}',
      '{"reply":"Latest: OMS-2026-01000, phone 0910000000. Mail x@y.com"}',
    ]);
    const res = await svc.sendMessage(superAdmin, { message: 'latest 10 oms orders' });

    expect(executeLive).toHaveBeenCalledWith(superAdmin, { entity: 'oms_orders', limit: 10 }, { allowContact: true });
    // compact tool result: column keys once, rows as arrays (fewer tokens)
    const toolMsg = complete.mock.calls[1][0].messages.at(-1).content as string;
    expect(toolMsg).toContain('"columns":["orderNumber","status","recipientPhone"]');
    expect(toolMsg).toContain('["OMS-2026-01000","delivered","0910000000"]');
    expect(toolMsg).toContain('"total":4645');
    // the phone came from the data the user may see, so it stays; an email never does
    expect(res.reply).toContain('0910000000');
    expect(res.reply).not.toContain('x@y.com');
    expect(res.toolsUsed).toEqual(['get_data']);
  });

  it.each([
    'I’m checking the available fields for COD records to find the client information.',
    'Let me fetch that for you.',
    'أحضّر عدد الطلبات التي تم تسليمها...',
    'جاري التحقق من البيانات',
    // seen locally: claims it cannot read live data, or writes a template with no data
    'I’m sorry, but I don’t have the ability to retrieve live data right now, so I can’t provide the COD totals.',
    'لا يمكنني جلب البيانات الحية مباشرة',
    '| Client | Total |\n| {{#each result}} {{companyName}} | {{totalCOD}} {{/each}} |',
  ])('a reply that only promises to fetch ("%s") is sent back once to call the tool now', async (promise) => {
    const { svc, complete } = setup([
      JSON.stringify({ reply: promise }),
      '{"tool":"get_data","args":{"entity":"cod_records"}}',
      '{"reply":"Total COD: 120 USD"}',
    ]);
    const res = await svc.sendMessage(superAdmin, { message: 'cod this month' });
    expect(res.reply).toBe('Total COD: 120 USD');
    expect(res.toolsUsed).toEqual(['get_data']);
    expect(JSON.stringify(complete.mock.calls[1][0].messages)).toMatch(/call the tool now/i);
  });

  const FAKE_TABLE = '| Client | Total COD (USD) |\n|---|---|\n| Alpha Trading | $12,450 |\n| Beta Supplies | $8,730 |';

  it('a data-looking answer with no data fetched (made-up numbers) is sent back to fetch real data', async () => {
    const { svc, complete } = setup([
      JSON.stringify({ reply: FAKE_TABLE }),
      '{"tool":"get_data","args":{"entity":"cod_records","groupBy":["companyName"],"aggregations":[{"fn":"sum","field":"accountAmount","as":"total"}]}}',
      '{"reply":"| Client | Total |\n|---|---|\n| Acme | 140 |"}',
    ]);
    const res = await svc.sendMessage(superAdmin, { message: 'cod per client' });
    expect(res.toolsUsed).toEqual(['get_data']);
    expect(res.reply).toContain('Acme');
    expect(JSON.stringify(complete.mock.calls[1][0].messages)).toMatch(/not fetched the data/i);
  });

  it('if it still answers with made-up data, the user gets an honest "could not fetch" instead', async () => {
    const { svc } = setup([JSON.stringify({ reply: FAKE_TABLE }), JSON.stringify({ reply: FAKE_TABLE })]);
    const en = await svc.sendMessage(superAdmin, { message: 'cod per client' });
    expect(en.reply).not.toContain('Alpha Trading');
    expect(en.reply).toMatch(/could not fetch/i);
    const ar = setup([JSON.stringify({ reply: FAKE_TABLE }), JSON.stringify({ reply: FAKE_TABLE })]);
    const r2 = await ar.svc.sendMessage(superAdmin, { message: 'كم التحصيل', language: 'ar' });
    expect(r2.reply).toMatch(/لم أتمكن/);
  });

  it('reformatting data fetched earlier in the chat is fine (no nudge)', async () => {
    const { svc, complete, model } = setup(['{"reply":"| Order | COD |\n|---|---|\n| OMS-2026-01000 | 10 USD |"}']);
    model.findUnique.mockResolvedValueOnce({
      id: SESSION_ID,
      userId: superAdmin.id,
      title: 't',
      draftReportJson: null,
      messagesJson: [
        { role: 'user', content: 'latest order', createdAt: '' },
        { role: 'assistant', content: 'OMS-2026-01000, COD 10 USD', createdAt: '', tools: ['get_data'] },
      ],
    });
    const res = await svc.sendMessage(superAdmin, { sessionId: SESSION_ID, message: 'as a table' });
    expect(complete).toHaveBeenCalledTimes(1);
    expect(res.reply).toContain('OMS-2026-01000');
  });

  it('the nudge happens once: a second promise is returned as is (no loop)', async () => {
    const { svc, complete } = setup(['{"reply":"Let me check."}', '{"reply":"Let me check again."}']);
    const res = await svc.sendMessage(superAdmin, { message: 'x' });
    expect(complete).toHaveBeenCalledTimes(2);
    expect(res.reply).toBe('Let me check again.');
  });

  it('a normal answer is not nudged', async () => {
    const { svc, complete } = setup(['{"reply":"Hello! How can I help?"}']);
    await svc.sendMessage(superAdmin, { message: 'hi' });
    expect(complete).toHaveBeenCalledTimes(1);
  });

  it('a phone the data did not return is still removed from the reply', async () => {
    const { svc } = setup(['{"tool":"get_data","args":{"entity":"oms_orders"}}', '{"reply":"Call 0933123456"}']);
    const res = await svc.sendMessage(superAdmin, { message: 'orders' });
    expect(res.reply).toBe('Call [phone removed]');
  });

  it('a phone shown in an earlier answer of the same chat can be repeated', async () => {
    const { svc, model } = setup(['{"reply":"It was 0910000000."}']);
    model.findUnique.mockResolvedValueOnce({
      id: SESSION_ID,
      userId: superAdmin.id,
      title: 't',
      draftReportJson: null,
      messagesJson: [
        { role: 'user', content: 'latest order', createdAt: '' },
        { role: 'assistant', content: 'OMS-2026-01000, phone 0910000000', createdAt: '', tools: ['get_data'] },
      ],
    });
    const res = await svc.sendMessage(superAdmin, { sessionId: SESSION_ID, message: 'what was the phone again' });
    expect(res.reply).toBe('It was 0910000000.');
  });

  it('a big result is trimmed by rows so the AI still gets valid JSON', async () => {
    const big = liveResult(50);
    big.rows = big.rows.map((r) => ({ ...r, orderNumber: `${r.orderNumber}-${'x'.repeat(200)}` }));
    const { svc, complete } = setup(['{"tool":"get_data","args":{"entity":"oms_orders","limit":50}}', '{"reply":"ok"}'], big);
    await svc.sendMessage(superAdmin, { message: 'orders' });
    const toolMsg = complete.mock.calls[1][0].messages.at(-1).content as string;
    const json = toolMsg.split('\n')[1];
    const parsed = JSON.parse(json);
    expect(parsed.rows.length).toBeLessThan(50);
    expect(parsed.rowsShown).toBe(parsed.rows.length);
  });

  it('find_order searches order numbers and tracking numbers across order types', async () => {
    const { svc, executeLive } = setup([]);
    const out = (await svc.executeTool(superAdmin, 'find_order', { reference: 'OMS-2026-00006' }, { sessionId: SESSION_ID, recentErrors: [], language: 'en' })) as {
      result: { matches: unknown[] };
    };
    const calls = executeLive.mock.calls.map((c) => c[1]);
    expect(calls).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ entity: 'oms_orders', filters: [{ field: 'orderNumber', op: 'contains', value: 'OMS-2026-00006' }] }),
        expect.objectContaining({ entity: 'oms_orders', filters: [{ field: 'trackingNumber', op: 'eq', value: 'OMS-2026-00006' }] }),
        expect.objectContaining({ entity: 'outbound_orders' }),
        expect.objectContaining({ entity: 'inbound_orders' }),
      ]),
    );
    for (const c of executeLive.mock.calls) expect(c[2]).toEqual({ allowContact: true });
    expect(out.result.matches.length).toBeGreaterThan(0);
  });

  it('describe_data lists fields (chat-only ones marked) and real status values, never emails', async () => {
    const { svc } = setup([]);
    const out = (await svc.executeTool(superAdmin, 'describe_data', { entity: 'oms_orders' }, { sessionId: SESSION_ID, recentErrors: [], language: 'en' })) as {
      result: { fields: Array<{ key: string; chatOnly?: boolean; values?: string[] }> };
    };
    const keys = out.result.fields.map((x) => x.key);
    expect(keys).toEqual(expect.arrayContaining(['orderNumber', 'status', 'recipientPhone', 'trackingNumber']));
    expect(out.result.fields.find((x) => x.key === 'recipientPhone')?.chatOnly).toBe(true);
    expect(out.result.fields.find((x) => x.key === 'status')?.values).toContain('delivered');
    expect((out.result as unknown as { next: string }).next).toMatch(/call get_data/i);
    expect(JSON.stringify(out.result)).not.toMatch(/email|password/i);
  });

  it('a refused query goes back to the AI as an error, and nothing crashes', async () => {
    const { svc, complete, executeLive } = setup(['{"tool":"get_data","args":{"entity":"users"}}', '{"reply":"Not available."}']);
    executeLive.mockRejectedValueOnce(new Error('Entity "users" is not in the permitted reporting allowlist.'));
    const res = await svc.sendMessage(superAdmin, { message: 'users' });
    expect(complete.mock.calls[1][0].messages.at(-1).content).toContain('not in the permitted');
    expect(res.reply).toBe('Not available.');
  });
});

describe('assistant prompt: short, tools by JSON, glossary', () => {
  const { svc } = setup([]);
  const p = svc.buildSystemPrompt(superAdmin, 'ar', null, 0);

  it('never tells the model it has no tools; explains the JSON tool format', () => {
    expect(p).not.toMatch(/you have no tools/i);
    expect(p).toContain('{"tool":"<name>","args":{...}}');
    expect(p).toContain('get_data');
    expect(p).toMatch(/never use native function calling/i);
  });

  it('tells it to fetch data instead of offering a report, and to pick sensible details itself', () => {
    expect(p).toMatch(/answer with live data/i);
    expect(p).toMatch(/do not ask which details/i);
    // seen locally: "I'm preparing the count..." with no tool call
    expect(p).toMatch(/never reply that you will fetch/i);
  });

  it('has the Arabic glossary: delivered OMS orders are not warehouse inbound', () => {
    expect(p).toContain('اتسلمت');
    expect(p).toMatch(/oms_orders.*delivered/);
    expect(p).toContain('inbound_orders');
  });

  it('does not paste every table column into every message (saves tokens)', () => {
    expect(p).not.toContain('numeric-agg');
    expect(p).not.toContain('quantityReserved');
    expect(p.length).toBeLessThan(7000);
  });

  it('English questions get English answers even when the data is Arabic (seen locally)', () => {
    expect(svc.buildSystemPrompt(superAdmin, 'en', null, 0)).toContain("the language of the user's latest message (English or Arabic), even when the data is in Arabic");
  });

  it('chat answers use a conversational temperature', async () => {
    const s = setup(['{"reply":"hi"}']);
    await s.svc.sendMessage(superAdmin, { message: 'hello' });
    expect(s.complete.mock.calls[0][0].temperature).toBe(0.4);
  });
});

// Owner 2026-12-12: the assistant said it could not see the shipment movement. find_order now returns it
// for one OMS order, from the same service the order page uses (which also checks the user may open it).
describe('assistant shipment movement', () => {
  const movementResult = {
    providerName: 'Manual',
    awb: null,
    isDelivered: false,
    events: [
      { timestamp: '2026-12-12T00:51:00.000Z', title: 'staff_entry', labelEn: 'Left the main warehouse for the departure centre', labelAr: 'خرجت من المستودع الرئيسي إلى مركز الانطلاق', sourceKind: 'auto', notes: 'secret staff comment', entryId: 'e1' },
      { timestamp: '2026-12-12T02:55:00.000Z', title: 'staff_entry', labelEn: 'Contacted the customer and agreed the delivery time', labelAr: 'تم التواصل مع العميل والاتفاق على موعد التسليم', sourceKind: 'staff', notes: 'call at 5' },
      { timestamp: '2026-12-12T01:51:00.000Z', title: 'Arrived', labelEn: 'Arrived at the delivery city', sourceKind: 'carrier', location: 'Hama' },
    ],
  };

  function withMovement(getShippingMovement: jest.Mock, live: unknown = liveResult(1)) {
    const s = setup([], live);
    const prisma = { aiAssistantChatSession: {}, omsOrder: { findFirst: jest.fn().mockResolvedValue({ id: 'order-1' }) } } as unknown as PrismaService;
    const svc = new AiAssistantService(
      prisma,
      {} as AiProviderRegistryService,
      new AssistantKbService({ get: () => undefined } as unknown as ConfigService),
      {} as AiReportsService,
      { executeLive: s.executeLive } as unknown as ReportingQueryService,
      { getShippingMovement } as never,
    );
    return { svc, prisma };
  }
  const ctx = { sessionId: SESSION_ID, recentErrors: [], language: 'en' as const };

  it('find_order returns the movement of one OMS order: labels, times, source and place, newest first', async () => {
    const getShippingMovement = jest.fn().mockResolvedValue(movementResult);
    const { svc } = withMovement(getShippingMovement);
    const out = (await svc.executeTool(superAdmin, 'find_order', { reference: 'OMS-2026-01000' }, ctx)) as {
      result: { shipmentMovement: { entries: Array<Record<string, unknown>>; orderNumber: string }; matches: unknown[] };
    };
    expect(getShippingMovement).toHaveBeenCalledWith('order-1', superAdmin);
    const m = out.result.shipmentMovement;
    expect(m.orderNumber).toBe('OMS-2026-01000');
    expect(m.entries.map((e) => e.label)).toEqual([
      'Contacted the customer and agreed the delivery time',
      'Arrived at the delivery city',
      'Left the main warehouse for the departure centre',
    ]);
    expect(m.entries[0]).toMatchObject({ source: 'staff', labelAr: 'تم التواصل مع العميل والاتفاق على موعد التسليم' });
    expect(m.entries[1]).toMatchObject({ source: 'carrier', location: 'Hama' });
    expect(m.entries[2]).toMatchObject({ source: 'auto' });
    // Staff comments and internal ids are not passed on.
    expect(JSON.stringify(m)).not.toMatch(/secret staff comment|call at 5|entryId|e1"/);
    // The movement comes first, so the result size limit never cuts it.
    expect(Object.keys(out.result)[0]).toBe('shipmentMovement');
  });

  it('an order the user may not open (the service refuses) gets no movement and find_order still answers', async () => {
    const getShippingMovement = jest.fn().mockRejectedValue(new Error('Access to company resource denied.'));
    const { svc } = withMovement(getShippingMovement);
    const out = (await svc.executeTool(superAdmin, 'find_order', { reference: 'OMS-2026-01000' }, ctx)) as {
      result: Record<string, unknown>;
    };
    expect(out.result.shipmentMovement).toBeUndefined();
    expect((out.result.matches as unknown[]).length).toBeGreaterThan(0);
  });

  it('several OMS matches: no movement is guessed for one of them', async () => {
    const getShippingMovement = jest.fn().mockResolvedValue(movementResult);
    const { svc } = withMovement(getShippingMovement, liveResult(2));
    const out = (await svc.executeTool(superAdmin, 'find_order', { reference: 'OMS-2026-010' }, ctx)) as {
      result: Record<string, unknown>;
    };
    expect(getShippingMovement).not.toHaveBeenCalled();
    expect(out.result.shipmentMovement).toBeUndefined();
  });

  it('the tool description and the instructions tell the model the movement is available', () => {
    const tool = toolsForRole('viewer').find((t) => t.name === 'find_order')!;
    expect(tool.description).toMatch(/shipment movement/i);
  });
});
