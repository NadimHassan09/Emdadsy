/**
 * D-160, the shared start: what the DATABASE itself guarantees about the two currencies, whatever the program does.
 * Every case runs inside a transaction that is undone, so nothing is left behind (a settlement can never be deleted).
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { cpSync, mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import { Prisma, PrismaClient } from '@prisma/client';

import { activeNewSypPerUsd, canSeeDollars, currentOrderCurrency } from '../../common/money/money-settings';
import { FINANCE_TEST_COMPANY_ID, seedAdminId } from '../finance/finance-fixtures';
import { setOrderCurrency, type LiraCase } from './lira-harness';

type Db = Prisma.TransactionClient;
type Row = Record<string, string | number | null>;

const MIGRATION = '20270301120000_new_syrian_lira';

class Undo extends Error {}

/** Runs `fn` in one transaction and undoes everything it did. */
async function undone(prisma: PrismaClient, fn: (db: Db) => Promise<void>): Promise<void> {
  try {
    await prisma.$transaction(
      async (db) => {
        await fn(db);
        throw new Undo();
      },
      { maxWait: 20_000, timeout: 60_000 },
    );
  } catch (err) {
    if (!(err instanceof Undo)) throw err;
  }
}

/** `fn` must be refused by the database, for this reason. The transaction goes on after it. */
async function refused(db: Db, why: RegExp, fn: () => Promise<unknown>): Promise<void> {
  await db.$executeRawUnsafe('SAVEPOINT before_refusal');
  let message: string | null = null;
  try {
    await fn();
  } catch (err) {
    message = String((err as Error).message);
  }
  await db.$executeRawUnsafe('ROLLBACK TO SAVEPOINT before_refusal');
  assert.ok(message !== null, `was accepted, expected a refusal: ${why}`);
  assert.match(message, why);
}

const literal = (v: string | number | null): string =>
  v === null ? 'NULL' : typeof v === 'number' ? String(v) : `'${v.replace(/'/g, "''")}'`;

type Column = { name: string; type: string; udt: string };
const requiredColumns = new Map<string, Column[]>();

/**
 * One row written straight in SQL, the way ANY program version would: only the given columns, plus a neutral value
 * for each required column without a default. New columns are therefore left to the database.
 */
async function insert(db: Db, table: string, values: Row): Promise<string> {
  let required = requiredColumns.get(table);
  if (!required) {
    required = await db.$queryRawUnsafe<Column[]>(
      `SELECT column_name::text AS name, data_type::text AS type, udt_name::text AS udt FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = '${table}' AND is_nullable = 'NO' AND column_default IS NULL`,
    );
    requiredColumns.set(table, required);
  }
  const row: Row = { ...values };
  for (const c of required) {
    if (c.name in row) continue;
    if (c.name === 'id') row.id = randomUUID();
    else if (c.type === 'uuid') throw new Error(`${table}.${c.name} needs a value`);
    else if (c.type.startsWith('timestamp') || c.type === 'date') row[c.name] = new Date().toISOString();
    else if (['numeric', 'integer', 'bigint', 'smallint', 'double precision'].includes(c.type)) row[c.name] = 1;
    else if (c.type === 'boolean') row[c.name] = 'false';
    else if (c.type === 'jsonb') row[c.name] = '{}';
    else if (c.type === 'USER-DEFINED') {
      const [first] = await db.$queryRawUnsafe<{ label: string }[]>(
        `SELECT enumlabel::text AS label FROM pg_enum e JOIN pg_type t ON t.oid = e.enumtypid
         WHERE t.typname = '${c.udt}' ORDER BY enumsortorder LIMIT 1`,
      );
      row[c.name] = first.label;
    } else row[c.name] = `t-${randomUUID().slice(0, 8)}`;
  }
  const columns = Object.keys(row);
  const [saved] = await db.$queryRawUnsafe<{ id: string }[]>(
    `INSERT INTO ${table} (${columns.join(', ')}) VALUES (${columns.map((c) => literal(row[c])).join(', ')}) RETURNING id::text AS id`,
  );
  return saved.id;
}

async function update(db: Db, table: string, id: string, set: string): Promise<void> {
  await db.$executeRawUnsafe(`UPDATE ${table} SET ${set} WHERE id::text = '${id}'`);
}

async function read(db: Db, table: string, id: string, columns: string): Promise<Record<string, string | null>> {
  const list = columns.split(',').map((c) => `${c.trim()}::text AS ${c.trim()}`).join(', ');
  const [row] = await db.$queryRawUnsafe<Record<string, string | null>[]>(`SELECT ${list} FROM ${table} WHERE id::text = '${id}'`);
  return row;
}

/** Short ways to make the rows the cases talk about. */
function rows(db: Db, companyId: string, userId: string) {
  const own = { company_id: companyId, created_by: userId };
  let n = 0;
  return {
    order: (v: Row = {}) => insert(db, 'oms_orders', { ...own, ...v }),
    warehouseOrder: (v: Row) => insert(db, 'outbound_orders', { ...own, ...v }),
    cod: (orderId: string, v: Row) => insert(db, 'cod_records', { ...own, oms_order_id: orderId, ...v }),
    settlement: (v: Row = {}) => insert(db, 'settlements', { ...own, number: `T160-${randomUUID().slice(0, 8)}-${(n += 1)}`, ...v }),
    line: (settlementId: string, v: Row = {}) =>
      insert(db, 'settlement_lines', { ...own, settlement_id: settlementId, line_type: 'custom', description: 'd', reason: 'reason', ...v }),
    /** The UPDATE that pays one currency. */
    paid: (c: 'syp' | 'usd', reference = `R-${c}`) =>
      `${c}_payment_reference = '${reference}', ${c}_paid_at = now(), ${c}_paid_by = '${userId}'`,
    /** The UPDATE that closes the settlement, as the program does it today. */
    settled: `status = 'settled', payment_reference = 'R', settled_at = now(), settled_by = '${userId}'`,
    cancelled: `status = 'cancelled', cancel_reason = 'test reason', cancelled_at = now(), cancelled_by = '${userId}'`,
  };
}
type Rows = ReturnType<typeof rows>;

function dbCase(name: string, fn: (db: Db, make: Rows) => Promise<void>): LiraCase {
  return {
    name: `D-160 ${name}`,
    run: async ({ prisma }) => {
      const userId = await seedAdminId(prisma);
      await undone(prisma, (db) => fn(db, rows(db, FINANCE_TEST_COMPANY_ID, userId)));
    },
  };
}

const settleCod = (db: Db, codId: string, settlementId: string) =>
  update(db, 'cod_records', codId, `status = 'settled', settlement_id = '${settlementId}', settled_at = now()`);

/** A draft with one lira order (COD 3,000, paid out 2,480 at 140) and one dollar order (45.50). */
async function mixedDraft(db: Db, make: Rows) {
  const liraOrder = await make.order({ currency: 'SYP_NEW', cod_amount: 3000 });
  const dollarOrder = await make.order({ currency: 'USD', cod_amount: '45.50' });
  const liraCod = await make.cod(liraOrder, { currency: 'SYP_NEW', original_amount: 3000 });
  const dollarCod = await make.cod(dollarOrder, { currency: 'USD', original_amount: '45.50' });
  const id = await make.settlement();
  const source = { line_type: 'oms_order', source_type: 'oms_order', reason: null };
  const liraLine = await make.line(id, {
    ...source, currency: 'SYP_NEW', source_id: liraOrder, cod_record_id: liraCod, cod_amount: 3000, cod_fee: 30,
    shipping_fee: 350, shipping_fee_usd: '2.50', fulfillment_fee: 140, fulfillment_fee_usd: '1.00', net: 2480,
  });
  const dollarLine = await make.line(id, { ...source, source_id: dollarOrder, cod_record_id: dollarCod, cod_amount: '45.50', net: '45.50' });
  await update(
    db, 'settlements', id,
    `cod_total_syp = 3000, charges_total_syp = 520, net_syp = 2480, cod_total = 45.50, net = 45.50, new_syp_per_usd = 140, rate_source = 'manual'`,
  );
  return { id, liraOrder, dollarOrder, liraCod, dollarCod, liraLine, dollarLine };
}

const ISSUE = `status = 'issued', rate_fixed_at = now()`;

/**
 * The release itself: a second database with production's structure and the migrations up to this one, old rows in it,
 * then the migration. The rows must be the same after it.
 */
async function releaseKeepsOldRows(prisma: PrismaClient): Promise<void> {
  const backend = resolve(__dirname, '../../..');
  if (readFileSync(join(backend, 'prisma/snapshot/production-migrations.sql'), 'utf8').includes(MIGRATION)) {
    console.log('     (already released: production\'s snapshot contains the migration)');
    return;
  }
  const name = `lira0_release_${randomUUID().slice(0, 8)}`;
  const url = new URL(process.env.DATABASE_URL ?? '');
  url.pathname = `/${name}`;
  const work = mkdtempSync(join(tmpdir(), 'lira0-'));
  const cli = (...args: string[]) =>
    execFileSync(process.execPath, [join(backend, 'node_modules/prisma/build/index.js'), ...args], {
      cwd: backend, env: { ...process.env, DATABASE_URL: url.toString() }, stdio: 'pipe',
    });
  const schema = join(work, 'schema.prisma');
  const copyMigrations = (wanted: (folder: string) => boolean) => {
    for (const folder of readdirSync(join(backend, 'prisma/migrations')).filter(wanted)) {
      cpSync(join(backend, 'prisma/migrations', folder), join(work, 'migrations', folder), { recursive: true });
    }
  };

  await prisma.$executeRawUnsafe(`CREATE DATABASE ${name}`);
  const old = new PrismaClient({ datasources: { db: { url: url.toString() } } });
  try {
    mkdirSync(join(work, 'migrations'));
    cpSync(join(backend, 'prisma/schema.prisma'), schema);
    copyMigrations((f) => f === 'migration_lock.toml' || f < MIGRATION);
    for (const file of ['production-schema.sql', 'production-migrations.sql']) {
      cli('db', 'execute', '--schema', schema, '--file', join(backend, 'prisma/snapshot', file));
    }
    cli('migrate', 'deploy', '--schema', schema);

    const db = old as unknown as Db;
    await db.$executeRawUnsafe(`INSERT INTO shipping_fx_settings (id, manual_rate, updated_at) VALUES ('default', 14500, now())
      ON CONFLICT (id) DO UPDATE SET manual_rate = 14500`);
    requiredColumns.clear();
    const companyId = await insert(db, 'companies', { name: 'T' });
    const userId = await insert(db, 'users', { role: 'super_admin' });
    const make = rows(db, companyId, userId);
    const settlement = await make.settlement();
    await make.line(settlement, { adjustment: '12.50', net: '12.50' });
    await update(db, 'settlements', settlement, `status = 'issued'`);
    await update(db, 'settlements', settlement, make.settled);
    await make.order({ currency: 'USD', cod_amount: '45.50', shipping_fee: '2.50' });
    await make.order({ currency: 'SYP', cod_amount: '1500.50' });
    await make.order({ currency: null, cod_amount: '9.99' });

    const tables = ['oms_orders', 'settlements', 'settlement_lines'];
    const columnsOf = async (t: string) =>
      (await db.$queryRawUnsafe<{ c: string }[]>(
        `SELECT column_name::text AS c FROM information_schema.columns WHERE table_schema = 'public' AND table_name = '${t}' ORDER BY 1`,
      )).map((r) => r.c);
    const known = new Map<string, string[]>();
    for (const t of tables) known.set(t, await columnsOf(t));
    const picture = async () => {
      const out: Record<string, unknown> = {};
      for (const t of tables) {
        out[t] = await db.$queryRawUnsafe(`SELECT md5(string_agg(x::text, '|' ORDER BY id)) AS m, count(*)::int AS n
          FROM (SELECT ${(known.get(t) ?? []).join(', ')} FROM ${t}) x`);
      }
      return JSON.stringify(out);
    };
    const before = await picture();
    // Without this the comparison below could pass on empty tables.
    assert.match(before, /"n":3/);

    copyMigrations((f) => f === MIGRATION);
    cli('migrate', 'deploy', '--schema', schema);
    requiredColumns.clear();

    assert.equal(await picture(), before, 'the migration changed an existing row');
    const s = await read(db, 'settlements', settlement, 'net_syp, new_syp_per_usd, own_syp_per_usd, rate_fixed_at, syp_paid_at, usd_paid_at');
    assert.deepEqual(s, { net_syp: '0.00', new_syp_per_usd: null, own_syp_per_usd: null, rate_fixed_at: null, syp_paid_at: null, usd_paid_at: null });
    const [m] = await db.$queryRawUnsafe<Record<string, string>[]>(
      `SELECT m.order_currency, m.rate_mode, r.new_syp_per_usd::text AS rate FROM money_settings m JOIN fx_rates r ON r.id = m.active_rate_id`,
    );
    assert.deepEqual(m, { order_currency: 'USD', rate_mode: 'manual', rate: '145.000000' });
  } finally {
    requiredColumns.clear();
    await old.$disconnect();
    await prisma.$executeRawUnsafe(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
    rmSync(work, { recursive: true, force: true });
  }
}

export const lira0Cases: LiraCase[] = [
  { name: 'D-160 rows made before the migration are unchanged after it, and the rate in use is carried over', run: ({ prisma }) => releaseKeepsOldRows(prisma) },

  dbCase('a line, an inbound order and a cycle written without a currency are USD', async (db, make) => {
    const line = await make.line(await make.settlement(), { adjustment: 5 });
    assert.equal((await read(db, 'settlement_lines', line, 'currency')).currency, 'USD');
    for (const table of ['inbound_orders', 'billing_cycles', 'order_edit_corrections']) {
      const [d] = await db.$queryRawUnsafe<{ d: string; nullable: string }[]>(
        `SELECT column_default::text AS d, is_nullable::text AS nullable FROM information_schema.columns
         WHERE table_schema = 'public' AND table_name = '${table}' AND column_name = 'currency'`,
      );
      assert.match(d.d, /^'USD'/, table);
      assert.equal(d.nullable, 'NO', table);
    }
  }),
  dbCase('a lira COD is a whole number, on the order, its warehouse order and its COD record', async (db, make) => {
    await refused(db, /chk_oms_orders_whole_lira/, () => make.order({ currency: 'SYP_NEW', cod_amount: '3000.5' }));
    const order = await make.order({ currency: 'SYP_NEW', cod_amount: 3000 });
    await refused(db, /chk_outbound_orders_whole_lira/, () => make.warehouseOrder({ currency: 'SYP_NEW', cod_amount: '3000.5' }));
    await refused(db, /chk_cod_records_whole_lira/, () => make.cod(order, { currency: 'SYP_NEW', original_amount: '3000.5' }));
    await make.order({ currency: 'USD', cod_amount: '45.50' });
  }),
  dbCase('an order never moves into or out of lira', async (db, make) => {
    const lira = await make.order({ currency: 'SYP_NEW', cod_amount: 3000 });
    const dollar = await make.order({ currency: 'USD', cod_amount: 45 });
    const none = await make.order({ currency: null, cod_amount: 45 });
    const atWarehouse = await make.warehouseOrder({ currency: 'USD', cod_amount: 45 });
    await refused(db, /cannot change/, () => update(db, 'outbound_orders', atWarehouse, `currency = 'SYP_NEW'`));
    await refused(db, /cannot change/, () => update(db, 'oms_orders', lira, `currency = 'USD'`));
    await refused(db, /cannot change/, () => update(db, 'oms_orders', dollar, `currency = 'SYP_NEW'`));
    await refused(db, /cannot change/, () => update(db, 'oms_orders', none, `currency = 'SYP_NEW'`));
    await update(db, 'oms_orders', lira, `currency = 'SYP_NEW', notes = 'saved again with the same currency'`);
  }),
  dbCase('an old row with the code SYP can still be edited', async (db, make) => {
    const old = await make.order({ currency: 'SYP', cod_amount: '1500.50' });
    await update(db, 'oms_orders', old, 'cod_amount = 1500.25');
    const saved = await read(db, 'oms_orders', old, 'currency, cod_amount');
    assert.deepEqual([saved.currency, Number(saved.cod_amount)], ['SYP', 1500.25]);
  }),
  dbCase('a creation rate belongs to a lira order and counts the new lira', async (db, make) => {
    for (const bad of [
      { currency: 'USD', fee_estimate_rate: 120 },
      { currency: null, fee_estimate_rate: 120 },
      { currency: 'SYP_NEW', fee_estimate_rate: 13850 },
    ]) {
      await refused(db, /chk_oms_orders_fee_estimate_rate/, () => make.order(bad));
    }
  }),
  dbCase('the creation rate never changes, the dollar fee may', async (db, make) => {
    const order = await make.order({ currency: 'SYP_NEW', cod_amount: 3000, fee_estimate_rate: 120, shipping_fee: '2.50' });
    await refused(db, /never changes/, () => update(db, 'oms_orders', order, 'fee_estimate_rate = 140'));
    await refused(db, /never changes/, () => update(db, 'oms_orders', order, 'fee_estimate_rate = NULL'));
    await update(db, 'oms_orders', order, 'shipping_fee = 4, fee_estimate_rate = 120');
    assert.equal(Number((await read(db, 'oms_orders', order, 'shipping_fee')).shipping_fee), 4);
  }),
  dbCase('one settlement holds a lira line and a dollar line, with two totals', async (db, make) => {
    const s = await mixedDraft(db, make);
    assert.deepEqual(await read(db, 'settlements', s.id, 'net_syp, net'), { net_syp: '2480.00', net: '45.50' });
  }),
  dbCase('a line keeps its currency', async (db, make) => {
    const s = await mixedDraft(db, make);
    await refused(db, /keeps its currency/, () => update(db, 'settlement_lines', s.liraLine, `currency = 'USD'`));
  }),
  dbCase('a line uses the currency of its COD', async (db, make) => {
    const lira = await make.order({ currency: 'SYP_NEW', cod_amount: 3000 });
    const dollar = await make.order({ currency: 'USD', cod_amount: 45 });
    const liraCod = await make.cod(lira, { currency: 'SYP_NEW', original_amount: 3000 });
    const dollarCod = await make.cod(dollar, { currency: 'USD', original_amount: 45 });
    const id = await make.settlement();
    const source = { line_type: 'oms_order', source_type: 'oms_order', reason: null };
    await refused(db, /uses the currency of its COD/, () =>
      make.line(id, { ...source, currency: 'SYP_NEW', source_id: dollar, cod_record_id: dollarCod, cod_amount: 45 }));
    await refused(db, /uses the currency of its COD/, () =>
      make.line(id, { ...source, source_id: lira, cod_record_id: liraCod, cod_amount: 3000 }));
  }),
  dbCase('lira on a settlement is whole, and only a lira line keeps dollar prices beside it', async (db, make) => {
    const id = await make.settlement();
    await refused(db, /chk_settlement_lines_whole_lira/, () => make.line(id, { currency: 'SYP_NEW', adjustment: '12.50' }));
    await refused(db, /chk_settlements_whole_lira/, () => update(db, 'settlements', id, 'net_syp = 2480.5'));
    await refused(db, /chk_settlement_lines_usd_only_on_lira/, () => make.line(id, { adjustment: 1, shipping_fee_usd: '2.50' }));
    await make.line(id, { adjustment: '12.50' });
  }),
  dbCase('a settlement with a lira line is issued only with a fixed rate', async (db, make) => {
    const s = await mixedDraft(db, make);
    await refused(db, /needs a fixed exchange rate/, () => update(db, 'settlements', s.id, `status = 'issued'`));
    await refused(db, /chk_settlements_rate_fixed/, () => update(db, 'settlements', s.id, 'rate_fixed_at = now(), new_syp_per_usd = NULL'));
    await update(db, 'settlements', s.id, ISSUE);
  }),
  dbCase('a special rate is the rate in use', async (db, make) => {
    const s = await mixedDraft(db, make);
    await update(db, 'settlements', s.id, `own_syp_per_usd = 130, new_syp_per_usd = 130, rate_source = 'settlement'`);
    await refused(db, /chk_settlements_own_rate_wins/, () => update(db, 'settlements', s.id, 'new_syp_per_usd = 150'));
    await refused(db, /chk_settlements_own_rate_wins/, () => update(db, 'settlements', s.id, 'new_syp_per_usd = NULL'));
    await refused(db, /chk_settlements_own_rate_wins/, () =>
      update(db, 'settlements', s.id, 'own_syp_per_usd = 13850, new_syp_per_usd = 13850'));
  }),
  dbCase('a special rate does not reach another settlement', async (db, make) => {
    const other = await make.settlement({ new_syp_per_usd: 150 });
    const id = await make.settlement({ new_syp_per_usd: 150 });
    await update(db, 'settlements', id, 'own_syp_per_usd = 130, new_syp_per_usd = 130');
    assert.deepEqual(await read(db, 'settlements', other, 'new_syp_per_usd, own_syp_per_usd'), { new_syp_per_usd: '150.000000', own_syp_per_usd: null });
  }),
  dbCase('the rate moves on a draft and never on an issued settlement', async (db, make) => {
    const s = await mixedDraft(db, make);
    await update(db, 'settlements', s.id, 'new_syp_per_usd = 150');
    await update(db, 'settlements', s.id, 'new_syp_per_usd = 130, own_syp_per_usd = 130');
    await update(db, 'settlements', s.id, 'new_syp_per_usd = 140, own_syp_per_usd = NULL');
    await update(db, 'settlements', s.id, ISSUE);
    await refused(db, /exchange rate of an issued settlement/, () => update(db, 'settlements', s.id, 'new_syp_per_usd = 150'));
    await refused(db, /exchange rate of an issued settlement/, () =>
      update(db, 'settlements', s.id, 'new_syp_per_usd = 130, own_syp_per_usd = 130'));
  }),
  dbCase('lira never joins a settlement that was issued with dollars alone', async (db, make) => {
    const id = await make.settlement();
    await make.line(id, { adjustment: 5 });
    await update(db, 'settlements', id, `status = 'issued'`);
    await refused(db, /issued without lira/, () => make.line(id, { currency: 'SYP_NEW', adjustment: 5 }));
    await make.line(id, { adjustment: 7 });
  }),
  dbCase('a draft is not paid, and a payment has a reference', async (db, make) => {
    const s = await mixedDraft(db, make);
    await refused(db, /chk_settlements_paid_part/, () => update(db, 'settlements', s.id, make.paid('syp')));
    await update(db, 'settlements', s.id, ISSUE);
    await refused(db, /chk_settlements_paid_part/, () => update(db, 'settlements', s.id, 'syp_paid_at = now()'));
    await refused(db, /chk_settlements_paid_part/, () => update(db, 'settlements', s.id, make.paid('usd', '  ')));
  }),
  dbCase('paying the lira closes its COD and not the dollar COD', async (db, make) => {
    const s = await mixedDraft(db, make);
    await update(db, 'settlements', s.id, ISSUE);
    await refused(db, /only through its Settled settlement/, () => settleCod(db, s.liraCod, s.id));
    await update(db, 'settlements', s.id, make.paid('syp'));
    await settleCod(db, s.liraCod, s.id);
    await refused(db, /only through its Settled settlement/, () => settleCod(db, s.dollarCod, s.id));
  }),
  dbCase('a paid currency never changes again, the open one still can', async (db, make) => {
    const s = await mixedDraft(db, make);
    await update(db, 'settlements', s.id, ISSUE);
    await update(db, 'settlements', s.id, make.paid('syp'));
    await refused(db, /paid currency/, () => update(db, 'settlement_lines', s.liraLine, 'net = 1'));
    await refused(db, /paid currency/, () => make.line(s.id, { currency: 'SYP_NEW', adjustment: 5 }));
    await refused(db, /paid currency/, () => update(db, 'settlements', s.id, 'net_syp = 1'));
    await refused(db, /paid currency/, () => update(db, 'settlements', s.id, 'syp_paid_at = NULL'));
    await refused(db, /paid currency cannot be cancelled/, () => update(db, 'settlements', s.id, make.cancelled));
    await make.line(s.id, { adjustment: 5 });
    await update(db, 'settlements', s.id, 'net = 50.50');
  }),
  dbCase('a settlement with both currencies is settled when both are paid', async (db, make) => {
    const s = await mixedDraft(db, make);
    await update(db, 'settlements', s.id, ISSUE);
    await update(db, 'settlements', s.id, make.paid('syp'));
    await refused(db, /Each currency/, () => update(db, 'settlements', s.id, make.settled));
    await update(db, 'settlements', s.id, `${make.paid('usd')}, ${make.settled}`);
    await settleCod(db, s.dollarCod, s.id);
    assert.equal((await read(db, 'settlements', s.id, 'status')).status, 'settled');
  }),
  dbCase('a settlement in lira alone needs its payment, in one step or before', async (db, make) => {
    const id = await make.settlement({ new_syp_per_usd: 140 });
    await make.line(id, { currency: 'SYP_NEW', adjustment: 500 });
    await update(db, 'settlements', id, ISSUE);
    await refused(db, /Each currency/, () => update(db, 'settlements', id, make.settled));
    await update(db, 'settlements', id, `${make.paid('syp')}, ${make.settled}`);
  }),
  dbCase('a settlement in dollars alone is issued and settled as the old program version does it', async (db, make) => {
    const id = await make.settlement();
    await make.line(id, { adjustment: 5 });
    await update(db, 'settlements', id, `status = 'issued'`);
    await update(db, 'settlements', id, make.settled);
    assert.deepEqual(await read(db, 'settlements', id, 'status, usd_paid_at, rate_fixed_at'), { status: 'settled', usd_paid_at: null, rate_fixed_at: null });
  }),
  dbCase('a line of a settled settlement cannot change', async (db, make) => {
    const id = await make.settlement();
    const line = await make.line(id, { adjustment: 5 });
    await update(db, 'settlements', id, `status = 'issued'`);
    await update(db, 'settlements', id, make.settled);
    await refused(db, /settled settlement cannot change/, () => update(db, 'settlement_lines', line, 'net = 1'));
  }),
  dbCase('a stored rate counts the new lira', async (db) => {
    await refused(db, /chk_fx_rates_range/, () => insert(db, 'fx_rates', { source: 'manual', status: 'usable', new_syp_per_usd: 13850 }));
    await insert(db, 'fx_rates', { source: 'manual', status: 'usable', new_syp_per_usd: '138.50' });
  }),
  dbCase('the same bulletin is stored once', async (db) => {
    const bulletin = { source: 'cbs_bulletin', status: 'usable', new_syp_per_usd: '138.50', sell: '138.50', bulletin_date: '1999-12-27' };
    await insert(db, 'fx_rates', bulletin);
    await refused(db, /uq_fx_rates_bulletin|\(bulletin_date, sell\)/, () => insert(db, 'fx_rates', bulletin));
    await insert(db, 'fx_rates', { ...bulletin, sell: '139', new_syp_per_usd: 139 });
  }),
  dbCase('an own rate API needs an address', async (db) => {
    await refused(db, /chk_money_settings_rate_api/, () => update(db, 'money_settings', 'default', `rate_api_kind = 'custom', rate_api_url = NULL`));
    await update(db, 'money_settings', 'default', `rate_api_kind = 'custom', rate_api_url = 'https://example.com', rate_api_path = 'rates.SYP'`);
  }),
  dbCase('the program reads the switch and the rate in use', async (db) => {
    const setManual = (v: string) => db.$executeRawUnsafe(
      `INSERT INTO shipping_fx_settings (id, manual_rate, updated_at) VALUES ('default', ${v}, now()) ON CONFLICT (id) DO UPDATE SET manual_rate = ${v}`);
    await setOrderCurrency(db as unknown as PrismaClient, 'USD');
    assert.equal(await currentOrderCurrency(db), 'USD');
    await setOrderCurrency(db as unknown as PrismaClient, 'SYP_NEW');
    assert.equal(await currentOrderCurrency(db), 'SYP_NEW');
    await setManual('13850');
    assert.equal(String(await activeNewSypPerUsd(db)), '138.5');
    // 138.50 typed where the old pound is counted would make every price 100 times wrong.
    await setManual('138.50');
    assert.equal(await activeNewSypPerUsd(db), null);
    await setManual('NULL');
    assert.equal(await activeNewSypPerUsd(db), null);
    assert.deepEqual(['super_admin', 'wh_manager', 'finance', null].map((role) => canSeeDollars({ role })), [true, false, false, false]);
  }),
];
