# Milestone 14: Permanent deletion of cancelled orders

Leaves: **FIN-0191** (who may delete; the client-portal delete is removed), **FIN-0189** (safety
conditions), **FIN-0190** (archive record; the COD is removed with the order).

Status: implemented 2026-12-03 under the working rule D-024; decisions D-014 (owner), D-040 (Q-31:
restored stock does not block) and D-041 (delegated details).

Schema (additive, migration `20270114120000_finance_m14_deleted_order_archive`): table
`oms_deleted_order_archive`, append-only (UPDATE and DELETE raise, same guard as `inventory_ledger`).

## Entry points traced (every delete path, and the service call each one makes)

| Where | Button / call | Before M14 | After M14 |
| --- | --- | --- | --- |
| Admin order page `/orders/oms/:id` | "Delete" -> `OmsApi.delete` -> `DELETE /oms/orders/:id` -> `OmsOrdersService.delete` (status check only, no audit) | any internal role except viewer | "Delete permanently" (super_admin, wh_manager, cancelled only) -> dialog -> `GET /oms/orders/:id/delete-check` and `DELETE /oms/orders/:id {reason}` -> `OmsOrderDeletionService.check` / `.deletePermanently` |
| Admin orders list row menu `/orders/oms` | same `OmsApi.delete` | same | same dialog and service |
| Admin batch page rows (`useOmsOrderRowActions`) | same `OmsApi.delete` | same | same dialog and service |
| Client portal sheet `/sheets` (Delivery orders tab) | "Delete" on draft / waiting -> `deleteClientOmsOrder` -> client `DELETE /oms/orders/:id` -> `ClientOmsOrdersService.removeUnconfirmed` -> shared delete (always failed: not cancelled) | broken | removed: a saved order shows only "Cancel order" with "Are you sure?" (`cancelClientOmsOrder`) |
| Client `DELETE /oms/orders/:id` (`ClientOmsOrdersController.remove`) | see above | unreachable | removed |
| Admin outbound `DELETE /outbound-orders/:id`; client outbound delete | `OutboundService.remove` | deleted a cancelled outbound of an OMS order | refused when linked to an OMS order |

`OmsOrdersService.delete` and `ClientOmsOrdersService.removeUnconfirmed` are removed, so
`OmsOrderDeletionService` is the only code that deletes an OMS order (outside test fixtures). The
database suite constructs that service and calls exactly `check` and `deletePermanently`.

Outbound deletes (`DELETE /outbound-orders/:id` -> `OutboundService.remove`, and the client portal
outbound delete -> `ClientOutboundOrdersService.removeUnapproved`) used to remove a cancelled outbound
linked to an OMS order, leaving the OMS order without its outbound. Both now refuse it (409, naming the
OMS order; D-041 point 11); the client check runs before its cancel. DB test "FIN-0189 an outbound
linked to an OMS order cannot be deleted on its own; the refusal names the OMS order" calls
`OutboundService.remove`.

---

## FIN-0191 Who may delete
**Change.** Only super_admin and wh_manager may delete (checked in the service, 403 otherwise); a reason of
3 to 500 characters is required (400). The admin shows "Delete permanently" only to those roles and
only on a cancelled order. The client endpoint, its service method and the client sheet's delete are
removed; `CLIENT_DELETABLE_OMS_STATUSES` is now empty (its old test changed on purpose: the milestone
removes client deletion).
**Tests.** Backend unit `m14-order-deletion.unit.spec.ts` (roles), `m14-no-client-delete.unit.spec.ts`
(no client DELETE route; one admin DELETE plus the check), `client-oms-order-lock.unit.spec.ts`; DB
"only super_admin and wh_manager may delete permanently; other roles are refused and nothing changes",
"a permanent deletion without a reason is refused"; admin `m14-delete-permanently.unit.spec.tsx`; client
`m14-no-order-delete.unit.spec.ts`; browser flows (list action; client offers only Cancel).

## FIN-0189 Safety conditions
**Change.** `omsOrderDeleteBlockers` lists every reason at once, in this order: not cancelled; on an
invoice or settlement line of the order or its outbound, any row including removed and uncharged
(settlement lines are added in Milestone 10, D-041); COD paid out, settled or credited; any return
(OMS return or WMS return order); a live carrier shipment (not superseded, created or pending; AWB
named); stock taken and not exactly put back (D-040). The dialog shows them before deleting; the
delete re-checks inside the transaction with the order row locked (`SELECT ... FOR UPDATE`) and
refuses with HTTP 409 naming them.
**Tests.** Unit (each condition alone, Q-31 netting); DB "each blocking condition refuses the deletion
and is named" (one refused case per condition, order unchanged, no archive row) and "an order whose
stock was exactly put back may be deleted; its outbound and ledger stay"; admin unit (dialog lists the
blocker, no reason box, Continue disabled); browser flow (dispatched then cancelled order).

## FIN-0190 Archive record; COD removed with the order
**Change.** One transaction: archive row (order number, client, statuses, cancellation reason and
actor, deletion reason and actor, time, JSON snapshot of order, lines, COD with adjustments, events,
batches, source allocations, cancellation and outbound) plus audit entry
`OMS_ORDER_DELETED_PERMANENTLY` (points at the archive id); then the order is deleted with its
dependants by cascade (lines, events, COD and adjustments, batch memberships, source allocations), and
its outbound too when it has no ledger rows, shipment, return order or document.
**Tests.** DB "deletion writes one archive row and one audit entry and removes the order with its COD"
(no row points at the order id afterwards), "the deleted-order archive is append-only"; browser flow
(delete from the order page with reason and "Are you sure?").

---

## Owner checklist (page -> steps -> expected)

| # | Page | Steps | Expected |
| --- | --- | --- | --- |
| 1 | Admin, cancelled order page | Click **Delete permanently** | Dialog explains what is removed and kept; reason box; **Continue** disabled |
| 2 | same dialog | Type 2 characters, then a real reason; **Continue** | Disabled until 3 characters; then "Are you sure? ORDER will be deleted permanently. This cannot be undone." |
| 3 | same dialog | **Yes, delete permanently** | Toast "ORDER was deleted permanently."; back on the orders list; the order is no longer found |
| 4 | Admin, order cancelled after dispatch | Click **Delete permanently** | Red box "This order cannot be deleted:" naming "Stock was taken from the warehouse ..."; no reason box; **Continue** disabled |
| 5 | Admin, orders list | Row menu of an open order, then of a cancelled order | No "Delete permanently" on the open order; on the cancelled one it opens the same dialog |
| 6 | Admin as finance / operator | Open a cancelled order | No "Delete permanently" button |
| 7 | Client portal, Sheets, Delivery orders | Row of a saved order | Only "Cancel order"; it asks "Are you sure you want to cancel this order?" and cancels (the order stays, cancelled) |

Playwright: `frontend/e2e/flows/m14-delete-cancelled-orders.spec.ts` covers rows 1-5 and 7; row 6 is
covered by the admin unit test and the DB role test.
