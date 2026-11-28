import { test, expect } from '@playwright/test';
import { note, blocked } from '../../lib/tags';
import { as, hasSql, sql, unwrap } from './_helpers';

/**
 * 03 §2.8 Data-integrity invariants, as read-only SQL (psql, QA_DATABASE_URL). Run after every IT suite and nightly.
 * A failing row list is evidence, not proof: if the invariant is mis-specified the label is T/A (see PLAN §C).
 */
const needSql = () => { if (!hasSql()) blocked('QA_DATABASE_URL not set (read-only staging DB role)'); };
const show = (rows: string[][]) => rows.slice(0, 20).map((r) => r.join(' | '));

test.describe('IT-INV data integrity', () => {
  test('[IT-INV-001] stock balance never < 0 @blocking @P0', async () => {
    note('S: inventory integrity', '0 rows in current_stock with quantity_on_hand < 0 or quantity_reserved < 0 or reserved > on_hand');
    needSql();
    expect(show(sql(`select company_id, product_id, location_id, quantity_on_hand, quantity_reserved from current_stock
      where quantity_on_hand < 0 or quantity_reserved < 0 or quantity_reserved > quantity_on_hand limit 50`))).toEqual([]);
  });
  test('[IT-INV-002] Σ ledger by product/location = stock balance @nonblocking @P1', async () => {
    note('S: inventory integrity', 'per (product, location): Σ(to-moves) − Σ(from-moves) = Σ quantity_on_hand', ['A-LEDGER-SIGN']);
    needSql();
    const rows = sql(`with l as (
        select product_id, loc, sum(q) q from (
          select product_id, to_location_id loc, quantity q from inventory_ledger where to_location_id is not null
          union all select product_id, from_location_id, -quantity from inventory_ledger where from_location_id is not null) x group by 1,2),
      s as (select product_id, location_id loc, sum(quantity_on_hand) q from current_stock group by 1,2)
      select coalesce(l.product_id,s.product_id), coalesce(l.loc,s.loc), coalesce(l.q,0), coalesce(s.q,0)
      from l full join s on s.product_id=l.product_id and s.loc=l.loc where abs(coalesce(l.q,0)-coalesce(s.q,0)) > 0.0001 limit 50`);
    expect(show(rows), 'product | location | ledger Σ | stock').toEqual([]);
  });
  test('[IT-INV-003] reservations only for active orders; none for cancelled/shipped @blocking @P0', async () => {
    note('S: inventory integrity', '0 active reservations on outbound orders that are cancelled/shipped/delivered/returned/externally_fulfilled');
    needSql();
    expect(show(sql(`select b.order_number, b.status, count(*) from stock_reservations r join outbound_orders b on b.id=r.outbound_order_id
      where r.status='active' and b.status in ('cancelled','shipped','delivered','returned','externally_fulfilled') group by 1,2 limit 50`))).toEqual([]);
  });
  test('[IT-INV-004] OMS delivered/returned ↔ outbound state agree (0 mismatches) @blocking @P0', async () => {
    note('S: D-048', 'same query as IT-ORD-006', ['A-D048']);
    needSql();
    expect(show(sql(`select o.order_number, o.status, b.status from oms_orders o join outbound_orders b on b.id=o.outbound_order_id
      where (o.status='delivered' and b.status not in ('shipped','delivered','externally_fulfilled'))
         or (o.status='returned' and b.status in ('draft','cancelled')) limit 50`))).toEqual([]);
  });
  test('[IT-INV-005] account current_balance = Σ posted transactions (credit − debit) per company @blocking @P0', async () => {
    note('S: money integrity, USD only (A-03)', '|current_balance − Σ(credit) + Σ(debit)| ≤ 0.01 over status=posted', ['A-03', 'A-LEDGER-SEMANTICS']);
    needSql();
    expect(show(sql(`select a.company_id, a.current_balance, coalesce(t.s,0) from client_financial_accounts a
      left join (select company_id, sum(case when type='credit' then amount else -amount end) s from financial_transactions where status='posted' and currency='USD' group by 1) t on t.company_id=a.company_id
      where abs(a.current_balance - coalesce(t.s,0)) > 0.01 limit 50`)), 'company | balance | Σ ledger').toEqual([]);
  });
  test('[IT-INV-006] each COD record has at most one posted COD credit @blocking @P0', async () => {
    note('S: COD single credit', 'no (reference_type, reference_id) with >1 posted cod_credit');
    needSql();
    expect(show(sql(`select reference_type, reference_id, count(*) from financial_transactions where category='cod_credit' and status='posted' and reference_id is not null
      group by 1,2 having count(*) > 1 limit 50`))).toEqual([]);
  });
  test('[IT-INV-007] invoice total = Σ lines; each invoiced order on ≤1 non-cancelled invoice @blocking @P0', async () => {
    note('S: invoice redesign spec', 'subtotal = Σ lines (±0.01); no (order_kind, order_id) active on two non-cancelled invoices', ['A-18']);
    needSql();
    const a = sql(`select i.invoice_number, i.subtotal_amount, coalesce(sum(l.total_price),0) from invoices i left join invoice_lines l on l.invoice_id=i.id
      where i.status<>'cancelled' group by i.id having exists (select 1 from invoice_lines x where x.invoice_id=i.id) and abs(i.subtotal_amount - coalesce(sum(l.total_price),0)) > 0.01 limit 50`);
    const b = sql(`select it.order_kind, it.order_number, count(distinct it.invoice_id) from invoice_order_items it join invoices i on i.id=it.invoice_id
      where it.active and it.charged and i.status<>'cancelled' group by 1,2 having count(distinct it.invoice_id) > 1 limit 50`);
    expect({ subtotalMismatch: show(a), doubleInvoiced: show(b) }).toEqual({ subtotalMismatch: [], doubleInvoiced: [] });
  });
  test('[IT-INV-008] every tenant table has RLS enabled + policy @blocking @P0', async () => {
    note('S: RLS', 'tables with company_id: relrowsecurity and ≥1 policy', ['A-RLS']);
    needSql();
    expect(show(sql(`select c.relname from pg_class c join pg_namespace n on n.oid=c.relnamespace
      join information_schema.columns col on col.table_schema='public' and col.table_name=c.relname and col.column_name='company_id'
      where n.nspname='public' and c.relkind in ('r','p') and (not c.relrowsecurity or not exists (select 1 from pg_policies p where p.schemaname='public' and p.tablename=c.relname))`))).toEqual([]);
  });
  test('[IT-INV-009] no orphan ledger rows and no duplicate order numbers @blocking @P1', async () => {
    note('S: referential integrity', '0 ledger rows whose product is missing; 0 duplicate order_number per table');
    needSql();
    const orphans = sql(`select count(*) from inventory_ledger l where not exists (select 1 from products p where p.id=l.product_id)`)[0][0];
    const dups = sql(`select 'inbound', order_number, count(*) from inbound_orders group by 2 having count(*)>1
      union all select 'outbound', order_number, count(*) from outbound_orders group by 2 having count(*)>1
      union all select 'oms', order_number, count(*) from oms_orders group by 2 having count(*)>1`);
    expect({ orphans: Number(orphans), dups: show(dups) }).toEqual({ orphans: 0, dups: [] });
  });
  test('[IT-INV-010] audit log has an entry for every finance transaction creation @nonblocking @P1', async () => {
    note('S: audit 09', 'each financial_transactions row has an audit_logs row with resource_id = transaction id (resource convention assumed)', ['A-AUDIT-RESOURCE']);
    needSql();
    const rows = sql(`select t.transaction_number, t.category from financial_transactions t
      where not exists (select 1 from audit_logs a where a.resource_id = t.id) order by t.created_at desc limit 20`);
    const total = Number(sql(`select count(*) from financial_transactions`)[0][0]);
    if (!total) blocked('no financial transactions on staging');
    expect(show(rows), 'transactions without an audit row (latest 20)').toEqual([]);
  });
});
