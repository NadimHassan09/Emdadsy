# Plan: one edit window, any order, any status

Status: waiting for the owner's go-ahead. No code changed. Based on `origin/develop` at `03ac191`.

## 1. What was agreed

1. Owner, admins and staff edit any order in any status. Traders get no new rights; read-only roles stay read-only.
2. One edit window, identical wherever it is opened, looking like the order creation page. Everything is editable except the client.
3. Edits are saved in EMDAD only, never sent to the carrier. Save first shows an alert with a tip to call the carrier.
4. Carriers keep updating status and shipment movement automatically. They never change order details.
5. Products and quantities are editable; stock is corrected automatically by the difference.
6. Money on an order that is not settled changes directly. On a settled order the old settlement stays as it is, and the difference goes into the client's next settlement ($29 paid, correct value $20: -$9).

## 2. What the code does today

| Finding | Where |
|---|---|
| The orders table and the shipping pop-up open the same form. The order page opens a second, limited window once the order has left the warehouse. | `OmsOrderFormModal.tsx`, `OmsOrderEditModal.tsx`, `lib/oms-admin-edit.ts` |
| The same form also changes shape: products turn into a read-only list when locked, and COD is a section that opens inside the window. | `OmsOrderFormModal.tsx` |
| The limited window sends COD to another page and the shipping fee to a third window. | `OmsOrderEditModal.tsx` |
| The table always offers the full form, even when the server will refuse the save. | `OmsOrdersListPage.tsx` |
| The server blocks details after dispatch, products after a carrier shipment or a COD record, and COD once paid. | `oms-order-edit-rules.ts`, `cod-set-amount.rule.ts` |
| The order and its COD are saved by two requests, so one can succeed and the other fail. | `OmsOrderFormModal.tsx` |
| In the carrier update code read so far, updates write status, dates, carrier name/service and tracking number. None writes recipient, address, COD or products. | `shipping-tracking.service.ts`, `shipping-auto-return.service.ts` |
| A converted COD amount saved for the carrier is not cleared by an order edit, so a later send could use the old amount. | `shipping.service.ts` (`codCollectionAmount`) |
| Stock moves already work before picking and after picking, but not while picking runs or after dispatch. | `oms-picked-line-edit.service.ts` |
| Settlements already support a "correction" line linked to a settled line, but only added by hand. | `settlements.service.ts` (`addCorrectionLine`) |

## 3. The new window

Same sections, order and look as the creation page:

1. **Client**: shown, locked.
2. **Shipping information**: name, phone, governorate, city/region, town, street, map.
3. **Order details**: ship date, payment method, **COD amount**, **shipping fee**, notes.
4. **Products**: product, quantity, unit price, add and remove, with available stock.

- COD is a normal field. It follows the products total until someone types another amount; then the typed amount stays, with a small "use products total" link. 0 is allowed.
- No sections inside sections, no links to other pages, no second window.
- An old ship date may stay; only a newly chosen date must be today or later.
- **Save** shows one alert listing each change (old value, new value). If a carrier has the shipment, it adds the tip to call that carrier. If the order is settled, it adds the amount going to the next settlement.
- A note is optional. Who, when, old and new values are always recorded.
- If someone else changed the order while the window was open, the save is refused and the window offers to reload.

## 4. Work steps

Each step starts with tests that fail first.

### Step 1: Server: one save for everything
- One staff edit endpoint saves details, products, COD and fee in a single transaction: all or nothing.
- Staff rules stop blocking by status. Client portal rules stay exactly as they are.
- Clear the stored converted COD when the COD changes.
- Record the edit in the order history and the finance audit.

### Step 2: Server: stock by the difference
- Before picking and after picking: reuse what exists.
- While picking runs: release and re-reserve, and update the open pick task.
- After dispatch: extra units leave stock (oldest expiry first), removed units go back to the bin they came from, each with a stock movement linked to the order.
- Cancelled orders: no stock change, because their stock was already released.
- Returned orders: only units not already received back are corrected.
- Fulfillment fees already fixed at dispatch do not change by themselves.

### Step 3: Server: settled money

| Order's settlement | What an edit does |
|---|---|
| None, or Draft | Changes the amount; the draft follows |
| Issued, not paid yet | Updates that settlement's line and totals, as "Edit amounts" does today |
| Settled (paid) | Old settlement untouched; the difference waits for the next settlement |

- A new small table keeps each waiting difference (additive migration, nothing dropped).
- A new draft picks the differences up automatically as correction lines, showing order, field, old value, new value and difference.
- Repeated edits add up ($29, $20, $25 gives -$4 in total). Removing the line or cancelling the draft puts the difference back in waiting.

### Step 4: Server: protect edits from carrier updates
- Check every carrier path (webhook, polling, manual sync, automatic return).
- Add a test per carrier: edit an order, send a carrier status, and confirm that status and movement change while recipient, address, COD, fee and products do not.

### Step 5: Screens
- Extract the creation page's form into one shared component, used by the creation page and the new window.
- Open it from the orders table, the order page, the shipping pop-up and the other order row menus.
- Remove `OmsOrderEditModal`, the edit mode of `OmsOrderFormModal`, and the links to the COD page and fee window from editing.
- Keep the bulk shipping fee action and the COD page; they do other jobs.
- After an edit from the shipping pop-up, that order's row reloads and its carrier prices are fetched again.
- English and Arabic.

### Step 6: Inbound and outbound orders
- The same idea: one edit window per type, shaped like its creation page, client locked, any status, same alert and history.
- Inbound after receiving: correct stock by the difference. If the units were already used, refuse and say how many remain.
- An outbound order that belongs to an OMS order opens the OMS window, so there is one source of truth.

### Step 7: Check and hand over
- Targeted backend and frontend tests, then a browser walkthrough on the local demo.
- Update existing tests that expect the old locks, marked with the new decision number (D-151; D-150 is used on the parked batches branch).
- Rebuild the local demo.

## 5. What will still refuse a save

- Not enough stock for added units.
- Quantity below what was already returned.
- Missing or invalid required fields.
- The order changed since the window was opened.

## 6. How we work

- New worktree and branch `feat/edit-any-order` from the latest `develop`, on this machine only. No push, PR, staging or production until the owner asks.
- Back up the demo database before the migration.
- Full CI and e2e run once at the end, when the owner says so.

## 7. Open question

COD fee on a settled order: when the COD drops from $29 to $20, should the percentage COD fee follow the new COD? Recommended: yes, shown as its own amount. Otherwise the client pays a fee on money they gave back.

## 8. Final checklist for the owner

| Page | Do | Expect |
|---|---|---|
| OMS orders table, order page, shipping pop-up | Click Edit on the same order | The same window each time, client locked |
| Order out for delivery | Change phone and address, save | Alert with the call-the-carrier tip, then saved |
| Same order | Receive a carrier "delivered" update | Status and movement change; phone and address stay edited |
| Order out for delivery | Change quantity 3 to 2 | 1 unit back in stock, with a stock movement |
| Delivered, not settled | Change COD 29 to 20 | COD is 20 everywhere |
| Settled order | Change COD 29 to 20, then create a new settlement | Old one unchanged; new one has a -9 line explaining why |
| Settled order | Change COD again to 25 | Total correction is -4 |
