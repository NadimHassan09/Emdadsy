# The "pipeline anti-pattern" in EMDAD OMS

Written 18 Dec 2026 for the owner and for future agents who fix it. Measurements come from the local demo (query counts) and read-only production logs and timestamps (seconds). The first fix, the return QR scan, is **D-144**.

---

## 1. What the anti-pattern is

**One automatic job is built by chaining the actions behind screen buttons, instead of being written as one operation.**

Each screen action (for example "Approve return", "Receive line", "Put away") was written to be safe on its own, so every call:

1. loads the whole record again, with everything attached (company, lines, products, lots, linked documents);
2. checks permissions and every rule again;
3. saves in **its own transaction**;
4. writes its own audit entry and sends its own live update;
5. loads the whole record once more, only to hand it back to a screen that nobody is looking at.

When an automatic flow calls five of these in a row:

- **Wasted work.** The same rows are read again and again. In one return scan, the company row was read 56–65 times.
- **Many small saves.** The work is split into 25–28 separate saves instead of one.
- **Not all-or-nothing.** If step 5 fails, steps 1–4 stay saved. A catch block that hides the error makes the screen report success while the data is left half-done. This happened on production: see §3.
- **Slower and heavier.** Each save waits for the disk, each round trip to the database adds time, and every live update makes open screens refresh.

There are two variants of the same idea:

- **Server-side chaining:** a service method calls other public service methods (the code behind buttons) one after another, or in a loop over orders.
- **Browser-side chaining:** the screen sends one request per order, or per order **and** per carrier, and drives the steps (get → save → send → check → complete) from the browser. 100 orders can then mean hundreds of requests.

A related but separate shape is the **N+1 loop**: one query per row inside a loop, where one query for all rows would do (e.g. checking duplicates for every row of an import file one by one).

## 2. The rule for fixing it

> An automatic flow is **one purpose-built operation**: read what it needs **once**, check the rules **once**, write everything in **one transaction**, then send **one** live update / audit / notification per record after the commit.

- Reuse the **shared building blocks** (pure rule functions, `StockHelpers`, `LedgerIdempotencyService`, `markCodReturnedInTx`, `applyReturnAdjustmentInTx`, …), not the screen actions.
- Lock the row you change (`SELECT … FOR UPDATE`) and re-check inside the transaction, so two people (or two scans) at the same time cannot do the job twice.
- Never hide an error that leaves data half-done. Either it is inside the same transaction (and rolls back) or it is logged and reported.
- For many orders, send **one request** with all the ids and let the server batch reads (`findMany … in`) and pace outside calls. Don't loop requests in the browser.
- Keep the old route and response shape so screens and tests don't change. Add tests; never remove or weaken existing ones.

## 3. Return QR scan — FIXED by D-144

**Before.** `POST /oms/returns/confirm-by-scan` → `confirmReturnByScan` chained:

1. `create`
2. `updatePlan`
3. `approve`, which creates the warehouse return, confirms it and starts receiving
4. `completeReceivingAdmin`, which runs `receiveLine` for each line
5. `completePutawayAdmin`, which runs `applyDisposition` for each line and then `complete`
6. the `onWarehouseReturnCompleted` callback

| Measure (one parcel) | Before | After (D-144) |
|---|---|---|
| Database queries | 560–660 | **74–79** (the return itself: 17 statements in 1 transaction) |
| Separate saves (transactions) | 25–28 | **1** (+1 for the admin notification) |
| Server time | production: median 0.40 s, 90% < 0.58 s, worst 2.57 s; local ~1.0 s | local under heavy load 0.27–0.45 s; production expected ~0.1 s |
| Half-done returns possible | yes | no: all or nothing |

**Production damage found.** On 17 Dec at 14:11, all 5 scanned returns were left half-done:
- 4 stuck at `approved`: OR-2026-06091, 05555, 06092, 06047. Their stock was already back on the shelf.
- 1 stuck at `receiving`: OR-2026-06093.

The cause: `applyReturnAdjustmentInTx` throws for a COD order that has no COD record, which is the normal case for a parcel that comes back undelivered. `ReturnsService.complete` hid that error with an empty `catch {}`. 244 of the 250 returns waiting at that time would have been hit the same way. A second half-done case: for a delivered order the old scan answered 400 ("Returns linked to an outbound order require that order to be in shipped status") but left a `requested` return and the order in "Return pending receipt".

**After (D-144).**
- `QuickReturnService.receiveByScan` (`backend/src/modules/oms-returns/quick-return.service.ts`, rules in `quick-return.ts`):
  - finds the return or order with one query per kind (it falls back to the outbound order, then the carrier AWB);
  - plans the units still out;
  - in one `withTenantRls` transaction it locks the order, re-checks, creates or takes the return, puts each unit into the warehouse's **Returns** location with a ledger row, records the events, and completes the order and its COD (the same FIN-0050 rule as the order page's "Confirm return receipt");
  - after the commit it sends one live update per record and one admin notification.
- A return started on the warehouse returns screen (it has a `warehouseReturnId`) is still finished through that document.
- `applyCodAdjustmentInTx` no longer throws for a whole-order return of a COD order without a COD record.
- `ReturnsService.complete` now logs a failed OMS completion instead of hiding it.
- A partly returned order, when scanned, receives the rest. Before, it was wrongly called "already returned" and marked returned.
- PR: NadimHassan09/Emdadsy#153.
- Tests: `quick-return.unit.spec.ts` (QR1–QR11); integration test `src/integration-tests/d144-quick-return-scan.integration.ts`, in CI as `test:integration:d144`.

**Still open on returns** (same pattern, not changed by D-144):
- Returns list **"Confirm selected"** (`POST /oms/returns/confirm-bulk` → `confirmReturnsBulk`) still runs `runConfirmPipeline` for each return, **one after another**: about 0.3–0.4 s × number of returns. Move it to the D-144 one-transaction receive, but only for returns without a custom execution plan. Manual returns with a chosen dock and locations must keep their plan.
- The manual stage buttons on a return (Approve / Complete receiving / Complete put-away) are fine for a person clicking them, but they are what the old scan chained. Don't call them from automatic flows.
- **Express return** (`POST /oms/returns/express`) loops `create()` per order sequentially. It's moderate (only creates returns), and can be batched later.

## 4. Other places: status and how to fix

Per-order costs below were measured on the local demo. Production numbers come from logs.

### 4.1 Bulk shipping details window (OMS orders list) — browser-side chaining — HIGH

File: `frontend/src/components/oms/OmsBulkShippingDetailsModal.tsx`.

- **Carrier quotes:** for each selected order (8 at a time, `BULK_RATES_FETCH_CONCURRENCY`) the browser:
  - fetches the outbound order when it isn't loaded (`OutboundApi.get`);
  - then sends **one `POST /shipping/rates` per carrier** (`providerCode` set "so the UI can show which carrier is slow").
  - Orders with identical destination/weight/payer share a request, both in the browser (`quoteInflight`) and on the server (60 s cache, `rateInflight`, at most 120 entries).
  - **100 orders, ~60 different destinations, 4 carriers ≈ 240 requests from the browser**, each going on to a carrier API.
  - Your suspicion is confirmed: each order fetches its own quote, from each carrier, in a separate request.
- **Send to carrier:** for each order (2–3 at a time per carrier, `runProviderAwarePool`) the browser calls `OutboundApi.get` → `saveShippingDetails` → `sendShippingDetails` → on retry `OutboundApi.get` again.
- **Complete:** a plain `for` loop calls `OutboundApi.completeShippingDetails` **one order at a time**.
- The **batch page** already uses server bulk endpoints (`/outbound-orders/bulk/shipping-details`, `/bulk/complete-shipping-details`), so two implementations of the same job exist.

**Fix.** Add `POST /shipping/rates/bulk`, taking `{ orders: [{ outboundOrderId, packageType, weightKg, parts, codAmount, … }] }`:
- the server loads every outbound order in one query;
- it groups orders by quote key (destination + weight + parts + payer + currency);
- it calls each carrier **once per distinct key**, with a per-carrier pace limit (respect `BULK_SHIPPING_CONCURRENCY` / carrier limits);
- it returns quotes per order and per carrier. To keep "which carrier is slow", stream progress (SSE) or return per-carrier timing.

If a carrier offers a multi-destination price API or a zone price table (ask Babel / Sila / Sena), use it: one call for many orders. For send and complete, move the window onto the existing server bulk endpoints, or the shipping bulk jobs (`/shipping/bulk/jobs`), so the browser sends one request and polls one job.

**Expected:** browser requests for 100 orders go from about 240 + 400 to about 3 (quote, send job, complete). Carrier calls stay at "one per distinct destination per carrier" unless a carrier batch API exists. The total time is then bounded by carrier speed, not by browser round trips.

### 4.2 Outbound bulk "Process" — server-side chaining — MEDIUM

File: `backend/src/modules/outbound/outbound-bulk.service.ts` (`processBulk`). For each order, 15 in parallel: `findById` → `updatePlan` → `approveAdmin` / `confirmAndDeduct` → `findById`.

- Measured: **105–146 queries and 7–9 saves per order**.
- **Fix:** one transaction per order that writes the plan and the approval together, with one read before and none after (return the fields the screen needs).
- **Expected:** about 2–3× fewer queries per order. The time gain on a batch is modest because of the parallelism; the main gain is less database load.

### 4.3 Outbound bulk "Shipping details" (server endpoint) — server-side chaining — MEDIUM

`outbound-bulk.service.ts` (`shippingDetailsBulk`) does, per order: `findById` → `selectShippingMethodAdmin` → `saveShippingDetails` → `findById` → `sendShippingDetails` → `findById` → `completeShippingDetailsAdmin` → `findById`.

- Not run locally, because it calls real carriers. The carrier wait probably dominates.
- **Fix:** read once, save the method and details in one transaction, call the carrier outside the transaction, then save the result once. Drop the extra `findById` reads.

### 4.4 Order import preview (admin and client) — N+1 loop — MEDIUM

File: `backend/src/modules/client-portal/order-import/oms-client-import.service.ts` (`checkFile`). For each order in the file, sequentially:
- `findExistingByExternalReference`
- `resolveOmsDeliveryLocation`
- `findPossibleDuplicateOrders`

Production on 17 Dec: **one preview took 9.1 s**.

**Fix:**
- one query for all order references (`externalReference IN (…)`);
- one geo lookup per distinct address (cached);
- one query for possible duplicates (by phone/recipient) for the whole file, matched in memory.

**Expected:** from ~3 queries × orders to ~3 queries total. A 200-order file should take well under 1 s instead of several seconds.

### 4.5 OMS bulk Approve — light chaining — LOW

`oms-bulk.service.ts` → `orders.approve` per order, 20 in parallel. It creates the outbound order. About 60 queries and 4 saves per order. Acceptable for now.

### 4.6 Outbound bulk Picking — LOW

50–80 queries and about 2 saves per order. Acceptable.

### 4.7 Not this anti-pattern (checked, leave as is)

- **Waybill PDF for many orders:** `POST /oms/orders/waybills/pdf` → `generateCombinedWaybillPdf`.
  - One request for up to 500 orders, **one database query** for all of them (`loadWaybillDataBatch`) plus the origin address once, and one Chromium print per 200 labels (`LABEL_CHUNK_SIZE`).
  - The browser does not loop. Your suspicion does not hold here.
  - The time goes to printing: one request took 3.1 s on production on 17 Dec.
  - Possible later gains: cache the logo and QR images, and print chunks in parallel. Not a pipeline problem.
- **Waybill readiness check** (`/oms/orders/waybills/readiness`): one request for all ids. Fine.
- **Waybill Excel export:** one `findMany`. Fine.
- **OMS bulk Confirm:** checks all orders together in one transaction, about 10 queries per order. **A good model to copy.**
- **Carrier webhooks (Babel):** direct updates, 0.08–0.35 s on production. Fine.
- **Carrier webhooks (Sila):** about 1.0 s each on production (3 samples, "unknown" status events). Not chaining, but slow. Find what runs after the order lookup.
- **Carrier tracking sync** (`shipping-sync.scheduler.ts`, every 10 min, 50 shipments): one shipment at a time, each waiting for the carrier API. It runs in the background, so nobody waits on screen. It could check 3–5 at once (respect carrier limits).

## 5. How to measure (for whoever fixes the next one)

1. On the local demo, turn on statement logging:
   ```
   docker exec emdad-demo-db-1 psql -U postgres -d wms_db -c "ALTER SYSTEM SET log_min_duration_statement = 0;" -c "SELECT pg_reload_conf();"
   ```
   Turn it off afterwards with `ALTER SYSTEM RESET log_min_duration_statement`.
2. Put a marker before and after the call (`select 'MARK_<name>_start'`), call the API, then count the `execute` lines between the markers.
   - **Count only `execute`/`statement` lines.** Postgres logs `parse`, `bind` and `execute` for each query, so counting every line triples the number. This mistake was made once in the first report.
3. Production (read-only): the backend logs `durationMs` for every request (`docker logs emdad-prod-backend-1 | grep http_request`). Database timestamps (`created_at` → `completed_at`) give history from before that log existed.

## 6. Order to fix (recommended)

1. ~~Return QR scan~~ (D-144).
2. Returns "Confirm selected": reuse the D-144 receive.
3. Bulk shipping details window: bulk quotes endpoint, then move send/complete to the server bulk endpoints or jobs.
4. Order import preview: batch the three per-order lookups.
5. Outbound bulk Process and Shipping details: one transaction per order, no extra reads.
6. Sila webhook time; tracking sync concurrency.

Each fix: tests first (additive), measure before and after with §5, one PR into `develop`, merge on green CI.
