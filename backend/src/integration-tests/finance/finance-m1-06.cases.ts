/**
 * M1-06 (D-132, D-136): fixed read-only roles and hidden money fields, proved at the API on the booted
 * application (the same one the M16 cases use). Every user is created through the admin "New user"
 * form API, which also proves the new chk_user_company_role lets these roles be created.
 *
 *   G  the migration runs twice; the check allows every internal role without a company and refuses
 *      a client role without one.
 *   A  oms_readonly / wms_readonly / inventory_controller: every finance, settlement, COD, billing and
 *      money-export endpoint is refused (403).
 *   B  OMS read-only reads the order list and detail with names, phones and addresses, and no money
 *      field at any depth; WMS areas are refused.
 *   C  WMS read-only reads stock, products and the outbound order without money; OMS is refused.
 *   D  writes are refused for both read-only roles; inventory_controller AI reports have no money.
 *   E  the other roles are unchanged: wh_operator keeps COD and the order total, viewer keeps finance
 *      read, the admin sees everything.
 */
import { strict as assert } from 'node:assert';
import * as fs from 'node:fs';
import * as path from 'node:path';

import { PrismaClient } from '@prisma/client';

type Case = { name: string; run: () => Promise<void> };
type Res = { status: number; data: any; text: string };

/** The M16 helpers this file drives (passed in by `m16Cases`, so both share one booted application). */
export type M106Harness<W> = {
  inWorld: (fn: (w: W) => Promise<void>) => Promise<void>;
  /** A COD order taken to dispatch (out for delivery). */
  dispatched: (w: W) => Promise<{ id: string; orderNumber: string; outboundId: string }>;
  build: (w: W) => Promise<{ id: string }>;
  raw: (method: string, url: string, opts?: { token?: string; companyId?: string; body?: unknown }) => Promise<Res>;
  admin: (method: string, url: string, body?: unknown) => Promise<any>;
  companyOf: (w: W) => string;
  productOf: (w: W) => string;
};

const PASSWORD = 'M106-staff-pass-1';
const MIGRATION = path.join(__dirname, '../../../prisma/migrations/20270207120000_m1_06_fixed_roles/migration.sql');

/** Money-looking field names (the test's own oracle, wider than any single list in the code). */
/** A money word at the start of one camelCase / snake_case word of the key ("reservations" is not "vat"). */
const MONEY_WORD = /^(price|fee|cost|amount|subtotal|revenue|margin|balance|invoice|settle|payout|vat|discount)/i;
const keyWords = (k: string) => k.split(/_|(?<=[a-z0-9])(?=[A-Z])/).filter(Boolean);

function moneyKeys(value: unknown, at = '$', out: string[] = []): string[] {
  if (Array.isArray(value)) value.forEach((v, i) => moneyKeys(v, `${at}[${i}]`, out));
  else if (value && typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    const orderLike = 'orderNumber' in obj || 'lines' in obj;
    for (const [k, v] of Object.entries(obj)) {
      if (keyWords(k).some((w) => MONEY_WORD.test(w)) || /^cod[A-Z]/.test(k) || (k === 'total' && orderLike)) out.push(`${at}.${k}`);
      moneyKeys(v, `${at}.${k}`, out);
    }
  }
  return out;
}

function assertNoMoney(label: string, body: unknown, allowed: ReadonlyArray<string> = []) {
  const found = moneyKeys(body).filter((path) => !allowed.includes(path.split('.').pop() ?? ''));
  assert.deepEqual(found, [], `${label} must carry no money field, found: ${found.slice(0, 8).join(', ')}`);
}

/** The migration statements (no $$ bodies inside a statement are split). */
function statements(sql: string): string[] {
  const out: string[] = [];
  let cur = '';
  let inDollar = false;
  for (const line of sql.split('\n')) {
    if (line.trim().startsWith('--') && !inDollar) continue;
    cur += `${line}\n`;
    const dollars = (line.match(/\$\$/g) ?? []).length;
    if (dollars % 2 === 1) inDollar = !inDollar;
    if (!inDollar && line.trim().endsWith(';')) {
      out.push(cur.trim());
      cur = '';
    }
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

export function m106Cases<W>(prisma: PrismaClient, h: M106Harness<W>): Case[] {
  const tokens = new Map<string, string>();
  async function tokenFor(systemRole: string): Promise<string> {
    const known = tokens.get(systemRole);
    if (known) return known;
    const email = `m106-${systemRole}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}@emdad.example`;
    await h.admin('POST', '/users', { kind: 'system', email, fullName: `M1-06 ${systemRole}`, password: PASSWORD, systemRole });
    const login = await h.raw('POST', '/auth/login', { body: { email, password: PASSWORD } });
    assert.equal(login.status < 300, true, `${systemRole} signs in: ${login.status} ${login.text.slice(0, 200)}`);
    const t = login.data.access_token as string;
    tokens.set(systemRole, t);
    emails.set(t, email);
    return t;
  }
  const emails = new Map<string, string>();
  /** wh_operator reads only the clients it is granted (existing rule); grant the case's client. */
  async function grantClient(token: string, w: W) {
    const user = await prisma.user.findFirstOrThrow({ where: { email: emails.get(token) }, select: { id: true } });
    await prisma.userCompanyAccess.upsert({
      where: { userId_companyId: { userId: user.id, companyId: h.companyOf(w) } },
      create: { userId: user.id, companyId: h.companyOf(w) },
      update: {},
    });
  }
  const as = (token: string, w: W, method: string, url: string, body?: unknown) =>
    h.raw(method, url, { token, companyId: h.companyOf(w), body });

  return [
    {
      name: 'M1-06 G the migration runs twice; every internal role can exist without a company, a client role cannot',
      run: async () => {
        const sql = fs.readFileSync(MIGRATION, 'utf8');
        for (let i = 0; i < 2; i += 1) for (const st of statements(sql)) await prisma.$executeRawUnsafe(st);
        const roles = await prisma.$queryRaw<{ r: string }[]>`SELECT unnest(enum_range(NULL::user_role))::text AS r`;
        assert.ok(roles.some((x) => x.r === 'oms_readonly') && roles.some((x) => x.r === 'wms_readonly'), 'both roles exist');
        for (const role of ['viewer', 'inventory_controller', 'oms_readonly', 'wms_readonly']) {
          const email = `m106-g-${role}-${Date.now()}@emdad.example`;
          await prisma.$executeRawUnsafe(
            `INSERT INTO users (id, email, full_name, password_hash, role, status) VALUES (gen_random_uuid(), $1, 'G', 'x', $2::user_role, 'active')`,
            email,
            role,
          );
          await prisma.$executeRawUnsafe(`DELETE FROM users WHERE email = $1`, email);
        }
        await assert.rejects(
          prisma.$executeRawUnsafe(
            `INSERT INTO users (id, email, full_name, password_hash, role, status) VALUES (gen_random_uuid(), 'm106-g-client@emdad.example', 'G', 'x', 'client_staff', 'active')`,
          ),
          /chk_user_company_role/,
          'a client role without a company is still refused',
        );
        for (const role of ['oms_readonly', 'wms_readonly', 'viewer', 'inventory_controller']) {
          const [, fn, ffn] = await prisma.$transaction([
            prisma.$queryRaw`SELECT set_config('app.user_role', ${role}, true)`,
            prisma.$queryRaw<{ ok: boolean }[]>`SELECT fn_is_internal_role() AS ok`,
            prisma.$queryRaw<{ ok: boolean }[]>`SELECT fn_finance_is_internal_role() AS ok`,
          ]);
          assert.equal(fn[0].ok, true, `row-level security treats ${role} as internal`);
          assert.equal(ffn[0].ok, true, `finance row-level security treats ${role} as internal (D-030 list)`);
        }
      },
    },
    {
      name: 'M1-06 A the three money-hidden roles are refused every finance, settlement, COD, billing and money-export endpoint',
      run: () =>
        h.inWorld(async (w) => {
          const o = await h.dispatched(w);
          const s = await h.build(w);
          const urls = [
            '/finance/overview',
            '/finance/settlements',
            `/finance/settlements/${s.id}`,
            '/finance/carrier-costs',
            '/cod/records',
            `/cod/records/export`,
            '/billing/plans',
            '/billing/invoices',
            '/oms/orders/export/columns',
            '/products/export',
            '/oms/returns/export',
            '/outbound-orders/export/columns',
          ];
          for (const role of ['oms_readonly', 'wms_readonly', 'inventory']) {
            const t = await tokenFor(role);
            for (const url of urls) {
              const res = await as(t, w, 'GET', url);
              assert.equal(res.status, 403, `${role} GET ${url} must be refused, got ${res.status} ${res.text.slice(0, 160)}`);
            }
          }
          // The stock exports carry no money and stay open to inventory_controller.
          const inv = await tokenFor('inventory');
          const ledger = await as(inv, w, 'GET', '/inventory/ledger/export');
          assert.notEqual(ledger.status, 403, 'the ledger export has no money and is not refused');
          assert.ok(o.id);
        }),
    },
    {
      // P-011 (client 2026-12-20): the follow-up caller needs the COD amount; nothing else about money.
      name: 'M1-06 B OMS read-only reads orders with names, phones, addresses and the COD amount, no other money field; WMS is refused',
      run: () =>
        h.inWorld(async (w) => {
          const o = await h.dispatched(w);
          const t = await tokenFor('oms_readonly');
          const list = await as(t, w, 'GET', '/oms/orders?limit=50');
          assert.equal(list.status, 200, list.text.slice(0, 200));
          const row = (list.data.items as any[]).find((x) => x.id === o.id);
          assert.ok(row, 'the order is listed');
          assert.equal(typeof list.data.total, 'number', 'the page total stays');
          assertNoMoney('OMS read-only order list', list.data, ['codAmount']);
          assert.ok(row.codAmount !== undefined && row.codAmount !== null, 'the COD amount is listed (P-011)');
          const detail = await as(t, w, 'GET', `/oms/orders/${o.id}`);
          assert.equal(detail.status, 200, detail.text.slice(0, 200));
          assert.equal(detail.data.recipientPhone, '+963944123456', 'phones are shown (D-132)');
          assert.equal(detail.data.recipientName, 'Scenario Recipient');
          assert.ok(detail.data.city, 'addresses are shown');
          assertNoMoney('OMS read-only order detail', detail.data, ['codAmount']);
          assert.ok(detail.data.codAmount !== undefined && detail.data.codAmount !== null, 'the COD amount is on the order (P-011)');
          for (const url of ['/oms/dashboard', '/oms/returns?limit=5', '/oms/orders/nav-counts']) {
            const res = await as(t, w, 'GET', url);
            assert.equal(res.status, 200, `${url}: ${res.status} ${res.text.slice(0, 160)}`);
            // P-011: the dashboard's recent orders show the same COD amount as the list; no total or fee.
            assertNoMoney(`OMS read-only ${url}`, res.data, url === '/oms/dashboard' ? ['codAmount'] : []);
          }
          for (const url of ['/inventory/stock', '/products', '/inbound-orders', `/outbound-orders/${o.outboundId}`, '/users', '/reports/schema']) {
            assert.equal((await as(t, w, 'GET', url)).status, 403, `OMS read-only GET ${url} is refused`);
          }
          // The same order as the admin still carries its money (the filter is per role).
          const adminView = await h.admin('GET', `/oms/orders/${o.id}`);
          assert.ok(adminView.codAmount !== undefined && adminView.total !== undefined, 'the admin still sees the money');
        }),
    },
    {
      name: 'M1-06 C WMS read-only reads stock, products and the outbound order without money; OMS is refused',
      run: () =>
        h.inWorld(async (w) => {
          const o = await h.dispatched(w);
          const t = await tokenFor('wms_readonly');
          for (const url of ['/inventory/stock', '/products?limit=20', `/products/${h.productOf(w)}`, `/outbound-orders/${o.outboundId}`, '/inbound-orders']) {
            const res = await as(t, w, 'GET', url);
            assert.equal(res.status, 200, `WMS read-only GET ${url}: ${res.status} ${res.text.slice(0, 160)}`);
            assertNoMoney(`WMS read-only ${url}`, res.data);
          }
          for (const url of ['/oms/orders', `/oms/orders/${o.id}`, '/oms/dashboard', '/cod/records']) {
            assert.equal((await as(t, w, 'GET', url)).status, 403, `WMS read-only GET ${url} is refused`);
          }
        }),
    },
    {
      name: 'M1-06 D writes are refused for both read-only roles; inventory_controller AI reports carry no money',
      run: () =>
        h.inWorld(async (w) => {
          const o = await h.dispatched(w);
          const omsRo = await tokenFor('oms_readonly');
          const wmsRo = await tokenFor('wms_readonly');
          const writes: Array<[string, string, string, unknown]> = [
            ['oms_readonly', 'POST', `/oms/orders/${o.id}/movement-entries`, { labelKey: 'contacted_no_answer' }],
            ['oms_readonly', 'POST', `/oms/orders/${o.id}/delivered`, {}],
            ['wms_readonly', 'PATCH', `/products/${h.productOf(w)}`, { name: 'renamed' }],
            ['wms_readonly', 'POST', '/inbound-orders', {}],
          ];
          for (const [role, method, url, body] of writes) {
            const res = await as(role === 'oms_readonly' ? omsRo : wmsRo, w, method, url, body);
            assert.equal(res.status, 403, `${role} ${method} ${url} must be refused, got ${res.status}`);
          }
          const after = await h.admin('GET', `/oms/orders/${o.id}`);
          assert.equal(after.status, 'out_for_delivery', 'the refused writes changed nothing');

          const inv = await tokenFor('inventory');
          const schema = await as(inv, w, 'GET', '/reports/schema');
          assert.equal(schema.status, 200, schema.text.slice(0, 160));
          const entities = (schema.data as any[]).map((e) => e.entity);
          for (const e of ['cod_records', 'invoices', 'settlements']) assert.ok(!entities.includes(e), `no ${e} entity`);
          assertNoMoney('inventory_controller report schema', (schema.data as any[]).map((e) => e.fields.map((f: any) => ({ [f.key]: 1 }))));
          const product = await as(inv, w, 'GET', `/products/${h.productOf(w)}`);
          assert.equal(product.status, 200);
          assertNoMoney('inventory_controller product', product.data);
        }),
    },
    {
      name: 'M1-06 E the other roles are unchanged: wh_operator keeps COD and totals, viewer keeps finance read',
      run: () =>
        h.inWorld(async (w) => {
          const o = await h.dispatched(w);
          const s = await h.build(w);
          const operator = await tokenFor('worker');
          await grantClient(operator, w);
          const asOperator = await as(operator, w, 'GET', `/oms/orders/${o.id}`);
          assert.equal(asOperator.status, 200, asOperator.text.slice(0, 200));
          assert.ok(asOperator.data.codAmount !== undefined && asOperator.data.total !== undefined, 'wh_operator keeps COD and the order total');
          assert.equal((await as(operator, w, 'GET', '/cod/records')).status, 200, 'wh_operator keeps COD read');
          const viewer = await tokenFor('viewer');
          assert.equal((await as(viewer, w, 'GET', `/finance/settlements/${s.id}`)).status, 200, 'viewer keeps finance read');
          assert.equal((await as(viewer, w, 'POST', `/oms/orders/${o.id}/delivered`, {})).status, 403, 'viewer stays read only');
        }),
    },
  ];
}
