# Historical anomaly register

Phase 7 of the [methodology](METHODOLOGY.md): **separate from the problem tree**. Problems in
records created by earlier versions of the application, found in the historical database
(`emdad-history`, database `emdad_history`, read-only).

Rules:
- Counts and totals only. Never copy names, phones, addresses, emails or other personal data here.
- An anomaly is not a requirement and does not change future business rules or validation.
- An anomaly becomes a problem-tree leaf only if the investigation proves it exposes a real
  **future** defect; then the defect (not the cleanup) goes into the tree, and the entry here links
  to that leaf.
- Remediation is designed in a later phase: safe fallback that keeps the "value was missing" marker,
  admin indicators, filtered correction lists, bulk editing, notifications, audit records, and human
  review where a value cannot be inferred. Never invent financial facts.

Snapshot analysed: `aff92941-e21e-454c-982d-246cfe338b02.dump` (production, 2026-12-01 02:35 UTC).

## Template

```
## H-### Short title
- Affected records: count (and total amount, if money)
- Query used: (aggregate SQL, counts only)
- Likely root cause: missing capability / broken capability / partial / configuration / unknown,
  with evidence (code, test, observed)
- Exposes a future defect?: no / yes -> FIN-####
- Remediation idea (later phase): fallback + marker / review / bulk correction / none
- Status: recorded / analysed / remediation designed / remediated
```

All counts below: 2026-12-01, `emdad_history`, run inside `BEGIN READ ONLY; ... ROLLBACK;`
(aggregates only). Totals: 33 companies, 122 products, 9,856 OMS orders, 2,765 COD records.
OMS status mix: returned 5,269 · delivered 2,210 · cancelled 1,829 · shipped 429 ·
return_pending_receipt 61 · out_for_delivery 16 · processing 14 · ready_to_ship 10 · other 22.

## H-001 Products without weight or volume
- Affected records: 82 of 122 products without weight; 108 of 122 without volume.
- Query used: `count(*) FROM products WHERE weight_kg IS NULL OR weight_kg = 0` (same for `volume_cbm`).
- Likely root cause: missing capability: weight optional on product create (`products/dto/create-product.dto.ts:95-106`), evidence code.
- Exposes a future defect?: yes -> FIN-0011 (weight required for new products).
- Remediation idea (later phase): weight 0 = base price + "weight missing" marker; filtered list + bulk edit; notification.
- Status: recorded

## H-002 OMS orders with no weight at all
- Affected records: 2,090 orders with no shipment weight and no line product with weight > 0.
- Query used: `count(*) FROM oms_orders o WHERE shipping_weight_kg IS NULL AND NOT EXISTS (line product weight_kg > 0)`.
- Likely root cause: H-001 (missing capability).
- Exposes a future defect?: yes -> FIN-0011, FIN-0012.
- Remediation idea: same as H-001; fee recalculated after weight is corrected (by review).
- Status: recorded

## H-003 OMS orders without a payment method
- Affected records: 54.
- Query used: `count(*) FROM oms_orders WHERE payment_method IS NULL`.
- Likely root cause: unknown (DTO field optional, defaults not traced: CAP-39).
- Exposes a future defect?: to be proven -> FIN-0013.
- Remediation idea: review list per client; no guessing.
- Status: recorded

## H-004 Companies without an active billing plan
- Affected records: 6 of 33 companies; 0 with more than one active plan.
- Query used: companies with no `billing_plans` row where `active`.
- Likely root cause: missing capability: plan not required at company creation (CAP-19).
- Exposes a future defect?: yes -> FIN-0061.
- Remediation idea: zero plan + admin notification to review (owner rule K D6).
- Status: recorded

## H-005 Shipping fee missing on OMS orders
- Affected records: 8,805 empty, 1,026 zero, 25 positive; 30 orders with a locked client rate.
- Query used: `count(*) FROM oms_orders` by `shipping_fee IS NULL / = 0 / > 0`, `client_shipping_rate_applied_at IS NOT NULL`.
- Likely root cause: configuration (H-006) + partial capability (silent skip without marker, CAP-04).
- Exposes a future defect?: yes -> FIN-0031 (marker + notification), FIN-0022..FIN-0024.
- Remediation idea: fee 0 + "fee missing" marker, bulk recalculation after configuration, review.
- Status: recorded

## H-006 Shipping fee configuration incomplete
- Affected records: 0 complete weight-settings rows; 2 active pricing groups; 0 enabled charge rules.
- Query used: `shipping_fee_settings` with all three weight fields set; `shipping_fee_groups WHERE active`; `billing_charge_rules WHERE enabled`.
- Likely root cause: configuration, hidden by the page's invented defaults (CAP-05).
- Exposes a future defect?: yes -> FIN-0022.
- Remediation idea: none in data; configuration by the owner once the page is truthful.
- Status: recorded

## H-007 Carrier cost missing
- Affected records: 1,751 of 1,790 active (not superseded) carrier shipments have no cost.
- Query used: `count(*) FROM carrier_shipments WHERE superseded_at IS NULL AND shipping_cost IS NULL`.
- Likely root cause: partial capability: carriers often omit cost in webhooks (`shipping/carrier-cost.update.ts` header), evidence code.
- Exposes a future defect?: yes -> FIN-0037 (missing carrier cost flagged).
- Remediation idea: "carrier cost missing" marker; bulk entry from carrier statements.
- Status: recorded

## H-008 Delivered COD order without a COD record
- Affected records: 1.
- Query used: delivered + `payment_method = 'COD'` without a `cod_records` row.
- Likely root cause: partial capability: generation failures on the webhook path are only logged (CAP-10).
- Exposes a future defect?: yes -> FIN-0041, FIN-0042.
- Remediation idea: list for review; generate as Pending after confirmation (owner rule K N4 open).
- Status: recorded

## H-009 COD record on an order that is not delivered
- Affected records: 1 active COD (pending/available) on a cancelled order; 2 COD records on orders not in delivered / return_pending_receipt / returned / completed.
- Query used: joins `cod_records` x `oms_orders` by status.
- Likely root cause: broken capability: return rollback sends the order back to out for delivery / ready to ship without invalidating the COD (CAP-14); cause of the cancelled case unknown.
- Exposes a future defect?: yes -> FIN-0048.
- Remediation idea: review list; invalidate with reason.
- Status: recorded

## H-010 OMS orders cancelled after leaving the warehouse
- Affected records: 397 cancelled with `cancelled_from_status` shipped or out_for_delivery.
- Query used: `count(*) FROM oms_orders WHERE status = 'cancelled' AND cancelled_from_status IN ('shipped','out_for_delivery')`.
- Likely root cause: transitions allow admin cancel from shipped / out for delivery (`oms/oms-order-transitions.ts:96-97`). Owner rule P4 (D-006, approved) keeps this allowed with a mandatory reason; a cancelled order is never eligible for settlement.
- Carrier side (2026-12-01 follow-up): 10 of the 397 have a carrier shipment record, none has a carrier cost, none has a client shipping fee.
- Exposes a future defect?: the cancel itself is now allowed by the owner (D-006); the missing reason and the exclusion rule are future defects -> FIN-0181, FIN-0184; carrier cost -> FIN-0186.
- Remediation idea: review per client whether fees were charged.
- Status: recorded

## H-011 Orders in a currency other than USD
- Affected records: 2 OMS orders; 0 COD records in another currency.
- Query used: `coalesce(upper(currency),'USD') <> 'USD'`.
- Likely root cause: configuration/partial: fee refused on currency mismatch (CAP-07).
- Exposes a future defect?: depends on Q-11 -> FIN-0004.
- Remediation idea: review.
- Status: recorded

## H-012 COD amounts by status and missing USD amount
- Affected records: pending 1,444 ($62,445.06 original); available 135 ($8,077.00); paid_out 605 ($14,481.67); returned 581 ($36,092.00). Records with an `account_amount` cover only $2,784.75 of the pending and $180.00 of the available total (field added after most records were created). 581 records have adjustments; 0 manual adjustments.
- Query used: `status, count(*), sum(original_amount), sum(coalesce(account_amount,0)) FROM cod_records GROUP BY status`.
- Likely root cause: data created before later fields existed (history only).
- Exposes a future defect?: the 605 `paid_out` records were set by hand without any settlement,
  which the approved rule now forbids for future records -> FIN-0043, FIN-0105 (the records themselves
  are history).
- Remediation idea: first settlement takes Available automatically; paid_out never again (owner rule K
  section 3); legacy `paid_out` stays read-only, shown as "Paid out before settlements" (D-010, proposed).
- Status: recorded

## H-013 Ledger balances do not match COD records
- Affected records: 12 financial accounts for 33 companies; account pending total $2,964.75 vs COD pending $62,445.06; account available $0.00 vs COD available $8,077.00; 0 financial transactions; 0 payout requests; policy `cutover_active = false`.
- Query used: sums over `client_financial_accounts` and `cod_records`; `financial_policies`.
- Likely root cause: the ledger was never the system of record; COD status changes do not move balances (CAP-11, CAP-12).
- Exposes a future defect?: yes -> FIN-0091, FIN-0173 (one money model, decision D-001 approved).
- Remediation idea: ledger retired (D-001 approved); balances kept read-only as history, never used for new obligations.
- Status: recorded

## H-014 Old cycle invoices
- Affected records: draft 26 ($1,451.00), unpaid 38 ($3,936.50), paid 3 ($1,165.00); all cycle invoices; 0 duplicate active invoice order items.
- Query used: `status, invoice_source, count(*), sum(total_amount) FROM invoices GROUP BY 1,2`.
- Likely root cause: old billing model (CAP-28).
- Exposes a future defect?: yes -> FIN-0171 (cycle invoices must stop generating obligations, D-001 approved); the old rows themselves follow the owner's open items K N1, N2.
- Remediation idea: owner decides whether unpaid subscription parts enter the first settlement.
- Status: recorded

## H-015 Orders waiting for return receipt
- Affected records: 61 in `return_pending_receipt`.
- Query used: `count(*) FROM oms_orders WHERE status = 'return_pending_receipt'`.
- Likely root cause: operational (parcels still with the carrier).
- Exposes a future defect?: no.
- Remediation idea: operational follow-up; not eligible until received.
- Status: recorded

## H-016 Cancelled orders without a reason
- Affected records: 1,829 cancelled OMS orders; 11 have a reason (all reject reasons).
- Who cancelled: 1,713 staff users, 65 client users, 51 not recorded. Cancelled from: pre-approval 1,027; after approval before dispatch 126; shipped / out for delivery 397; unknown 279.
- Query used: `count(*), count(*) FILTER (WHERE rejection_reason IS NOT NULL) FROM oms_orders WHERE status = 'cancelled'`.
- Likely root cause: missing capability: no cancel path stores a reason (CAP-44).
- Exposes a future defect?: yes -> FIN-0181.
- Remediation idea: none required for exclusion (cancelled is never eligible); reasons cannot be invented, history shows "reason not recorded".
- Status: recorded

## H-017 Cancelled orders that look genuinely shipped
- Affected records: 30 cancelled orders with a live carrier shipment (`created`, not superseded); 41 with any shipment record; 396 cancelled after their outbound was dispatched. Stock: 408 cancelled orders have 427 `outbound_pick` ledger rows across 5 locations (all with a location), none restored.
- Query used: cancelled `oms_orders` joined to `carrier_shipments` by outbound; `cancelled_from_outbound_status IN ('shipped','out_for_delivery','delivered')`.
- Likely root cause: broken capability: cancel does not require the carrier shipment to be cancelled first, except for Sila (CAP-46).
- Exposes a future defect?: yes -> FIN-0193 (stock restore, R-038), FIN-0196 (cancellation record). The live shipments are allowed by D-012 but must be listed for staff (FIN-0188).
- Remediation idea: review list per client; genuine shipments should have been returns; reasons cannot be invented.
- Status: recorded

## H-018 Cancelled orders that a permanent delete would damage
- Affected records: 8 cancelled orders with an OMS return (7 with a warehouse return that received stock); 4 with inbound source allocations; 1 with a COD record; 2 with a client shipping fee; 0 with an old invoice item or ledger transaction; 0 in a batch. 97 cancellation reverts in order history. No audit record of any OMS order deletion.
- Query used: existence checks per cancelled order against `oms_returns`, `inbound_source_allocations`, `cod_records`, `invoice_order_items`, `financial_transactions`, `oms_batch_orders`; `oms_order_events` and `audit_logs` counts.
- Likely root cause: missing capability: deletion has no reference checks and no audit (CAP-49).
- Exposes a future defect?: yes -> FIN-0189, FIN-0190.
- Remediation idea: none needed; under D-014 such orders would simply not be deletable.
- Status: recorded

## H-019 Carrier events: no cancel events, ambiguous Babel events
- Affected records: 0 carrier events normalised as cancelled (either carrier). Babel: 57 "provider lookup not found", 51 `OutForDelivery` and 12 `ArrivedToHub` events stored with status unknown, 8 `DeliveryFailed` (4 as delivery failed, 4 as unknown). Sila: 4 returned to sender. 0 carrier events received on an order after it was cancelled.
- Query used: `carrier_shipment_events` grouped by provider, normalised status and original carrier status; events joined to cancelled orders with `created_at > cancelled_at`.
- Likely root cause: unknown for the Babel "unknown" rows (probably events judged before out-for-delivery or not applicable); "not found" is Babel's only trace of a portal cancellation (CAP-51).
- Exposes a future defect?: yes -> FIN-0199 (ambiguous events flagged), FIN-0200 (events on cancelled orders).
- Additional evidence: all Babel events come from polling; Sila lifecycle fields `rejected_at`, `deleted_at`, `return_stage`, `return_picked_up_at` are present but never filled in our data; `forwarded_to_courier_at` and `dispatched_at` are filled even for status `new`.
- Remediation idea: none; evidence for the carrier model (D-016).
- Status: recorded
