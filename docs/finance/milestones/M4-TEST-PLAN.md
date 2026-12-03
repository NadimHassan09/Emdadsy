# Milestone 4: COD lifecycle integrity

Leaves: **FIN-0054** (status model), **FIN-0044** (delivery revert invalidates), **FIN-0041** (one COD
on every delivered path), **FIN-0042** (generation failure visible and retryable), **FIN-0046** (return
and COD saved together), **FIN-0047** (return pending receipt keeps the COD), **FIN-0048** (return
rollback reverses, never deletes), **FIN-0049** (correction needs a reason), **FIN-0050** (partial
return), **FIN-0051** (one source of COD state), **FIN-0222** (partially delivered badge).

Status: implemented locally 2026-12-03 under the working rule D-024; delegated decisions in
DECISIONS.md D-028.

Schema (additive, migration `20261231130000_cod_lifecycle`): COD record statuses `invalidated` and
`settled`; `cod_records.invalidated_at / invalidated_by / invalidation_reason`;
`cod_adjustments.reverses_adjustment_id` (unique, links a counter-entry to the adjustment it cancels);
`oms_orders.cod_generation_error`.

All COD lifecycle changes live in `backend/src/modules/cod/cod-lifecycle.ts` and run inside the
caller's transaction.

---

## FIN-0054 / FIN-0051 Status model and one source of truth
**Change.** Staff still set only Pending and Available. `invalidated` and `settled` are system statuses
(`settled` will be written only by the Settled settlement in Milestone 10). Legacy Paid out is
read-only and shown as "Paid out before settlements". The order's `codStatus` is always derived from
the record (`legacyOrderCodStatus`). Invalidated and returned COD never count in totals; the client
COD report and the old client COD list hide invalidated records; the admin COD page has an
"Invalidated (delivery reverted)" card. Every change writes a `cod.status_changed` history event.
**Tests.** Unit `cod-lifecycle.unit.spec.ts`; DB "client COD report hides an invalidated COD"; admin
`m4-cod-lifecycle.unit.spec.tsx` (labels).

## FIN-0044 Delivery revert
**Change.** Reverting a delivered order marks its COD invalidated (reason, who, when), removes it from
the pending ledger and from the order; delivering again reactivates the same record as Pending.
A paid out or settled COD refuses the revert.
**Tests.** DB "a delivery revert invalidates the COD; delivering again reactivates the same record".

## FIN-0041 One COD on every delivered path
**Change.** Admin single, bulk, carrier webhook and polling all call `generateForDeliveredOrder`,
which returns the existing record (or reactivates an invalidated one) instead of creating a second.
**Tests.** DB "every delivered path creates the COD once" (one record, one event, ledger moved once).

## FIN-0042 Generation failure
**Change.** Amount 0, missing exchange rate or any database error: the order is marked failed with the
reason, finance writers get a "COD not created" notification, and the order page shows the reason
with **Retry COD** (finance writers only). Success clears the error.
**Tests.** DB "a failed COD generation is stored, notified and retried"; admin page source check.

## FIN-0046 / FIN-0047 / FIN-0050 Returns
**Change.** Completing a return, lowering the COD by the returned lines and marking it returned
(fully returned) are one transaction: if the COD change fails, the return stays not completed and
can be retried. A partial return lowers the current amount once per return and the COD stays
Pending. A return waiting for receipt does not touch the COD.
**Tests.** DB "a return whose COD change fails is not saved", "a partial return lowers the COD once and
keeps it pending", "a return waiting for receipt keeps the COD; delivered again keeps the same record".

## FIN-0048 Return rollback
**Change.** Rolling a return back keeps its COD adjustment and adds one linked counter-entry
(`reversesAdjustmentId`, idempotent); the order goes back before delivery, so the COD is invalidated
until it is delivered again.
**Tests.** DB "a rolled back return keeps its adjustment, adds one counter-entry and invalidates the
COD"; rollback unit spec updated to the new behaviour.

## FIN-0049 Manual correction
**Change.** A reason of at least 3 characters is required (no default); refused on paid out, settled,
returned and invalidated COD.
**Tests.** Unit DTO check; DB "a manual COD correction needs a reason and an active COD".

## FIN-0222 Partially delivered badge
**Change.** `isPartiallyDelivered`: a Delivered order with a completed return. Shown as a badge beside
Delivered in the admin orders list and order page, and the client orders list and order page.
**Tests.** Backend unit, admin render test, client source check.

---

## Browser check (owner)
See the checklist in the PR description.

## Delegated decisions
D-028 (DECISIONS.md).
