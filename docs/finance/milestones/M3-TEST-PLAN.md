# Milestone 3: order data completeness (weight, units, payment)

Leaves: **FIN-0011** (weight and dimensions measured by the warehouse before a product is ordered), **FIN-0012** (billable weight and units of an
order, D-005), **FIN-0013** (payment method and an amount above 0 on every new order).

Status: implemented locally 2026-12-03 under the working rule D-024 (no owner questions needed; the
delegated decisions are listed at the end and in DECISIONS.md D-026).

Rules as in Milestones 1 and 2: tests first, node ID in every test name, demo database only, PR to
`develop`.

---

## FIN-0011 Weight and dimensions measured before a product is ordered (D-027)
**Change.** `backend/src/common/finance/product-measurements.ts`. The client portal's product form has
no weight or dimensions and the API refuses them from the client. Staff may create a product with or
without them (above 0 when given). A product without weight, length, width and height (all above 0)
can be put on inbound orders only: a new OMS order (admin, client portal, import, API) or outbound
order (create, import, quick outbound) with it is refused and names the product. When an inbound
order is completed, its products that are still not measured are listed on **Finance > Needs
attention** ("Product weight and dimensions (measure)") and warehouse staff are notified; the row
links to the product's edit form, and entering the four values there closes it. At start-up the API
lists products that were already received but never measured. Once entered, weight and dimensions
can be changed but not removed.
**Tests.** Unit `product-measurements.unit.spec.ts` (staff create optional, client refused, edit
cannot remove, measured = all four above 0, order refusal names the product); OMS parity spec (new
OMS order and import refused); `outbound-measured-products.unit.spec.ts` (new outbound refused,
measured passes); `registered-fields.unit.spec.ts` (listed, not bulk-correctable). DB: created without
measurements, values cannot be removed; listed only after the inbound is completed, once, and
closed when weight and dimensions are entered. Admin: the row links to the product edit form.

## FIN-0012 Billable weight and units
**Change.** `backend/src/common/finance/order-metrics.ts`: `orderBillableMetrics(lines)` returns weight
= sum(product weight x quantity) (4 decimals), units = sum(quantity), SKU lines, and the products that
have no weight (reported, never guessed). The on-demand billing weight now comes from it. The fee
formula with weight and unit steps is FIN-0063 (a later milestone); until then the current fee keeps
counting SKU lines.
**Tests.** Unit `order-rules.unit.spec.ts`: sums; lines without weight reported.

## FIN-0013 Payment method and an order amount above 0 (D-027)
**Change.** `backend/src/common/finance/order-payment.ts`: an order needs a payment method and an
amount above 0 (price x quantity - discount of its items), whatever the payment method. For COD that
amount is the COD amount, so a COD of 0 or below is never accepted, from the client or from staff.
Checked on create (admin, client portal, API), the import preview, edit (when payment changes) and
approve.
**Tests.** Unit `order-rules.unit.spec.ts` (missing method; COD 0 and negative refused; prepaid and
credit 0 refused; amount from lines); `oms-orders-validation-parity.unit.spec.ts` (a zero-priced COD
order is refused before anything is written; the same as prepaid or credit is refused too; priced it
is accepted).

---

## Delegated decisions (D-024, recorded as D-026)
1. Products already received but never measured are listed once by a sweep at API start-up.
2. The measuring row is closed from the product edit form (four values), not by a bulk correction.
3. The measuring notification goes to super_admin, wh_manager and wh_operator.
4. Orders created before this milestone are not changed and their approval is not blocked by
   measurements; new OMS and outbound orders are.
5. The order amount rule is also checked at approve.
6. The on-demand fee keeps counting SKU lines until FIN-0063.
7. A COD order's amount comes from its item prices (as today); there is no separate field.

Owner decision after review: D-027 (weight and dimensions by the warehouse; amount above 0).

## Manual check (demo)
See the checklist in the Milestone 3 PR and PROGRESS-LOG.md.
