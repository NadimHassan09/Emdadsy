import { describe, expect, it } from 'vitest';

import { notificationText } from '../../../../shared/design-system-next/lib/notification-text';

const ARABIC = /[؀-ۿ]/;
const FIX = 'Correct it in Finance > Needs attention.';

/** type, stored title, stored body (exact backend wording), values that must survive translation. */
const CASES: Array<[string, string, string, string[]]> = [
  ['admin_oms_pending_approval', 'OMS order needs approval', 'Acme: order OMS-2026-0001 is waiting for admin approval.', ['Acme', 'OMS-2026-0001']],
  ['admin_oms_order_delivered', 'Order delivered', 'Acme: order OMS-2026-0001 has been delivered.', ['OMS-2026-0001']],
  ['admin_oms_order_returned', 'Order returned', 'order OMS-2026-0001 has been returned to the warehouse.', ['OMS-2026-0001']],
  ['admin_oms_delivery_failed', 'Delivery attempt failed', 'Acme: order OMS-2026-0001 had a failed delivery attempt and needs follow-up.', ['OMS-2026-0001']],
  ['admin_oms_cancelled_live_shipment', 'Cancelled order still shipping', 'Acme: order OMS-2026-0001 was cancelled but its carrier shipment is still live.', ['OMS-2026-0001']],
  ['admin_inbound_pending_approval', 'Inbound order needs approval', 'Acme: inbound order INB-2026-0002 is waiting for your approval.', ['INB-2026-0002']],
  ['admin_outbound_pending_approval', 'Outbound order needs approval', 'Acme: outbound order OUT-2026-0003 is waiting for your approval.', ['OUT-2026-0003']],
  ['inbound_order_confirmed', 'Inbound order confirmed', 'Your inbound order INB-2026-0002 was confirmed by the warehouse.', ['INB-2026-0002']],
  ['outbound_order_confirmed', 'Outbound order confirmed', 'Your outbound order OUT-2026-0003 was confirmed by the warehouse.', ['OUT-2026-0003']],
  ['inbound_order_completed', 'Inbound order completed', 'Your inbound order INB-2026-0002 has been received and completed.', ['INB-2026-0002']],
  ['outbound_order_completed', 'Outbound order shipped', 'Your outbound order OUT-2026-0003 has been shipped.', ['OUT-2026-0003']],
  ['oms_follow_up_needed', 'Order needs follow-up', 'OMS-2026-0001: 3 contact failures with the customer (no answer or phone off). The status was not changed. Call the customer, then record the outcome or click "Mark followed up".', ['OMS-2026-0001', '3']],
  ['cod_generation_failed', 'COD not created', 'OMS-2026-0001: The COD amount is 0, so no COD record was created. Correct the item prices first. Fix it, then use Retry COD on the order.', ['OMS-2026-0001']],
  ['carrier_event_flagged', 'Carrier event needs a decision', 'OMS-2026-0001: LOST. The carrier has the parcel. Nothing was changed automatically.', ['OMS-2026-0001', 'LOST']],
  ['finance_missing_value', 'Financial value missing', `OMS-2026-0001: Order shipping fee (USD) was missing (no rate group covers the destination); a default was used. ${FIX}`, ['OMS-2026-0001']],
  ['finance_missing_value', 'Financial value missing', '2 billing plan(s) from before the new billing model have no order fee rates; their orders are charged 0 until the rates are entered. Open Finance > Needs attention and edit each plan.', ['2']],
  ['product_needs_measuring', 'Products to measure', '4 received product(s) have no weight and dimensions. Measure them.', ['4']],
  ['settlement_issued', 'Settlement STL-2026-0004 issued', 'Settlement STL-2026-0004 is ready to review: Emdad owes you $120.50.', ['STL-2026-0004', '$120.50']],
  ['settlement_settled', 'Settlement STL-2026-0004 settled', 'Settlement STL-2026-0004 is settled (payment reference TX9): you owe Emdad $5.00.', ['STL-2026-0004', 'TX9', '$5.00']],
  ['admin_rate_waiting', 'New exchange rate waiting', 'The exchange rate would move from 138.5 to 175 SYP. It waits for your approval.', ['138.5', '175']],
  ['admin_rate_silent', 'Exchange rate not updated for 5 days', 'The exchange rate could not be read for 5 days. The last rate is still in use.', ['5']],
  ['admin_billing_invoice_generated', 'Invoice generated', 'Acme: invoice INV-2026-0005 was issued for the billing cycle.', ['INV-2026-0005']],
  ['client_billing_invoice_generated', 'Invoice generated', 'Your invoice INV-2026-0005 has been generated and is ready for review.', ['INV-2026-0005']],
  ['admin_billing_invoice_overdue', 'Invoice overdue', 'Acme: invoice INV-2026-0005 is past payment terms.', ['INV-2026-0005']],
  ['client_billing_invoice_overdue', 'Invoice overdue', 'Your invoice INV-2026-0005 is overdue. Please contact finance.', ['INV-2026-0005']],
  ['admin_billing_account_suspended', 'Account suspended', 'Acme was restricted — billing cycle expired without renewal.', ['Acme']],
  ['client_billing_account_suspended', 'Account suspended', 'Your account has been restricted because your billing cycle expired. Please renew to restore access.', []],
  ['admin_billing_account_renewed', 'Account renewed', 'Acme: billing cycle renewed automatically.', ['Acme']],
  ['client_billing_account_renewed', 'Account renewed', 'Your billing cycle has been renewed. Your account remains active.', []],
  ['admin_billing_cycle_expiring_7d', 'Billing cycle expiring in 7 days', 'Acme: billing cycle ends 1 Jan 2027 (7 days remaining).', ['Acme', '7']],
  ['client_billing_cycle_expiring_1d', 'Billing cycle expiring in 1 day', 'Your billing cycle ends on 1 Jan 2027. Contact your account manager to renew.', ['1 Jan 2027']],
  ['admin_sla_breach_l2', 'Task SLA breach — escalation 2', 'Pick task ab12cd34 at Main (Acme) is 5 min past its 60 min SLA.', ['ab12cd34']],
  ['admin_client_product_added', 'New client product', 'Acme added product SKU-1 — Box.', ['SKU-1']],
  ['cycle_count_due', 'Cycle count due — WH1', 'Scheduled cycle count ready at Main (WH1) for Acme: 3 location(s). Verify physical quantities and record any discrepancies.', ['WH1', 'Acme']],
  ['cycle_count_assigned', 'Cycle count task assigned — WH1', 'You have been assigned to count 3 location(s) at Main (WH1) for Acme. Enter actual quantities per lot and shelf, then confirm to update stock.', ['WH1', '3']],
];

describe('notification text (owner 2026-12-08: one language per screen)', () => {
  it.each(CASES)('%s: Arabic screen is all Arabic, English screen keeps the English', (type, title, body, values) => {
    const ar = notificationText({ type, title, body }, true);
    expect(ar.title).toMatch(ARABIC);
    expect(ar.body).toMatch(ARABIC);
    // No English sentence left over (names, numbers and short codes may stay).
    expect(ar.body).not.toMatch(/\b(the|was|has|your|waiting|order|carrier|invoice)\b/i);
    for (const v of values) expect(ar.body).toContain(v);

    expect(notificationText({ type, title, body }, false)).toEqual({ title, body });
  });

  it.each(CASES)('%s: a row stored in Arabic shows in English', (type, title, body) => {
    const stored = notificationText({ type, title, body }, true);
    const en = notificationText({ type, ...stored }, false);
    expect(en.title).not.toMatch(ARABIC);
    expect(en.body).not.toMatch(ARABIC);
    expect(en.body).not.toBe('');
  });

  it('keeps unknown types (system alerts) as stored', () => {
    const n = { type: 'system_backup_failed', title: 'Backup failed', body: 'Check the backup.' };
    expect(notificationText(n, true)).toEqual({ title: n.title, body: n.body });
  });

  it('translates the carrier correction sentence and keeps the carrier wording', () => {
    const ar = notificationText(
      {
        type: 'carrier_event_flagged',
        title: 'Carrier corrected a delivered order',
        body: 'OMS-2026-0001: راجع. The parcel left our warehouse. The carrier corrected the delivery of OMS-2026-0001; the order is now returned and its COD is invalidated.',
      },
      true,
    );
    expect(ar.body).toContain('راجع');
    expect(ar.body).not.toMatch(/The /);
  });
});
