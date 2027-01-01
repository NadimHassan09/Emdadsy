# Decision log

Every business or design decision, with its context and the owner's approval. A decision is never
taken silently: an assumption stays an assumption until a decision here approves it.

Rules:
- One entry per decision, with a heading `## D-###` (three digits, never reused).
- `Status` is one of: `proposed`, `approved`, `rejected`, `superseded`.
- Only `approved` decisions may be relied on by a node marked done (the tree validator checks this).
- A changed decision is not edited in place: add a new entry that supersedes it, and set the old
  one to `superseded by D-###`.
- Problem-tree nodes reference decisions by ID in their `decisions` field.

## Template

```
## D-### Short title
- Status: proposed
- Date proposed: YYYY-MM-DD
- Tree nodes: FIN-####
- Context: what is being decided and why now.
- Options:
  1. Option A: consequences.
  2. Option B: consequences.
- Recommendation: option and reason (only when the evidence supports one).
- Decision: (filled when approved)
- Approved by / date: (owner, YYYY-MM-DD, where: prompt or message)
- Superseded by: (if any)
```

## D-001 One money model: settlements replace invoices, ledger and payouts
- Status: approved
- Date proposed: 2026-12-01
- Tree nodes: FIN-0091 (and its leaves FIN-0171..FIN-0175), FIN-0051, FIN-0062, FIN-0069,
  FIN-0130, FIN-0145
- Context: `develop` has cycle invoices, on-demand invoices and a client ledger with payouts
  (CAPABILITIES summary). They overlap, can charge the same order twice, and none implements the
  target settlement. Historical ledger balances do not match COD records (H-013).
- Options:
  1. Settlement is the only system of record for what Emdad and the client owe; cycle and
     on-demand invoices, the ledger balances and payout requests are retired (history kept read-only).
  2. Keep the ledger as the record and build settlements on top of it.
- Recommendation: option 1 (one source of truth; matches owner rule K section 3 "settlement
  replaces old invoices"); reuse proven pieces (fulfillment fee util, carrier cost, scrub).
- Decision: option 1. The settlement is the only system of record for what Emdad and each client
  owe one another. Cycle and on-demand invoice workflows, client ledger balances and payout request
  workflows are retired from active financial operations: they no longer generate, calculate or
  independently represent new obligations. Their historical records are kept read-only for
  reference and audit. No two systems may charge the same order or show conflicting balances.
- Approved by / date: owner, 2026-12-01, message approving "Option 1" after the Prompt 2 review
  (the same message added the COD rule recorded in TARGET.md R-011, R-017, R-018 and D-010, D-011).

## D-002 A COD record is never deleted
- Status: approved
- Date proposed: 2026-12-01
- Tree nodes: FIN-0044, FIN-0048, FIN-0054
- Context: delivery revert deletes the COD record; return rollback deletes its adjustment (CAP-12,
  CAP-14). Target R-012, I-07: invalidate, keep history.
- Options:
  1. Add an `invalidated` status (with reason, who, when); a new delivery reactivates the same
     record or creates a new one linked to the old.
  2. Keep deleting, rely on order events for history.
- Recommendation: option 1.
- Decision: option 1, one COD record per order: a delivery revert marks it `invalidated` (reason, who, when), excluded from every total; a later delivery reactivates the same record as Pending; every change stays in its status history. Never deleted.
- Approved by / date: owner, 2026-12-01, answers to the D-002 / D-006 / D-007 questions (P4).
- Refined by: D-014 (approved): the only exception is a COD deleted together with its permanently deleted cancelled order (archived first). D-013: a COD invalidated by a cancel is reactivated by the revert of that cancel.

## D-003 Correction of a Settled settlement
- Status: approved
- Date proposed: 2026-12-01
- Tree nodes: FIN-0099
- Context: R-073, Q-14.
- Options:
  1. Correction line in the client's next settlement, linked to the original line and with a reason
     (the original stays untouched).
  2. Standalone correction settlement linked to the original, issued and settled on its own.
- Recommendation: option 1 for everyday corrections (the client sees it where it is paid); option 2
  only on explicit request. Owner to choose.
- Decision: option 1, a correction line in the client's next settlement, linked to the original line,
  with a reason; the Settled settlement never changes. No carried-forward amounts (Q-19).
- Approved by / date: owner, 2026-12-02, answers to the plan decisions (P9).

## D-004 When the price of an order is fixed
- Status: approved
- Date proposed: 2026-12-01
- Tree nodes: FIN-0064, FIN-0032
- Context: R-023, Q-08. Shipping fee is locked at approval today; fulfillment fees are computed at
  invoice time from today's rules.
- Options:
  1. Fix both fees when the order leaves the warehouse (the chargeable moment, R-030).
  2. Fix at creation (shipping fee) and at leaving the warehouse (fulfillment fee).
  3. Fix both at creation.
- Recommendation: none yet (owner's commercial choice).
- Decision: option 1, both fees are fixed when the order leaves the warehouse. A mistake after that is
  corrected inside the settlement (shipping fee edit on a Draft or Issued settlement, FIN-0214, or a
  correction line).
- Approved by / date: owner, 2026-12-02, answers to the plan decisions (P9).

## D-005 Fulfillment fee formula
- Status: approved
- Date proposed: 2026-12-01
- Tree nodes: FIN-0063
- Context: P2 example (base 5 kg / 3 units, +$1 per extra 5 kg, +$1 per extra 3 units); Q-09a.
- Options:
  1. Started steps are charged in full (ceil); weight and unit increments both add; order weight =
     sum(product weight x quantity), units = sum(quantity).
  2. Only full steps are charged (floor).
- Recommendation: option 1 (same rounding as the shipping fee's `ceil_partial`).
- Decision: option 1.
- Approved by / date: owner, 2026-12-02 (P10).

## D-006 Cancelling an order after it left the warehouse
- Status: approved
- Date proposed: 2026-12-01
- Tree nodes: FIN-0077 (leaves FIN-0181..FIN-0187), FIN-0076, FIN-0094, FIN-0121, FIN-0165
- Context: admins can cancel from shipped / out for delivery (`oms/oms-order-transitions.ts:96-97`);
  397 historical cases (H-010). K: outside the warehouse an order is returned, not cancelled. P2: the
  fee stays chargeable once the order left.
- Options:
  1. Remove cancel from shipped / out for delivery; such orders go through the return flow.
  2. Keep the cancel but treat it as chargeable (fees charged, no COD).
  3. (Owner, P4) Keep the cancel at every stage before delivery, with a mandatory reason; a cancelled
     order is never eligible for settlement.
- Recommendation: option 1 (not chosen).
- Decision: option 3 (the owner's own rule, replacing options 1 and 2): cancelling an OMS order stays allowed after it left the warehouse (shipped, out for delivery), for mistakes, operational problems or test orders. Every staff cancellation requires a reason, stored in the order history and shown next to the order in the Admin OMS Orders page. A cancelled OMS order is never eligible for settlement, whatever stage it was cancelled from: no COD, no COD fee, no fulfillment fee, nothing from it in any settlement. This is an intentional rule; the reason is the audit trail. Internal carrier cost of such orders: D-012 (superseded by the owner's P5 meaning of Cancelled).
- Approved by / date: owner, 2026-12-01, answers to the D-002 / D-006 / D-007 questions (P4).
- Refined by: D-012 (approved, P6): cancel is an internal decision that the whole transaction is invalid; allowed even with a live carrier shipment, with confirmation and reason.

## D-007 Who may perform finance actions
- Status: approved
- Date proposed: 2026-12-01
- Tree nodes: FIN-0002
- Context: Q-01; COD mutations are open to every internal role except viewer (CAP-02).
- Options:
  1. Finance writes: super_admin, wh_manager, finance; reads: plus viewer; operators none.
  2. Finance writes: super_admin and finance only.
- Recommendation: none yet (organisational choice).
- Decision: option 1. Finance writes (COD Pending <-> Available, COD corrections, plans, settlements): super_admin, wh_manager, finance. Finance reads: the same plus viewer. wh_operator and inventory_controller: no finance access. "Authorized administrators and employees" in R-011 means these roles.
- Refined by: D-019 (operators may view COD and switch Pending <-> Available, nothing else).
- Approved by / date: owner, 2026-12-01, answers to the D-002 / D-006 / D-007 questions (P4).

## D-008 Settlement currency and rounding
- Status: approved
- Date proposed: 2026-12-01
- Tree nodes: FIN-0004, FIN-0005
- Context: Q-11, Q-12. The finance account is USD; SYP COD is converted at creation; fees refuse a
  currency mismatch.
- Options:
  1. Settlements in USD; non-USD amounts converted at a recorded rate when the amount is fixed;
     every line rounded half-up to 2 decimals; totals = sum of rounded lines.
  2. One settlement per currency.
- Recommendation: option 1.
- Decision (owner P8, currency): every client-facing amount is in **USD only**: COD, inbound,
  outbound and OMS order fees, shipping fee, subscription, COD fee, settlement lines and totals.
  **Carrier fees** (what the carrier charges Emdad) may be in USD or SYP; they are internal and never
  shown to the client. Rounding was not part of the answer: it stays open as Q-12 on FIN-0005 and is
  asked when that leaf is next (decision rule, D-017). How a new order entered in another currency is
  handled is asked on FIN-0004 when it is next.
- Approved by / date: owner, 2026-12-02, answers to the analysis-exit questions (P8).

## D-009 Missing values: safe default, marker, notification, bulk correction
- Status: approved
- Date proposed: 2026-12-01
- Tree nodes: FIN-0009
- Context: owner principle (K section 0, B2 approval): weight 0 / fee 0 as safe default, keep the
  "was missing" fact, notify admins, bulk correction. Applies to weight, shipping fee, carrier cost,
  payment method review.
- Options:
  1. One shared mechanism (marker per field + admin notification + filtered list + bulk edit).
  2. Per-field ad-hoc handling.
- Recommendation: option 1.
- Decision: option 1, one shared mechanism: safe default, a marker per field that keeps the fact the
  value was missing, admin notification, filtered list and bulk edit; never an invented value.
- Approved by / date: owner, 2026-12-02, answers to the analysis-exit questions (P8).

## D-010 How "settled" is represented on a COD record
- Status: approved
- Date proposed: 2026-12-01
- Tree nodes: FIN-0054, FIN-0105, FIN-0128
- Context: approved rule (TARGET.md R-017, R-018): staff move COD only between Pending and
  Available; "paid out / settled" is a consequence of the COD's settlement reaching Settled; a COD
  in a Settled settlement can never move back. Today `paid_out` is a manually editable status
  (`cod/dto/cod.dto.ts:79-82` accepts any status; detail page select and bulk "Set selected" offer
  it, `frontend/src/pages/OmsCodDetailPage.tsx:12-17`; only scan refuses it,
  `cod/cod-records.service.ts:723`), and a `paid_out` record can be set back to Pending or Available
  (`cod/cod-records.service.ts:760-830`). 605 historical records are `paid_out` without any
  settlement (H-012).
- Options:
  1. **Derived only.** The COD stores only Pending / Available (plus the system statuses of D-002).
     "Settled" is computed from the COD's link to a line of a Settled settlement. Pure, but every
     list, filter and total must join to settlements, and the lock exists only in application code.
  2. **System-written status, settlement link as the authority.** The COD keeps a link to its
     settlement line. When a settlement becomes Settled, the same database transaction sets its
     COD records to `settled` (recording settlement, time and actor). No API, page, bulk action or
     scan can write `settled`; a database guard refuses any status or amount change on a settled
     COD. The status history keeps every previous value.
- Recommendation: option 2. The settlement stays the proof, the COD page can filter and total
  quickly, and the lock holds even if a future code path forgets to check. Legacy `paid_out` records
  (no settlement) stay read-only, are shown as "Paid out before settlements", and are never eligible
  again (owner rule K section 3). If Q-16 ever allows undoing a Settled settlement, only that audited
  undo may release the lock.
- Decision: option 2. The COD keeps a link to its settlement line; when the settlement becomes Settled, the same database transaction sets its COD records to `settled` (settlement, time, actor). No API, page, bulk action or scan can write `settled`; a database guard refuses any status or amount change on a settled COD; the status history keeps every previous value. Legacy `paid_out` records without a settlement stay read-only, shown as "Paid out before settlements", never eligible again. Only an audited undo of a Settled settlement, if Q-16 ever allows one, may release the lock.
- Approved by / date: owner, 2026-12-01, message "D-010 is approved to be option 2, D-011 is approved to be option 1".

## D-011 Moving a COD back to Pending while it is in a Draft or Issued settlement
- Status: approved
- Date proposed: 2026-12-01
- Tree nodes: FIN-0106
- Context: staff may move Available -> Pending (R-011), and only an Available COD is eligible
  (R-063). A COD can sit in a Draft or Issued settlement that is not yet Settled. Moving it back to
  Pending there would leave a line that is no longer eligible, or change a statement the client can
  already see.
- Options:
  1. **Block** the change while the COD is on a non-removed line of a Draft or Issued settlement;
     the admin first removes the line (which frees it), then moves the COD to Pending.
  2. **Draft: allow and drop the line automatically** (with audit); **Issued: block.**
  3. **Allow in both;** the line is flagged and the settlement cannot be issued / settled until the
     flag is resolved.
- Recommendation: option 1: no statement changes as a side effect of a COD page action, and the
  admin sees exactly which settlement is affected.
- Decision: option 1. While a COD is on a non-removed line of a Draft or Issued settlement, moving it from Available to Pending is refused with a message naming that settlement; the admin first removes the line (which frees the COD), then changes it to Pending.
- Approved by / date: owner, 2026-12-01, message "D-010 is approved to be option 2, D-011 is approved to be option 1".

## D-012 Internal cancellation is independent of the carrier shipment
- Status: approved
- Date proposed: 2026-12-01 (rewritten twice; final owner rule P6)
- Tree nodes: FIN-0077, FIN-0181, FIN-0184, FIN-0186, FIN-0188, FIN-0193, FIN-0196, FIN-0197, FIN-0204
- Context: P5 defined Cancelled as an invalid transaction; the first proposal was to refuse cancel
  while a live carrier shipment exists. The owner rejected that (P6).
- Decision (business, owner P6):
  - An authorized admin or employee may cancel an OMS order at Shipped or Out for Delivery, **even
    when a carrier shipment is still associated with it**. The system never blocks a cancellation
    because of the carrier's state.
  - Every staff cancellation shows an explicit confirmation dialog and requires a reason.
  - Cancel means the employee decided the **entire OMS transaction is invalid** or was created
    incorrectly. It is not a shipment-status update. The internal cancellation decision and the
    external carrier shipment state are recorded separately.
  - A cancelled order has no active COD eligibility, fulfillment fee, COD fee or settlement
    eligibility; its related financial records are invalidated consistently, and enough history is
    kept to revert and audit.
  - A carrier cost or other consequence discovered afterwards is handled only by an explicitly
    recorded adjustment or correction in a settlement, with a description and reason. Cancelled
    orders are never turned back into billable orders and charges are never added silently.
- Approved by / date: owner, 2026-12-01, message finalising D-012..D-015, Q-27, Q-28 (P6).
- Implementation choices (proposed by analysis, not yet approved; see FIN-0196, FIN-0197):
  1. Each cancellation writes one **cancellation record** listing everything it changed (OMS and
     outbound statuses, released reservations, stock-restore movements, COD state before, shipment
     state seen), so the revert (D-013) can undo exactly that.
  2. Internal cancel no longer waits for or calls the carrier (today Sila cancel is requested first
     and blocks, `oms/oms-orders.service.ts:1887-1916`). The cancel dialog may offer a separate,
     optional "also ask the carrier to cancel" where the carrier supports it (Sila only; Babel has no
     cancel API); its result is recorded on the shipment, not on the order.
  3. A live shipment on a cancelled order is listed for staff follow-up; carrier events on a cancelled
     order are recorded but never change the order, COD or stock (today a carrier "delivered" or
     "returned" event can move a cancelled order back: Cancelled and Delivered share rank 4 in
     `shipping/shipping-tracking.service.ts:93-109` and `handleCarrierDeliveredEvent` does not check
     for cancelled, `shipping/shipping-auto-return.service.ts:873-1010`).
- Open: Q-29 (may a Delivered order be cancelled?).

## D-013 Reverting a cancellation restores the whole transaction
- Status: approved
- Date proposed: 2026-12-01
- Tree nodes: FIN-0185, FIN-0196
- Decision (business, owner P6): revert reverses the cancellation operation and restores the
  transaction to the state immediately before cancellation, across related entities, not just the
  OMS status: the outbound order, stock, COD and every other related record go back to their previous
  valid states. A COD that was valid because the order was delivered becomes valid and visible again;
  an order that was not delivered never gets a COD from a revert. Cancellation and revert are each one
  consistent transaction. Staff must give a reason; the full audit history is kept; the order then
  continues the normal lifecycle. Records that are no longer valid or were changed independently are
  not restored blindly. A permanently deleted order cannot be reverted.
- Approved by / date: owner, 2026-12-01 (P6).
- Implementation choices (proposed by analysis):
  1. Revert reads the cancellation record (D-012 choice 1) and **checks every item first**: stock still
     available at the original locations/lots to re-take or re-reserve, outbound and carrier shipment
     not changed since, COD not touched since, no newer order activity. If any check fails the revert
     is refused and the blockers are listed for staff; nothing is partially restored.
  2. Stock: the stock-restore movements of the cancel (Q-27) are reversed by new, distinct movements
     keyed to the revert, never by deleting ledger rows. Reservations are re-created, not revived.
  3. COD: only a COD that was valid at the moment of cancel and was invalidated **by that cancel** is
     reactivated (its invalidation reason distinguishes it from a delivery-revert invalidation, D-002).
  4. The preserved shipping fee and price snapshot stay as they were.
  5. A carrier shipment cancelled or rejected by the carrier meanwhile is not revived; the order is
     restored to the status that matches the shipment's real state (for example back to shipping
     details) and staff are told why.
- Existing behaviour to keep: restore of pre-cancel OMS/outbound status and re-reservation
  (`oms/oms-orders.service.ts:2034-2160`). 97 reverts in history, 12 back to shipped / out for
  delivery.

## D-014 Permanent deletion of a cancelled OMS order
- Status: approved
- Date proposed: 2026-12-01
- Tree nodes: FIN-0189, FIN-0190, FIN-0191
- Decision (business, owner P6): an order must be cancelled first. Permanent deletion is allowed only
  when **all** hold: the order is cancelled; it was never on any settlement line (including removed
  lines), and neither was its COD; it has no return of any kind; it has no live carrier shipment; its
  outbound order has no stock movement. Only super_admin and wh_manager may delete; the client portal
  offers no permanent deletion. Deletion produces a permanent audit record with what was deleted, the
  original cancellation reason, who deleted and the deletion reason. No COD or dependent record is
  left orphaned. After deletion the order cannot be reverted; a new order must be created. The safety
  conditions are not weakened without the owner's approval.
- Approved by / date: owner, 2026-12-01 (P6).
- Technical approach (delegated to analysis by the owner; recorded here, reviewable):
  - **Physical delete of the operational rows, plus a permanent archive record.** In one transaction:
    re-check every condition; write the archive record; delete the OMS order and its dependants (lines,
    events, COD record and adjustments, batch memberships, inbound source allocations); delete the
    linked outbound order too when it has no ledger rows and no carrier shipment (otherwise it stays,
    cancelled, so ledger and carrier history keep their reference).
  - **Archive in a dedicated append-only table** (one row per deleted order: order number, client,
    statuses, cancellation reason and actor, deletion reason and actor, time, and a JSON snapshot of
    the order, lines, COD and its history, events and the cancellation record) **plus** an
    `audit_logs` entry. Not `audit_logs` alone: it has a 730-day retention window after which entries
    are hidden from queries and partitions may be detached
    (`audit-logs/audit-log-policy.config.ts:30`, `audit-logs/audit-logs.service.ts:340, 452-454`).
  - The archive is evidence only and is never used to restore an order.
  - Why not soft delete: the invalid transaction would stay in every operational table and every
    query, total and export would have to exclude it forever; physical delete with an archive meets
    "removed from the operational system" and keeps the audit.
- Resolved: Q-31 (the "no stock movement" condition versus the stock restoration of Q-27): owner P9 said yes; the exact rule is D-040 (Milestone 14).

## D-015 Client cancellation and undo
- Status: approved
- Date proposed: 2026-12-01
- Tree nodes: FIN-0187, FIN-0192
- Decision (owner P6): a client cancels its own OMS order without a reason while it is **Waiting for
  Confirmation** or **Waiting for Admin Approval**; an optional reason may be given, never required.
  The client can undo only cancellations initiated by that client, and only back into those two
  pre-approval stages. After admin approval the client can neither cancel nor revert in the client
  portal; staff handle it under the staff rules (confirmation dialog, mandatory reason). Enforced in
  the backend, not only the UI. Client confirmation asks "Are you sure?".
- Approved by / date: owner, 2026-12-01 (P6).
- Exact enforcement (analysis):
  - Statuses: `waiting_for_confirmation`, `confirmed_waiting_for_admin_approval`, and legacy
    `pending_approval` treated as Waiting for Admin Approval. Admin approval moves the order to
    `processing`; from then on every client cancel and client undo is refused.
  - Actor: a client token (`typ: client`, roles `client_admin` / `client_staff`); checks in the
    service and the transition table, both server-side.
  - Undo: allowed only when the cancellation was made by a user of the same client company (recorded
    actor), never for a staff cancel or an admin rejection, and only when the restored status is one of
    the two stages. "Same client" is read as the client company, not the individual user (any user of
    that client may undo); say if it must be the same user.
  - Today the undo checks only the restored status (`oms/oms-cancel-revert.ts:146-148`).

## D-016 Carrier event handling model (Q-28)
- Status: approved
- Date proposed: 2026-12-01 (revised the same day from the carriers' official documentation)
- Tree nodes: FIN-0198 (leaves FIN-0199..FIN-0203, FIN-0205..FIN-0209)
- Context: owner rule P6: a carrier cancellation is not an internal cancellation and must never by
  itself cancel the OMS order, restore stock or change COD. Evidence: CAPABILITIES.md CAP-51
  (official Sila and Babel documentation, stored events, our code).
- What the documentation settles:
  - **Sila:** `cancelled` can only happen before the courier receives the parcel (case 1). After
    receipt Sila refuses cancellation; the documented path is a return request, ending in `returned`
    (case 2 is a return, never a cancel). `lost_compensated` is a separate final outcome.
  - **Babel:** never sends a cancellation event; a cancellation (ours through `deleteShipment`, or
    in the merchant portal) is seen only as tracking "Shipment not found". Possession is known from the
    status code: `Created` = not yet in Babel's network; `ArrivedToHub` and later = with Babel. A
    refused delivery goes DeliveryFailed -> CreatedFollowupShipment (followupType return, new AWB) ->
    ReturnedToSender. `Disposed` and `ShipmentLost` are separate final outcomes.
  - **Fatih Cargo:** cancel only while `pending` (not yet picked up); after pickup only a return
    request, ending in `returning` / `returned`. `canceled` therefore always means "before pickup".
    `lost` / `damaged` are final outcomes. Statuses can go backwards (`delivered` -> `in_transit`).
  - **Sena Express:** no merchant cancel API; `cancelled` exists but when it can happen relative to
    pickup is not documented. Pickup is visible (`merchant_pickup_scanned`, `picked_up`); refusal at the
    door is `reverse_return`; lost / damaged / delivered with issues / COD mismatch are separate outcomes.
  - **Deliveroo Joud:** no status list, webhook or cancel endpoint documented.
- Possession per carrier (handover evidence):

  | Carrier | Not yet with the carrier | With the carrier | Cancel possible |
  | --- | --- | --- | --- |
  | Sila | draft, new, awaiting_merchant, pending, ready_for_pickup | received_by_courier and later | only before courier receipt (`PUT /cancel`) |
  | Babel | `Created` ("waiting for pickup from the merchant") | `Created` "received", ArrivedToHub and later | `deleteShipment` (window not documented) |
  | Fatih | pending | in_transit and later | only `pending` (`POST /cancel`) |
  | Sena | pending, awaiting_pickup, awaiting_address_confirmation, on_hold, customer_confirmed | merchant_pickup_scanned, picked_up, warehouse_pickup_received and later | no merchant API |
  | Joud | not documented | not documented | not documented |

- Proposed model:
  1. Record every carrier event as received (already done) and classify it: **pre-handover**,
     **post-handover**, or **ambiguous**.
  2. Handover evidence: Sila status `received_by_courier` or later in the list; Babel status code
     after `Created` (ArrivedToHub, EnRoute, OutForDelivery, ...); or our own warehouse dispatch.
  3. **Case 1, pre-handover cancel or rejection** (Sila `cancelled` with courier_cancel confirmed /
     already / not_needed; Babel "not found" while still `Created` and we asked `deleteShipment`):
     mark the shipment cancelled and unlink it, return the order to shipping details, notify staff to
     re-ship or decide. The OMS order stays valid; no stock or COD change.
  4. **Case 2, post-handover** (Babel DeliveryFailed / return follow-up / ReturnedToSender; Sila
     return request / `returned`; Sila `failed`): the order follows the return lifecycle (return
     pending receipt, then returned when our warehouse receives it). A carrier event never cancels
     the order.
  5. **Case 3, ambiguous, staff decide** (record, flag the shipment, notify; no automatic change):
     Babel "Shipment not found" that we did not cause, or after `Created`; Babel `Disposed`,
     `ShipmentLost`; Sila `lost_compensated`; Sila `cancelled` with `pending_confirmation`; Sila
     `processing` with a cancel; Fatih `lost` / `damaged`; Sena `cancelled` after pickup,
     `shipment_lost`, `shipment_damaged`, `delivered_with_issues`, `cod_mismatch`,
     `under_investigation`, free-text statuses; any status the mapping does not know; Joud status text
     containing "cancel"; every event on an internally cancelled order.
  5a. **Carrier status corrections** (superseded by the owner's clarification below): while the
     carrier manages the shipment, its status updates are applied normally, including corrections of
     a previously reported Delivered (for example Delivered -> in transit -> return). No automatic rule
     blocks them.
  6. Our own carrier cancel (optional step of D-012) uses Sila `PUT /cancel`, Babel
     `deleteShipment` and Fatih `POST /cancel`; Sena and Joud have no cancel API (staff cancel in the
     carrier portal and record it). The result is recorded on the shipment only.
- Still open (minor, handled as ambiguous until known): Deliveroo Joud publishes no status list;
  when Babel allows `deleteShipment`; Sila `processing` in terms of possession; when Sena `cancelled`
  can happen; Sena `GET /shipment-statuses` (needs an API key) may add descriptions.
- Decision: approved, with the owner's clarification (P7):
  - **Normal operation:** as long as the shipment is managed by the carrier, its webhooks (and our
    polling of the same carrier) keep updating the shipment and OMS order status from the carrier's
    latest events, **including corrections of a previously reported Delivered** and a later move into
    a return. The system does not reject such updates because the order was Delivered before, and
    staff do not have to handle every carrier correction by hand. The consequences follow the normal
    lifecycle (for example leaving Delivered invalidates the COD under D-002; delivered again
    reactivates it).
  - **Exceptional operation:** from the Order Details page an authorized admin can disable carrier
    update processing for **one shipment** when its carrier updates are unreliable. From then on
    incoming carrier events no longer change that shipment or its OMS order; staff manage its status
    manually. It never disables the carrier integration or affects other shipments. Event history is
    kept, and who disabled it and when is recorded.
  - Unchanged from the proposal: case 1 / case 2 / case 3 classification; a carrier event never
    cancels an OMS order internally (R-039); events on an internally cancelled order are recorded
    only.
- Approved by / date: owner, 2026-12-01, message approving D-016 with the webhook clarification (P7).
- Implementation notes (analysis; confirm with Q-34): "webhook processing" is read as **all incoming
  carrier updates** for that shipment, webhooks and our polling alike, because Babel and Sila updates
  also arrive by polling (`shipping/shipping-sync.scheduler.ts:24`); otherwise the switch would not
  stop them. Disabled events are still stored with a "not applied: carrier updates disabled" marker.
  Today the tracking code blocks lower-rank updates once an order is delivered or returned
  (`shipping/shipping-tracking.service.ts:306-317`), which contradicts normal operation (FIN-0208).
- Open: Q-33 (a carrier correction of Delivered when its COD is already Available or on a settlement
  line), Q-34 (scope, roles and re-enable of the per-shipment switch).

## D-017 Decision management and analysis exit
- Status: approved
- Date proposed: 2026-12-01
- Tree nodes: ROOT
- Context: after the analysis of P2..P7 the owner asked for a finite process: clear exit criteria and a
  rule that keeps questions from interrupting implementation.
- Decision: the decision rule and the analysis exit criteria in METHODOLOGY.md ("Decision rule",
  "Analysis exit and implementation start"); Milestone 1 = FIN-0007, FIN-0002, FIN-0043.
- Approved by / date: owner, 2026-12-01 ("Approve the plan").

## D-018 CI gates for the finance suite and the problem tree
- Status: approved
- Date proposed: 2026-12-01
- Tree nodes: FIN-0007, FIN-0008
- Context: Definition of Done needs database tests in CI; the tree must stay valid.
- Decision: add the npm script `test:integration:finance`, run by the `backend-db` job of
  `.github/workflows/ci.yml`, and a step running `node --test docs/finance/tools` and
  `node docs/finance/tools/tree.mjs check` inside the "CI result" gate.
- Approved by / date: owner, 2026-12-02, answers to the analysis-exit questions (P8).

## D-019 Operators and COD status
- Status: approved
- Date proposed: 2026-12-01
- Tree nodes: FIN-0002, FIN-0043
- Context: today `wh_operator` sees and uses the admin COD page and scan screen
  (`frontend/src/lib/rbac.ts:153-159`); D-007 removed all finance access from operators, while R-011
  speaks of "authorized administrators and employees".
- Decision: `wh_operator` may view COD records and switch them between Pending and Available (single,
  bulk and scan, with the same confirmation); nothing else in finance (no COD amount corrections, no
  plans, no settlements, no exports beyond what the COD page shows). `inventory_controller` stays with
  no finance access. Supersedes the operator part of D-007.
- Approved by / date: owner, 2026-12-02, answers to the analysis-exit questions (P8).

## D-020 Working alone: process permissions and the go-live switch
- Status: approved
- Date proposed: 2026-12-02
- Tree nodes: FIN-0212 (and every milestone)
- Context: PLAN.md sections 3 and 5 (P1..P6, R1).
- Decision: P1 one PR per milestone to `develop` without asking, never merged by me; P2 admin and
  client test dependencies installed in a throwaway container; P3 test users and data in the demo
  database; P4 demo containers rebuilt after changes; P5 additive migrations; P6 continue with
  unblocked leaves and batch questions. R1: settlements built behind an off-by-default switch, turned
  on together with the retirement of the old systems at a go-live date the owner chooses.
- Approved by / date: owner, 2026-12-02 (P9).

## D-021 Carrier cost currency and shipping profitability
- Status: approved
- Date proposed: 2026-12-02
- Tree nodes: FIN-0004, FIN-0033, FIN-0038, FIN-0213, FIN-0214
- Context: Q-11; refines D-008.
- Decision: every amount between Emdad and a trader is USD only; a new order in another currency is
  refused. A carrier cost may be USD or SYP. An SYP cost keeps its original SYP amount and its USD
  equivalent from a reliable exchange-rate source; both are stored, the original is never replaced.
  Admins see, per order and per settlement, the shipping fee charged versus the carrier cost in USD
  (loss or low margin visible) and may edit the shipping fee charged for an order while processing a
  Draft or Issued settlement, with the change reflected in the settlement. Never shown to the trader.
  Rate source, which day's rate, and source unavailable: Q-38.
- Approved by / date: owner, 2026-12-02 (P9).

## D-022 Scope removed: settlement requests and volume charging; templates retired
- Status: approved
- Date proposed: 2026-12-02
- Tree nodes: FIN-0110..FIN-0113, FIN-0152, FIN-0153, FIN-0065
- Context: Q-17, Q-20, Q-07.
- Decision: the client settlement request is not built (traders ask the admin outside the system);
  payout requests are still retired (FIN-0174). Volume is never charged; no weight-to-volume factor.
  Plan templates and the separate "New plan" workflow are retired; a plan is created only with the
  company. Companies without a plan get a zero plan with a 30-day cycle in historical remediation.
- Approved by / date: owner, 2026-12-02 (P9).

## D-023 Carrier updates by webhook only; manual exchange rate
- Status: approved
- Date proposed: 2026-12-02
- Tree nodes: FIN-0208, FIN-0209, FIN-0219, FIN-0220, FIN-0213, FIN-0221
- Context: Q-33, Q-34, Q-38.
- Decision: carriers update orders only through webhooks; status polling is removed. Webhooks can be
  disabled per carrier (Carriers page) and per order (Order details); setting a COD to Available
  disables them for that order automatically, because Available means the cash was received. The SYP
  rate for a carrier cost is entered by an admin; the automatic exchange-rate module is retired.
- Approved by / date: owner, 2026-12-02 (P10).

## D-024 Working rule for the remaining milestones
- Status: approved
- Date proposed: 2026-12-02
- Context: owner P10; about 9 hours for M1..M16.
- Decision: at most 0-5 questions per milestone, only ones that change everything; everything else is
  assumed from approved decisions, the target and system capabilities (COD collection from carriers
  and payments to traders happen outside the system) and recorded as a delegated assumption. Between
  two simple options, the simpler and safer one. Milestones stay scope-specific and easy to test.
- Approved by / date: owner, 2026-12-02 (P10).

## D-025 Milestone 2 delegated decisions
- Status: approved
- Date proposed: 2026-12-02
- Tree nodes: FIN-0006, FIN-0009, FIN-0211, FIN-0003, FIN-0005
- Decision: (1) a financial change and its audit row are saved together or not at all; (2) missing
  values use one shared marker table, and a correction is written only for fields a milestone
  registers; (3) the Needs attention page is for finance writers (super_admin, wh_manager, finance);
  (4) plans keep their current audit until the plan milestone; (5) the old `client/finances`
  endpoints are left until the old systems are retired; (6) COD export amounts show 2 decimals.
- Approved by / date: delegated by the owner's working rule D-024, 2026-12-02.


## D-026 Milestone 3 delegated decisions
- Status: approved
- Date proposed: 2026-12-03
- Tree nodes: FIN-0011, FIN-0012, FIN-0013
- Decision: (1) products already received but never measured are listed once by a sweep at API
  start-up, with one summary notification; (2) the measuring row is closed from the product edit
  form (it needs four values, not one); (3) the measuring notification goes to super_admin,
  wh_manager and wh_operator; the Needs attention page stays for super_admin, wh_manager and
  finance; (4) orders created before this milestone are not changed and their approval is not
  blocked by measurements (their outbound is made from the approved order); a new OMS or outbound
  order is refused; (5) the order amount rule is also checked at approve, so an older order with
  amount 0 cannot reach the warehouse; (6) the on-demand fee keeps counting SKU lines until FIN-0063;
  (7) a COD order's amount comes from its item prices, with no separate field.
- Approved by / date: delegated by the owner's working rule D-024, 2026-12-03.

## D-027 Weight and dimensions are measured by the warehouse; order amount above 0
- Status: approved
- Date proposed: 2026-12-03
- Tree nodes: FIN-0011, FIN-0013
- Context: owner review of PR #29 (Milestone 3). A new product is often created before the goods
  reach the warehouse, and the client's weight and dimensions cannot be trusted; requiring them at
  creation would block the first inbound order (a deadlock).
- Decision: the client never enters weight or dimensions. Staff may create a product with or
  without them. A product without weight, length, width and height (all above 0) can be used on
  inbound orders only. When its first inbound order is completed it is listed on Needs attention
  for warehouse staff to measure; entering the values on the product edit form closes the row and
  the product can then be used on OMS and outbound orders. Once entered they can be changed but not
  removed. Every order needs an amount above 0 (a COD of 0 or below is never accepted, from the
  client or from staff), whatever its payment method. (Changed by D-159: a prepaid order needs no amount.)
- Approved by / date: owner, 2026-12-03 (PR #29 review).

## D-028 Milestone 4 delegated decisions
- Status: approved
- Date proposed: 2026-12-03
- Tree nodes: FIN-0041, FIN-0042, FIN-0044, FIN-0046, FIN-0047, FIN-0048, FIN-0049, FIN-0050, FIN-0051, FIN-0054, FIN-0222
- Decision: (1) `invalidated` and `settled` are new COD record statuses written only by the system;
  staff still set only Pending and Available (FIN-0043); (2) a delivery revert, or a return rolled
  back to before delivery, marks the record invalidated with reason, who and when; it is never
  deleted, leaves every total and the client COD views, and a later delivery brings the same record
  back as Pending (D-002); (3) a rolled back return keeps its COD adjustment and adds one linked
  counter-entry (never a delete); (4) a paid out (legacy) or settled COD is locked: revert, return
  and manual correction are refused with a clear message; (5) every COD generation failure stores its
  reason on the order (`codGenerationError`), notifies finance writers (super_admin, finance) and is
  retried with Retry COD by a finance writer; (6) a return's COD change runs in the same transaction
  as the return completion, so a COD error leaves the return not completed and visible for retry;
  (7) the order's legacy `codStatus` is always derived from the COD record (D-001) and is empty for a
  returned or invalidated COD; (8) a manual correction needs a reason of at least 3 characters and is
  refused on a returned or invalidated COD as well; (9) "Partially delivered" is a badge on a
  Delivered order with at least one completed return, in admin and client lists and details; the
  status stays Delivered; (10) the old client finance COD list (retired in Milestone 13) hides
  invalidated records from clients; its pending balance already counts only Pending.
  (11) Owner review fixes: the COD record page has a **Correct amount** form (new amount and reason;
  finance writers only, Pending or Available COD only) and a correction must leave the COD above 0
  (D-027); a return of a lot-tracked product finds the shipped lot from the picking ledger when the
  reservation was already released (the latest picked lot is used).

## D-029 Milestone 5 delegated decisions
- Status: approved
- Date proposed: 2026-12-03
- Tree nodes: FIN-0022, FIN-0023, FIN-0024, FIN-0031, FIN-0026..FIN-0030, FIN-0032, FIN-0033,
  FIN-0035, FIN-0213, FIN-0036, FIN-0037, FIN-0038, FIN-0039
- Note: D-028 is reserved for Milestone 4, built in parallel.
- Decision: (1) a pricing group's area category is a display label only; the group uses its own
  weight policy when all three values (included kg, increment kg, charge per increment) are set,
  otherwise the global policy; (2) when the fee cannot be calculated a fee already entered by staff
  is kept; the fee is fixed when the order leaves the warehouse even when it is 0 with a marker;
  (3) a missing carrier cost is flagged at dispatch only for orders with a carrier shipment, and the
  marker closes itself when the cost or the rate arrives; (4) the admin's SYP rate is SYP per 1 USD in
  the same pound unit as the carrier amount; on-demand billing keeps the old platform rate for a
  carrier SYP cost without an admin rate until FIN-0221 retires it; (5) the block on fee and carrier
  cost edits once the order is in a Settled settlement arrives with settlements (Milestone 10);
  until then edits need a reason and are audited; (6) the five entry points are verified by unit
  regression guards plus the shared database fee-step tests; (7) existing adjust-fee tests got a
  reason added (no assertion removed) and the bulk fee edit needs a reason per row or a common one.
- Approved by / date: delegated by the owner's working rule D-024, 2026-12-03.

## D-030 Milestone 8 delegated decisions
- Status: approved
- Date proposed: 2026-12-03
- Tree nodes: FIN-0061, FIN-0062, FIN-0063, FIN-0064, FIN-0065, FIN-0066, FIN-0068, FIN-0069, FIN-0070, FIN-0082, FIN-0083, FIN-0129, FIN-0144, FIN-0215
- Decision: (1) fee formula (Q-09a, D-005): a started weight or unit step is charged in full and the
  weight and unit increments both add; a step size of 0 charges no step; (2) a price change applies
  the old price to every order that already left the warehouse (Q-37): the fee and the applied rule
  are stored once per order in `order_fee_snapshots` when the outbound becomes shipped or delivered,
  or the inbound completes; an OMS-linked outbound is charged once, as OMS (Q-21); (3) the COD fee
  rate is stored in the same snapshot; the COD fee itself is computed on the current collected amount
  when the COD is Available (Q-10) by the settlement (Milestone 10); (4) suspended company (Q-39,
  simpler and safer option): the subscription keeps accruing, cycle renewal never lifts or downgrades
  a suspension, no waiver logic; clients of a suspended company may sign in but every write is refused
  (`COMPANY_SUSPENDED`) except their own session under `/client/auth/`; the API key refuses with the
  same reason; (5) plan change mid-cycle (FIN-0068 interim): until Milestone 10 builds settlements, a
  price change writes one `billing_plan_changes` row with `settlement_status = pending`, the old and new
  prices and the warning text, plus a `finance.plan.changed` audit row; Milestone 10 turns the pending
  rows into Draft settlements; saving the same prices records nothing; the current cycle keeps its
  subscription, the next cycle uses the new one; (6) plans created before Milestone 8 have no order
  rules: they read as zero rules (charging nothing) until an admin enters them, and this is never
  silent: at start-up (the FIN-0011 sweep pattern) each active plan without rules gets one open
  missing-value marker in Finance > Needs attention (`billing_plan.fee_rules`, reason "the plan needs
  its Milestone 8 order fee rates", linking to the plan edit page) and finance writers are notified
  (FIN-0009); saving the plan's rates closes the marker with the admin who saved them (leader review,
  2026-12-03); (7) an inbound product without a weight counts 0 kg and the snapshot flags the line
  (`unmeasuredLines`), it is never guessed (FIN-0012); (8) the operational gate needs an active
  company and an active plan, no current cycle (first part of FIN-0069); the cutover ledger-account
  branch stays until Milestone 13 (FIN-0173); (9) the templates page and the separate New plan page
  are retired and redirect (`/billing/templates` to the plans list, `/billing/plans/new` to Clients,
  New company); a company without a plan gets one from its plan edit page; (10) the reserved-volume
  panel stays informational, never charged (Q-20); (11) every new company-scoped table
  (`billing_plan_fee_rules`, which now carries `company_id`, `billing_plan_changes`,
  `order_fee_snapshots`) gets the standard row-level security of FIN-0211 (the three policies, ENABLE
  and FORCE, as `finance_missing_values`), guarded by the FIN-0211 unit test and the finance
  database suite; the client allow-list (FIN-0003) still applies on top (leader review, 2026-12-03).
  Their policies use `fn_finance_is_internal_role()`, whose role list is exactly the app's
  `INTERNAL_ROLES` (super_admin, wh_manager, wh_operator, finance, viewer, inventory_controller), so a
  fee or marker written while a viewer or inventory_controller action runs is never refused; the
  shared `fn_is_internal_role()` of the older tables is unchanged. `finance_missing_values` had the
  same gap and is fixed by the new migration `20270120120000_finance_rls_internal_roles` (the old
  migration is not edited). A unit guard keeps the role list equal to `INTERNAL_ROLES`, and a database
  case proves it with a temporary role without superuser or BYPASSRLS.
- Approved by / date: delegated by the owner's working rule D-024, 2026-12-03.

## D-040 Restored stock does not block a permanent deletion (Q-31)
- Status: approved
- Date proposed: 2026-12-03
- Tree nodes: FIN-0189
- Context: D-014 requires "no stock movement on its outbound order"; R-038 (Milestone 7) restores the
  stock of an order cancelled after dispatch, so a strict reading would make every such order
  undeletable. The owner answered Q-31 "yes" (P9).
- Decision: the condition holds when every stock movement of the linked outbound is exactly reversed:
  for each product, lot and location, the quantity taken out (`from_location`) equals the quantity
  put back (`to_location`) in the inventory ledger rows of that outbound. A move inside the warehouse
  followed by a dispatch is still stock taken. When the order is deleted, the outbound order and all
  its ledger rows stay (cancelled), so the stock history keeps its reference; the archive row records
  `outbound_deleted = false`. Every other D-014 condition is unchanged.
- Approved by / date: owner answer to Q-31 (P9, 2026-12-02); exact rule delegated by the working
  rule D-024, 2026-12-03.

## D-041 Milestone 14 delegated decisions
- Status: approved
- Date proposed: 2026-12-03
- Tree nodes: FIN-0189, FIN-0190, FIN-0191
- Decision: (1) until settlements exist (Milestone 10), "was on a settlement line" is checked on the
  on-demand invoice order items of the order or its outbound, **any** row (active or removed, charged or
  informational); Milestone 10 must add its settlement lines (order and COD) to the same check
  (`omsOrderDeleteBlockers`) with a test; (2) the COD condition blocks a COD that is paid out (legacy),
  settled, or credited to the client's account (financial transaction written); a Pending, Available,
  returned or invalidated COD is removed with the order; (3) a "live carrier shipment" is one that is not
  superseded and is `created` or `pending` (the rule billing already uses); a failed or superseded
  shipment does not block, but it keeps the outbound; (4) the outbound order is deleted with the order
  only when it has no ledger rows, no carrier shipment of any status, no return order and no
  document; otherwise it stays cancelled; (5) the deletion reason is required, 3 to 500 characters
  (same minimum as the COD correction, D-028); (6) the refusal names every blocking condition at once,
  both in the dialog before deleting (`GET /oms/orders/:id/delete-check`) and in the error of
  `DELETE /oms/orders/:id`, which re-checks inside the deleting transaction with the order row locked;
  (7) the archive is the append-only table `oms_deleted_order_archive` (UPDATE and DELETE raise), with
  no screen yet: it is evidence read by support from the database or the audit log entry
  `OMS_ORDER_DELETED_PERMANENTLY` that points at it; (8) the cancellation reason in the archive comes
  from the `oms.cancelled` event (`payload.reason`), empty until staff cancellation reasons arrive
  (Milestone 7); (9) the admin offers "Delete permanently" on the order page, the orders list row menu
  and the batch page rows (no bulk delete exists, none added), shown only to super_admin and
  wh_manager on a cancelled order; (10) the client portal sheet offers only "Cancel order" (with
  "Are you sure?") for a saved order; its delete call and the client `DELETE /oms/orders/:id`
  endpoint are removed. (11) an outbound order linked to an OMS order is never deleted on its own: the admin
  `DELETE /outbound-orders/:id` and the client portal outbound delete refuse it (409, naming the OMS
  order; the client check runs before its cancel, so nothing changes); the OMS order is deleted
  permanently instead.
- Approved by / date: delegated by the owner's working rule D-024, 2026-12-03.

## D-050 Carrier event classification (Milestone 6)
- Status: approved
- Date proposed: 2026-12-03
- Tree nodes: FIN-0199, FIN-0203, FIN-0205, FIN-0207
- Context: D-016 defines three cases (pre-handover, post-handover, ambiguous); the carriers' documents
  (CAPABILITIES.md CAP-51) give each status's meaning.
- Decision: every carrier event is classified before it may change anything, by a pure function
  (`backend/src/modules/shipping/carrier-event-classification.ts`) that holds each carrier's documented
  vocabulary (Sila 19 statuses, Babel 12 codes, Fatih v2 8 statuses, Sena 23 documented codes; Joud
  has none). In order: (1) a documented unclear outcome is **ambiguous** (Sila `processing`,
  `lost_compensated`, and the undocumented `rejected` / `undelivered`; Babel `Disposed`,
  `ShipmentLost`; Fatih `lost`, `damaged`; Sena `shipment_lost`, `shipment_damaged`,
  `delivered_with_issues`, `cod_mismatch`, `under_investigation`, `out_of_delivery_area`); (2) a status
  the carrier does not document and the adapter does not understand either (normalized `unknown`) is
  ambiguous; (3) a cancel is ambiguous after handover, for any Joud cancel text, and for a Sila cancel
  still pending courier confirmation; before handover it is pre-handover; (4) a problem event (failed,
  return) before our dispatch is pre-handover (D-016 case 1, the existing unlink), unless the carrier
  earlier reported having the parcel (then ambiguous); (5) otherwise the status's documented possession
  decides, then our dispatch. Handover evidence = our warehouse dispatch, or the shipment's previous
  carrier status being a "carrier has it" status. The class and its reason are stored on the event
  (`carrier_shipment_events.classification`, `classification_reason`). The Sila mapper now maps every
  official status and turns undocumented values into `unknown` (they used to become delivery failed or
  in transit); the Sena mapper maps the pickup and return-stage codes and turns lost / damaged / problem
  outcomes into `unknown` (they used to become delivery failed). Both changes are deliberate and the
  old tests were changed with them.
- Approved by / date: delegated by the owner's working rule D-024, 2026-12-03.

## D-051 What an ambiguous or recorded-only carrier event does (Milestone 6)
- Status: approved
- Date proposed: 2026-12-03
- Tree nodes: FIN-0199, FIN-0200, FIN-0201, FIN-0202
- Decision: (1) an ambiguous event is stored with `needs_review = true`, an order event
  `carrier.tracking.<status>` (payload `recordedOnly`, `flagged`), and an in-app notification
  (`carrier_event_flagged`) to every active super_admin and wh_manager; the order, outbound, COD,
  returns and shipment do not change; (2) **a carrier event never cancels the order** (FIN-0201): the
  old paths that cancelled the OMS order on an unsolicited Sila cancel, or set failed delivery on any
  other carrier's cancel after dispatch, are removed; such a cancel is ambiguous; (3) every event on a
  cancelled order is recorded only and flagged (FIN-0200), whatever it says; (4) a pre-handover cancel
  or rejection keeps the existing unlink (shipment superseded, order back to shipping details, batch row
  flagged), and never cancels the order (FIN-0202); (5) a flagged event is cleared by "Mark as reviewed"
  on the order page (super_admin, wh_manager), which records who and when; it changes nothing else.
- Approved by / date: delegated by the owner's working rule D-024, 2026-12-03.

## D-052 The "stop carrier updates" switch (Milestone 6; Q-34 per D-023)
- Status: approved
- Date proposed: 2026-12-03
- Tree nodes: FIN-0209
- Context: the plan's leaf says "per shipment"; the owner's later D-023 says "per order" and "setting a
  COD to Available disables them for that order automatically"; Q-34 is answered by D-023 (webhooks
  only, switch per carrier and per order). D-023 wins over the plan's recommendations.
- Decision: (1) the switch is **per order** (`oms_orders.carrier_updates_disabled_*`), so it survives a
  replaced shipment; (2) super_admin and wh_manager only, reason 3 to 500 characters, "Are you sure?",
  audit entries `OMS_CARRIER_UPDATES_DISABLED` / `_ENABLED` and order events
  `carrier.updates_disabled` / `carrier.updates_enabled`; (3) while off, webhook and poll events are
  stored (`status = ignored_updates_disabled`) and shown on the order page as "received while carrier
  updates were stopped", never applied; the polling job and `syncShipmentByAwb` skip the order; (4) it
  can be re-enabled; events received while it was off are **not replayed**; (5) setting a COD to
  Available (the COD status buttons, and crediting a COD to the client account) turns it off
  automatically (`carrier_updates_disabled_auto = true`); re-enabling is refused while the COD is
  Available, paid out or settled; the migration applies the same rule to orders whose COD was already
  Available or later; (6) the per-carrier switch (FIN-0220) and removing polling (FIN-0219) are not in
  Milestone 6.
- Approved by / date: owner D-023 (P10); details delegated by the working rule D-024, 2026-12-03.

## D-053 Carrier corrections of Delivered (Milestone 6; Q-33 per D-023)
- Status: approved
- Date proposed: 2026-12-03
- Tree nodes: FIN-0208
- Context: R-044 (P7) says carrier corrections of Delivered are applied normally. Q-33 asked what
  happens when that COD is Available or on a settlement line; D-023 answers it: an Available COD stops
  carrier updates, so the carrier can no longer change a cash-confirmed delivery.
- Decision: (1) a post-handover event that moves a Delivered order back (in transit -> Shipped, out for
  delivery, failed delivery) is a correction only when it carries the carrier's own time and that time
  is later than our delivery time; an event without a time or older than the delivery stays blocked as
  an out-of-order regression (the existing guard, kept); (2) the correction runs in one transaction
  like the manual delivery revert: the order row is locked, the COD is invalidated through the COD
  lifecycle (`invalidateCodInTx`, FIN-0044), the order and its outbound leave Delivered (delivery time
  cleared), and the order event `carrier.delivery_corrected` records the carrier status, both times and
  whether the COD was invalidated; a later Delivered reactivates the same COD (FIN-0044); (3) when the
  COD is not Pending (Available, paid out, settled, returned) the correction is refused, the event is
  flagged and staff are told; nothing changes. **Hook for Milestone 10:** settlements must call the
  same check before a correction: a COD on a Draft or Issued settlement line is flagged and blocks
  issuing / settling, a Settled one raises a correction task, both from
  `ShippingAutoReturnService.applyCarrierDeliveryCorrection` (where the COD status is read inside the
  transaction) - with D-023 this can only happen if an admin re-enables updates after moving the COD
  back to Pending.
- Approved by / date: owner R-044 and D-023; details delegated by the working rule D-024, 2026-12-03.

## D-054 Babel deleteShipment (Milestone 6)
- Status: approved
- Date proposed: 2026-12-03
- Tree nodes: FIN-0206
- Decision: Babel's cancel uses the official `POST /deleteShipment` with `{ awb }` (same body shape as
  `trackShipment`); a `status: success` answer confirms the delete and the shipment is released as for
  any confirmed carrier cancel, its meta marked `deletedAtCarrier`; any other answer is a refusal whose
  message is shown, and the admin can still release the shipment by hand after cancelling it in the
  Babel portal (the manual release that existed before). It is only reachable from the pre-dispatch
  cancel (Babel does not document when a delete is allowed). A later tracking answer "Shipment not
  found" is pre-handover only when we deleted it ourselves and the order was not dispatched; otherwise
  it is ambiguous and flagged.
- Approved by / date: delegated by the owner's working rule D-024, 2026-12-03.

## D-055 Existing tests changed on purpose by Milestone 6
- Status: approved
- Date proposed: 2026-12-03
- Tree nodes: FIN-0199, FIN-0201, FIN-0207
- Decision: Milestone 6 deliberately changes the expected result of these existing tests, and only
  that result; every other assertion stays, and none is deleted:
  - `shipping-tracking.service.unit.spec.ts` "12. Babel Disposed is not a cancellation…": the action
    is now `carrier_event_ambiguous_flagged` instead of `tracking_recorded:unknown`. Disposed is an
    unclear outcome (D-016 case 3), so it is recorded and flagged for staff; the order still does not
    change and the shipment is still not set to failed.
  - `babel-cancellation.reconciliation.unit.spec.ts` "8. cancellation after handover…": a Babel cancel
    at out for delivery used to set the order to failed delivery; FIN-0201 / D-016 say a carrier cancel
    after handover never changes the order, so it is now flagged and the order is not updated at all
    (stricter than before). The delivered case also accepts the flagged action.
  - The two earlier changes in `shipping-tracking.service.unit.spec.ts` (cancel after dispatch) and
    one in `sena-express.mapper.unit.spec.ts` (lost / damaged / problem map to unknown), same reason.
  - The Sila `processing` label is unchanged (the `sila-sy.adapter.unit.spec.ts` timeline test keeps
    its expectation): the code keeps the label staff already know.
  Separately, the M5 browser flow helper `randomDestination` now picks only a city region that has
  towns; it used to fall back to the city name as a town, which the API refuses at random. No
  assertion changed.
## D-080 Milestone 9 delegated decisions
- Status: approved
- Date proposed: 2026-12-03
- Tree nodes: FIN-0076, FIN-0078, FIN-0079, FIN-0080, FIN-0081, FIN-0184
- Note: D-080 to D-089 are reserved for Milestone 9 (leader, 2026-12-03).
- Decision: (1) **one eligibility rule** (`backend/src/modules/finance/eligibility/eligibility-rules.ts`,
  pure functions) used by the read-only `EligibilityService`; the settlement draft builder (Milestone 10,
  FIN-0094) calls `listEligibleItems(companyId, periodStart, periodEnd, tx)` and removes items already on
  a settlement line ("eligible" is not "unsettled"); each item carries its kind, source id, order number,
  eligibility basis and moment, the "left the warehouse" moment, the stored shipping fee, the Available
  COD (record id and current amount) and the fee snapshot fixed in Milestone 8 (`order_fee_snapshots`);
  (2) **left the warehouse** (FIN-0076, Q-09) is the outbound `shipped_at`: a database trigger records it
  when the outbound first reaches `shipped`, `out_for_delivery`, `delivered` or `returned` from a status
  before departure, if no writer set it, and never changes or clears it afterwards (a re-dispatch keeps
  the first moment); historical rows are not backfilled (A2): an eligible item without the moment or
  without a fee snapshot is kept and flagged (`left_warehouse_missing`, `date_missing`,
  `fee_not_fixed`), never guessed and never dropped; Milestone 8's fee snapshot uses the same four
  statuses; (3) **eligibility moments**: inbound from `completed_at` (FIN-0078); a plain outbound from
  `shipped_at`, and it stays eligible when delivered or returned (R-030), not when fulfilled outside the
  warehouse (`externally_fulfilled`, no Emdad fulfillment); a delivered COD OMS order from the later of
  delivery and COD Available, only while the COD is Available (FIN-0080; Pending, invalidated or
  returned COD: not eligible; settled or paid out: already settled; no COD record: not eligible until
  Retry COD); a delivered PREPAID or CREDIT order from delivery, without COD; legacy `completed` counts as
  delivered; a returned order from `returned_at`, fees and shipping only, no COD and no COD fee
  (FIN-0081); `return_pending_receipt`, `failed_delivery` and every status before delivery are not
  eligible; an order without a payment method is treated as COD when it has a COD record; (4) **charged
  once as OMS** (FIN-0079, Q-21): an outbound linked to an OMS order is never an eligible outbound item;
  the legacy cycle-invoice count (`billing-invoice-calculation.service.ts`, which counts every shipped
  outbound) is **not** changed: it is retired with the old invoices in Milestone 13 (FIN-0171), and
  changing it now would drop the only charge those legacy invoices have for OMS orders; (5) **single
  cancellation exclusion** (FIN-0184): `cancellationExclusion()` excludes an OMS order that is
  `cancelled` or `rejected` (legacy) or whose outbound is cancelled, and a cancelled outbound or inbound,
  whatever fee, COD, shipping fee or carrier cost is stored; Milestone 7 extends this one function (for
  example with the cancellation record of FIN-0196) and no caller keeps its own list; (6) **period**:
  `from` inclusive, `to` exclusive on the eligibility moment; no period = every eligible item (R-060);
  the admin page sends the day after the chosen "to" day so that day is included; (7) the COD fee itself
  is not computed here: the item carries the COD amount and the COD % of the snapshot, the settlement
  computes the fee (D-030 (3)); (8) **admin preview** Finance > Eligible items (`GET
  /finance/eligibility?companyId&from&to`, finance `read`: super_admin, wh_manager, finance, viewer;
  same roles for the page): read only, eligible items with totals, plus up to 100 recent orders that are
  not eligible with the reason; it writes nothing (no fee snapshot is created by reading).
  (9) **Milestone 10 contract** (`settlements/eligibility-source.ts`, merged with part A): the adapter
  `Milestone9EligibilitySource` (exported by `FinanceModule`; part B wires it with `useExisting`)
  implements `EligibilitySource`: `list` returns eligible order items plus every subscription cycle that
  started (`subscription_cycle`, `billing_cycle`), without items on a settlement line that is not
  removed; `resolve` returns an item whether or not it is on a line (refresh and review), or null when
  no longer eligible; the COD fee is the current Available COD x the COD % fixed in the fee snapshot,
  half-up to 2 decimals; the carrier cost is the USD cost of the active carrier shipment (null when
  unknown); an item without a fixed fee carries no `fulfillmentFee` and its `ruleSnapshot.flags` says
  why; an item without a known moment uses its departure or fee-fixing time and is flagged.
## D-060 Milestone 15 delegated decisions (resource volume, informational only)
- Status: approved
- Date proposed: 2026-12-03
- Tree nodes: FIN-0150, FIN-0151
- Context: Q-20 (owner P9: volume is never charged), D-009, D-030 item 10.
- Decision: (1) consumption = on-hand stock (archived products and empty stock excluded) x product
  volume: the stored `volume_cbm`, or L x W x H / 1e6 when it is not stored; (2) a product "has no
  dimensions" when its length, width or height is missing or not positive; it counts 0 m3, is never
  guessed, and is listed by SKU and name (the D-009 marker for volume); the existing product
  measurement marker raised after the first inbound (FIN-0011) stays the place where staff are asked to
  measure; (3) the admin invoice storage view and `GET /billing/storage-usage` become information only:
  the response carries `informational: true` and the count of products without dimensions, and no
  longer carries `rateUsd`, `amount` or `chargeLineType`; the "Add to invoice" storage line (priced per
  m3 from the storage charge rule) is removed; (4) the flag is shown in the admin plan storage panel,
  the admin invoice storage view and the client billing page next to warehouse capacity; (5) the
  on-demand storage fee (a flat fee per 30 days from the storage charge rule) is not a volume charge and
  is unchanged; the plan fields reserved volume and excess volume fee per day stay as data, are not used
  in any charge (excess lines are retired by the invoice calculation), and are not removed in this
  milestone; (6) the two QA-suite tests that asserted a priced storage preview (`[E2E-BIL-002]`, the
  storage-usage unit case in `u-billing-finance`) now assert that no rate or amount is returned; every
  CBM assertion is kept.
- Approved by / date: delegated by the owner's working rule D-024, 2026-12-03.

## D-061 Retiring the automatic exchange-rate module (FIN-0221)
- Status: approved
- Date proposed: 2026-12-03
- Tree nodes: FIN-0221, FIN-0034
- Context: D-023 (owner P10: the SYP rate is entered by an admin; the automatic module is retired), Q-38.
- Decision: (1) no rate is fetched from the internet: the settings read never refreshes, `PUT
  /shipping/fx` with mode `automatic` is refused (400), and `POST /shipping/fx/test-source` is removed;
  (2) every SYP conversion (COD collection, carrier cost, finance accounts, on-demand billing, bulk
  shipping) uses only the rate a super admin entered (`manualRate`); without one the conversion is
  refused as before, never guessed; (3) a rate fetched automatically before the retirement stays in the
  table and is shown read-only as history ("Old automatic rate, history only, not used"); no data is
  changed or deleted and no migration is needed; a deployment that was in automatic mode needs one
  manual rate entered on Shipping companies before SYP conversions work again; (4) `fx-source.ts` and
  `fx-custom-config.ts` stay in the code base only so their existing tests (and the QA suite's) keep
  running; no application code imports them, which a unit test enforces; the stored custom-source
  config file is left untouched; (5) the QA-suite tests that asserted automatic refresh, stale automatic
  rates, the min-change replacement, the custom source save and the test-source endpoint keep their ids
  and now assert the retired behaviour (no fetch, automatic refused, endpoint gone); (6) FIN-0034 is
  closed because all its children are done.
- Approved by / date: delegated by the owner's working rule D-024, 2026-12-03.

## D-070 Milestone 10 part A delegated decisions (settlement foundation)
- Status: approved
- Date proposed: 2026-12-03
- Tree nodes: FIN-0092, FIN-0093, FIN-0095, FIN-0096, FIN-0097, FIN-0098, FIN-0099, FIN-0100, FIN-0101, FIN-0102, FIN-0103, FIN-0104, FIN-0105, FIN-0106, FIN-0189, FIN-0212, FIN-0214
- Decision: (1) go-live switch (FIN-0212, R1): one server setting `FINANCE_SETTLEMENTS_ENABLED`, off
  unless `true`/`1`/`yes`/`on`; off, every settlement route (admin `/finance/settlements`, client
  `/client/settlements`) answers 404 as if absent and the service refuses before touching the
  database; `GET /finance/features` tells the admin app whether to show the Settlements menu;
  `assertLegacyFinanceWritable()` is ready for Milestone 13 to refuse the retired invoice, ledger and
  payout writes once the switch is on (not wired yet, so FIN-0212 stays in progress); compose passes
  the setting with default `false`, only the throwaway e2e stack turns it on. (2) Data model
  (FIN-0092): `settlements` (number `STL-YYYY-NNNNN` from a database sequence, client, optional
  period, status, totals, payment reference, who and when per step), `settlement_lines` (type,
  source type and id, COD record, fixed amounts, admin-only carrier cost and rule snapshot, reason,
  corrected line, removal who/when/why) and `settlement_events` (the history); all three carry the
  finance row-level security of D-030 (policies, ENABLE, FORCE), guarded by the FIN-0211 unit test and a
  database case with a role without BYPASSRLS. (3) One active line per item (FIN-0093): partial unique
  indexes on (source type, source id) and on the COD record over lines that are not removed; a
  duplicate answers 409 naming the conflict, also when two drafts add the same item at once. (4) Money
  (FIN-0097): line net = COD - (fulfillment + shipping + COD fee + subscription) +
  adjustment, every amount half-up to cents per line, totals are sums of the active lines; the client
  reads net (+ = Emdad owes the client), the admin reads -net; totals are recomputed after every line
  change. (5) Lifecycle (FIN-0098, FIN-0100, FIN-0101): only Draft -> Issued -> Settled and Draft or
  Issued -> Cancelled; a Draft may also be cancelled (with a reason, like Issued); cancelling removes
  every active line ("Settlement cancelled: <reason>") so the items are eligible again; Settled and
  Cancelled never change; database triggers refuse any other move, any change to a settled or
  cancelled settlement or its lines, any delete of a settlement or line, and re-adding a removed line
  (a new line is added instead). Issue refuses an empty settlement. (6) Edits on an Issued settlement
  (FIN-0102) need a reason of 3+ characters and are listed in the history the client sees; draft-time
  history stays internal. (7) Custom lines (FIN-0096): description, signed amount (never 0), reason;
  correction lines (FIN-0099, D-003) only for a line of a Settled settlement of the same client, linked
  to it, added to a Draft or Issued settlement. (8) Source changes (FIN-0104) are reviewed lazily, on
  "Check sources", issue and settle: a Draft line takes the source's current amounts (an edited
  shipping fee is kept); an Issued line is only flagged; a line whose COD is no longer Available or
  whose item is no longer eligible is flagged in both; issue and settle are refused while a line is
  flagged; "Apply source change" (reason required) updates an Issued line, otherwise the admin removes
  it. A manual COD correction is allowed while the COD is on a Draft (the line follows) and refused on
  an Issued settlement (Q-04). (9) Settling (FIN-0105, D-010): in one transaction, with the settlement
  row locked, the settlement becomes Settled with its payment reference, then each COD on it becomes
  `settled` with the settlement link, who and when, and its order's COD status follows; database
  triggers then refuse any status, amount, order, company or link change and any delete of a settled
  COD and any new adjustment on it, from any path, and a COD becomes `settled` only through a Settled
  settlement of its own company. (10) COD hooks stay in `cod-records.service.ts` only (lock and settle,
  no change to `cod-lifecycle.ts`, Milestone 6 overlap): Available -> Pending is refused while the COD
  is on a Draft or Issued line, naming the settlement (FIN-0106, D-011). (11) Shipping fee edit
  (FIN-0214): on an OMS order line of a Draft or Issued settlement, with a reason; the line, the
  totals and the margin follow, the order keeps the new fee as a manual override, and one
  `finance.shipping_fee.adjusted` audit row is written. (12) Part B boundary (FIN-0094): the
  settlement module consumes an `EligibilitySource` (list, resolve) under the
  `SETTLEMENT_ELIGIBILITY_SOURCE` token; until Milestone 9 eligibility is plugged in, the default
  source offers nothing, so only custom and correction lines can be added in the app, and every leaf
  that depends on FIN-0094 stays in progress. (13) D-041 item 1: an OMS order that was ever on a
  settlement line (order, outbound or COD; active or removed) cannot be deleted permanently.
  (14) No carried-forward amounts (FIN-0103): a settlement total is the sum of its own lines only.
- Approved by / date: delegated by the owner's working rule D-024, 2026-12-03.

## D-090 Cancellation reason and the cancellation record (Milestone 7)
- Status: approved
- Date proposed: 2026-12-04
- Tree nodes: FIN-0181, FIN-0182, FIN-0183, FIN-0196
- Decision: every staff cancel (single, bulk with one reason for the batch, reject) needs a reason of
  at least 3 characters after trimming, refused server-side otherwise; the dialog asks "Are you sure?"
  before sending. The reason is stored on the order (`oms_orders.cancellation_reason`, shown in OMS
  Orders; "Reason not recorded" for older cancels), in the `oms.cancelled` event and in one
  `oms_order_cancellations` record written in the cancel transaction. The record keeps who (staff,
  client or system), the source (cancel, bulk cancel, reject, outbound cancel, client cancel), the OMS
  and outbound status before, reservations released, the stock-restore movements, the COD status
  before and whether this cancel invalidated it, and the carrier shipment seen. Only one record per
  order is open (not reverted) at a time. An outbound cancel that cancels its OMS order writes a system
  reason naming the outbound order and who cancelled it (FIN-0182). The migration copies the existing
  rejection reason of rejected orders into the new column; no other history is rewritten.
- Approved by / date: delegated by the owner's working rule D-024, 2026-12-04.

## D-091 When and where cancelled stock goes back (Milestone 7; Q-30 and Q-32 as answered in P9)
- Status: approved
- Date proposed: 2026-12-04
- Tree nodes: FIN-0193, FIN-0194
- Decision: when the order's stock already left the warehouse, the cancel restores it at cancel time if
  there is no live carrier shipment: one `return_receive` ledger movement (reference: the outbound order) per original
  `outbound_pick` row, to the same location and lot with the same quantity, keyed to the cancellation
  (never twice). With a live carrier shipment the record says "waiting for the goods to come back" and
  staff press "Goods are back" on the order when the warehouse has them; the same movements are then
  written. A cancel is never refused because of stock (D-012): if an original location can no longer
  hold stock (inactive or blocked) the stock waits, and "Goods are back" asks staff to choose another
  location for that row, which is recorded and audited (Q-32). Ledger rows are never deleted.
- Approved by / date: delegated by the owner's working rule D-024, 2026-12-04.

## D-092 An internal cancel never waits for the carrier (Milestone 7, FIN-0197)
- Status: approved
- Date proposed: 2026-12-04
- Tree nodes: FIN-0197, FIN-0188
- Decision: implementation choice 2 of D-012. The cancel no longer calls Sila first and is never
  refused because a carrier cancel is pending, refused or must be retried. The staff cancel dialog
  offers "Also ask the carrier to cancel" only for a live Sila shipment; that request is sent after the
  cancel is saved and its result (sent, pending, refused, retry) is stored on the cancellation record
  and on the shipment. A failed carrier request never undoes the cancel.
- Approved by / date: delegated by the owner's working rule D-024, 2026-12-04.

## D-093 Cancelled orders with a live carrier shipment (Milestone 7, FIN-0188, FIN-0186)
- Status: approved
- Date proposed: 2026-12-04
- Tree nodes: FIN-0188, FIN-0186
- Decision: "live" uses the existing rule (`isActiveCarrierShipment`: not superseded, not failed). A
  cancel with a live shipment is recorded with the shipment it saw and listed in OMS Orders under the
  filter "Cancelled with a live carrier shipment", with the carrier cost when known ("carrier cost on a
  cancelled order, needs review"). wh_manager and super_admin close an item with "Mark shipment
  handled" and a note. The carrier cost stays on the shipment; it only reaches a settlement through an
  explicit adjustment or correction line (FIN-0096). Carrier events on the order stay recorded only
  (Milestone 6).
- Approved by / date: delegated by the owner's working rule D-024, 2026-12-04.

## D-094 COD on cancel and revert; cancelling a Delivered order (Milestone 7, FIN-0204, FIN-0216)
- Status: approved
- Date proposed: 2026-12-04
- Tree nodes: FIN-0204, FIN-0216
- Decision: a cancel invalidates the order's COD with the reason "Order cancelled" (the delivery-revert
  invalidation keeps its own reason). A paid out or settled COD is locked (D-010), so such an order
  cannot be cancelled. While the COD is on a Draft or Issued settlement the cancel is refused until the
  admin removes the line (D-011 by analogy), and a line on a Settled settlement refuses it for good.
  That check is one function, `assertOrderMayBeCancelledForSettlement`
  (`oms/oms-cancellation.settlement.ts`). It looks at the same lines as the permanent-deletion
  check (D-041 item 1): lines of the order, its outbound order and its COD that are not removed, on
  a settlement that is not cancelled. Milestone 10 part A merged first, so the check is real, not a
  stub. Staff may cancel a Delivered order after a second, explicit
  "Are you sure?" naming the COD; its stock is not restored automatically (the goods are with the
  customer) and staff use "Goods are back" if they come back. A cancelled Delivered order is not
  reverted: Delivered stays outside the revert targets (the existing `UNSAFE_OMS_RESTORE_STATUSES`
  rule), so staff create a new order instead. For every other revert the COD goes back to the
  status it had before (Pending or Available), and only when that cancel still holds it
  invalidated. An order that had no COD never gets one from a revert.
- Approved by / date: delegated by the owner's working rule D-024, 2026-12-04.

## D-095 What a revert checks and restores (Milestone 7, FIN-0185, FIN-0192)
- Status: approved
- Date proposed: 2026-12-04
- Tree nodes: FIN-0185, FIN-0192, FIN-0187
- Decision: a staff revert needs a reason (3+ characters) and shows first what will be restored or why
  it cannot ("Revert" opens a preview from `GET .../cancel-revert/preview`). It is refused, with every
  blocker listed and nothing changed, when: the outbound changed since the cancel; the COD changed
  since; stock restored by the cancel is no longer available at those locations to take again; the
  carrier cancelled or failed the shipment meanwhile (staff re-create the shipment instead); or the
  order was deleted. Otherwise one transaction restores the OMS and outbound status, reservations
  (re-created), stock (new movements keyed to the revert that take back exactly what the cancel
  restored), the COD (D-094), keeps the fixed fees, closes the cancellation record and clears the
  reason. A client undoes only a cancel made by a user of its own company (the record says client),
  only back to Waiting for Confirmation or Waiting for Admin Approval, with an optional reason. Client
  bulk cancel accepts both pre-approval statuses (D-015). A cancel from before Milestone 7 has no record;
  its revert keeps the old behaviour (status and reservations) and needs the reason too.
- Approved by / date: delegated by the owner's working rule D-024, 2026-12-04.

## D-096 Dispatch ledger key per dispatch (Milestone 7, FIN-0194)
- Status: approved
- Date proposed: 2026-12-04
- Tree nodes: FIN-0194
- Decision: every dispatch path checks the idempotency key before changing stock, so a repeated key
  changes neither stock nor ledger; and after a cancel restored the order's stock, a later dispatch of
  the same outbound uses a key with the dispatch attempt (`:attempt:<n>`), so it writes its own ledger
  rows. The first dispatch keeps today's key, so no historical key changes.
- Approved by / date: delegated by the owner's working rule D-024, 2026-12-04.

## D-097 Existing behaviour Milestone 7 changes on purpose (Milestone 7, FIN-0216, FIN-0187, FIN-0182)
- Status: approved
- Date proposed: 2026-12-04
- Tree nodes: FIN-0216, FIN-0187, FIN-0182
- Decision:
  - (1) **Staff may cancel a Delivered order.** Staff means the admin or system actor; a client
    still may not. Basis: Q-29, P9. The existing transitions test "blocks cancel from delivered"
    is changed on purpose: it now expects admin allowed and client refused, and its comment cites
    this decision.
  - (2) **Client bulk cancel uses the same stages as a single client cancel.** Those stages are
    Waiting for confirmation, Confirmed waiting for admin approval and Pending approval. It used
    to allow Waiting for confirmation only. Basis: D-015.
  - (3) **An outbound cancel now cancels its OMS order.** It uses the system actor and writes the
    reason "Outbound order X was cancelled by Y.". Before, the rank guard left the OMS order in its
    old stage.
  - (4) **A staff cancel, bulk cancel and reject need a reason of at least 3 characters.** Before,
    a reason was only needed for reject.
  - No other existing test changes.
- Approved by / date: delegated by the owner's working rule D-024, 2026-12-04.

## D-098 Carrier events are readable by every staff user (Milestone 6 follow-up, FIN-0209)
- Status: approved
- Date proposed: 2026-12-04
- Tree nodes: FIN-0209
- Decision: the Milestone 6 owner checklist row 10 says a finance or operator user sees the carrier
  events of an order without the switch or Mark as reviewed. The browser walk found the whole
  controller behind `InternalAdminGuard`, so the list was refused. Reading now needs only a staff
  group (`@Roles(ADMIN, OPERATOR)`, as for the order page). The switch and the review keep
  `InternalAdminGuard` and the service's own super_admin / wh_manager check. Test:
  `shipping/carrier-events.controller.unit.spec.ts`.

## D-100 Milestone 11: one settlement statement, every view reconciles (FIN-0125, FIN-0126, FIN-0142)
- Status: approved
- Date proposed: 2026-12-04
- Tree nodes: FIN-0124, FIN-0125, FIN-0126, FIN-0127, FIN-0141, FIN-0142
- Decision: the server builds one statement from the active lines of a settlement
  (`settlement-statement.ts`) and both portals only display it. It has an Overview (lines and net per
  table), COD (COD lines and their COD fee), Fees (fulfillment, shipping, COD fee, subscription) and a
  Summary (COD collected - Emdad charges + adjustments = net), plus one table per line type with only
  its own columns (OMS: COD, fulfillment, shipping, COD fee; inbound: fulfillment; outbound:
  fulfillment, shipping; subscription; other: adjustment). The net is computed three ways (summary,
  sum of tables, sum of lines) and the statement carries `reconciles`; a page shows an error instead
  of a wrong total if they ever differ. Only the net changes with the audience: the admin reads -net
  (+ = the client owes Emdad), the client reads net (+ = Emdad owes you); COD, charges and adjustments
  read the same in both portals. Removed lines are not in the statement.
- Approved by / date: delegated by the owner's working rule D-024, 2026-12-04.

## D-101 Milestone 11: settlement export and printable view (FIN-0218, Q-35)
- Status: approved
- Date proposed: 2026-12-04
- Tree nodes: FIN-0218
- Decision: each portal exports one settlement as Excel (CSV on request) through the shared tabular
  export: a summary block (settlement, client, status, period, COD collected, Emdad charges,
  adjustments, net, result in words, payment reference) and one row per active line with its table,
  amounts and net in the audience's sign; both the summary and the rows come from the same statement
  as the screen, so they reconcile. The admin export adds carrier cost and margin; the client export
  never has them. The client can export only its own Issued, Settled or cancelled-after-issue
  settlements (same rule as viewing, I-04). The PDF is the browser's print of a printable view
  (`/finance/settlements/:id/print`, client `/settlements/:id/print`) that shows every section of the
  statement at once; no server-side PDF.
- Approved by / date: delegated by the owner's working rule D-024, 2026-12-04.

## D-102 Milestone 11: finance dashboard buckets, no double counting (FIN-0121)
- Status: approved
- Date proposed: 2026-12-04
- Tree nodes: FIN-0121
- Decision: `GET /finance/settlements/dashboard` (optional client filter). Each COD is in exactly one
  bucket: Pending; Available and not on an open (Draft or Issued) settlement line ("ready to
  settle"); Available and on an open settlement line ("COD on open settlements"). Invalid, returned,
  paid-out and settled COD are in none. Current amount = original + adjustments. "Emdad owes clients"
  and "clients owe Emdad" are the Issued settlements split by the sign of their net (counts and
  amounts). Unsettled subscriptions are the subscription fees on Draft and Issued settlements until
  billing cycles feed the builder (part B); open adjustments are custom and correction lines on Draft
  and Issued settlements. There is no carried-forward figure (Q-19, FIN-0103). Every card opens the
  list behind it (settlement list by status, COD page by status).
- Approved by / date: delegated by the owner's working rule D-024, 2026-12-04.

## D-103 Milestone 11: COD page, settled link and Invalid COD (FIN-0128)
- Status: approved
- Date proposed: 2026-12-04
- Tree nodes: FIN-0128
- Decision: the COD list returns the settlement (id, number) of a settled COD and the page links to it;
  a Settled status card is added; the status counts endpoint also returns the current amount per
  status and `allValid`, the total without Invalid COD, shown in a totals line under the cards (valid
  total, Invalid amount "not counted in totals", Settled amount; the same text is each card's tooltip).
  Invalid COD keeps its own card and is flagged in the list. The settled COD offers
  no status change (already enforced by the triggers of D-070 item 9).
- Approved by / date: delegated by the owner's working rule D-024, 2026-12-04.

## D-104 Milestone 11: in-app notification on Issued and Settled (Q-36)
- Status: approved
- Date proposed: 2026-12-04
- Tree nodes: FIN-0141
- Decision: issuing and settling a settlement each write one company-wide in-app notification for the
  client (`settlement_issued`, `settlement_settled`, reference type `settlement`) in the same
  transaction as the status change, so a rolled-back change notifies nobody. The text gives the
  result in the client's words ("Emdad owes you $40.00" / "you owe Emdad $5.00") and, when settled, the
  payment reference. A Draft or a cancellation notifies nobody. The client notification opens
  `/settlements/:id`. No email.
- Approved by / date: delegated by the owner's working rule D-024, 2026-12-04.

## D-105 Milestone 11: client Settlements menu follows the go-live switch (FIN-0141, FIN-0212)
- Status: approved
- Date proposed: 2026-12-04
- Tree nodes: FIN-0141
- Decision: `GET /client/finance-features` (client token, not behind the switch) tells the client portal
  whether to show the Settlements menu; while the switch is off the menu is hidden and every
  `/client/settlements` route still answers 404 (D-070 item 1). Both client roles see Settlements, like
  the Financial Account page.
- Approved by / date: delegated by the owner's working rule D-024, 2026-12-04.

## D-106 Milestone 11: admin list totals, flags and eligible items (FIN-0123, FIN-0124, FIN-0127)
- Status: approved
- Date proposed: 2026-12-04
- Tree nodes: FIN-0123, FIN-0124, FIN-0127
- Decision: the settlement list returns the totals of the whole filtered list (not only the page) in
  the admin sign, leaving Cancelled settlements out because they move no money; the dashboard opens it
  pre-filtered (`?status=`, `?companyId=`). Each admin statement line carries flags shown only to the
  admin: a 0 fee (fulfillment for order lines, shipping for OMS and outbound, subscription for
  subscription lines), a missing carrier cost on OMS and outbound lines, a negative margin (shipping
  fee below carrier cost) and a source change; flagged rows and cells are highlighted. A Draft shows
  the items ready to settle from the eligibility source with checkboxes to add them; until part B
  (FIN-0094) the source is empty and the panel says so.
- Approved by / date: delegated by the owner's working rule D-024, 2026-12-04.

## D-107 Milestone 10 part B: Milestone 9 eligibility feeds settlements; the draft builder (FIN-0094)
- Status: approved
- Date proposed: 2026-12-04
- Tree nodes: FIN-0094, FIN-0095, FIN-0104, FIN-0105
- Decision: `SettlementsModule` imports `FinanceModule` and binds `SETTLEMENT_ELIGIBILITY_SOURCE` to
  `Milestone9EligibilitySource`, so "Items ready to settle", adding items, source review (refresh,
  issue, settle) and the builder all use Milestone 9 eligibility: fixed prices from the Milestone 8 fee
  snapshot of each order, the order's shipping fee, COD fee = current Available COD x the snapshot COD %,
  started subscription cycles; cancelled orders and items already on a line that is not removed are
  never offered (Milestone 9 rules, FIN-0184; the database still refuses a second active line,
  FIN-0093). The settlement module does no eligibility or cancel check of its own. "Build from eligible
  items" on the settlement list creates a Draft for the client (and optional period) holding every
  eligible item; "New draft" still creates an empty one. A builder that races another draft for the
  same item answers 409 and writes nothing. The source contract gains an optional `resolveMany` so one
  eligibility read serves many items (add, refresh, issue, settle).
- Approved by / date: delegated by the owner's working rule D-024, 2026-12-04.

## D-108 Milestone 10 part B: an item whose fee is not fixed is left out by the builder (FIN-0094)
- Status: approved
- Date proposed: 2026-12-04
- Tree nodes: FIN-0094
- Decision: Milestone 9 flags an order without a Milestone 8 fee snapshot (`fee_not_fixed`); the builder
  never adds such an item (nothing is guessed) and says how many it left out. It stays under "Items
  ready to settle", highlighted; if the admin adds it by hand its fulfillment fee is 0 and the
  statement flags the 0 fee (D-106).
- Approved by / date: delegated by the owner's working rule D-024, 2026-12-04.

## D-109 Milestone 10 part B: which leaves part B completes
- Status: approved
- Date proposed: 2026-12-04
- Tree nodes: FIN-0094, FIN-0095, FIN-0097, FIN-0098, FIN-0100, FIN-0101, FIN-0102, FIN-0103, FIN-0104, FIN-0105, FIN-0106, FIN-0128, FIN-0141, FIN-0142, FIN-0214, FIN-0218
- Decision: with FIN-0094 done, every leaf that waited only on it is done, now also proven with the real
  eligibility source (database cases) and in the browser. FIN-0096, FIN-0099 and FIN-0121 also
  depended on FIN-0186 (cancelled orders and later carrier costs), which Milestone 7 completed, so they
  are done too;
  FIN-0212 stays in progress until Milestone 13 refuses the retired invoice, ledger and payout writes.
- Approved by / date: delegated by the owner's working rule D-024, 2026-12-04.

## D-110 Milestone 10 part B: a settlement period includes its last day (FIN-0094)
- Status: approved
- Date proposed: 2026-12-04
- Tree nodes: FIN-0094
- Decision: a settlement period is whole days, both ends included. Eligibility filters `from` inclusive
  and `to` exclusive (Milestone 9), so the settlement passes the day after its "to" day. The period
  applies to the moment an item became eligible.
- Approved by / date: delegated by the owner's working rule D-024, 2026-12-04.

## D-111 An order whose plan had no rule for its type is never eligible (FIN-0094)
- Status: approved
- Date proposed: 2026-12-05
- Tree nodes: FIN-0094
- Decision: a fee snapshot fixed without a rule for the order's type (`missingRule`) or without any
  plan (`missingPlan`) is not a price, so Milestone 9 eligibility never offers the order: not in the
  eligible list, the builder, adding by hand, or a source review (a line already holding one is
  flagged and blocks issue and settle). It is never silent: the draft lists these orders with "Fee
  missing: plan has no rule for <type>", the builder counts them, Finance > Eligible items lists them
  as excluded, each linking to Needs attention, where the plan without rates is listed (D-030; also
  raised when such a fee is fixed). Saving the rates on the client's active plan fixes those fees from
  the stored weight and units, with an audit row, and the orders become eligible. A fee fixed from a
  rule, even 0, never changes (D-004); orders on a Settled settlement are never touched. This replaces
  the "highlighted 0 fee" handling for these orders.
- Approved by / date: owner rule "never silent", directed by the leader session, 2026-12-05.

## D-120 Milestone 13: what the go-live switch retires
- Status: approved
- Date proposed: 2026-12-04
- Tree nodes: FIN-0171, FIN-0172, FIN-0173, FIN-0174, FIN-0212
- Decision: with `FINANCE_SETTLEMENTS_ENABLED` on, every invoice, charge-rule,
  order-charge, on-demand, ledger adjustment, COD collection and remittance confirmation, payout,
  financial policy and float-reconciliation write answers 403. Invoice recalculation, cycle-invoice
  finalising and the overdue processor do nothing. Order flows keep working and no longer touch the
  old ledger's pending balance. Billing plans and subscription cycles stay (FIN-0082), as does "mark
  carrier cost paid" (what Emdad owes carriers is not a client obligation). GET routes stay, and
  reading a client without a ledger account creates none.
- Approved by / date: delegated by the owner's working rule D-024, 2026-12-04.

## D-121 Milestone 13: the old money pages are hidden
- Status: approved
- Date proposed: 2026-12-04
- Tree nodes: FIN-0130, FIN-0145, FIN-0175
- Decision: with the switch on, the old invoice, charge-rule, ledger, COD-finance, payout and
  financial-settings pages are hidden in both portals: their menu entries, tabs, dashboard widgets and
  search hits go, and a direct URL goes to Settlements. No read-only history views. The old read
  endpoints are not called by the UI. Carrier costs, eligible items and billing plans stay. With the
  switch off every page is unchanged.
- Approved by / date: delegated (D-024) within the owner's rule D-124, 2026-12-04.

## D-122 Milestone 13: the operational gate after go-live
- Status: approved
- Date proposed: 2026-12-04
- Tree nodes: FIN-0069
- Decision: with the switch on, a client may operate when it is active and has
  an active plan; the `cutover_active` ledger-account branch is not read. With the switch off the
  gate is unchanged.
- Approved by / date: delegated by the owner's working rule D-024, 2026-12-04.

## D-123 Production go-live waits for the owner
- Status: superseded by D-125
- Date proposed: 2026-12-04
- Tree nodes: FIN-0212
- Decision: Milestone 13 does not turn the switch on for production or
  staging; the default stays off (only the throwaway e2e and walkthrough stacks turn it on). Going
  live waits for the owner's date and for the historical first-settlement plan (PLAN section 9),
  which must be prepared and approved first.
- Approved by / date: delegated by the owner's working rule D-024, 2026-12-04.

## D-124 Owner rule: build for future data, convert old data later
- Status: approved
- Date proposed: 2026-12-04
- Tree nodes: FIN-0130, FIN-0145, FIN-0175
- Decision: the old money system (cycle invoices, on-demand invoices, ledger balances, payout
  requests) is hidden completely in both portals and settlements are the only money system in the UI.
  Old data and its tables are not deleted; they stay untouched for a later, separate data-conversion
  job (PLAN section 9). The new finance system does not depend on or adapt to that old data. Owner's
  rule: "build the finance system to work perfectly for future data; then convert the old data to fit
  it, never the reverse".
- Approved by / date: the owner, relayed by the leader session, 2026-12-04.

## D-125 Settlements are on by default everywhere
- Status: approved
- Date proposed: 2026-12-04
- Tree nodes: FIN-0212
- Decision: `FINANCE_SETTLEMENTS_ENABLED` defaults to true (code, env validation, compose files, e2e
  stack), so the old money pages, routes and widgets are gone in both portals by default. Setting it
  to false is only an emergency kill switch that brings the old flows back and hides settlements.
  Tests of the off case set the flag false explicitly. Replaces D-123 and the "off unless turned on"
  part of D-070 item 1. The historical data conversion stays a separate job (PLAN section 9, D-124).
- Approved by / date: the owner, relayed by the leader session, 2026-12-04.

## D-126 Who may revert a delivery, and when (M1-02, FIN-0044, FIN-0002)
- Status: approved
- Date proposed: 2026-12-04
- Tree nodes: FIN-0044, FIN-0002
- Context: REMAINING-WORK-AGREED.md section 4 (M1-02). "Revert delivery" invalidates the order's COD
  (FIN-0044), so it is a finance write; today any staff role could use it, even with an Available COD.
- Decision:
  1. **Revert target stays Shipped in this change.** M1-01 later moves dispatch and revert to Out for
     delivery together, in one change, so the order list never mixes the two.
  2. **Only super_admin, wh_manager and finance may revert a delivery** (the finance write roles of
     D-007). Operators may only switch a COD between Pending and Available (D-019), not revert a
     delivery. Enforced in the API (`OmsOrdersService.revertDelivery` and
     `CodRecordsService.voidForDeliveryRevert`, 403 for other roles); the button is hidden for them.
  3. **No override, not even for super_admin.** While the COD is Available the revert is refused with
     "Move the COD back to Pending first, then revert the delivery." The order is always: move the COD
     back to Pending (that step is itself refused while the COD is on a settlement line, D-011), then
     revert the delivery. The two audited steps are the point. The revert and the COD invalidation run
     in one transaction, so a refused revert changes nothing.
  4. **A paid out or settled COD stays locked (D-010).** There is no revert path; a real mistake on such
     an order is corrected inside a settlement (D-004), never by reverting the order.
  5. **Message language matches the page.** The admin order page has no Arabic mode, so the message is
     English.
- Approved by / date: owner, 2026-12-04 (answers to the M1-02 questions; all five recommended options).

## D-127 Shipment movement: status versus movement log, polling, labels (M1-01, FIN-0219, FIN-0220)
- Status: approved
- Date proposed: 2026-12-04
- Tree nodes: FIN-0219, FIN-0220
- Context: REMAINING-WORK-AGREED.md section 3 (the owner's 5 conditions); D-016, D-023, D-051, D-052.
- Decision:
  1. **No polling changes a status.** Carriers change an order only by an enabled webhook (D-023, P10).
     (Amended by D-152: a Babel or Joud return step.)
     Delivery Joud has no webhook: its polling may stay only as a **store-only catch-up**: events are
     saved to the movement log and shown to staff, never applied to the order. Staff change Joud orders
     by hand until Joud has a webhook.
  2. **Sila's twice-daily backup sync stays, store only**, never applied, and it respects the
     per-carrier and per-order switches.
  3. **Sila, Fatih and Sena** get one generic EMDAD label per normalized status until their own
     tables are approved. The raw carrier text is shown to staff only.
  4. **English labels** are written for every approved Arabic label and listed in the pull request for
     the owner to check.
  5. **Staff comments on movement entries are internal.** The client sees the label only.
  6. **Migration:** existing OMS `failed_delivery` orders move to Out for delivery with a "failed
     attempt" movement entry (`deliveryFailedAt` kept). Orders whose return already started are
     `return_pending_receipt` and are untouched. The pull request lists counts only (no names or phones).
- Approved by / date: owner, 2026-12-04 (answers to the remaining-issues questions; Q1 stricter than
  the proposed default).

## D-128 Contact failures notify staff, never change the status (M1-03)
- Status: approved
- Date proposed: 2026-12-04
- Context: REMAINING-WORK-AGREED.md section 5; D-051.
- Decision: at N contact-failure entries (setting, default 3) the order is flagged "needs follow-up" and
  an admin notification goes to every active super_admin and wh_manager (same as D-051). The flag clears
  on Delivered, when a return starts, on "postponed by agreement", or when staff click "Mark followed up".
  Clearing is audited. Nothing changes the main status automatically.
- Approved by / date: owner, 2026-12-04.

## D-129 Partial return receipt: the damaged remainder (M1-05, FIN-0081)
- Status: approved
- Date proposed: 2026-12-04
- Context: REMAINING-WORK-AGREED.md section 6.
- Decision: staff choose scrap or quarantine for each line's remainder (expected minus good), with
  quarantine preselected. It is posted through the existing damaged disposition so stock and the ledger
  match. The returned fee still applies at receipt (FIN-0081); COD is not touched. The client sees the
  good and damaged quantities only.
- Approved by / date: owner, 2026-12-04.

## D-130 Milestone 16: how the scenarios are proven and what stays open
- Status: approved
- Date proposed: 2026-12-04
- Tree nodes: FIN-0160, FIN-0161, FIN-0162, FIN-0163, FIN-0164, FIN-0165, FIN-0166, FIN-0167, FIN-0168, FIN-0169
- Decision: (1) every scenario in the finance database suite boots the whole application and drives it
  over HTTP, as the buttons, the client portal and the carrier do; the only direct write is the carrier
  shipment row that only a live carrier creates. (2) FIN-0219 and FIN-0220 are not built in Milestone
  16; area FIN-0198 and the root stay open with those two leaves as the only blockers, assigned to the
  follow-up shipment-movement work (`docs/issues/REMAINING-WORK-AGREED.md`, section 3.3). (3) The
  dropped area FIN-0110 is removed from the dependencies of FIN-0160.
- Approved by / date: delegated (D-024); part (2) confirmed by the leader session, 2026-12-04.

## D-131 Order editing: client re-edit and COD recalculation (M1-07; D-004)
- Status: approved
- Date proposed: 2026-12-04
- Context: REMAINING-WORK-AGREED.md section 8.
- Decision: (1) a client edit in "Confirmed, waiting for admin approval" keeps that status; the edit is
  logged in the order history and marked for the admin. (2) An admin product or quantity change before
  picking recalculates the COD amount from the new lines, unless the COD amount was typed in by hand: then
  it is kept and the admin is warned. This is only allowed before picking, when no COD record is fixed
  yet, and never after the order left the warehouse (D-004).
- Approved by / date: owner, 2026-12-04.

## D-132 Fixed read-only roles and hidden money fields (M1-06; D-007, D-019)
- Status: approved
- Date proposed: 2026-12-04
- Context: REMAINING-WORK-AGREED.md section 7.
- Decision: a role without finance rights never receives COD amounts, fees, settlement data, **order
  totals or product unit prices**; this is enforced in the API response, not only the UI. The OMS
  read-only and WMS read-only roles see client names, phones and addresses. The custom roles page and
  its menu entry are hidden; the tables and data are kept.
- Approved by / date: owner, 2026-12-04.

## D-133 Order editing: the owner's conditions on M1-07 (D-131, D-004)
- Status: approved
- Date proposed: 2026-12-05
- Context: REMAINING-WORK-AGREED.md section 8; the four M1-07 choices put to the owner.
- Decision: the four choices are approved: the client cannot type a COD amount; approval keeps a COD
  amount typed by hand; cancelled and rejected orders are locked; after a carrier change the new
  shipment is made through the normal Shipping Details step. With three conditions:
  (a) staff may type the COD amount by hand only before the carrier shipment exists; once it exists
  (and after delivery) only the existing audited COD correction is used.
  (b) a carrier change is allowed only before handover; it is refused when the old carrier refuses or
  has not confirmed the cancel, and "force release" is never used for a carrier change.
  (c) D-004 stays: no price, product or quantity edit after the order left the warehouse.
- Approved by / date: owner, 2026-12-05.

## D-134 One-click return and partial return receipt: how it is built (M1-05; D-129, FIN-0046, FIN-0050, FIN-0081)
- Status: approved
- Date proposed: 2026-12-05
- Context: D-129; the owner's answer "Q1 A" on 2026-12-05.
- Decision:
  (a) "Arrange return" is one click on a Delivered order (order page and row menus). It uses the
  existing express return: a return for every unit still with the customer; the order becomes Return
  pending receipt; stock does not move.
  (b) Partial receipt exists only on "Confirm return receipt" (order page, list row menu, batch row
  menu). The button opens a form that starts at the full quantity. Staff enter the good quantity per
  line (0 to expected, whole numbers for whole-unit products); the rest is damaged and goes to
  quarantine (preselected) or scrap. Bulk confirm and calls with no lines keep the full receipt.
  The stage buttons on the return detail page stay full-quantity and unchanged.
  (c) Good units go to the Returns location as before. Quarantine = the existing "damaged"
  disposition, posted as a qc_quarantine move into a quarantine bin named "Damaged returns" (created
  per warehouse when missing), stock status quarantined. Scrap = the existing "scrap" disposition,
  posted as a scrap move into a scrap-type bin ("Scrap" created when missing). Good + damaged always
  equals the expected quantity, so nothing is dropped.
  (d) The money does not change: the OMS return line quantities are never changed, and the returned
  fee and the COD change still follow them. The good and damaged quantities are stored on the return
  line (good_quantity, damaged_quantity, damaged_disposition; nullable, additive migration).
  (e) Undo of the receipt and the rollback of a returned order reverse the damaged moves too, so stock
  and the ledger stay in step.
  (f) The client portal shows Good and Damaged per line; the disposition (quarantine or scrap) is
  removed in the API and never shown.
  (g) Four existing Playwright flows now click "Confirm receipt" in the form after "Confirm return
  receipt" (m16-scenarios x2, m4-cod-lifecycle, m9-eligible-items). Nothing else in them changed.
  (h) D-010: "Arrange return" is not offered when the order's COD is settled or legacy paid out
  (the order shows it as settled or remitted). Such a COD is locked, so the receipt would be refused
  and the order would stay in Return pending receipt. The order page hides the button; the dialog
  (also used by the row menus) loads the order and refuses with the reason. The existing bulk
  express return is not changed here.
- Approved by / date: owner, 2026-12-05 (Q1 A).

## D-135 Contact failures notify staff: how it is built (M1-03; D-128, D-051, D-127)
- Status: approved
- Date proposed: 2026-12-06
- Context: D-128 (owner-approved safe form): repeated failed contact attempts must alert staff, and
  nothing may change the order status automatically.
- Decision:
  (a) A contact failure is a staff movement entry "Contacted, no answer", "Phone off, message sent"
  or "Undeliverable, phone closed", a carrier status client_no_response / customer_not_responding /
  phone_off, or a Babel "DeliveryContact" text with a no-answer phrase. A postponement (staff
  "Delivery postponed", carrier postponed / postponed_delivery, Babel text with "تاجيل") is not a
  failure: it restarts the count and clears an open flag. "Record failed attempt" entries and
  pre-handover carrier events are not counted.
  (b) Only orders that are out for delivery (Out for delivery, Shipped, Failed delivery) are counted,
  per active carrier shipment. The same carrier event delivered twice (same event id, or same payload
  hash) counts once.
  (c) At the threshold the order gets an open "needs follow-up" flag in the new table
  oms_order_follow_up_flags (additive migration; one open flag per order, unique partial index), an
  order event, and an in-app notification to active super_admin and wh_manager users (the D-051
  path). The order row and its status are never written.
  (d) The threshold is the financial policy contact_failure_follow_up_threshold, default 3, whole
  number 1 to 20, changed through the existing policies API. No screen is added: the old policies
  page is one of the hidden legacy money pages and stays hidden.
  (e) "Mark followed up" (order page, any role that may write; viewer is read only) clears the flag
  with the user, the time and an optional note (500 characters), and writes an order event. The count
  starts again after it. A database trigger clears an open flag when the order leaves out for
  delivery (delivered, return started, or another status), so a stale flag never stays.
  (f) Staff see a "Needs follow-up" badge beside the status (list and order page) and the flagged
  orders under "With a failed attempt". The client portal never sees the flag: not in the list, the
  filter, the order payload or the timeline (follow-up events are removed in the API).
  (Amended by D-153: the client portal shows these orders too, with a yes / no badge.)
  (g) Evaluation runs after each carrier tracking event (webhook and poll) and after each staff
  movement entry. A failure to evaluate never fails the tracking event.
  (h) Like the other OMS tables, the new table has no RLS policy; access goes through the OMS
  service and its tenant scoping.

## D-136 Fixed read-only roles and hidden money fields: how it is built (M1-06; D-132, D-007, D-019)
- Status: approved
- Date proposed: 2026-12-06
- Context: D-132; the owner's answer "Q2 A" on 2026-12-05 (money hidden from the two new roles and
  inventory_controller; wh_operator keeps COD and order totals; viewer keeps finance read; finance
  writers stay super_admin, wh_manager and finance).
- Decision:
  (a) Two new fixed roles, as new values of the user role: oms_readonly ("OMS read-only") and
  wms_readonly ("WMS read-only"). They are not mapped onto viewer, so they never inherit viewer's
  finance read. viewer is unchanged.
  (b) Role-by-action matrix (enforced in the API by global guards, not per controller):

  | Role                 | Writes | Areas it can read                                   | Money fields |
  |----------------------|--------|-----------------------------------------------------|--------------|
  | super_admin          | yes    | all                                                 | shown        |
  | wh_manager           | yes    | all                                                 | shown        |
  | finance              | yes    | as today                                            | shown        |
  | viewer               | no     | as today (finance read kept)                        | shown        |
  | wh_operator          | yes    | as today (COD read and order totals kept)           | shown        |
  | inventory_controller | as today | as today, minus every money export                | removed      |
  | oms_readonly         | no     | OMS orders, batches, returns, OMS dashboard         | removed      |
  | wms_readonly         | no     | inbound, outbound, inventory, products, locations,  | removed      |
  |                      |        | tasks, cycle counts, WMS returns, adjustments       |              |

  Both new roles also read: their own sign-in (auth), notifications, realtime, the main dashboard,
  the client list (companies) and warehouses. Everything else is refused with 403: finance,
  settlements, COD, billing, users, settings, backups, audit logs, reports and AI reports, forms,
  contracts, shipping fee rates and FX.
  (c) Writes: the global read-only guard now covers viewer, oms_readonly and wms_readonly (sign-out
  and session refresh stay allowed).
  (d) Money fields: a global response filter removes them from every JSON response for oms_readonly,
  wms_readonly and inventory_controller: COD amounts and every COD field, fees, costs, prices
  (unit price, line total, subtotal, the order total), margins, revenue, balances, rates, invoices,
  settlements and payouts. It works on field names, at any depth (the order total is removed only
  inside an order, so page counts stay). File exports cannot be filtered field by field, so every
  export is refused for these three roles, except the stock and ledger exports, which carry no
  money.
  (e) Finance access rules (D-007, D-019, finance-level.guard.ts) are unchanged: the new roles are in
  no finance level, so finance endpoints already refuse them.
  (f) AI reports: inventory_controller keeps AI reports, but the money entities (COD records,
  invoices) and every money field are removed from what it can query, list or export. The new roles
  have no AI reports.
  (g) The custom roles page and its menu entry are hidden in the admin portal. The custom role
  tables, their data and the API stay; nothing reads their permissions (as before).
  (h) The database check chk_user_company_role is replaced by a migration: every internal role
  (including viewer, inventory_controller and the two new roles) has no client company; client
  roles must have one. The migration can run twice.
  (i) The admin portal shows each role only the matching menus, and hides write buttons and money
  columns for these roles. The API rule is the protection; the screens only follow it.
  (j) On the demo there are 0 inventory_controller users today (the old check blocked creating
  them), so removing money from that role changes nothing for existing accounts.
  (k) Money areas are refused as a whole to the three money-hidden roles (billing, COD, finance,
  client finance pages, shipping fee rates, FX rates, carrier rates and carrier costs), not only
  field filtered. finance/features (the menu flag, no money) stays open to every signed-in role.
  (l) The two database role checks fn_is_internal_role() and fn_finance_is_internal_role() list all
  8 internal roles (they listed fewer, so viewer and inventory_controller could miss rows under
  RLS). The second one must always equal INTERNAL_ROLES in tenant-rls.ts (D-030).

## D-137 Movement log: hide bare status codes, and one-off custom movements (amends D-127; D-135)
- Status: approved
- Date proposed: 2026-12-07
- Approved by: the owner, via the user (2026-12-07)
- Context: staff saw a small extra line such as "shipped" or "processing" under "With the carrier"
  (the carrier's raw word), and could only add a movement from the fixed staff list.
- Decision:
  (1) Amends D-127 point 3: the raw carrier text is shown to staff only when it is a real message,
  not a bare status code. A bare status code is one token of letters, digits, "_" or "-" in any
  case (for example shipped, processing, IN_TRANSIT, out-for-delivery) and is hidden. Anything with
  a space or Arabic text (for example "Customer not answering") is kept. Staff entries are unchanged.
  (2) Custom one-off movement: "Add movement" now offers "Other movement (type it)" next to the
  list. The text is required when chosen, trimmed, 3 to 120 characters. The comment stays optional
  for both kinds. A custom movement is used once, on that order only: it is not added to the label
  list and not saved for reuse. It shows in the movement log as the movement title with the Staff
  chip, and it never changes the order status. The API accepts exactly one of labelKey or
  customLabel. Phone numbers and emails are stripped from the text before it is stored. Contact-failure
  alerts (D-135) react only to their listed labels, so a custom text never triggers them, whatever
  it says. Clients see a custom movement wherever they see a listed staff label (the label only, never
  the comment).
- Alternatives considered: saving custom texts as new list labels (refused: one-off by decision).
- Consequences: no migration; the custom text is stored in the existing event description, with
  normalized status "custom_movement".
## D-138 Undo a confirmed return and ship again: how it is built (Fix A; D-127, D-096, FIN-0048, FIN-0194)
- Status: approved
- Date proposed: 2026-12-07
- Context: the owner reported that "Undo confirmed return" left the order stuck (Ready to Ship with a
  completed dispatch, so "Mark Dispatch as Complete" failed) and asked how an order shipped again
  with another carrier is paid and charged. Approved by the owner through the user on 2026-12-07.
- Decision:
  (a) A1, undo a confirmed return (the confirmation was a mistake and the parcel is still out; super
  admin only). The order goes back to the status it had before the return (from the
  `oms.return_pending_receipt` event; Out for delivery when unknown, and the legacy shipped and
  failed_delivery map to Out for delivery), the outbound order goes to Shipped, and the carrier and
  its shipment are not touched. The COD goes through the FIN-0048 rollback (the adjustment is kept
  and reversed, the COD becomes invalidated, a later delivery reactivates it). Owner decision
  (2026-12-07): when the order was Delivered before the return, the undo puts it back to Delivered,
  the outbound order to Delivered, and the COD is reactivated as Pending at its full amount in the
  same transaction (FIN-0044 `reactivateCodInTx`, after the rollback); it is never left Delivered
  with an invalidated COD. A paid out or settled COD still blocks the undo. The stock reversal is
  unchanged. Orders already stuck in production need a separate one-off repair.
  (b) A2.1, carrier cost. The carrier cost of an order is the sum of ALL its carrier shipments,
  active and superseded, because each carrier that carried the parcel is paid. Each shipment is
  converted with its own rate (D-021, D-023); USD and SYP amounts are never added to each other; the
  per-currency totals are shown next to the USD equivalent. This applies to the settlement carrier
  cost, the order page and the order carrier cost history. Orders shipped once are unchanged.
  (c) A2.2, client shipping fee. The fee is charged per shipping attempt: when a returned order is
  shipped again ("Rollback to Ready to Ship"), one attempt's fee is added through the audited fee
  change (finance audit row plus the order event `return.reship_fee_added`), for example 2.00 becomes
  4.00 and then 6.00. One attempt's fee is the fee before the first re-ship, kept in the fee
  breakdown (`attemptFee`). A fee that is not fixed yet is left to the normal fee step (the order
  event `return.reship_fee_skipped` says so). Discounts or edits are made in the settlement
  (D-097); the amounts stay USD.
  (d) A2.3, second dispatch. After a rollback to Ready to Ship a new dispatch task is created (the
  latest dispatch is completed and a `return.rollback_to_ready_to_ship` event is newer than it). The
  task is flagged `reship`: completing it ships the order again but takes no stock, because dispatch
  1 (-1), the return receipt (+1) and the rollback (-1) already net to -1 (FIN-0194, D-096; the
  dispatch key per attempt is unchanged). Net stock after dispatch 2 is -1.
  (e) Unchanged: the status never changes automatically, the rollback "ship again with the carrier"
  to Out for delivery (no new shipment attempt in the warehouse) is not covered by (c) and (d).

## D-139 Unmeasured products: every order is accepted, OMS and outbound wait at approval (FIN-0011; D-027)
- Status: approved
- Date proposed: 2026-12-13
- Context: production refused 12 of 14 store orders on 2026-12-13 because a product had no weight or
  dimensions (most active products are not measured yet), so the client's store got no order number.
  The OMS part was changed the same day (accepted, held at approval); outbound orders were still
  refused on the client page, the Excel import and the API. The owner set the rule through the user
  on 2026-12-13.
- Decision:
  (a) Inbound, outbound and OMS orders with a product that is not fully measured (weight, length,
  width and height all above 0) are accepted on every path: client page, Excel import, API, and staff
  creation. The client can confirm them as usual.
  (b) An OMS or outbound order with such a product cannot be approved by the admin until every product
  on it is measured. For outbound the hold sits in the one gate every approval goes through (Approve,
  Confirm, bulk processing, the stage runner, picking without an approve). The order names the
  products (`needsMeasuring`); the admin list shows "Needs measuring · N" and the order page lists each
  product with a link to its edit form. Once measured, the order continues normally.
  (c) Inbound orders are approved as usual: that is how the product arrives to be measured.
  (d) An outbound order made by an approved OMS order is not held again: its OMS approval is where
  it waited (older ones, approved before this rule, are not stranded in the warehouse).
  (e) Quick outbound ships at once with no approval step, so it still refuses an unmeasured product.

## D-140 The COD pages show only COD of orders that are Delivered now (FIN-0054, FIN-0128; D-002)
- Status: approved
- Date proposed: 2026-12-16
- Context: the admin and client COD pages listed COD of returned orders and of orders whose delivery
  was cancelled (Returned and Invalid cards). The owner set the rule through the user on 2026-12-16:
  COD is tracked only for delivered orders.
- Decision:
  (a) The admin COD page (list, status cards, totals, export) and the client COD report show a COD
  record only while its OMS order is Delivered and the record is not Returned or Invalid. If the
  order leaves Delivered (returned, return waiting for receipt, cancelled, delivery reverted), its COD
  disappears from both pages.
  (b) The records are not deleted or changed (D-002): finance, settlements and the order page keep them.
  (c) The Returned and Invalid (delivery cancelled) cards and filter options are removed from both
  portals; the totals line reads "COD total (delivered orders)".

## D-141 Shipment movement: the owner's names, carriers follow the journey order, and who added a step (D-127, D-137; owner 2026-12-16)

- **Names.** Every carrier maps to the owner's EMDAD names: Babel "وصلت الشحنة الى نقطة التحويل" is
  "وصلت إلى مركز الانطلاق" before the shipment is on its way and "وصلت إلى مدينة التسليم" after it
  (production order: Created > ArrivedToHub > EnRoute > ArrivedToHub > OutForDelivery); "الشحنة ضمن النقل"
  and any carrier's in transit = "الشحنة في طريقها إلى مدينة التسليم"; out for delivery = "خرجت للتسليم مع
  المندوب"; Babel's agreed contact = "تم التواصل مع العميل والاتفاق على موعد التسليم"; a postponed contact
  or a carrier "postponed" = "تم الاتفاق مع العميل على تأجيل التسليم"; delivered = "تم التسليم بنجاح"; a
  carrier code that means not moving yet (created, pending, new, processing, ...) = "تحديث على الشحنة".
  Manual steps use the owner's wording ("هاتف العميل مغلق - ...", "تعذر التسليم - ...", "مرتجعة - ...").
  Labels are computed when shown, so old rows show the new names (no data migration).
- **Carriers follow the journey rules of staff entries.** A carrier event counts only if a staff member
  could have added the same step at that point: a step once, never back, nothing ordered after the shipment
  is closed. Contact attempts, postponements and failed attempts (staff or carrier) may repeat until it is
  closed; free events (shipment updates, custom movements) never block. A carrier event that breaks the
  order is kept for staff with an "Out of order" badge and is never shown to the client. It changes no
  order status (the carrier status handling is unchanged).
- **Delivered successfully** is a built-in closing step: added by the system when staff mark the order
  Delivered, unless the journey is already closed. On a carrier delivery the carrier's own Delivered event
  (shown with the same name) is the closing step. Staff
  may also add it by hand. "Left the main warehouse" stays automatic on Out for delivery.
- **Who added a step (admin only).** A staff step shows "بواسطة <account name>" (the account's full
  name, or its email); a carrier event shows "شركة الشحن"; a system step "تلقائي". The client portal shows
  no source badge and never receives the name or the carrier's name.

## D-142 A delivered order with a broken product: staff set its COD to 0, the order stays Delivered (D-027, FIN-0013, FIN-0049; owner 2026-12-17)
- Status: approved
- Date proposed: 2026-12-17
- Context: sometimes the buyer receives the order, then finds the product broken. A return is wrong
  here: it puts stock back (the product is broken) and, under a future policy not built yet, a returned
  order's shipping fee would be halved, although the delivery was done. The buyer gets the money back,
  so the COD must become 0.
- Decision:
  - On a **delivered** COD order, the owner (super_admin), admins (wh_manager), warehouse staff
    (wh_operator) and finance can use **Set COD to 0** (order page, COD box). A reason is required.
  - In one transaction: a correction of minus the current amount brings the COD record to 0, the
    order's COD becomes 0, an order event `cod.zeroed_after_delivery` is written, and the finance audit
    row (`finance.cod.adjusted`, `kind: zeroed_after_delivery`) keeps who, when, why, before and after.
  - The order stays Delivered, no return is created, no stock moves, and the shipping fee is unchanged
    (the client still pays it). In a settlement the COD (and the COD fee, a percentage of it) is 0.
  - Refused when: the order is not Delivered (use the return flow), the COD was already paid to the
    client (Settled / Paid out; correct it on the next settlement), the record is Returned or
    Invalidated, the COD is on an Issued settlement (Q-04), or the COD is already 0.
  - This is the only way a COD reaches 0. Every other COD correction stays above 0 (D-027). Clients,
    client API and imports can never create or type a COD of 0 (FIN-0013), and read-only roles cannot use
    this action.

## D-143 An admin edits every money amount of a settlement line, with a reason (FIN-0097, FIN-0102, FIN-0104, FIN-0214, D-142, Q-04; owner 2026-12-17)
- Status: approved
- Date proposed: 2026-12-17
- Context: on a settlement only the shipping fee of an OMS line could be changed, from a form far below
  the line, with the reason in a separate box. The owner asked to "edit any money: COD, COD fee,
  shipping fee, carrier fee, subscription, inbound order fees, outbound order fees, etc.".
- Decision:
  - Every line of a **Draft** or **Issued** settlement has an **Edit amounts** button. It opens a modal
    with the amounts the line type has and a required reason (at least 3 characters) inside the modal;
    problems are shown next to the field. Settled (locked by the database, D-010) and cancelled
    settlements are refused. Staff with finance write access only (`PATCH
    /finance/settlements/:id/lines/:lineId/amounts`).
  - Amounts per line type:
    - OMS order: COD (only when the line settles a COD), COD fee, fulfillment fee, shipping fee,
      carrier cost;
    - outbound order: fulfillment fee, shipping fee, carrier cost;
    - inbound order: fulfillment fee;
    - subscription: subscription fee;
    - custom and correction lines: the amount (signed, never 0).
  - Where each change is kept:
    - **COD**: an audited COD correction of the difference, as a manual correction (a `cod_adjustments`
      row, the order event `cod.adjustment_created` and the finance audit `finance.cod.adjusted`), and the
      order's COD follows (`codAmountManual`, as D-142). The COD may become 0 (this extends D-142, which
      was the only way to reach 0). Q-04 does not apply here: the change is made on the settlement
      itself, so the line and the COD stay in step. Only an Available COD is changed.
      The COD fee follows the new COD at the fixed COD % unless the COD fee is edited too.
    - **Shipping fee**: on the order, exactly as FIN-0214 (manual override in the order's rate
      breakdown, `finance.shipping_fee.adjusted`); the old shipping-fee route stays.
    - **Fulfillment fee, COD fee, subscription fee, carrier cost**: kept on the line in
      `settlement_lines.amount_overrides` and applied over the source on every refresh, so a refresh
      never reverts them and never flags them for review (Draft or Issued).
    - **Custom / correction amount**: on the line.
  - The line's net (COD − (fulfillment + shipping + COD fee + subscription) + adjustment) and the
    settlement totals are recomputed. The carrier cost is internal: it is not part of net and never
    reaches the client (not in the client lines, statement, export, or history; a change of the carrier
    cost alone is recorded as the internal event `carrier_cost_edited`, which the client never sees).
  - Each edit writes a settlement event (`amounts_edited`, with the reason, the changed fields, before
    and after) and the finance audit `finance.settlement.line_amounts_edited` (reason required).
  - Flagged rows of the settlement tables and the "fee not fixed" eligible row are readable in dark
    mode.

## D-144 The return QR scan is one operation: the whole order back into "Returns" in one transaction (FIN-0046, FIN-0050, D-134; owner 2026-12-18)

- **Owner, 2026-12-18:** the scan of a returned parcel must be its own quick-return operation, not a
  pipeline of the screen actions (create, plan, approve, receive, put away). Staff return whole orders;
  they choose neither products, nor a receiving dock, nor a location: the default "Returns" location is
  used. No useless or repeated queries.
- **Decision:**
  - `POST /oms/returns/confirm-by-scan` keeps its route and answer. It runs `QuickReturnService`:
    - It finds the return (by number or id) or the order (by number, id, client reference, tracking
      number, then the outbound and the carrier AWB) with one query per kind.
    - It returns every ordered unit not already on an open or completed return.
    - In ONE transaction it locks the order, checks again, creates the return (or takes the open one),
      puts every unit into the warehouse's "Returns" location (created if missing, as the order page's
      "Confirm return receipt" does) with a `return_receive` ledger row, records the events and
      completes the return and the order with the same COD rule as the order page (FIN-0050):
      - a whole-order return marks the order, its outbound and its COD returned;
      - a partial one lowers the COD and puts the order back to its status before the return.
    - After the commit it sends one live update per record and one admin notification.
    - Two scans of the same parcel at the same time make one return; the second answers "already
      received".
  - A scanned return that was started on the warehouse returns screen (it has a warehouse return
    document) is still finished through that document.
  - A whole-order return of a COD order that never got a COD record (a parcel back undelivered) no
    longer fails: there is no COD to lower, and the order is marked returned. Before, the error was
    hidden and the return stayed "approved" (5 production returns on 17 Dec).
  - The warehouse return completion no longer hides a failed OMS completion: it is logged.
  - A partly returned order, scanned again, receives the rest (it was wrongly called "already
    returned" and marked returned).
  - The manual return (products, dock and locations chosen by hand) and its stage buttons are
    unchanged. The other places that chain screen actions are listed in
    `docs/engineering/pipeline-anti-pattern.md`.

## D-145 Shipment movement: one card per step, the delivery city named, shared comments, one design (D-127, D-141; owner 2026-12-18)
- Status: approved
- Date proposed: 2026-12-18
- Context: the owner saw the same latest step twice (a catch-up copy marked «مزامنة تعويضية / غير مطبقة»
  next to the carrier event, both at 09:57), a hand-added «وصلت إلى مدينة التسليم» with no city, and a
  client section that looked different from the admin one, without the city or the notes.
- Decision:
  - **One card per step.** A "not applied" card (catch-up copy, out-of-order repeat) of the same step as
    another card within 10 minutes is the same event seen twice and is dropped; the kept card takes its
    location. Applied cards are never dropped (contact attempts can repeat) and the same step far apart
    in time stays. The «الأحدث» badge is on the newest applied card, and only there, in both portals.
  - **The delivery city.** Whoever adds «وصلت إلى مدينة التسليم» (staff or the carrier API), the card names
    the order's delivery city: in the title («وصلت إلى مدينة التسليم: حلب») in both portals, and on the
    location line (a staff entry: "district, city"; a carrier event keeps its own location for staff).
    The Add movement form has no city field, so the order's city is used. The client receives only that
    city (`deliveryCity`), never a carrier location.
  - **Comments for the client.** The Add movement form has a "Show this comment to the client" box, off
    by default; the comment reaches the client only when it is ticked (stored in the entry payload, no
    migration). Comments written before D-145, unticked comments and failed-attempt comments stay staff
    only (D-127.5). The client copy has carrier names, phone numbers and emails removed.
  - **One design.** Both portals render the same movement card and section header
    (`shared/design-system-next/lib/movement-card.tsx`): date and time column, tinted card, step icon,
    location line, «الأحدث» badge. The client gets no source chip, no «بواسطة», no «مزامنة تعويضية»,
    «غير مطبقة» or «خارج الترتيب», and never a carrier name (D-141 unchanged).

## D-146 Staff change a COD at any time down to 0; broken units come off the COD or stay out of stock (D-027, D-134, D-142, Q-04, FIN-0013; owner 2026-12-18)
- Status: approved
- Date proposed: 2026-12-18
- Context: D-142 let staff set a delivered order's COD to 0, but only through one button on the order
  page; the normal COD correction still refused 0 and the OMS edit pop-up had no COD field. The owner
  wants admins and warehouse staff to change the COD "whenever they want, as long as the order is not
  settled", 0 included, mostly because some or all units turn out broken. A broken unit must count for
  neither the COD nor the stock.
- Decision:
  - **Change COD** (COD page, order page COD box, a "Change" link next to the order's COD before its
    COD record exists, and a COD section in the OMS edit pop-up): owner, admins (wh_manager), warehouse
    staff (wh_operator) and finance. Two ways: type the new COD (0 or more), or enter the **broken units**
    per product, and the server takes their order-line price off the current COD (never below 0). A
    reason is required. `POST /cod/records/:id/set-amount` and `POST /cod/orders/:omsOrderId/set-amount`.
  - With a COD record: one correction of the difference (`cod_adjustments`), the order's COD follows
    (`codAmountManual`), the order event `cod.amount_set` (kind `set_amount` or `broken_units`, with the
    units) and the finance audit `finance.cod.adjusted`. Without a COD record: the order's COD changes
    with the same event and audit. The order status, stock and fees do not change.
  - Refused when: the COD was paid in a settlement (Settled / Paid out), the record is Returned or
    Invalidated, the COD is on an Issued settlement (Q-04), the order is cancelled, rejected or
    returned, the order is not COD, the amount is negative or unchanged, or a broken product is unknown,
    above its ordered quantity or has no price. A Draft settlement allows it (the line follows on refresh).
  - A COD that staff set to 0 by hand still gets its COD record (at 0) when the order is delivered, and
    later staff edits (for example the shipping fee) keep it valid. A 0 that comes from missing prices is
    still refused (D-027), and clients still never create or type a COD of 0 (FIN-0013).
  - **Returns with broken units**: staff enter, per product, how many returned units are broken
    (create-return window "Broken (not to stock)", or "Confirm return receipt" where the remainder of the
    good quantity is broken). Broken units count as returned (the COD and "order returned" follow the
    full returned quantity) but are **not added to stock at all**: no bin, no ledger row. The return line
    keeps `goodQuantity`, `damagedQuantity` and `damagedDisposition = 'broken'`. This replaces the
    quarantine/scrap choice of D-134 in the forms (the API still accepts quarantine and scrap).
  - Broken units typed when the return is created are used by every receive path (one click, bulk,
    order page). The staged warehouse flow (approve → receive → put away) refuses such a return, so
    broken units can never be put back by it.
  - D-142's "Set COD to 0" button stays and works as before; the older correction route
    (`POST /cod/records/:id/adjustments`) keeps its rules.

## D-147 COD and the shipping fee are never added together: the order subtotal is the products only (owner 2026-12-18)

- The order subtotal / total is the products total only (sum of price × qty), which is what the COD
  defaults to. It used to be "products + shipping fee", so a $15 COD with a $3 fee showed an $18 total
  on the admin and client order pages, the client dashboard, the Google Sheets export, the public API,
  the OMS dashboard revenue, the "Total value" filter and the sales report.
- This holds whoever pays the fee (Emdad pays or the buyer pays). The shipping fee is always shown as
  its own amount; the waybill shows a fee only when the buyer pays it (owner 2026-12-16).
- Every write path stores subtotal = products: create, approve with a fee, order edit, Edit shipping
  fee, the client rate engine and the re-ship fee.
- Bulk shipping details asks carriers for quotes with the COD only, never the order total.
- Old data: migration `20270220120000_oms_subtotal_products_only` sets subtotal = products only on
  the orders stored exactly as "products + fee". Others (no fee, typed subtotal, lines without a
  price) are left. The COD is never changed.
- Not changed on purpose: Sila. When the buyer pays the fee on a COD order, Sila only accepts one
  amount to collect, so Sila is sent COD + Sila's own fee (what the buyer really pays the courier).

## D-148 Client API refusals name every bad field and how to fix it, and are logged without personal data (owner 2026-12-18)

- **Why:** on 2026-12-18 a client's API order was refused with only "Order payload is invalid.". The cause had to be worked out from the response size. It was the recipient phone, and the same refusal had happened 7 times since 4 Dec. Details: `docs/handover/2026-12-18-client-api-refusals.md`.
- **The error shape is unchanged:** `{ code: 'VALIDATION_ERROR', message, fields }`. The message keeps its old headline and then lists every problem as "field: what to change".
- **All problems in one reply:** the business checks (ship date, name, country code, phone, address, duplicate SKU, unit price, unknown SKU) are all reported together. Format errors (step 1) now carry a `fields` map too, with the same message list as before.
- **Request id:** client API errors always carry `requestId`, the id of the request's log line.
- **Phone refusals** describe the number: digit count, prefix, two numbers joined, wrong country. They never echo the number itself.
- **Logging:** each refused `/api/v1/` call writes one `api_refusal` log line. It holds the company id, the API key id, the endpoint, the code, the fields with their rules, and the client's `externalOrderId`. Input values are masked, and personal data and secrets are never written.
- **No validation rule changed.** Wafa Telecom numbers (091/092) are still refused; accepting them is open for the owner.

## D-149 Order intake log: every attempt to create an order, with all the data received (owner 2026-12-18)
- Status: approved
- Date proposed: 2026-12-18
- Context: Plaza's API orders were refused for the recipient phone; the logs had only the reason, never
  the data (D-148 kept no personal data), so nobody could see what number actually arrived, or whether
  something changed it on the way. The owner: "we stored personal data on our system anyways… we want
  the logs to keep the full data of the order… the date of the request… the IP address… if there is a
  packet loss".
- Decision:
  - Every POST that creates OMS orders is recorded in `order_intake_logs`: the public API
    (`/api/v1/oms/orders`), the client form and import file, the admin form and import file.
  - Kept: when it arrived and how long it took; the channel; client, user, role, API key id; the
    client IP (the last public X-Forwarded-For entry, which is what our Nginx saw; earlier entries can
    be typed by the sender), the whole forwarded chain and the proxy address; user agent and the non-secret headers (never Authorization,
    cookies, the API key or secret); the raw body exactly as received (up to 1 MB) or the uploaded file
    itself (up to 5 MB, with its SHA-256); the input after validation and conversion, and the list of
    fields that changed between the two; the HTTP status, the outcome (created, duplicate, refused,
    failed, aborted), the error code, message and fields, and the answer sent back.
  - A request without a valid login or API key keeps at most 16 KB of its body, and its 429 refusals
    are not recorded, so strangers cannot fill the disk.
  - Transport facts: Content-Length declared vs bytes received, a body cut short or unreadable (the
    body parser's error), and a client that disconnected before the answer. TCP retransmits lost
    packets below the application, so a "packet loss" the application can see shows up as one of these.
  - Only super_admin and wh_manager can read it (Admin → Order intake log). Kept 180 days; a daily job
    at 05:45 UTC deletes older entries. Writing it never delays or fails the order request.
  - The D-148 `api_refusal` line in the server log stays as it is.
- Approved by / date: owner, 2026-12-18 (message above).

## D-151 Staff edit any order, in any status, in one window (owner 2026-12-20)
- Status: approved
- Date proposed: 2026-12-20
- Overrides, for staff only, the status locks of D-004, D-131, D-133 and D-146. Clients gain no right, and the read-only
  roles stay read-only.
- Decision:
  - Every OMS, inbound and outbound order can be edited in any status, from one edit window that has the fields of the
    creation page. Only the client (trader) is fixed. An outbound made from an OMS order is edited on that OMS order.
  - An edit is saved in EMDAD only and never sent to a carrier. Before saving, one alert lists the changes and, when a
    carrier has the shipment, says to call them. Carrier webhooks keep moving the status and the shipment movement; they
    never change the recipient, address, products, COD or fees.
  - Products: stock follows by the difference (reservation, picked units, sent units or received units), in the same
    transaction; a shortage refuses the whole edit. Quantities cannot go below what already came back.
  - Money: not settled, the records follow directly (a draft settlement too). Settled, the settlement is never changed;
    the difference goes to the client's next settlement as one correction that always equals "what it should be now"
    minus "what was settled", so editing 29, 20, 25 gives -4 and never counts twice. The COD fee percent follows the
    corrected COD and is shown as its own amount.
  - Each edit is recorded with who, when, and old and new values. If somebody else changed the order meanwhile, the save
    is refused and the window offers to reload.
- Tests: `test:integration:d151`, `test:integration:d151-warehouse`, and the window specs in the admin portal.
- Approved by / date: owner, 2026-12-20.

## D-152 A polled Babel or Joud stop starts the return (amends D-127.1; P-010; owner 2026-12-21)
- Status: approved
- Date proposed: 2026-12-21
- Context: the client's report P-010: Babel "تم ايقاف الشحنة" and Joud "تم الغاء الشحنة" are "a sub-status inside the
  return". Neither carrier sends it by webhook. Babel's stop is only in the answer to our poll, and Joud has no webhook,
  so under D-127 the order stayed Out for delivery (60 of 60 production stops, a median of 30 hours).
- Decision:
  1. A polled Babel stop, return shipment or hand-back, or a polled Joud cancel, is applied like a webhook: the order
     becomes "waiting for the return" and the warehouse confirms the receipt as before. Stock never changes here.
  2. Only while the order is out with the carrier. A polled hand-back also moves a waiting return forward.
  3. A staff decision always wins: a polled step older than an undone, rejected or received return, or a resumed
     delivery, never moves the order again. An answer without its own time never overturns any staff decision.
  4. Never for a parcel reported lost or damaged. No carrier fee is read from a poll.
  5. An order that was already stuck enters the return on the first poll after the release.
  6. The step is shown as applied, to the client too, once the order really is in returns.
  7. When a stopped parcel continues under a new waybill (5 of 826 stops), staff are told; nothing changes by itself.
  8. Every other poll stays store-only: all of Sila, Fatih and Sena, and every other Babel and Joud status.
- Tests: `p010-polled-return-step.unit.spec.ts`; `FIN-0219 + P-010 D-152` in `test:integration:finance`.
- Approved by / date: owner, 2026-12-21.

## D-153 "With a failed attempt" is one rule on every screen (amends D-135 f; P-012; owner 2026-12-21)
- Status: approved
- Date proposed: 2026-12-21
- Context: the client's report P-012: the same company had 4 orders under "With a failed attempt" in the admin portal
  and 3 in the client portal. The fourth was flagged "needs follow-up", which D-135 hid from clients. The admin
  dashboard tile did not count it either, although it opens the list that shows it.
- Decision:
  1. One filter for the lists, the status counts, the exports and the dashboard tile of both portals: a failed attempt,
     or an open "needs follow-up" flag.
  2. The client portal shows the red "يحتاج متابعة" badge on the list and the order page. It receives yes / no only:
     never the number of failures, the time, who, or a note, and the follow-up events stay out of its timeline.
     Clearing the flag stays with staff.
  3. The "With a failed attempt" pill has a red icon and is red, not green, when selected, in both portals.
- Tests: `m1-03-follow-up-api.unit.spec.ts`, `m1-01-client-failed-attempt.unit.spec.tsx`, `M1-03 A` in
  `test:integration:finance`.
- Approved by / date: owner, 2026-12-21.

## D-154 The client sees the reason of a failed contact or delivery, in our own words (D-127.5, D-141, D-145; owner 2026-12-21)
- Status: approved
- Date proposed: 2026-12-21
- Context: the client asked why the text under a movement step ("فشل التسليم بعد الذهاب الى العنوان - تم الاتصال ورفض
  الاستلام") is only on the admin page. The owner's rule stands above it: the client must never learn that an outside
  carrier exists. Couriers type freely in that text (production: "سمع بابل وفصل الاتصال", a price agreed with the
  merchant), so removing carrier names is not enough.
- Decision:
  1. An allowed list (`movement-reason.ts`): refused, not ordered, asked to open the parcel, wrong number, wrong
     address, address change, not at the address, out of coverage, no answer. A part of the carrier text must equal a
     listed phrase; the client gets our sentence. Anything else shows nothing and stays with staff.
  2. "استلام مركز" reads "سيستلم العميل من نقطة التسليم". Only a certain agreed time is shown (hours 1 to 12, a day,
     the morning). Courier notes and carrier places are never sent.
  3. The client Orders table shows the newest card of the order page (step and reason) instead of the last carrier
     text with the names removed.
  4. A contact whose text gives one of these reasons is never titled "agreed the delivery time" or "postponed by
     agreement", in both portals, and it does not reset the follow-up count (amends D-135 a for these texts).
  5. The movement section never passes on an API message or error: they named "الناقل" and "provider".
  6. The client notification sent when the parcel leaves our warehouse says "خرج للتسليم". "مع المندوب" is only for the
     last-mile movement step (client 2026-12-21: 303 notifications, a median of 23 hours before the courier step).
- Tests: `d154-client-movement-reason.unit.spec.ts`, `m2-02a-client-list.unit.spec.ts`,
  `notification-text-client.unit.spec.ts`, `d154-client-reason.unit.spec.tsx`.
- Approved by / date: owner, 2026-12-21.

## D-155 The client portal has the admin portal's fonts, sizes and theme, phone first (client 2026-12-21)
- Status: approved
- Date proposed: 2026-12-21
- Context: the client asked for the client portal to look like the admin portal, mostly on phones. Measured on the same
  orders at 375px: client tables were 10.7px / 12.8px next to the admin's 13px / 14px, status labels 10.7px next to
  13px, and only the client portal downloaded Inter from Google (and tightened its letters).
- Decision:
  1. The admin portal is the reference for fonts, sizes, weights and colours. The content of the pages stays different.
  2. No web font download in either portal; the same font names, the same self-hosted Arabic face, no letter spacing.
  3. Client tables and status labels take the design system's own values (`client-frontend/src/styles/admin-match.css`).
     Dashboard, notifications, billing and settlements take its text sizes (`ds5-text` on the page root).
  4. The failed-attempt pills are the shared `PillTabs`; the table footer has the design system look. The dashboard's
     order summary shows three tiles a row on a phone.
- Tests: `d155-admin-match.unit.spec.ts` reads both stylesheets, so a change in the design system fails it.
- Approved by / date: owner, 2026-12-21.

## D-156 The client portal answers first and checks behind it (owner 2026-12-21)
- Status: approved
- Date proposed: 2026-12-22
- Context: the client said the portal is slow. In production its API is not slower than the admin's, but two screens
  wait for an outside service: the shipment movement (1.0 to 1.6 s when the carrier is asked) and the Excel import
  preview (14 s and 16 s), which searched every address on the map service, one at a time and 1.1 s apart.
- Decision:
  1. The order page shows the steps already saved at once (`shipping-movement?saved=1`); the live answer replaces them.
     The same D-154 rules build both answers. "No data" is only said after the live answer.
  2. The preview asks our own location list whether an address is known (all 1,092 valid addresses of our orders are
     in it) and the map service only when it is not. The import still saves the same map point: it is searched while the
     client reads the preview, by one worker with one search at a time, because all orders share that queue. A new
     preview replaces the waiting list of the same company, and orders with errors are not searched.
  3. The client portal keeps its 10-second refresh.
- Tests: `d156-import-preview-speed.unit.spec.ts`, `movement-sequence-entry.unit.spec.ts` (savedOnly),
  `d156-movement-saved-first.unit.spec.tsx`.
- Approved by / date: owner, 2026-12-21.

## D-157 Filters: shipping date, coming back, one filter at its tag, clients searched by name (P-005, owner 2026-12-22)
- Status: approved
- Date proposed: 2026-12-22
- Context: P-005. The client had asked for a filter by shipping date, lost his client filter when he came back from an
  order, had to open the More filters panel to change one filter, and could no longer search a client by name.
- Decision:
  1. "تاريخ الشحن" is the third date type of the orders filter, in the admin app and in the client portal. It is
     `out_for_delivery_at`, the same date as the "تاريخ الشحن" column of the orders export. It is never the planned
     "تاريخ الشحن المطلوب". The list, the status counts, the groups and the export use one filter. It is sent only
     with a date.
     The client portal export used to refuse any date type (HTTP 400), the closing date included; it accepts them now.
  2. An address is read once for each new link (`useFiltersFromAddress`). Coming back to a list (browser Back or a
     reload) keeps every filter chosen on it. A new click on a dashboard card still opens a clean list.
  3. On every admin list, the tag of a filter that is a choice opens that filter at the tag; the x still removes it.
     The tags of the search box and of on/off choices only have the x.
  4. OMS returns has a client filter.
  5. Every client filter of the admin app is `ClientFilterSelect`, searched by name.
- Not changed: every date filter still counts days in UTC, not Damascus time.
- Tests: `p005-ship-date-filter`, `p005-ship-date`, `useFiltersFromAddress`, `p005-filter-controls`,
  `client-orders-date-type`, `client-oms-export.service`.
- Approved by / date: owner, 2026-12-22.

## D-158 The settlement client copy and the COD report are A4 PDFs made by the server (P-007, client 2026-12-19)
- Status: approved
- Date proposed: 2026-12-22
- Context: P-007. The client copy was the screen printed by the browser: half of the sheet stayed empty, order numbers
  broke over four lines and every order appeared twice (once under COD, once in the fees table). The COD report said
  "All Clients" although one client was chosen.
- Decision:
  1. Both documents share one page (`backend/src/pdf/report-document.ts`): A4 portrait, Arabic or English like the
     screen, with the client's name, one large result and coloured sections whose headings repeat on every page.
  2. Client copy: all orders in one table, each once, with the city; by default delivered orders first, then returned
     ones, by order number (point 5). Returns have no section of their own (client 2026-12-22: a red "returned" block reads badly for a
     trader); the status is a small word under the order number, soft green or soft red so the eye finds it.
     On amounts + is green and − is red. Section totals add up to the settlement's net. A section without lines is not
     printed, so a client without inbound or outbound orders never sees one. A paid settlement says paid, and a
     cancelled one says the amount is not payable.
  3. The COD report names the chosen client also when rows are ticked. Without a client filter it names the client when
     every row is his. In the PDF a payout reads "Paid out", without how the system recorded it.
  4. The PDF is shown in the page on a computer, and opened or downloaded on a phone.
  5. Staff choose how the orders are sorted and grouped (client 2026-12-22), above the PDF. Sort by status, order number,
     delivery or return date, creation date, shipping date, city, recipient, collected amount or net, both ways; group by
     status, city, or delivery or return day, each group with its count and its own amounts. A choice counts for that one
     PDF. "Save for this client" (finance write, audited as `finance.settlement.pdf_layout_saved`) keeps it on the client
     (`companies.settlement_pdf_layout`), and every later PDF of that client uses it, in the client portal too; the
     client himself has no choices. Only the order of the lines changes, never an amount.
     The delivery or return date is the order's `delivered_at` or `returned_at`, not the line's `occurred_at`, which is
     when the money became available. An order without the date stands last. The date sorted by is printed.
  6. The COD PDF asks for the same kind of choices at each export and saves none. A group shows what was collected in it,
     per currency; grouped by collection status it shows the amount of that status.
- Not changed: the settlement screens, the Excel files' columns, and the Emdad copy apart from using the full sheet width.
  The dates of the COD report and of the period stay in UTC, like the Excel export; the order dates of the client copy
  are days in Syria (UTC+3).
- Tests: `p007-settlement-client-pdf`, `p007-settlement-pdf-layout`, `p007-settlement-pdf-default`, `p007-pdf-layout`, `p007-cod-report`, `p007-pdf-document`, `cod-export.util`.
- Approved by / date: owner, 2026-12-22, after the client saw the samples and his feedback was built in (points 2, 5 and 6).

## D-159 A prepaid order has no COD and needs no amount (D-027, FIN-0013; client 2026-12-26)
- Status: approved
- Date proposed: 2026-12-26
- Tree nodes: FIN-0013
- Context: every order with a total of 0 was refused, whatever its payment method, so a trader who was already paid had to
  invent a price to send a prepaid order. The label then printed "COD 0 USD". Next-phase requirements, group 1 (item 1.1).
- Decision:
  1. A prepaid order is accepted without any price, wherever an order is created, edited, imported or approved: admin,
     client portal, admin CSV, client Excel and client API. Its COD is empty, never 0.
  2. It gets no COD record, so it is not on the COD page and pays no COD fee. It is settled with its other fees only.
  3. A price may still be given on a prepaid order; it is information and is never collected.
  4. Without prices, screens, exports and the API show no order amount (empty, not 0). The database keeps subtotal 0.
  5. The waybill reads "prepaid" in Arabic and has no COD cell. The shipping companies get a shipment with nothing to collect.
     A shipping price request sends the order's COD only, never the products total of a prepaid order.
  6. A prepaid order without prices that becomes COD needs its prices, or a COD amount above 0 typed by staff.
  7. On an edit, a price sent as null (or 0) on a prepaid order removes the old price; a price that is not sent is kept.
  8. The OMS order's payment method decides what is collected. An edit after approval updates the warehouse order too, so
     the shipping company is told the new COD. Shipping details never write a COD on a prepaid order.
  9. A delivered COD order that becomes prepaid leaves the COD page (its record stays for finance, corrected to 0), unless
     that COD was already paid in a settlement.
- Replaces the last sentence of D-027 for prepaid orders. COD and credit orders keep their required amount.
- Not changed: D-142 and D-146 (staff may set the COD of a COD order to 0 for broken units; that is a COD of 0, not "no COD").
- Outside the code: Sila's documentation refuses a shipment with nothing to collect unless "no collection" is enabled on the
  account, or the buyer pays the shipping. Emdad has to ask Sila to confirm it.
- Tests: `order-rules`, `oms-orders-validation-parity`, `m2-04-import`, `external-oms-refusals`, `waybill-cod-fee`,
  `oms-order.mapper`, `d159-prepaid-no-collection`, `d159-prepaid-no-cod`, `d159-prepaid-order-lines`, `oms-order-edit`, and
  `test:integration:d159` (creation to settlement on a database).
- Approved by / date: owner, 2026-12-26 (requirements PDF and his confirmation in chat).

## D-160 New orders run in the new Syrian lira; EMDAD's own prices stay in dollars until settlement (client 2026-12-27, member B 2026-12-28)
- Status: approved
- Decision:
  1. A new order's COD and product prices are new Syrian lira (`SYP_NEW`), exact whole numbers, never converted.
  2. EMDAD's shipping, fulfillment and subscription prices stay in dollars and become lira when the settlement is issued,
     each rounded half-up to the nearest 10. The COD fee is a percentage of the lira COD, to a whole lira; EMDAD also
     reads it in dollars at the settlement's rate.
  3. One settlement may hold both currencies. Every line has one; each currency has its own total and its own payment, and
     nothing adds or subtracts across them. A Draft follows today's rate; issuing fixes it.
  4. Old dollar orders, inbound orders and subscription cycles finish in dollars, in the dollar part of the settlement.
  5. The client sees only lira on a lira order: the exact COD, and the shipping fee as an estimate at the rate of the
     creation day. The estimate never follows the rate and is never used to charge. Issuing the settlement gives the
     final amount. COD fee, packing and subscription appear on the settlement only. Only super admins see dollar prices.
  6. One switch (`money_settings.order_currency`) moves every client together.
  7. "SYP" always means the new lira, also from a carrier. The old lira is not used.
  8. The rate is typed by a super admin or read from an API, chosen with one switch on the Carriers page. A super admin
     can type a special rate inside one Draft settlement. It counts for that settlement only and always wins.
- Replaces: D-008 (USD only), D-021 (its currency part), D-023 and D-061 (manual rate only).

<!-- D-161 to D-169: member A writes below this line -->

## D-161 The exchange rate, where it comes from, and the switch of new orders (client 2026-12-27, member A 2026-12-28)
- Status: approved (points 1, 3 and 8 of D-160 made exact)
- Decision:
  1. A rate is new lira for one dollar, between 20 and 2,000, with at most 4 decimals and Western digits. One rate is in
     use; every rate that was used, waits or was refused stays in the history (`fx_rates`) with who and when.
  2. One service writes it, in one transaction that holds the `money_settings` row: the history row, the rate in use and
     `shipping_fx_settings.manual_rate` (old lira, x 100), which older code still reads.
  3. A change of more than 25% is saved by hand only after "Yes, this is right". From an API it waits for a super admin,
     who gets a notification; the old rate stays in use meanwhile. A refused rate is not asked about again.
  4. By hand or from an API is one switch. Turning to the API asks with both numbers and needs a good answer. The API is
     the Central Bank's page or an own JSON service; it is read every hour at minute 10 (an own service every
     3 hours, because free ones count the reads), on one server, and never while the
     switch is by hand. A failure is stored and shown and changes nothing; after 5 days without a good answer the super
     admins get one notice.
  5. The key of an own service is stored encrypted, is never sent to a browser or the audit log, and is used only for the
     address it was typed for. Only public https addresses are read, with no redirect, 15 seconds and 1 MB at most.
  6. The currency of new orders is one switch on its own page. It needs a rate, no waiting rate, a yes to the connected
     carriers that may not collect lira, and a typed word. Going back to dollars is always possible. Orders keep the
     currency they were made in.
  7. Production refuses the switch to lira while `LIRA_RELEASE_READY` is false (`modules/money/lira-ready.ts`).
     Staging may switch before that, so the lira can be tested there: it is the server whose `BACKUP_ENV_ID` is `staging`.
  8. A warehouse manager reads the rate; only a super admin changes it or sees the switch. A shop can ask only for the
     currency of new orders: no rate, no date, no name.
- Tests: `rate-rules`, `lira-ready`, `cbs-bulletin`, `rate-api`, `money.controller`, `lira-exchange-rate`, `lira-order-currency`,
  `lira-carriers-tabs`, `test:integration:lira-a` (A1 to A3), `ops/server/tests/rollback-lira.test.sh`.

## D-162 A new order is made in the currency of the switch (client 2026-12-27, member A 2026-12-28)
- Status: approved (point 6 of D-160 made exact)
- Decision:
  1. Every way to make an online order (staff form, shop form, sheet, Excel, API) sends the currency its prices were
     typed in. The server compares it with the switch inside the transaction that saves the order. Another currency is
     refused (`ORDER_CURRENCY_CHANGED`) and nothing is saved. While orders are in dollars an empty currency still passes;
     in lira it does not.
  2. A form that is refused, or a draft from before the switch, empties its prices and says why. It never converts them.
  3. Lira prices, discounts, COD and quantity x price are whole numbers.
  4. The rate of the moment is written once on a lira order (`fee_estimate_rate`). It is for the estimate only and never
     changes. An order can be made without a rate; its estimate is then empty.
- Tests: `request-currency`, `lira-order-form`, `lira-shop-order-form`, `test:integration:lira-a` (A4).

## D-163 An edit never changes the currency of an order (member A 2026-12-28)
- Status: approved
- Decision: an edit may repeat the order's own currency; any other is refused (`ORDER_CURRENCY_FIXED`). New amounts are in
  the order's currency, also when the switch has moved. Old dollar orders keep their dollars and decimals. An old row with
  the code SYP is not guessed: it keeps its code and its amounts.
- Tests: `lira-order-edit`, `test:integration:lira-a` (A5).

## D-164 The shipping fee of a lira order is kept in dollars (D-160 point 5, member A 2026-12-28)
- Status: approved
- Decision: `oms_orders.shipping_fee` is dollars on every order. On a lira order only a super admin sees or sets it
  (`DOLLAR_PRICE_FORBIDDEN` for the others), in the edit form, the fee window, the bulk window and "Needs attention".
  Others read that the price is in dollars and that a super admin changes it. Dollar orders stay as they were.
- Tests: `lira-fee-window`, `carrier-quote-display`, `test:integration:lira-a` (A6).

## D-165 COD of a lira order, and totals (member A 2026-12-28)
- Status: approved
- Decision:
  1. A COD in lira is made at delivery without any rate and without a dollar amount. It is whole lira, also after a
     correction or a part return (half up).
  2. Two currencies are never one number: every total, on a screen, in a file or in an answer, is one per currency. The
     old fields that hold one number hold the dollars.
  3. An amount filter works inside one currency.
- Replaces: the rule that a COD needs a rate to be booked (D-061), for lira orders.
- Tests: `cod-export.util`, `lira-cod-page` (both portals), `test:integration:lira-a` (A7).

## D-166 A file says its currency (member A 2026-12-28)
- Status: approved
- Decision:
  1. The Excel template carries its currency in the hidden stamp and in the price heading, and both must agree. A file
     from before is in dollars and stays good while orders are in dollars. The lira template has a new version number, so
     an older program refuses it instead of reading lira as dollars.
  2. A file in another currency than new orders is refused whole (`IMPORT_TEMPLATE_CURRENCY`), in the check and again at
     the import. A lira row that is not whole is refused with its row and column.
  3. The staff CSV must name the lira. Exports write the currency in full; on a lira order the dollar columns are filled
     for super admins only. A shop's Google sheet has a currency column.
- Tests: `m2-04-template`, `client-sheets-rows`, `lira-import-window` (both portals), `test:integration:lira-a` (A8).

## D-167 An order by API names its currency (member A 2026-12-28)
- Status: approved
- Decision:
  1. While orders are in lira, `currency` is required and must be `SYP`; while they are in dollars it may be `USD` or left
     out. Anything else is refused at `fields.currency`, together with the order's other mistakes (D-148), and the answer
     says what to send.
  2. The same `externalOrderId` sent again gives back the old order in its own currency.
  3. Answers say `SYP` or `USD`, never the database code. The shipping fee of a lira order is empty in them until it is
     given in lira with its state (D-160 point 5).
  4. The API documentation follows the switch. The intake log shows the currency each order arrived with, or "no currency".
- Tests: `external-oms-refusals`, `order-intake-log`, `test:integration:lira-a` (A9).

## D-168 Lira with the carriers (member A 2026-12-28)
- Status: approved
- Decision:
  1. "SYP" from or to any carrier is the new lira. Nothing sent to a carrier or shown to a person says `SYP_NEW`. A Babel
     price that says it is old lira is divided by 100.
  2. A lira COD goes to the carrier exactly as it is saved, on a send and on a re-ship. It is never converted, and staff
     cannot choose another currency for it (`LIRA_COD_IS_FIXED`). A dollar order may still be collected in lira.
  3. One gate (`codForCarrier`) stands before every send, re-ship, price list and bulk send. It refuses a lira COD for a
     carrier whose "May collect lira" switch is off, for a courier that collects dollars only, and for an old row with the
     code SYP. Prepaid orders have nothing to collect and are never refused. Joud's direct connection starts with the
     switch off, because its request names no currency.
  4. The switch is on the Carriers page. Only a super admin changes it, with a reason, and it is written in the audit log.
  5. A shipping fee is added to a COD only when both are in the same currency; otherwise the order is not sent.
  6. Carrier prices in dollars and in lira are compared by the managed rate only. There is no built-in rate any more:
     without a rate nothing is recommended across currencies, and the screen says why. Estimates are one line per currency.
     On a lira order only a super admin reads the dollar value beside a lira price.
  7. For a lira COD, Sila is asked for lira prices. A courier that answers in dollars is listed as not available in lira.
  8. The waybill and its Excel list name the lira in full ("ليرة سورية جديدة"). When the recipient of a lira order pays
     the shipping and the carrier's price is in another currency, the paper says so without an amount.
- Tests: `carrier-money`, `carrier-dollar-requests`, `carrier-currency`, `waybill-cod-fee`, `oms-waybill-layout`,
  `lira-shipping-form`, `lira-carrier-switch`, `lira-carrier-prices`, `test:integration:lira-a` (A10 to A12).

## D-169 Sena retired, and the safety net of the lira (member A 2026-12-28)
- Status: approved
- Decision:
  1. Sena is offered nowhere: not on Carriers, in a shipping form, in bulk shipping or in a filter. A send, a re-ship, a
     bulk send and a new connection are refused with "This carrier is not offered any more", and a refused send is shown on
     the order. Its webhook address answers 410, and the status check passes it by.
  2. Its row stays (`shipping_providers.retired_at`), so an order with an old Sena shipment opens with its label, history
     and waybill. The shop still never reads the name.
  3. Once orders in lira exist, `emdad-prod rollback` refuses a release from before the lira.
  4. `emdad-prod lira-check` counts what must never happen: a line in another currency than its order, lira and dollars in
     one total, a paid COD that is not settled, and eight more. It only reads.
  5. The release checks SYS-CUR-001 and RG-120 turn around: a shop reads no dollar, no rate and no database code on a lira
     order, and no SYP on a dollar order. An address that does not answer fails the check instead of being skipped.
- Tests: `test:integration:lira-a` (A14), `retired-sena`, `lira-check.test.sh`, `rollback-lira.test.sh`, `client-money` (QA).

The decisions of the order side (rate, switch, order entry, COD, carriers) come before this sentence.

<!-- D-170 to D-179: member B writes below this line -->

## D-170 The COD of an order that was settled as returned and delivered later (member B 2026-12-28)
- Status: repair of a loss (this COD was never paid to the shop, or was paid and stayed open). The rules below are
  approved when its pull request is merged.
- Problem: an order came back and went on a settlement with its fees only. It was shipped again and delivered. A line of a
  settled settlement never changes and an order has one live line, so its COD had no place to go. On a draft or issued
  settlement the line took the COD amount but not the COD record, so the COD stayed Available after it was paid.
- Decision:
  1. That settlement is already paid: the COD goes on the shop's next settlement with its COD fee, and nothing else (the
     other fees were charged). It is a correction line of the paid line that carries the COD record, so paying it settles
     and locks the COD. The builder adds it, and it stands under "Items ready to settle". The shop reads it among its
     orders, with the number of the settlement that charged the fees.
  2. That settlement is a draft or issued: the same line takes the COD and its record. The database allows this one
     change of a line: from no COD to the Available COD of its own order.
  3. Never twice. A paid line that already has a COD amount is not paid again. An order that got a correction in the
     shop's favour is left out by the builder and shown to staff, who add it only if the COD was not paid yet. A COD paid
     by a free custom line cannot be recognised: the old orders are counted and checked by hand before the release.
  4. The COD moves back to Pending, or the order comes back again: nothing is paid for it.
  5. Editing the COD of such an order (D-151) follows the COD: it corrects the COD record until the COD is paid, and only
     then stores a difference. The shipping fee still goes to the next settlement, because it was charged.
  6. A COD that is edited while its record waits for the next delivery (invalidated) keeps the new amount.
- Not changed: settled settlements, and the rows of old orders. No repair of old data runs with this change.
- Migration: `20270303120000_cod_link_on_open_line` (one function, no rows).
- Tests: `test:integration:d170`, `late-cod`, `d143-line-amounts-modal`, `oms-order-edit`, `m10b-draft-builder`.

## D-171 One settlement, one sum per currency (member B 2026-12-28)
- Status: approved by the owner as task B1 of the lira plan.
- Problem: a settlement had one set of totals for all its lines, so a lira line and a dollar line were added
  (3,000 + 45.50 = 3,045.50). The eligible items did the same with the COD.
- Decision:
  1. A shop still has one settlement. Lira and dollars are two parts of it, lira first, each with its own COD, charges,
     adjustments, net and statement. Nothing adds the two.
  2. The dollar totals stay in the old columns, the lira totals in the `_syp` columns. One function saves them, for a
     settlement and for an order edit.
  3. A settlement in dollars alone reads as before. With a lira line on it the single totals of the staff answers are
     null and `parts` has the amounts, so no reader takes the dollars for the whole.
  4. A line takes the currency of its order.
  5. Until fees can be turned into lira (B2), no settlement takes a lira order. Replaced by D-172.
  6. An order with the old code `SYP`, or whose COD has another currency than the order, is never settled by itself. It is
     listed with "Saved before the change: a super admin must decide". Which lira was meant is never guessed.
- Effect to know: an order with the old code `SYP` that is already on an open settlement is now shown as no longer
  eligible, and must be removed before that settlement is issued.
- Not changed: settled settlements. No migration, and no repair of old rows.
- Practice data: `lira-demo.js example|mixed` creates a shop with orders. It runs only where demo data is allowed.
- Tests: `test:integration:lira-b`, `settlement-parts` (backend and admin), `lira-demo`.

## D-172 Lira orders join the draft, their dollar fees at the rate in use (member B 2026-12-28)
- Status: approved by the owner as task B2 of the lira plan.
- Problem: shipping, packing and subscription are dollar prices, and a lira order is paid in lira.
- Decision:
  1. One press takes the orders of both currencies. COD and COD fee are lira already and never meet a rate. Every other fee
     becomes lira, each rounded to the nearest 10 (at least 10 when there is a fee). The exact dollars stay beside it.
  2. A draft saves the rate it was counted with (`new_syp_per_usd`). `rateInUse` alone decides which rate counts. The
     rate of the day an order was made plays no part.
  3. Reading never writes. When somebody who may edit opens a draft whose rate moved, the page asks for a check once. All its
     lira lines are then at one rate, also when one order is added later. The history gets one entry, which no client sees.
  4. Without a rate the dollar orders go on and the lira orders are listed as left out. A shop with only lira orders gets no
     settlement (409 `NO_USABLE_RATE`). An existing draft keeps its last amounts.
  5. A new dollar price that rounds to the same lira is saved without a "changed" entry.
  6. The dollars behind lira fees are only in the answers to super admins.
  7. An order edited while it is on a draft: its new dollar shipping fee goes on the line at the draft's rate.
- Closed until its task is done, each with a message: issuing a settlement with lira (B3, replaced by D-173); typing amounts on a lira line,
  because a typed fee is also saved on the order in dollars (B6); the client copy and the Excel file, which say dollars or
  no currency (B10). A settlement issued in dollars takes no lira order.
- Not changed: dollar settlements. No migration.
- Tests: `test:integration:lira-b`, `settlement-lira`, `settlement-rate` (admin).

## D-173 Issuing fixes the exchange rate (member B 2026-12-28)
- Status: approved by the owner as task B3 of the lira plan.
- Problem: a draft follows the rate. Without a fixed one, the shop could get another amount than staff saw, and a rate
  change could stop a payment.
- Decision:
  1. Issuing a settlement with lira orders opens a window with the rate and the amounts. The press sends the rate and the
     lira total the person read. If either is not the same any more, nothing is saved (409 `SETTLEMENT_RATE_CHANGED`) and
     the window shows the new amounts and asks again. Without a rate: 409 `NO_USABLE_RATE`, it stays a draft.
  2. The rate is saved with where it came from (`manual`, `api`, or `settlement`) and when. After that every check uses the
     fixed rate, never the one of the day. Paying needs no rate.
  3. A lira order added later to a settlement issued with lira takes its fixed rate. One issued in dollars alone still
     takes no lira order.
  4. When issuing or paying is refused because an order changed, the line is now marked at once. Before, the refusal also
     undid the marks. This holds for dollars too. The refusal says which buttons solve it.
  5. Paying fills the payment fields of the settlement's currency, next to the single payment reference.
- Closed until its task is done, each with a message: paying a settlement with both currencies (B5); a correction line for a
  paid lira line (B6); changing the COD or shipping fee of an order already paid in lira, because the difference would
  be paid in dollars (B7).
- Until B10 the shop's page, message, PDF and Excel can only say dollars, so a settlement issued with lira is not shown to
  the shop and sends it no message. Real shops cannot reach this: new orders are not in lira before B10 and B11.
- Not changed: issuing a settlement in dollars alone. No migration.
- Tests: `test:integration:lira-b`, `settlement-lira`, `settlement-rate` (admin).

## D-174 A special exchange rate for one settlement (member B 2026-12-28)
- Status: approved by the owner as task B4 of the lira plan.
- Problem: a shop can agree on another rate for one settlement. Then one settlement could have two rates.
- Decision:
  1. A super admin can type a special rate on the page of a draft. The most specific one wins: a settlement with its own
     rate never follows the global one, typed or read from an API. `rateInUse` decides it and the database refuses another
     rate over it (`chk_settlements_own_rate_wins`).
  2. It counts for that settlement alone. No other settlement and nothing on the Carriers page changes. A cancelled one that
     is built again starts at the global rate.
  3. The limits are those of the global rate: 20 to 2,000 (`RATE_RANGE`), and a question when it is more than 25% away from
     the global rate (`RATE_BIG_CHANGE`). Going back to the global rate asks nothing. Without a global rate it is refused.
  4. Saving counts every lira fee again. COD and COD fee stay, and so do the dollars and the orders themselves.
  5. Without any global rate, a special one is enough to add the lira orders and to issue.
  6. After issuing the rate is fixed (D-173): cancel the settlement and build a new one.
  7. Staff see the mark "Special rate" on the draft, in the Issue window and in the list. The history says who changed it, from
     what to what. The shop reads none of it: the entry `special_rate_changed` is internal.
- Not changed: settlements without a special rate. No migration.
- Tests: `test:integration:lira-b`, `settlements.special-rate`, `settlement-rate` and `settlement-parts` (admin).

## D-175 Each currency of a settlement is paid on its own (member B 2026-12-28)
- Status: approved by the owner as task B5 of the lira plan.
- Problem: a settlement with lira and dollars has two totals that are paid at different moments, and one reference cannot say
  which one was paid. Until now paying it was refused.
- Decision:
  1. Every currency has its own payment: reference, date and person. Paying one checks only the orders of that currency and
     makes only their CODs Settled. The currency must be named while two are open (`POST /finance/settlements/:id/settle`).
  2. When nothing is open any more the settlement is Settled in the same step, also when the last open line is removed. Its
     reference is the one reference, or `SYP: R-1 / USD: R-2`. Until then it stays Issued and reads "SYP paid, dollars open".
  3. A paid half is as closed as a paid settlement (`isLinePaid`, `PAID_LINE`): its lines are not edited, removed, added or
     refreshed, the settlement is not cancelled, its orders are not cancelled, and new plan prices do not touch them. A change
     to one of its orders waits for the next settlement. The database refuses the same.
  4. The open half can still change, with a reason, and a changed order there never blocks paying the other half.
  5. The two results are never subtracted from each other, also when Emdad owes one and the shop owes the other.
  6. The finance dashboard does not count paid dollars as owed.
- Not ready yet: what the shop sees of a settlement with lira (B10). Corrections in lira came with D-177.
- Not changed: a settlement in one currency has one reference and one button, as before. No migration.
- Tests: `test:integration:lira-b`, `settlement-parts`, `settlements.special-rate`, `settlement-pay-each` (admin).

## D-176 Amounts typed by hand on a lira line (member B 2026-12-28)
- Status: approved by the owner as task B6 of the lira plan.
- Problem: a shipping fee typed on a settlement is also saved on the order (FIN-0214), and the order's fee is in dollars. 300
  lira would have become $300. Typed amounts had no currency, and a custom line was always in dollars.
- Decision:
  1. On a lira line every typed amount is whole lira (`WHOLE_LIRA`), and it belongs to that settlement alone. A typed shipping
     fee is never written on the order. A typed 0 is a gift and stays 0.
  2. A typed fee has no dollar price behind it (`*_fee_usd` is empty) and does not follow the exchange rate. The other fees of
     the same line still do.
  3. "Back to the calculated price" (`calculated` on `PATCH .../lines/:lineId/amounts`) takes typed fees away again: the price
     is counted at the rate of the settlement, the fixed one after issuing. It needs a reason, like every edit.
  4. A changed COD still goes to the COD record and the order, because both are in lira.
  5. The carrier's cost stays in dollars. On a lira line only a super admin may change it.
  6. A custom line has a currency. It is the one of the settlement; with both on it, or both open, the person chooses. A lira
     line on a dollar draft gives that draft a rate. A settlement issued in dollars alone takes no lira.
  7. Cancelling loses the typed fees, and the page says so. The settlement's history keeps the currency of each typed amount.
- Not changed: dollar lines, also in a settlement with both. No migration.
- Tests: `test:integration:lira-b`, `settlements.typed-amounts`, `settlement-typed-amounts` (admin).

## D-177 An order edited on a settlement or after it was paid, in lira (member B 2026-12-28)
- Status: approved by the owner as task B7 of the lira plan.
- Problem: the difference of an order edited after payment (D-151) had no currency. A shipping price is in dollars and the
  paid line is in lira, so $1.50 more would have become 1.50 lira. Until now such an edit was refused.
- Decision:
  1. Not paid yet: the line takes the new dollar price at the rate of its settlement, the fixed one after issuing. The new
     price replaces an amount typed by hand, so the line follows the rate again. A changed COD leaves a typed fee alone.
  2. Paid: the difference is the new price at the rate of the settlement that charged it, rounded to 10, minus what the shop
     was really charged so far, typed amounts and earlier corrections included. $2.50 to $4.00 at 140 is -210, whatever the
     rate is today. It is stored in lira and never meets a rate again.
  3. The COD difference is exact lira, and the COD fee follows it in whole lira.
  4. A correction has the currency of its order and goes in that block of the shop's next settlement, also when the draft has
     only the other currency. The first lira gives the draft a rate. Without a rate the lira correction waits and the dollars
     can still be issued.
  5. A paid settlement never changes. Cancelling the settlement that holds a correction makes it wait again, once.
  6. With fees and COD on two settlements (D-170), each part follows its own settlement and that settlement's rate.
  7. A correction line typed by staff has the currency of the line it corrects.
  8. An order paid without any settlement has no rate: a changed lira fee is refused, and staff add a custom line instead. The
     same for an order that still has the old code `SYP`.
- To know: after a typed 300, a price that is changed and then changed back ends at the calculated price, not at 300.
- Not changed: dollar orders. No migration.
- Tests: `test:integration:lira-b`, `order-edit-money.rules`, `lira-order-edit` (admin).

## D-178 Inbound orders and subscriptions have a currency (member B 2026-12-29)
- Status: approved by the owner as task B8 of the lira plan.
- Problem: an inbound order and a subscription cycle were always saved as dollars, so after the switch to lira their fees would
  still be charged in dollars.
- Decision:
  1. Both get the currency that new orders have at the moment they are made (D-160), and keep it. An inbound order made before
     the switch and received after it stays in dollars.
  2. A cycle keeps its currency until it ends, also when the plan's prices are edited in the middle. The next one, started by
     itself or by hand, gets the currency of the moment it is created.
  3. Their prices stay in dollars. The settlement turns them into lira at its own rate, like the other fees (D-172).
  4. Without a rate a lira subscription or inbound order waits, and the dollars can still be settled.
  5. The shop reads `SYP` on its inbound orders, never the code of the database.
- `currency` has no default in `schema.prisma` for these two tables, so the compiler names every place that forgets it. The
  database keeps its default.
- Not changed: rows made before; the old invoices, which count in dollars. No migration.
- Tests: `test:integration:lira-b`.

## D-179 The finance totals are one per currency (member B 2026-12-29)
- Status: approved by the owner as task B9 of the lira plan.
- Problem: the finance dashboard and the totals of the settlements list read only the dollars of a settlement and added
  every COD into one number. With both currencies that is lira plus dollars, or a debt nobody sees.
- Decision:
  1. Every figure of the finance dashboard has one amount per currency, SYP first, then dollars. They are never added,
     and never set off against each other. Dollars alone look as before.
  2. A settlement with both currencies is one settlement in every count. A currency that is paid is not owed any more.
  3. A COD saved with the old code `SYP` is an amount of its own: "saved before the change".
  4. The totals of the settlements list have a part per currency (`parts`). The old single fields hold a list in dollars
     alone, and are null as soon as there is lira, as on one settlement (D-171).
  5. The list can be filtered by currency. A settlement with both is found under each; a draft without lines reads as
     dollars. While the currencies of an issued settlement are paid one by one, each balance says "Paid" or "Open".
  6. The home dashboard shows the same figures in the same way.
  7. The retired accounts, invoices and payouts stay in dollars. A lira COD cannot be confirmed or credited there, the
     repair leaves it out, and the old COD list gives no dollar value for it: a shop could read the rate from that.
- Not changed: the number of database questions (dashboard 8, list 9), the profit and fees of the home dashboard (B14).
- Tests: `settlements.m11`, `financial-lira`, `settlement-totals`, `business-dashboard-currencies`,
  `test:integration:lira-b` (B9).

## D-180 What the shop sees of a settlement with SYP (member B 2026-12-29)
- Status: approved by the owner as task B10 of the lira plan. The first number after the range of member B (D-170 to D-179).
- Problem: the shop's page, message, PDF and Excel could only say dollars, so a settlement with lira was hidden from the shop
  and its files were refused.
- Decision:
  1. One settlement stays one row, one page and one paper. Each currency is a part with its own orders, fees, total,
     direction and payment reference, SYP first. No line adds the two.
  2. PDF: the lira pages have whole numbers, the full name of the currency and nothing about dollars. The dollars start on a
     new page. Dollars alone give the same HTML as before, byte for byte.
  3. Excel and CSV: with lira there is a last column "Currency", SYP rows first, and in Excel a block of totals per currency.
     The staff file says that the carrier cost is in dollars. Dollars alone give the same file as before.
  4. The shop's answer has `parts` with `SYP` or `USD`, never a rate, a dollar price of a lira fee or a database code. The
     old single amounts hold a settlement in dollars alone, and are null as soon as there is lira.
  5. Message: "Emdad owes you 2,480 SYP and $85.00", or a sentence for each direction. When one of two currencies is paid the
     message names only that one, and its part of the page says "Emdad paid you". Old messages read as they did.
  6. A cancelled settlement without lines is shown in SYP when its rate was fixed.
  7. Staff read next to the payment reference and the custom line that the client sees these texts.
- To know: a shop that has the same fee in both currencies on one settlement can divide the two and find the rate. No page
  says it, but nothing can hide it there.
- Not changed: settlements in dollars alone, drafts (never shown to the shop). No migration.
- Tests: `settlement-client-lira`, `test:integration:lira-b` (B10), `settlements-lira` and `notification-text-client` (portal).

## D-181 A shop reads a SYP order in SYP only (member B 2026-12-29)
- Status: approved by the owner as task B11 of the lira plan.
- Problem: the shipping fee of a lira order is stored in dollars. The shop's order page printed "2.50 SYP_NEW", its list called
  every COD dollars, the history sent the old and the new dollar fee, and the subscription page shows dollar prices.
- Decision:
  1. The shop reads the shipping fee in SYP with a state. Before the settlement: an estimate, the dollar fee at the rate of the
     creation day, so it does not move with the rate. On an issued or paid settlement: final, what was really charged with its
     issued corrections. A draft tells the shop nothing; a cancelled settlement brings the estimate back.
  2. No fee, a fee of 0 or no rate of the creation day: "Calculated at the settlement", never 0. Cancelled and never charged: "-".
  3. The answer filter does this for every answer to a shop, so a new page cannot forget it. An order it cannot look up gets an
     empty fee, never dollars. The API and the Excel file use the same function; it is one query for a whole page.
  4. An order row from before D-160 (code SYP) shows no fee: its fee was dollars under a SYP label.
  5. The history says that the fee was changed, without amounts and without the reason staff typed. This is for dollar orders too.
  6. What a carrier was told to collect, and the price list behind the fee, are never sent to a shop.
  7. While new orders are in SYP, the subscription answer and page have no price, COD percentage or order fee.
  8. The Excel file has the state beside the fee, and the currency, also when they were not ticked. Dollars alone: as before.
- Not changed: dollar orders, the staff's pages (B12), the invoices of the old money system. No migration.
- Tests: `shop-lira-orders` (backend and portal), `test:integration:lira-b` (B11; one case opens every route of a shop).

## D-182 Of a SYP order only a super admin gets dollars (member B 2026-12-29)
- Status: approved by the owner as task B12 of the lira plan.
- Problem: the staff's answers carried the dollar fee, the rate of the creation day, the carrier's cost and the margin of a SYP
  order to every role. A warehouse manager could read them on the page or in the network answer.
- Decision:
  1. The server takes the dollars out of every answer to staff who are not super admins, for anything that belongs to a SYP order
     and for the SYP part of a settlement. `DOLLAR_FIELDS` is the one list of names. A page has nothing to hide by itself.
  2. Everyone on staff reads the fee in SYP with the state of D-181. A super admin reads "$2.50 · 300 SYP, estimate".
  3. Dollar orders and the dollar part of a settlement are as before, for every role. Roles without money keep having none.
  4. The settlement file for other staff has no carrier cost and no margin on SYP lines.
  5. While new orders are in SYP, plan prices are read and saved by super admins alone. Cycle length, COD percentage and automatic
     renewal can still be saved by the same people as before; saving them never touches the prices.
  6. A page says that an amount is for super admins; it never shows 0, "null" or "pending" in its place.
  7. A waybill of a SYP order has no shipping fee in its data (it was never printed).
- Open: the live price list of the carriers, shown while a carrier is being chosen, still shows its prices to the people who book.
  The business dashboard, the reports and the assistant are task B14.
- No migration.
- Tests: `hide-dollars`, `lira-dollars-hidden`, `test:integration:lira-b` (B12; one case opens every staff route as four roles, and
  fails on a money name that nobody has classified).

## D-183 Carrier cost and profit in dollars at the settlement's rate (member B 2026-12-29)
- Status: approved by the owner as task B13 of the lira plan.
- Problem: profit is the shipping fee minus the carrier's cost. 350 SYP minus $2.00 would read as a profit of 348, and the loss
  warning would never fire. A cost in SYP needed a rate typed by hand for each shipment, so nearly every cost was missing.
- Decision:
  1. Profit on shipping is counted in dollars, for both parts of a settlement. It is the one total that joins the currencies.
  2. The fee is the dollar price of the order. A fee typed in SYP on the settlement is divided by the settlement's rate.
  3. `SYP` and `SYP_NEW` of a carrier are the same new lira, from every carrier. New costs are saved as `SYP_NEW`, so the same price
     in the other code is not a change. A cost without a currency stays missing; it is never guessed.
  4. A cost in SYP is divided by the settlement's rate. Before a settlement: by the rate of its draft, else today's, marked as an
     estimate. An estimate is never saved, not in the history either. A rate typed by an admin on one cost still wins, and goes
     away when a new cost is entered without one.
  5. A draft follows the carrier's cost. Issuing fixes cost and profit: a later rate or a later cost changes neither.
  6. A dollar order with a cost in SYP uses the rate in use when it is issued. A settlement in dollars alone still stores no rate,
     so the page of such an order keeps showing today's estimate while its settlement line has the fixed cost.
  7. No rate at all: the cost stays in SYP and the profit is "not known yet". Setting a rate closes the "Needs attention" rows that
     only waited for one.
  8. A settlement with SYP shows a super admin one box: fees, carrier cost, profit, and how many orders have no cost yet and are not
     counted. Other staff get neither the box, nor cost, margin or loss warning of a SYP line, also not in the history, the audit
     log or the file (D-182).
- To know: a cost of 22,000 SYP that was really old lira reads as $157.14 at 140. Nothing divides it by 100; the loss warning shows it.
- To know: the order that was paid as returned and delivered later (D-170) has no carrier cost on its second line, so its cost is
  counted once and a second delivery attempt is in no settlement's profit. It never touches the money of the shop.
- Not changed: settlements already issued, the business dashboard, the reports and the assistant (task B14). No migration.
- Tests: `carrier-cost`, `carrier-cost.update`, `hide-dollars`, `lira-carrier-cost`, `test:integration:lira-b` (B13).

## D-184 Dashboards, reports and the assistant: one total per currency (member B 2026-12-29)
- Status: approved by the owner as task B14 of the lira plan.
- Problem: 3,000 SYP and $45 of sales became 3,045. The home dashboard counted lira fees as dollars in the profit. The assistant was
  told that all COD is in dollars. An old invoice preview counted a carrier cost of 385 SYP as $385.
- Decision:
  1. COD and sales have one figure per currency (`byCurrency`). The old single fields stay and hold dollars only.
  2. A chart shows one currency at a time. The choice appears only when the week has sales in more than one. A report never draws a
     line or a pie over two currencies; it draws bars, with the currency in the label.
  3. Fees, carrier cost and profit on the home dashboard are in dollars, each settlement at its own rate, as its page says (D-183).
     A super admin gets all orders. Other finance readers get the dollar orders, and the page says "USD orders only".
  4. Every report with money has a currency column and one total per currency. `net` and `codTotal` of a settlement are its dollar
     part; the `Syp` fields are the other part. Settlement lines can be reported, each in its own currency.
  5. In reports and in the chat, a field in dollars that belongs to a SYP order (its fee, the carrier's cost) is empty for everyone
     but a super admin, and a note says so. Asking for exactly that is refused. Filters and order do not reach the hidden values.
     The dollar prices behind a settlement line exist for super admins only. Prices of plans and of shipping rates are refused to
     the others while new orders are in SYP (D-182).
  6. People and the assistant write `SYP`, never `SYP_NEW`. An old order with the plain code reads "SYP (before the change)" and is
     never added to the new lira. For a carrier's cost both codes are the new lira (D-183).
  7. The assistant gives one amount per currency and never converts. Its manuals say that the fees of a SYP order are on the settlement.
  8. A carrier cost in SYP with no rate anywhere is unknown, also in the old invoice preview. A page shows "No exchange rate".
  9. The written summary of a report comes from an AI model. A sentence with a figure of 1,000 or more that is not in the data of
     that report is left out (seen: 15,950,000 for 159,500). The tables never pass through the model.
- To know: the home dashboard's profit counts all fees, also of orders without a carrier cost, and says how many. The box on a
  settlement is the profit on shipping, of the orders with a cost only. Fees and carrier cost are the same on both.
- To know: the shop portal has no assistant; the assistant is for super admins today. The rules hold for the other roles already.
- Not changed: the shop's dashboard, which has had a COD total per currency since D-181. No migration.
- Tests: `lira-b14-reports`, `report-figures`, `lira-b14-dashboards`, `ai-assistant`, `assistant-manual`, `test:integration:lira-b` (B14).

## D-185 No trace of a carrier in the data a client receives (owner 2026-12-30)
- Status: approved by the owner. Completes the rule "for a client, EMDAD is the carrier" (D-127.5, D-154).
- Problem: no page showed it, but the data behind the pages did: `source: "carrier"` on the latest movement, events named
  `carrier.*` in the order's history (also in the API), and empty `carrier`, `awb` and `provider...` fields. The guard test allowed them.
- Decision:
  1. An event named after a carrier reaches a client as `shipment.update`, without a payload. The last filter of every client answer
     does it, so the answer after a cancel or an edit is covered too. A change of carrier is not sent at all.
  2. The latest movement says `source: "step"` or `"status"`. A movement step does not say who recorded it.
  3. A field about a carrier is not sent, not even empty. The API's order has no `carrier` field any more; it was never in the API
     guide and always null since 2026-12-27. `trackingNumber` stays, always null.
- Not changed: what staff receive, and every page of the portal. No migration.
- Tests: `client-no-carrier`, `no-carrier-fields` (portal), `test:integration:client-no-carrier` (no exceptions any more).

## D-186 The movement card shows the current shipment's journey only (changes D-141, D-145; owner 2026-12-30)
- Status: approved by the owner, after two reports from Emdad's staff.
- Problem: after a change of carrier the card kept "The shipment was cancelled" of the old shipment, for staff and for the shop (36 steps
  on 17 production orders). And a carrier that reported late put "on its way to the delivery city" above "arrived at the delivery city",
  as if the parcel had gone back (18 orders, staff only).
- Cause of the first: the replaced shipment is deleted and its steps lose their link. The card took every step without a shipment, as
  staff steps of manual shipping have none either.
- Decision:
  1. A carrier step without a shipment does not belong to the current shipment. It is not on the card, for anyone, nor in the "latest
     movement" of the lists. The current shipment's own cancellation is shown as before.
  2. An order with no shipment left keeps such steps, its only history, except those from before the parcel left the warehouse.
  3. A carrier step from before "out for delivery" that goes back behind a step already reached is not on the card.
  4. Other steps against the order keep the "Out of order" badge for staff: a second "out for delivery", or a delivery after a return.
  5. Nothing is deleted. All steps are under "Carrier events" on the order page, for staff.
- Not changed: order statuses, the rules for adding a step, the follow-up count (they used the current shipment already). No migration.
- Tests: `d186-current-shipment-movement`, `test:integration:finance` (D-186).

## D-187 A COD total in reports and in the assistant counts the corrections (member B 2026-12-30)

- Problem: the COD Summary and the assistant added up the original COD amounts. A corrected COD made them differ from the COD page
  and the dashboards ($1,550 against $1,548).
- Decision:
  1. COD records have a new report field `codAmount`: the original amount and its corrections, one total per currency, as on the
     COD page (D-103). The COD Summary, the assistant's list and its totals use it. "The largest COD" is found by that amount.
  2. `originalAmount` stays, for the amount before the corrections. A saved report that asks for it still shows that amount.
  3. The column of the COD Summary is now "Cod Amount" (it was "Original Amount").
  4. A COD total of the assistant that names no status comes per status. Asked for the available COD "in total", it once added
     paid, returned and cancelled COD too ($2,634.94 against $1,548), because the AI model left the status out. An answer with
     old lira carries a note that it is another currency: in one Arabic answer the model had added it to the new lira.
  5. The shipping calculator on the home dashboard shows the server's messages in the language of the page only.
- No migration.
- Tests: `test:integration:lira-b` (D-187), `shipping-fee-calculator`.

## D-188 No dollar part without money, and Emdad's own fees in dollars (changes D-171, D-175, D-180; owner 2026-12-30)

- Status: approved by the owner, after a check of staging against the client's requests.
- Problem 1: a stock delivery or a subscription from before the switch that was free gave a settlement in lira a dollar part of $0.00. The
  shop got a second page and a dollar block in its Excel, the settlement stayed Issued until staff also "paid" $0.00, and the shop
  read "dollars paid". On 2026-12-30, 7 production shops had such a delivery waiting.
- Problem 2: a super admin read the fees of lira orders in dollars on the settlement page, but not in the total, Emdad's Excel, Emdad's
  printed copy, the settlements list or the finance dashboard.
- Decision:
  1. With lira on a settlement, dollars are a part of their own only when a dollar line has money: a COD, a fee, an adjustment or a
     net that is not 0. The total does not decide: +5 and -5 are money.
  2. Otherwise the free lines stand with the lira orders as 0 SYP. They can be edited and removed. In the database they stay dollar
     lines, so the daily lira check has nothing new to know. If one gets a price, the dollar part comes back.
  3. The last payment closes the free lines with the same reference, and their CODs of 0 too. Before it, their sources are checked.
  4. When the lira is paid and the last dollar amount becomes 0 or its line is removed, the settlement is settled.
  5. `chargesUsd`: Emdad's charges on the lira orders in dollars, the sum of the dollars shown per fee. For super admins only (D-182).
     Lira stays the main amount. Emdad's Excel has five dollar columns at the end, filled on the dollar orders too.
- Not changed: a settlement in dollars alone, what a shop owes or gets, and a lira part of 0 beside dollar orders with money.
- No migration.
- Tests: `d188-free-dollars-and-own-fees`, `d188-own-fees-in-dollars`, `test:integration:lira-b` (D188).

## D-189 The lira sign is SYP in both languages, and a currency refusal says what to do (changes D-160; user 2026-12-30)

- Status: approved by the user (member A).
- Decision:
  1. The sign of the lira is `SYP` in Arabic too, on both sites, in messages, PDFs and files, as the dollar is `$` in both. It was
     `ل.س` in Arabic. In Arabic text the amount carries two invisible direction marks (`ltrText`), or the browser draws "SYP 2,480-"
     for -2,480. The words "ليرة سورية" stay in sentences and on paper.
  2. A request or an uploaded file may still say `ل.س`; it is read as before.
  3. The shipping calculator writes its amounts with the digits of every other screen (3,000).
  4. Sila takes a COD only in the currency of the chosen courier's fee, else it refuses with the code `currency_mismatch`. The code is
     read, not the text, which may be Arabic. Staff read that the two currencies differ, and to choose another courier; for a dollar
     order, also that the COD can be collected in the currency of the courier's price. The old text advised the opposite.
- Checked on 2026-12-30 with real shipments of 3,000 SYP from staging, all cancelled: Babel (`isNewSYP: true`) and Sila accept a COD in
  new lira, and Sila's SYP is the new lira. Joud's direct API has no currency field, so a lira COD is still refused there (D-161).
- No migration. No amount changes.
- Tests: `d189-lira-sign`, `shipping-error`, `test:integration:lira-a` (D189).

## D-190 Every shop user reads a short guide once when orders are in lira; the "What's new" note is for all staff (user 2027-01-01)

- Status: approved by the user (member A).
- Decision:
  1. Client portal: a window of four pages, shown once per account: what changed (nothing is needed for what the shop has), the API,
     the Excel file, adding an order by hand. Closing it is saved on the account (`users.whats_new_seen`), so it does not return on
     another device. Sign-in and `/auth/me` both say what was seen.
  2. It opens when new orders are in SYP, not at the release: until the switch an order or a file in SYP is refused, so a shop that
     followed the guide earlier would be refused.
  3. The API page has a text for the shop's developer or for an AI programming agent that can open its code. No product is named. It is in English and asks for answers in the owner's language. It first asks in which currency the store's
     prices are, so that a dollar price is never sent as lira, and it never gives an exchange rate.
  4. The guide never says who delivers, an exchange rate, or how Emdad sets its prices. Technical words stay on the API page.
  5. Admin "What's new": every account sees it, not the owner alone (changes the rule of 2026-12-26). The button to a page shows only to
     those who can open that page. The text holds no dollar price or cost of Emdad.
- No migration. No amount changes.
- Tests: `shop-guide`, `client-guide-seen`, `whats-new`, browser flow `flows-lira/shop-guide`.
