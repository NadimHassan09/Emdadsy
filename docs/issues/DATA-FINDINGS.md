# What production data tells us about the issues

Checked on 2026-11-29 on a local copy of the production database and in the production backend
logs (read-only; counts only; no customer data in this file). These findings answer or narrow questions that were open in the issues. Each one names
the issue it changes.

## Babel status mapping is wrong for returned shipments (M1-01, most important)

Babel polling (`pollTracking` in `babel-express.adapter.ts`, about line 545) marks a shipment
**delivered** whenever Babel's `isDelivered` flag is true, before it looks at the status code. Babel
sets that flag when the shipment's journey has ended, including when it was **returned to the
sender**.

Stored carrier events whose Babel status was saved as `delivered`:

| Babel status code | Saved as `delivered` |
| --- | --- |
| `ReturnedToSender` | 167 (166 of these orders are really **returned**) |
| `CreatedFollowupShipment` (a return or a change of receiver) | 396 |
| `ArrivedToHub` | 14 |

- The system then ignored a carrier "delivered" signal 557 times because the warehouse had already
  confirmed the physical return (`carrier.delivered_conflict_ignored`).
- Staff reverted "delivered" 96 times, mostly with the reasons "returned", "duplicate", "not
  delivered" and "not shipped".
- `OutForDelivery` is also saved inconsistently: 98 as out for delivery, 37 as in transit, 32 as
  unknown. Polling reads the last update's Arabic text instead of the status code.
- The webhook path (`normalizeWebhook`) maps the same codes correctly. Only polling is wrong, but
  1,353 of the 1,415 stored events came from polling.

**For M1-01:** map Babel polling by `shipmentStatus.code` first, with the same table as the
webhook, and use `isDelivered` only when the code is `Delivered`. Test cases: every Babel code, with
`isDelivered` true and false.

## "Arrived at transfer point": departure centre or delivery city (M1-01)

Babel's hub location is written as "neighbourhood, city", for example "حلب الجديدة, مدينة حلب".
Of 122 `ArrivedToHub` events:
- 84 are in the order's destination governorate;
- 38 are in another city, mostly Aleppo, where the EMDAD warehouse is.

**Rule (no question needed):** if the hub's city is in the destination governorate, show
"arrived in the delivery city"; otherwise show "arrived at the departure centre". For orders
delivered inside Aleppo, both are the same city, so show "arrived in the delivery city".

## Failed contact attempts barely come from Babel (M1-03)

Only 28 "no answer", 2 "phone off" and 4 "failed" texts appear in all carrier events (on 11, 2 and
2 shipments), and only 4 `DeliveryFailed` events. Babel's `DeliveryContact` type never appears.
Automatic Failed Delivery will therefore mostly count manual entries (M1-01). The threshold is for Member 1
to settle with the owner.

## Staff change statuses in batches (M2-09, M2-06)

Status changes by the same person, of the same kind, less than 90 seconds apart:

| Change | Total | Alone | In runs of 2–9 | In runs of 10 or more | Largest run |
| --- | --- | --- | --- | --- | --- |
| COD status | 1,456 | 136 | 393 | 927 | 78 |
| Returned | 5,237 | 636 | 1,997 | 2,604 | 155 |
| Delivered | 2,837 | 605 | 1,422 | 810 | 70 |
| Confirmed | 7,047 | 1,553 | 1,983 | 3,511 | 339 |

**Decided for M2-09:** scanning builds a list, then the user confirms once for the whole list.
Confirming after every scan would slow down the way staff actually work. The list must handle at
least 200 scans (M2-06).

## Who undoes statuses today (M1-02)

| Action | Super admin | Warehouse manager | Client admin |
| --- | --- | --- | --- |
| Delivery reverted (96, all with a reason) | 95 | 1 | 0 |
| Cancellation reverted (97) | 75 | 13 | 9 |
| COD moved back from paid out (12) | 11 | 1 | 0 |

384 more orders were rolled back from "accidental fulfilment" by a repair script. Proposed lock
rule: for Member 1 (M1-02).

## Warehouses (M2-01)

- `WH-001` is the Aleppo warehouse (Sheikh Najjar). It has 10 locations and all the stock.
- `new` (the second warehouse record) was created on 2026-10-20, never edited, and has 0 locations.
- There is no Damascus warehouse. The M2-01 filter lists whatever warehouses exist, so it needs no
  answer; tell the client on delivery.

## Smaller facts

- Only about 12 orders are unconfirmed at any time (6 waiting for confirmation, 5 waiting for
  admin approval, 1 processing). Labels for unconfirmed orders are a low-volume case (M2-07).
- Order destinations: Aleppo 1,792, Damascus 1,639, Rural Damascus 1,107, Homs 602, Idlib 581,
  Hama 435…
- `store_channel` is empty on 9,814 of 9,827 orders, so it cannot tell how an order was created.
  Use the events (`oms.bulk_imported`, `order.created`, `oms.created`) instead.

## Returns errors in production (M1-04)

From the production backend logs (May to November 2026):

| Error | Times | When |
| --- | --- | --- |
| Return refused: "Product … requires a lotId on the return line" (lot-tracked products) | 46 | 23 Aug to 8 Nov, still happening |
| Duplicate `return_number` (two returns numbered at the same time) | 10 | 11 Aug |
| Database column missing on the returns list (`P2022`, code and database out of step) | 140 | 24–25 Sep |
| Return quantity refused although the order still had 1 returnable unit | 1 | 19 Aug |

**For M1-04:**
- Test cases: a return of a lot-tracked product (from the admin page, by scan and as an express
  return); two returns created at the same moment; quantity limits at 0, 1 and the full quantity.
- Cycle Count: nobody has ever created a count in production; the list was only opened (68
  times). The errors must happen in the browser before any request. Member 1 should ask the owner for
  the steps.

## Returned items all go back to stock (M1-05)

All 5,617 return lines have disposition `restock` and no condition. The database already supports a
condition (`good`, `damaged`, `unusable`) and a disposition (`quarantine`, `scrap`, `damaged`…),
but the Aleppo warehouse has no scrap or quarantine location (it has 10: internal 6, input, output,
packing, iss). Where damaged items should go is for Member 1 (M1-05) to settle with the owner.

## Money between EMDAD and clients (M1-11)

The finance ledger (`financial_transactions`) has 0 rows. There are 65 invoices (36 unpaid, 26
draft, 3 paid) and 2,736 COD records (135 available, 605 paid out). No payout requests. Owner
question for Member 1 (M1-11): is "net" the COD owed to the client minus unpaid invoices?

## Reports actually used (M1-09)

Since May: Inventory 41 runs, Warehouse analysis 31; every other report 1–2 runs. For Member 1 (M1-09): whether the others can be removed.

## Migrations: production and the repository differ (both members)

- Production has `20260704140000_final_contracts` and
  `20260818150000_shipping_method_unset_until_stage` applied, but the files are not in the
  repository. The team should ask whoever deploys production where the files are.
- `develop` has one migration that production does not have yet:
  `20261223120100_oms_field_delivery_return_backfill`. It changes data. Rehearsed on the local
  copy, on release it will:
  - move 5 orders to `return_pending_receipt` (3 out for delivery, 1 shipped, 1 delivered);
  - cancel 1 return request.

  It took 2 seconds. Whoever releases it should know.

## Decided from the data (questions removed)

| Former question | Decision | Evidence |
| --- | --- | --- |
| "Departure centre" or "delivery city" for Babel's ArrivedToHub (M1-01) | Hub city in the destination governorate: delivery city; otherwise departure centre | Hub location text; 84 of 122 events match the destination |
| Confirm once per list or per scan (M2-09) | Once per list | Most status changes happen in runs of 10 or more |
| Does "before approval" include orders the client already confirmed (M1-07) | Yes: the client may edit until an admin approves (`draft`, `waiting_for_confirmation`, `confirmed_waiting_for_admin_approval`). Today only the first two are editable (`client-oms-order-lock.ts`). | The client's wording names admin approval as the limit; stock is allocated only at approval |
| Which date closes an order (M1-08) | Each order's own final-status date: delivered, returned or cancelled | The client asked to filter by creation or closing date without counting an order twice; one final date per order does that |
| "New inbound order" notification (M1-10) | Goods orders that clients create in the client portal (`inbound_orders`) | 115 created by 19 clients; customer orders are already covered by "orders needing approval" |
