# Milestone 3: order data completeness (weight, units, payment)

Leaves: **FIN-0011** (weight required on new products), **FIN-0012** (billable weight and units of an
order, D-005), **FIN-0013** (payment method and COD amount on every new order).

Status: implemented locally 2026-12-03 under the working rule D-024 (no owner questions needed; the
delegated decisions are listed at the end and in DECISIONS.md D-026).

Rules as in Milestones 1 and 2: tests first, node ID in every test name, demo database only, PR to
`develop`.

---

## FIN-0011 Weight required on new products
**Change.** `backend/src/common/finance/product-weight.ts`: `@IsRequiredProductWeight()` on the admin
and client create-product forms (weight in kg, above 0, up to 4 decimals) and `@IsProductWeightUpdate()`
on the edit form (leave out to keep; sending empty, null or 0 is refused). `ProductsService` checks
the same rule. Entering a weight on a product closes its open "Needs attention" marker in the same
transaction, and the marker can also be corrected from the Needs attention page (registered field
`product.weight_kg`). At start-up the API flags every active product without a weight once and sends
one summary notification to finance writers. Admin product form: weight required on create, cannot be
cleared on edit. Client portal new product page: new required weight field. There is no product import.
**Tests.** Unit `product-weight.unit.spec.ts` (create refused without weight or with 0, admin and
client; edit may change but not remove); `registered-fields.unit.spec.ts` (weight correction value
check). DB: a new product needs a weight and an edit cannot remove it (nothing written when refused);
products without weight are flagged once however often the sweep runs, and the marker closes when the
weight is entered.

## FIN-0012 Billable weight and units
**Change.** `backend/src/common/finance/order-metrics.ts`: `orderBillableMetrics(lines)` returns weight
= sum(product weight x quantity) (4 decimals), units = sum(quantity), SKU lines, and the products that
have no weight (reported, never guessed). The on-demand billing weight now comes from it. The fee
formula with weight and unit steps is FIN-0063 (a later milestone); until then the current fee keeps
counting SKU lines.
**Tests.** Unit `order-rules.unit.spec.ts`: sums; lines without weight reported.

## FIN-0013 Payment method and COD amount
**Change.** `backend/src/common/finance/order-payment.ts`: an order needs a payment method; a COD
order needs a COD amount above 0 (the amount comes from the item prices: price x quantity - discount).
Checked on create (admin, client portal, API), the import preview, edit (when payment or prices
change) and approve, so older orders without it cannot reach the warehouse. Prepaid and credit orders
need no COD amount. Every path already required a payment method (traced; none defaults it).
**Tests.** Unit `order-rules.unit.spec.ts` (missing method, COD 0 refused, prepaid/credit fine, COD
amount from lines); `oms-orders-validation-parity.unit.spec.ts` (a zero-priced COD order is refused
before anything is written; the same order as prepaid is accepted).

---

## Delegated decisions (D-024)
1. Old products without weight are flagged by a sweep at API start-up (once per product) with one
   summary notification, not one notification per product.
2. Editing an old product without a weight is still allowed when the weight is left out; once a
   weight exists it can be changed but never removed.
3. Old orders: the COD amount rule is also checked at approve, so an older COD order with no amount
   is stopped before the warehouse; existing orders are not changed.
4. The on-demand fee keeps counting SKU lines until the fee formula milestone (FIN-0063).
5. A COD order's amount comes from its item prices (as today); there is no separate COD amount field.

## Manual check (demo)
See the checklist in the Milestone 3 PR and PROGRESS-LOG.md.
