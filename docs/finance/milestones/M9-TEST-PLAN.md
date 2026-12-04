# Milestone 9: Eligibility

Leaves: **FIN-0076** ("left the warehouse" moment), **FIN-0078** (inbound), **FIN-0079** (outbound,
never double with OMS), **FIN-0080** (delivered OMS only with Available COD), **FIN-0081** (returned OMS:
fees only, after receipt), **FIN-0184** (cancelled excluded, single rule; shared with Milestone 7).

Status: implemented 2026-12-03 under the working rule D-024; delegated decisions in DECISIONS.md D-080.

Where it lives:
- Rule (pure): `backend/src/modules/finance/eligibility/eligibility-rules.ts`.
- Read-only service: `backend/src/modules/finance/eligibility/eligibility.service.ts`,
  exported by `FinanceModule`.
  - `listEligibleItems(companyId, periodStart?, periodEnd?, tx?)` is for the settlement builder
    (Milestone 10, FIN-0094).
  - `preview(user, { companyId, from?, to? })` is for the admin page.
- Endpoint: `GET /finance/eligibility?companyId=&from=&to=` (finance `read`).
- Admin page: Finance > **Eligible items** (`/finance/eligibility`).
- Schema: migration `20270126120000_finance_m9_left_warehouse`. It adds one trigger on
  `outbound_orders` and nothing else.

## Entry points traced to the service

| Entry point | Calls | Database test of that call |
| --- | --- | --- |
| Admin Finance > Eligible items (client, from, to) | `GET /finance/eligibility` -> `EligibilityService.preview` -> `listEligibleItems` + excluded list | every `finance-m9.cases.ts` case calls `preview` or `listEligibleItems` |
| Settlement draft builder (Milestone 10) | `EligibilityService.listEligibleItems` inside its transaction | same cases |
| Warehouse dispatch (outbound becomes shipped) | trigger `trg_outbound_left_warehouse_at` + `OmsOutboundSyncService.syncFromOutbound` (fee fixed, Milestone 8) | FIN-0076 case (status write without `shippedAt`, then the sync) |
| Inbound receiving completed | `fixFeeWhenInboundCompleted` (Milestone 8) | FIN-0078 case |
| COD page: Pending / Available | `CodRecordsService.setStatus` | FIN-0080 case (Available, then Pending again) |

## FIN-0076 "Left the warehouse" moment

**Change.**
- The moment is `outbound_orders.shipped_at`.
- A trigger records it when the outbound first reaches `shipped`, `out_for_delivery`, `delivered` or
  `returned`, coming from a status before departure, if the writer did not set it.
- Once recorded, the moment is never changed or cleared.
- Eligibility, Milestone 8's fee snapshot and the period filter all use this moment.

**Tests.**
- Unit: "FIN-0076 the left-the-warehouse statuses ..." and "FIN-0076 the period is from inclusive ...".
- DB: "FIN-0076 the outbound records one left-the-warehouse moment ...".
  - The writer sets no moment: the moment is recorded.
  - A later write with a new moment: the first is kept.
  - A write that clears it: the first is kept.
- DB: "FIN-0076 the period filters on the eligibility moment ...".
- Admin unit: the "to" day is included.
- Flow: a period that ends before today hides today's items.

**Seen failing first.**
- The service, rule and cases did not exist, so the suite failed to compile (`Cannot find module
  '../../modules/finance/eligibility/eligibility.service'`).
- Without the migration, the FIN-0076 case fails: `shipped_at` stays null after a status write.

## FIN-0078 Inbound

**Change.** An inbound order is eligible from `completed_at`. It is never eligible before completion,
and never when cancelled.

**Tests.**
- Unit: "FIN-0078 inbound is eligible from completedAt ...".
- DB: "FIN-0078 an inbound is eligible once completed ...".
  - Fee fixed at completion: 3.00.
  - A cancelled inbound and an open inbound are listed as excluded, with the reason.
- Flow: the inbound that stocked the product is eligible.

## FIN-0079 Outbound, never double with OMS

**Change.**
- A plain outbound is eligible from `shipped_at`. It stays eligible when delivered or returned.
- An outbound fulfilled outside the warehouse is not eligible.
- An outbound linked to an OMS order is never eligible as outbound (`charged_as_oms`). The OMS order is
  the one item.
- The legacy cycle-invoice count is unchanged (D-080 (4)).

**Tests.**
- Unit: two cases.
- DB: "FIN-0079 a plain outbound is eligible when dispatched ...".
  - Exactly two items: the plain outbound and the OMS order.
  - No outbound fee snapshot exists for the OMS outbound.
  - The preview lists that outbound as excluded with `charged_as_oms`.

## FIN-0080 Delivered OMS only with Available COD

**Change.**
- A delivered COD order is eligible only while its COD is Available. It counts from the later of
  delivery and Available.
- The item carries the COD record id, the current COD amount (original plus adjustments) and the
  COD % of the snapshot.
- When the COD is not Available, the reason depends on its state:

  | COD state | Reason |
  | --- | --- |
  | Pending, invalidated or returned | `cod_not_available` |
  | Settled or paid out | `already_settled` |
  | No COD record | `cod_missing` |

- A prepaid or credit order is eligible from delivery.

**Tests.**
- Unit: five cases, one of them parameterised over the COD statuses.
- DB: "FIN-0080 a delivered COD order is eligible only while its COD is Available ...".
  - Pending: excluded with `cod_not_available`.
  - Available, set on the COD page: eligible, with COD 20.00 and COD % 10.00.
  - Pending again: not eligible.
- Admin unit: the page shows the COD and fee %.
- Flow: the order is "COD is not Available yet" until the COD page sets Available. It is then
  "Delivered, COD Available" with 10.00 USD.

## FIN-0081 Returned OMS: fees only, after receipt

**Change.**
- A returned order is eligible from `returned_at`, with its fulfillment fee and shipping fee. It has no
  COD and no COD fee.
- `return_pending_receipt` is not eligible (`return_not_received`).

**Tests.**
- Unit: one case.
- DB: one case.
  - The return is pending receipt: excluded.
  - The return is received: eligible, COD null, shipping 4.00.
- Flow: Create return gives "Return not received by the warehouse yet". Confirm return receipt gives
  "Returned: fees only".

## FIN-0184 Cancelled orders excluded by the single rule

**Change.** `cancellationExclusion()` is called first by every eligibility function. It excludes:
- an OMS order that is `cancelled` or `rejected`, or whose outbound is cancelled;
- a cancelled outbound;
- a cancelled inbound.

It ignores any stored fee, COD or shipping fee. Milestone 7 extends this function only.

**Tests.**
- Unit, for every OMS status: an order cancelled after reaching that status is not eligible. Further
  unit cases cover the cancelled outbound, the rejected order and the exact list of cancelled statuses.
- DB: "FIN-0184 a cancelled order with a fixed fee, an Available COD and a shipping fee produces no
  item".
  - The order was eligible before the cancel. After it, the totals are 0.00.
  - The reason is `cancelled`.
  - The snapshot is kept, not deleted.
  - A cancelled plain outbound that had left is also excluded.
- DB: "FIN-0184 the eligibility preview is read only ...".
  - viewer, finance and wh_manager can read it.
  - inventory_controller and wh_operator get 403.
  - No row is changed and no snapshot is created.
- Admin unit: who can open the page; the page is registered.
- Flow: a cancelled order that left the warehouse is "Cancelled: never eligible".

## Owner checklist (admin portal, demo)

| # | Page | Steps | Expected |
| --- | --- | --- | --- |
| 1 | Finance > Eligible items | Open the page | Title "Eligible items"; "Choose a client to see its eligible items."; no action buttons |
| 2 | same | Choose Acme | Totals (eligible items, fulfillment fees, shipping fees, Available COD, without a fixed price); two tables "Eligible" (newest first) and "Not eligible (recent orders)" |
| 3 | OMS order delivered by COD, COD Pending | Find its number in the page | Listed under Not eligible: "COD is not Available yet" |
| 4 | COD page of that order | Set Available (confirm) | Back on Eligible items it is under Eligible: "Delivered, COD Available", its COD amount and "(fee x%)" |
| 5 | Cancelled order that was dispatched | Find it | Not eligible: "Cancelled: never eligible" |
| 6 | Delivered order | Create return (all units) | Not eligible: "Return not received by the warehouse yet" |
| 7 | same order | Confirm return receipt | Eligible: "Returned: fees only", no COD |
| 8 | Eligible items | From 2020-01-01, To 2020-01-31 | Today's items disappear; not-eligible orders stay with their reason |
| 9 | same | From after To | "The end date must be on or after the start date." and no request |
| 10 | same, as viewer | Open the page | Readable; as wh_operator or inventory_controller the page is not offered |
| 11 | same, Arabic | Switch language | Labels and reasons in Arabic |

Rows 1 to 9 are automated in `frontend/e2e/flows/m9-eligible-items.spec.ts`. The roles in row 10 are
covered by the database and admin unit tests.
