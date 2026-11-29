# Member 2: order of work, verified facts and test lists

Checked on 2026-11-29 against `develop` (`a0eb394`) and production (read-only, counts only).
Open questions are in [../OWNER-QUESTIONS.md](../OWNER-QUESTIONS.md) (Q numbers below). Testing
rules: [../TESTING-RULE.md](../TESTING-RULE.md).

## 1. Order of work

Two things decide the order:
- **Client priority** (P1 > P2 > P3 from the PDF).
- **How many Member 1 issues wait for it.** The README's merge-order table makes Member 1 wait
  for Member 2 on shared files. Only M2-04 → M1-09 is a real functional dependency; the others
  are merge order.

| Member 2 issue | P | Member 1 issues waiting for it |
| --- | --- | --- |
| 08 optional street | 2 | **01, 02, 03, 07, 10** (order service, DTO, shipping service) |
| 03 WhatsApp | 2 | **01, 02** (order detail page) |
| 02a client list columns | 2 | **01, 07** (client order service) |
| 06 scanner library | 2 | 02, 05 (through 09) |
| 09 remove paid out by scan | 2 | **02, 05** (orders list, COD pages) |
| 05 address on waybill | 2 | 02 (through 07) |
| 07 bulk waybills | 2 | **02** (orders list) |
| 01 warehouse filter | **1** | 06 (UI part only, planned late) |
| 04 AI import | 3 | **09** (reuses the AI service) |
| 02b client pages restyle | 2 | none (waits for M1-01, 07, 11) |

Member 1's P1 issues and what each waits for:
- M1-01 waits for 08, 03 and 02a.
- M1-02 waits for 08, 03, 07 (after 05) and 09 (after 06).
- M1-05 waits for 09.
- M1-04 waits for nothing.
- M1-03 comes after M1-01 and M1-02.

**Order:**

| # | Issue | Why here | Needs an answer first |
| --- | --- | --- | --- |
| 1 | **M2-08** | Unblocks 5 Member 1 issues; facts already checked (Babel accepts an empty street) | No (done: PR #12) |
| 2 | **M2-01** | The only P1 issue of Member 2; small; touches no shared file | No (the filter only; full multi-warehouse operations are a separate project, owner Q2) |
| 3 | **M2-03** | With 08, frees the order detail page for M1-01 and M1-02 | No |
| 4 | **M2-02a, part 1**: list API and the two columns | Frees the client order service, so M1-01 can start | No |
| 5 | **M2-06** | Must come before 09 | No |
| 6 | **M2-09** | Frees the orders list and COD pages for M1-02 and M1-05 | No (owner Q3: scan first, remove single orders, confirm once; the status lock is M1-02) |
| 7 | **M2-05** | Must come before 07 | No |
| 8 | **M2-07** | Last blocker of M1-02 | No (owner Q5 waybill rule; client access still open, Q6) |
| 9 | **M2-02a, part 2**: global design (fonts, layout, `design-v2/`) | Big, but blocks no one | No |
| 10 | **M2-04** | P3; M1-09 (also P3) waits for it | Owner Q1, Q2 answered: Gemini with the client's key, no personal data |
| 11 | **M2-02b** | Must wait for M1-01, M1-07 and M1-11 | — |

Before 1, as its own small PR, comes **test setup**: jsdom and Testing Library for the admin
portal, and Vitest for the client portal (see TESTING-RULE.md). It changes only packages and
config, so it conflicts with nothing.

How this differs from the README's suggested order (08, 05, 07, 06, 09, 03, 02a, 01, 04, 02b):
- 03 and 02a part 1 move up because M1-01 (P1) waits only for 08, 03 and 02a.
- 01 moves up because it is the client's only P1 issue in this list and is independent.
- 06 and 09 come before 05 and 07 because they also free M1-05 (P1).


---

## 2. Issues, one by one

### M2-08 Make the detailed address optional (P2)

**Verified.** The 10-character rule is in more places than the issue lists; the ones marked
(new) were missing from it.

Backend:
- `backend/src/modules/oms/dto/oms-order.dto.ts`: line 107 and **line 178 (new, a second DTO)**.
- `backend/src/modules/client-portal/oms/dto/create-client-oms-order.dto.ts:75-78`: also
  `@IsNotEmpty` and a required `addressLine2!: string`.
- (new) `backend/src/modules/client-portal/oms/dto/update-client-oms-order.dto.ts:36`.
- (new) `backend/src/modules/client-portal/external-api/dto/external-create-oms-order.dto.ts:41`.
- (new) `backend/src/modules/client-portal/external-api/external-oms.service.ts:114-119`.
- (new) `backend/src/modules/client-portal/external-api/canonical-api-docs.ts:307` (public API
  documentation text).
- `backend/src/modules/oms/oms-orders.service.ts`: 473-481, **613-618 (new)**, 1395-1405.
- (new, unreachable code) `backend/src/modules/oms/oms-orders-csv.service.ts:614-618`.
- `backend/src/modules/client-portal/order-import/oms-client-import.service.ts:196-204`.
- `backend/src/modules/client-portal/order-import/import-template-xlsx.ts:317` (template help
  text).

Admin portal:
- `frontend/src/pages/OmsOrderCreatePage.tsx:318-325`.
- `frontend/src/components/oms/OmsOrderFormModal.tsx`: 216-219, 244-245, 409-413.
- (new) `frontend/src/components/oms/OmsOrdersImportModal.tsx:125-126` (en and ar help text).
- `frontend/src/components/oms/OmsSingleShippingModal.tsx:95`: `canSave` requires more than 10
  characters, so **Save is disabled when the street is empty**.
- (new) `frontend/src/components/shipping/CarrierShippingDetailsForm.tsx:562-566` (placeholder
  and hint).

Client portal:
- `client-frontend/src/pages/CreateEcommerceOrderPage.tsx`: 44-46 (i18n), 274-280, 397-400.

- Misleading pointer in the issue: `shipping.service.ts` ~401 is the warehouse (sender) street,
  not the customer's. Do not change it.
- The address sent to carriers is built by `composeDestinationAddress()`, which joins
  neighbourhood, city, governorate and street (`shipping.service.ts` ~1354 and ~2292).
- Babel's preflight (`shipping-preflight.ts:142-144`, called before every send at
  `shipping.service.ts:1561`) checks that **composed** address. Keep it: it is Babel's own API
  rule ("receiver.address Must be more than 10 characters"). With an empty street, every valid
  location combination is still at least 13 characters (all 9,042 checked).
- Production: 3,119 orders have an empty street, 1,077 have 1–10 characters. Babel and Sila
  created shipments for empty and short streets; no failure came from the street.
- New limit found: Babel refuses 255 characters or more (3 real failures); 96 stored orders exceed it.

**Do.**
- Remove the minimum everywhere above: the street is optional and may be empty.
- Store an empty street as `null`, not `''` (whitespace only counts as empty).
- Keep a **maximum** (suggest 500, the longest stored is 546; check with Member 1, no migration
  needed).
- Update the help texts in Arabic and English, and the public API docs.
- Delete the unreachable CSV `validateImport`/`executeImport`, or apply the same rule there
  (ask Member 1).
- Decided: cut only the text sent to Babel to 254 characters; the order and the waybill keep the full address.

**Test list.** Backend tests are Jest unit specs; the frontend tests are Vitest on extracted
validation helpers.

| Case | Expected |
| --- | --- |
| Street missing / `null` / `''` / `"   "` in: admin create DTO, admin update DTO, client create DTO, client update DTO, external API DTO, Excel import row | Accepted; stored as `null` |
| Street of 1, 5, 10, 11 characters, in each channel above | Accepted |
| Street in Arabic, with Arabic digits, with emoji | Accepted unchanged (trimmed) |
| Street over the new maximum | Refused with a clear message (en and ar) |
| Order service create and update paths (all three code paths in `oms-orders.service.ts`) | No 10-character error |
| `OmsSingleShippingModal` `canSave` with empty street and everything else valid | `true` (extract the condition into a function to test it) |
| Babel preflight, empty street, valid governorate/city/neighbourhood | Passes |
| Babel preflight, composed address ≤ 10 characters (broken legacy data) | Still stopped, with Babel's message |
| Babel send, composed address 300 characters | Sent text is 254 characters; order keeps the full address |
| Sila, Sena, Fatih, Joud mappers with `addressLine2 = null` | No `"null"` / `"undefined"` text, no double commas |
| `composeDestinationAddress` with `null` street | `"neighbourhood, city, governorate"`; no trailing comma |
| Excel template help text and API docs | Do not mention "more than 10 characters" |

Existing tests that pin the old rule and must be changed, not deleted:
- `create-client-oms-order.dto.unit.spec.ts:59`
- `shipping-preflight.unit.spec.ts:155`
- `external-create-oms-order.dto.unit.spec.ts`
- `external-oms.service.unit.spec.ts`
- `oms-orders-validation-parity.unit.spec.ts`
- `oms-order.mapper.unit.spec.ts`
- `oms-waybill.service.unit.spec.ts`
- `babel-shipment.mapper.unit.spec.ts`
- `fatih-cargo.mapper.unit.spec.ts`
- `sila-sy.adapter.unit.spec.ts`
- `shipping.service.unit.spec.ts`

The `qa/` specs that pin it (staging only):
- `f-forms-validation.api.spec.ts`
- `f-client.api.spec.ts`
- `f-cross.ui.spec.ts`
- `fix-f10.api.spec.ts`

### M2-01 Warehouse filter on the Inventory page (P1)

**Verified.**
- `frontend/src/hooks/useDefaultWarehouse.ts` describes itself as "Single-warehouse UI". It
  picks the warehouse from `VITE_DEFAULT_WAREHOUSE_ID`, else `WH-001`, else the first active
  one.
- `InventoryPage.tsx` uses it at line 120. The query is disabled (line 196) and the exports are
  disabled (lines 128, 336, 350) without it.
- The backend already handles "All": `stock-by-product.query.ts` filters by
  `cs.warehouse_id` only when it is given, and groups by product with `SUM(...)`. So All gives
  one row per product, summed. The export DTO also takes an optional `warehouseId`.
- Production: `WH-001` holds all stock (210 stock rows, 25,046 units). Warehouse `new` is active and empty. No product is in two warehouses. `WH-001` is the Aleppo warehouse; `new` has 0 locations; there is no Damascus warehouse.
- Decided: the dropdown is built from the warehouses list, so it shows Aleppo (and any warehouse
  added later, such as Damascus) with no code change. Mention to the client on delivery that no
  Damascus warehouse exists in the system yet.

**Owner answers (2026-11-29).**
- Q1: `WH-001` (Aleppo) is the real warehouse. The second record (`new`) is an empty test
  warehouse and must not be treated as a real one, so the dropdown must not offer it. A
  warehouse's city is warehouse data (set and changed by an admin), never read from its name.
- Q2: the owner wants **full multi-warehouse operations**: a configurable default warehouse,
  choosing a warehouse with enough stock when approving orders (single and bulk), default
  receiving / picking / packing / returns locations per warehouse, and returns going back to the
  warehouse that shipped the order. **That is not M2-01.** It is a separate, large project that
  touches approval, picking, packing and returns (Member 1's areas too); it needs its own plan
  and owner, agreed between both members. M2-01 stays the client's request: the filter.

**Do.**
- A dropdown built from `WarehousesApi.list()`: "All" plus each warehouse, by name, no
  hard-coded ids.
- Start on the default warehouse (today's behaviour), not on All. All sends no `warehouseId`.
- Keep the choice in the URL so it survives reload.
- Apply the choice to the table, the counts and both exports.
- Do not change `useDefaultWarehouse.ts`.

**Test list.** Vitest for a pure `inventoryQueryParams(filters, warehouseChoice)`; a Jest unit
test for the SQL builder; an integration suite for real sums.

| Case | Expected |
| --- | --- |
| Choice = a warehouse | `warehouseId` sent to list and both exports |
| Choice = All | No `warehouseId` in list or exports (not `''`, not `"all"`) |
| Only one warehouse exists | Dropdown shows All and that warehouse; both give the same rows |
| Inactive warehouse | Shown (marked inactive) or hidden: follow the warehouses page's rule |
| Warehouses still loading / failed to load | Page waits or shows the error; no request with a wrong id |
| Product in two warehouses (integration, two warehouses with stock) | All = one row with the sum of on-hand, reserved and available; per-warehouse rows add up to it |
| Other filters (search, client, location) together with the warehouse | Combined with AND |
| Location filter from warehouse A while warehouse B is chosen | Empty result, no error |
| Export with All | Same rows and totals as the screen |
| Admin limited to one client company | Still sees only that company, in All too |

### M2-03 WhatsApp button for admins (P2)

**Verified.**
- `shared/lib/recipient-contact.ts` already parses stored phones with libphonenumber:
  `phoneFromStoredValue(phone, shippingPhoneCountry)`, with Arabic digits normalised. Use it;
  do not write new phone rules.
- `oms_orders` has `recipient_phone` and `shipping_phone_country`.
- Production formats (9,827 orders):
  - `9639…` 7,625; `09…` 1,823; `009639…` 26; 9 digits 15;
  - other 332 (Turkey `905…` 73, Iraq, Europe…), of which 42 are written in Arabic digits;
  - empty 6.
- There is no WhatsApp link anywhere in the admin portal today.

**Do.**
- A pure `buildWhatsAppLink(order)` that returns
  `{ ok: true, url } | { ok: false, reason }`. The url is
  `https://wa.me/<E.164 digits without +>?text=<encodeURIComponent(message)>`.
- The new `WhatsAppButton.tsx` with a 2-line change in `OmsOrderDetailPage.tsx` (~589-614). It
  opens in a new tab with `rel="noopener noreferrer"`.
- The message is the client's wording: "لديك طلب خارج من مستودعات إمداد", then name, full address and products as `name × qty`. Keep the URL under about 2,000
  characters: shorten the product list with "+N more".

**Test list** (Vitest on `buildWhatsAppLink`; a DOM test once jsdom is set up).

| Case | Expected |
| --- | --- |
| `+963 944 123 456`, `00963944123456`, `0944123456`, `944123456`, `963944123456` | All give `wa.me/963944123456` |
| Arabic digits `٠٩٤٤١٢٣٤٥٦` | `963944123456` |
| Spaces, dashes, brackets in the number | Ignored |
| Turkish `+90 5xx…` with country `TR` | `905…` (not turned into Syrian) |
| `shipping_phone_country` set and number without country code | Uses that country |
| Empty, `null`, too short, letters | `ok: false` with a reason; button disabled with tooltip |
| Name, address or product with `&`, `?`, `#`, `+`, newline, emoji, Arabic | Encoded; decoding the url gives back the exact message |
| No address / empty street | Message without empty lines or "null" |
| 1 product, 30 products | 30: list shortened, url length within the limit |
| Order without lines | Message without the product section |
| Admin role that cannot see the phone | No button |

### M2-02 Client portal design and two new columns (P2), split in two

**Verified.**
- The client `list()` (`client-oms-orders.service.ts:96`) calls the admin `omsOrders.list()`.
  The admin mapper (`oms-order.mapper.ts:195-209`) already returns:
  - `contents` (`[{ sku, name, quantity }]`);
  - `lastCarrierEvent` (`{ text, at, location }`).
- `stripClientCarrierCosts()` deletes `lastCarrierEvent`. The two columns therefore need no new
  query: keep `contents`, and return a **scrubbed** latest movement instead of deleting it.
- The scrubber in `getShippingMovement()` (lines ~509-517) is broken (tested with node):
  - `\b` does not work around Arabic letters in JavaScript, so بابل, صلة and سينا are never
    removed;
  - Fatih and Joud are not in the list;
  - `cleaned || value` returns the original text when the text was only the brand ("Babel").
- Production: brand names appear in 1 of 1,414 carrier events. That one hit is probably "جود"
  inside "موجود", so a naive Arabic pattern would damage normal words.
- 1,392 events are Babel and only 22 are Sila (518 Sila shipments), so the column stays mostly empty for Sila orders until M1-01 fixes Sila tracking.
- 380 of 495 recently shipped orders have no carrier shipment, so they need a fallback.
- The client list still returns `trackingNumber` and `linkedOutboundOrder.trackingNumber`. The
  client detail page sets both to `null`. Decided: set them to `null` in the list too, as the detail page already does.

**Do, part 1 (early).**
- Move the scrubber to a new helper file, `client-carrier-scrub.ts`, and fix it: Arabic
  matching on word edges using spaces and punctuation, not `\b`; every carrier from
  `shipping/` (names and codes, Arabic and English); return `null` rather than the brand when
  nothing is left.
- In `list()` return `latestMovement: { text, at }`. The text is the scrubbed carrier event,
  else the last order status change with its date. Never include `location` if it can hold a hub name.
- Show the `contents` and latest-movement columns in `EcommerceOrdersPage.tsx`.
- Use the same helper in `getShippingMovement()`. Coordinate with Member 1, because M1-01 also
  edits that file.

**Do, part 2.** Global fonts, layout and `design-v2/` to match the admin design system (the client asked for admin-panel quality).

**Do, 2b (later).** The other pages, after M1-01, M1-07 and M1-11.

**Test list** (Jest for the service and the scrubber; client Vitest once set up).

| Case | Expected |
| --- | --- |
| Scrubber: "Babel", "بابل", "تم التسليم عبر بابل", "شحنة صلة", "Sila-SY", "sila.com", "سينا", "Fatih Cargo", "Delivery Joud", "ديليفرو جود", upper/lower case | Brand removed; brand-only text becomes `null` (frontend shows a neutral text) |
| Scrubber must not touch "موجود", "صلاة", "Babelfish"-like words, "جودة" | Unchanged |
| Scrubber: every provider code and display name defined in `backend/src/modules/shipping` | Covered (test loops over the list, so a new carrier fails the test until added) |
| Client list item JSON (deep scan of all keys and string values) | No carrier name, code, provider id, AWB or carrier cost anywhere |
| Order with carrier event | Latest movement = scrubbed event text and time |
| Order with no carrier shipment | Latest movement = last status change  |
| Carrier event with only `normalizedStatus` (56 Babel, 5 Sila in production) | Translated status label, not the raw code |
| Order with 0, 1, 2, 10 lines; product deleted | Column shows correctly; no crash |
| Page of 100 orders | Same number of database queries as before (no query per row) |
| Arabic and English, phone width | Columns readable; text truncated with full text on hover |
| Client A requests a list | Never sees client B's orders (existing test, keep green) |

### M2-06 New scanner library and list of scans (P2)

**Verified.**
- `html5-qrcode` (2.3.8, no longer maintained) is used in `BarcodeScanModal.tsx` (422 lines),
  `OmsOrderScanSearchModal.tsx` (428) and `ConfirmReturnByScanModal.tsx` (552). 18 pages and
  components use these three.
- Formats: QR, Code 128, Code 39, EAN-13, EAN-8, UPC-A, UPC-E and ITF. `BarcodeScanModal` live
  scan has **no QR** (1D product codes only); it also decodes still photos and uploaded files.
- `OmsOrderScanSearchModal` already has a `keepOpen` mode:
  - it counts accepted scans (`acceptedCount`);
  - it shows only the **last** result (`actionResult`);
  - an 8-second cooldown stops the same code repeating.

  `ConfirmReturnByScanModal` has a 3-second repeat guard. This is exactly the "keeps only the
  last order" the client complains about.
- The scan payload can be a URL; the last path segment is used. All three have a typed-input
  fallback, which also serves USB/Bluetooth scanners that type and press Enter.

**Do.**
- Replace the library with one that uses the browser's `BarcodeDetector` where available and a
  ZXing-based fallback elsewhere (needed for iPhone Safari).
- Put the camera handling in one shared hook used by all three modals.
- Keep every prop and format the same.
- Add a scan list to the order-scan windows: `{ code, orderNumber, ok, message, time }`, newest
  first, no duplicates (a repeated order is shown once, marked "already scanned"). Keep this logic in a pure reducer `addScanToList`.

**Test list** (Vitest for the reducer and the code-cleaning function; DOM tests with a fake
scanner after setup; manual check on Android Chrome, iPhone Safari and a desktop with a USB
scanner, written in the PR).

| Case | Expected |
| --- | --- |
| 10 different codes in a row | 10 rows, newest first |
| Same code twice (within 1 s, and after 30 s) | One row; second scan marked "already scanned" |
| Same order scanned by QR (order number) and by carrier AWB | One row (key by order id from the result, not the raw text) |
| URL payload `https://…/track/EMD-123` | Code `EMD-123` |
| Failed lookup | Row in red with the message; scanning continues |
| Handler throws | Row in red; scanner restarts |
| 200 scans | List still responsive (keep at least the last 200) |
| `keepOpen = false` (pages that scan one product) | Closes after one scan, as today |
| Camera denied / no camera / HTTP page | Typed input still works; clear message |
| Each format: QR, Code 128, Code 39, EAN-13, EAN-8, UPC-A, UPC-E, ITF (image fixtures) | Decoded to the right text |
| Hardware scanner (fast keystrokes plus Enter in the input) | Treated as one scan |
| Modal closed while camera starts | Camera stopped; no leaked stream |

### M2-09 Remove "Paid out by scan" and add confirmations (P2)

**Verified.**
- `OmsCodReturnsPages.tsx` makes one scan button per COD status (pending, available, paid out,
  returned) at ~612-628. They open `OmsOrderScanSearchModal` in `keepOpen` mode (667-675), and
  `handleCodStatusScan` (240-268) applies each scan at once through `POST /cod/status-by-scan`.
- The backend (`cod-records.service.ts:558`) accepts any status. `setStatus()` (731) has **no
  transition rule**: paid out can go back to pending, and that clears the payout date.
- Production COD changes:
  - pending → returned 575, pending → paid out 529, pending → available 232, available → paid
    out 85;
  - backwards: paid out → available 8, paid out → returned 3, paid out → pending 1, returned →
    pending 10.
- The order lookup in the scan searches all companies with `findFirst` and only then checks
  ownership. If two companies use the same reference, a company-limited admin can get
  "forbidden" instead of their own order. Restrict the lookup to the admin's company.
- The orders list also has status-by-scan (`OmsQrStatusAction`), which applies at once.

**Do.**
- Remove the paid-out scan button.
- The backend refuses `paid_out` on `/cod/status-by-scan` with 400 and a clear message, both en
  and ar. The page is not the only caller.
- Manual payout stays: the record page and "Set N selected".
- Confirmation (owner Q3, "scan first, confirm once"; production data agrees, most status
  changes happen in runs of 10 or more): scanning adds each order to a visible list with no
  prompt per scan; the employee can **remove single orders from the list**; one Approve /
  Confirm applies the status to what is left, then shows the result per row.
- Put the confirmation in the pages' handlers, not in the modals.
- Do not add the transition lock here; that is M1-02.

**Test list** (Jest for the service and controller; Vitest for the page helper that builds the
confirmation).

| Case | Expected |
| --- | --- |
| `status-by-scan` with `paid_out` | 400, record unchanged, no event written |
| `status-by-scan` with pending / available / returned | Works as before |
| Manual `PATCH` status to `paid_out`; bulk "Set N selected" to `paid_out` | Still works; `paidOutAt` set |
| Scan buttons rendered | No paid-out button; the other three present |
| Scan 3 orders, cancel the confirmation | Nothing changed (no API write) |
| Scan 3 orders, confirm | 3 updated; result per order shown |
| One of them already in that status | "No change" for that one; others updated |
| One of them not found / other company | Error row; others still applied |
| Same order scanned twice before confirming | Applied once |
| Scan 5, remove 2 from the list, confirm (owner Q3) | Only the 3 left are changed |
| Scan 3, remove all, confirm | Nothing sent; confirm disabled or "nothing to apply" |
| Company-limited admin, reference shared with another company | Finds their own order |
| Orders list status-by-scan | Same confirmation behaviour |

### M2-05 Full address on the waybill (P2)

**Verified.**
- The label data is in `oms-waybill.service.ts:281-288`:
  `address: order.addressLine1 || order.destinationAddress`. **The street (`addressLine2`) is
  never printed.** The HTML is at 593-595; the address `div` is 9 px and has no limit on lines
  or height.
- The Excel export has the same problem (line 768: `'العنوان'`).
- One place feeds every label:
  - single PDF `GET oms/orders/:id/waybill/pdf`;
  - bulk `POST oms/orders/waybills/pdf`;
  - batch labels `POST oms/batches/:id/labels/pdf`;
  - the screen preview, `GET oms/orders/:id/waybill` → `frontend/src/components/oms/OmsWaybillView.tsx:332`.
- The client portal has no waybills.
- Layout check already exists: `oms-waybill-layout.probe.ts`, run by
  `oms-waybill-layout.unit.spec.ts` (Chrome and pdf-lib). It renders fixtures and counts pages.
- Production: 1,028 full addresses over 150 characters, 96 over 255; the longest street is 546.

**Do.**
- Build the address in one pure function, `waybillAddressLines(order)`: `governorate - city`,
  then `neighbourhood، street`. Use it for the PDF, the preview and the Excel export.
- Make long text fit on one 10 x 15 cm page: smaller font above a length, `-webkit-line-clamp` at 3 lines, and
  `word-break` for long words without spaces.
- Add long-address fixtures to the probe.

**Test list** (Jest for the function and `labelHtml`; probe for layout).

| Case | Expected |
| --- | --- |
| All four parts present | All four printed, in order |
| Empty street / `null` street (after M2-08) | No trailing comma, no "null" |
| Old order with only `destinationAddress` | That text printed |
| Street equal to neighbourhood (duplicated data) | Printed once |
| Arabic, English, mixed, Arabic digits | Correct right-to-left output, nothing escaped wrongly |
| HTML characters `<script>`, `&` in the street | Escaped (existing `h()`), no injection |
| 546-character street, 200-character word without spaces | Label still **1 page** (probe), text cut with "…" |
| Bulk PDF of 3 orders with long addresses | 3 pages |
| Babel multi-part labels (`partBarcodes`) | Each part shows the full address, still 1 page each |
| Excel export | Same address text as the PDF |
| Screen preview | Same text as the PDF |

### M2-07 Bulk waybills for any selection (P2)

**Verified.**
- The list page's `canOrderHaveWaybill()` (`OmsOrdersListPage.tsx:256`) allows only shipped
  statuses **plus `cancelled`**, and only with a carrier, tracking or manual shipping.
- The backend `generateCombinedWaybillPdf()` (`oms-waybill.service.ts:677`) drops orders that
  `shippingLabelReadiness()` (`oms-label-ready.ts`) calls `not_confirmed`, which includes
  **cancelled**. The two rules disagree: cancelled orders are offered, then silently left out.
- The response has `X-Label-Count`, but `OmsApi.downloadWaybillsPdf` (`frontend/src/api/oms.ts:996`)
  ignores it, so the user is never told about skipped orders.
- The backend silently keeps only the first 500 ids. Labels are rendered one by one (one Chrome
  render each). The endpoint is limited to 10 calls a minute.
- The single label endpoint has **no** readiness check; the bulk one has. One rule is needed.
- Production: cancelled 1,823 (18 with tracking); waiting for confirmation 6; waiting for admin
  approval 5; processing 9.

**Owner rule (Q5, 2026-11-29). This replaces our earlier "every selected order gets a label"
reading of the client's wording.**
- No label before the **Ready to Ship / Waiting for Shipping Confirmation** stage (waiting for
  confirmation, waiting for admin approval, processing, picking, packing: none).
- From that stage on:
  - **carrier orders**: only once the carrier and the tracking number are saved; otherwise no
    label and a clear "shipping information not available yet" reason;
  - **manual orders** (no external carrier): printable.
- **Cancelled orders**: a label with a clear "CANCELLED / ملغى" mark only if the order had
  reached that stage before it was cancelled and meets the same carrier / manual rule. A
  cancelled order that never reached it gets none. If the cancellation is undone, the restored
  status decides again.
- **Bulk**: the same rule per order; orders that are not eligible are listed with their reason,
  never printed as incomplete labels.
- Admin portal only: client access to waybills is still open with the owner (Q6).
- Today's `shippingLabelReadiness()` (`oms-label-ready.ts`) already starts at `ready_to_ship`
  and needs tracking; it lacks the manual-order case and the cancelled case. Check which order
  and outbound statuses the "Waiting for Shipping Confirmation" stage badge
  (`OmsStageBadge.tsx`) covers before fixing the set.

**Do.**
- One shared rule for single, bulk, batch and preview labels: eligible or not, the reason, and
  the "CANCELLED" mark. The single endpoint gets the check it lacks today.
- Allow any selection; print the eligible orders.
- Return the skipped orders and the reason in the response (a header or a JSON summary), and
  show them after the download.
- Refuse more than 500 ids with a clear message instead of cutting silently.

**Test list** (Jest with mocked Prisma and a fake `PdfService`; Vitest for the page's selection
helper).

| Case | Expected |
| --- | --- |
| Mixed selection: ready with tracking, unconfirmed, packing, delivered | Ready and delivered printed; unconfirmed and packing listed as skipped with the reason |
| Only orders before Ready to Ship | No PDF; clear message listing why |
| Carrier order at Ready to Ship without a tracking number | Skipped: "shipping information not available yet" |
| Manual order at Ready to Ship | Printed |
| Cancelled after Ready to Ship, tracking saved | Printed with the "CANCELLED / ملغى" mark |
| Cancelled before Ready to Ship | Skipped, even though it is cancelled |
| Cancellation undone | Rule follows the restored status |
| Ids from another company (company-limited admin) | Not included; reported as skipped |
| Unknown id, duplicate ids, empty strings | Ignored or reported; no crash |
| 500 ids / 501 ids | 500 works; 501 refused clearly |
| Order with Babel parts | All part pages included |
| Order of pages | Same as the selection order |
| Single label endpoint and bulk for the same order | Same label (same rule) |
| Frontend after download | Shows "N labels, M skipped" with the reasons |
| Batch labels (`/oms/batches/:id/labels/pdf`) | Same rule |

### M2-04 Simpler Excel template with AI correction (P3)

**Verified.**
- The admin import (`POST oms/orders/import`) and the client import both use
  `importFileForCompany()` in `oms-client-import.service.ts`: one pipeline,
  `spreadsheet.parse.ts` → `order-import.grouping.ts` → `oms-client-import.validation.ts` →
  service.
- There is no AI code or key in the backend.

**Template** (the template has 15 columns today). Owner Q9 (2026-11-29): simplify the template,
use drop-down lists for locations and products where practical, and reduce formatting errors.
The **header language and any column removal or merge are still open** with the owner, so:
- **Waits for the owner:** removing `product_name` (the importer ignores it) and the header
  language.
- Decided: make `country_code` optional, with Syria as the default (about 96% of stored phones
  are Syrian); accept Arabic column names as alternatives (no column is removed).
- Keep the rest; the Arabic/English guide sheet stays.
- AI corrects only small errors the owner listed: hamza / spelling variants of supported city
  names, unambiguous date formats (dashes instead of slashes), a missing or wrong `+` phone
  prefix. It never makes an unsupported city or invalid value acceptable; unclear values are
  refused.

**Owner answers (2026-11-29, see OWNER-QUESTIONS.md):** the provider is **Google Gemini**, with
the client's own API key entered in the system (not a key of ours in `.env`); **no personal data**
is sent, and it is removed on our server before the request.

**Do (the AI part).**
- `backend/src/modules/ai/` with one `AiService` interface and a Gemini provider behind it. It is
  off when no key is set, with a timeout, a size limit and no logging of personal data. The key
  is stored encrypted and never shown back in full. M1-09 (AI reports) reuses this module.
- AI only **proposes** corrections. The existing validation still decides what is accepted.
- Import becomes two steps: preview (parsed rows, AI proposals marked, every address editable),
  then confirm. Nothing is saved before confirmation.

**Test list** (Jest with a fake AI provider; integration suite for the preview-then-confirm flow).

| Case | Expected |
| --- | --- |
| No key set | Import works exactly as today, with the review step |
| AI times out / errors / returns bad JSON / returns extra rows | Ignored; rows shown uncorrected; no crash |
| Dates `1/2/2026`, `2026-02-01`, Excel serial numbers, Arabic month names, Arabic digits | Proposed as one ISO date; user sees both values |
| AI proposes an invalid phone or an unknown city | Validation still rejects it |
| Preview then cancel | Nothing saved |
| Preview, edit an address, confirm | Edited value saved |
| Same file confirmed twice | Duplicates detected as today |
| No personal data (owner Q2) | The request to Gemini contains no name, phone, email or address, even when those columns hold odd values |
| Invalid key / quota used up | Clear message; import continues without AI |
| File at the row limit (`order-import.limits.ts`) | Same limit as today |

---

## 3. Found while checking (not questions)

These were checked in code or production. Each is handled inside the issue named.

| Finding | Where it is handled |
| --- | --- |
| Babel accepts an empty street: 32 Babel and 16 Sila shipments with no street were created, and no failure came from the street. The issue's open question is answered. | M2-08 |
| Babel refuses addresses of 255 characters or more (3 real failures, 96 stored orders exceed it). | M2-08: cut the text sent to Babel only |
| The client tracking scrubber never removes Arabic carrier names, does not know Fatih or Joud, and returns "Babel" unchanged when the text is only the name. | M2-02 part 1 |
| The client order list still returns tracking numbers that the client order page hides. | M2-02 part 1 |
| Sila: 518 shipments but only 22 stored tracking events. | Member 1, M1-01 |
| COD status has no transition rule (paid out was reverted 12 times). | Member 1, M1-02 |
| A single waybill has no readiness check; the bulk download has one and silently skips cancelled orders that the list offers. | M2-07 |
| The admin CSV service still has unreachable import code with the 10-character rule. | M2-08 |
| The COD scan lookup searches every company before checking ownership. | M2-09 |
| 42 phone numbers are stored in Arabic digits and 332 are not Syrian; the shared phone helper already handles both. | M2-03 |
