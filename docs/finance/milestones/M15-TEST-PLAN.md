# Milestone 15: resource volume (informational only), plus FIN-0221

Leaves: **FIN-0151** (consumption from stock, products without dimensions flagged) and **FIN-0221**
(retire the automatic exchange-rate module; closes FIN-0034). FIN-0152 and FIN-0153 are dropped
(owner P9, Q-20): volume is never charged. FIN-0150 stays open only because of its dependency
FIN-0010.

Status: implemented 2026-12-03 under the working rule D-024. No owner questions. Decisions D-060 and
D-061.

---

## Consumption from stock, flagged when unmeasured (FIN-0151)
**Change.** `BillingUsageService` computes used volume per product in stock: on-hand quantity x the
stored volume, or L x W x H / 1e6 when no volume is stored. A product whose length, width or height
is missing or not positive counts 0 m³ and is returned in `missingDimensionProducts` (SKU, name,
quantity). The admin plan page's storage panel, the admin invoice storage view and the client billing
page's warehouse capacity card show the flag.
**Tests.** Backend `billing/m15-resource-volume.unit.spec.ts`; finance DB suite
`finance-m15.cases.ts` (real stock rows); admin `components/billing/m15-resource-volume.unit.spec.tsx`;
client `lib/m15-storage.unit.spec.ts`; Playwright `e2e/flows/m15-resource-volume.spec.ts`.

## Nothing charges volume (FIN-0151, D-030 item 10)
**Change.** `GET /billing/storage-usage` no longer returns `rateUsd`, `amount` or `chargeLineType`
(it returns `informational: true`). The admin invoice "Storage fee" box with "Calculate storage" and
"Add to invoice" (a `storage_fee` line priced per m³) is now "Storage used (information only)" with
"Show storage used" and no invoice action. The on-demand invoice page shows m³ only.
**Checked, already not a volume charge.** The invoice calculation deletes `excess_volume` and
`excess_weight` lines (`RETIRED_USAGE_LINE_TYPES`); the on-demand storage fee is a flat fee per 30
days; volume allocation checks are capacity only; the client billing page prices no volume.
**Tests.** As above (no rate, no amount, no invoice line type; no admin screen sends `storage_fee`).

## Automatic exchange rate retired (FIN-0221, D-061)
**Change.** `ShippingFxService` is manual only: no refresh, no fetch, no custom source.
`PUT /shipping/fx` with mode `automatic` returns 400; `POST /shipping/fx/test-source` is removed.
`readManagedUsdToSypRate` (every SYP conversion) reads only the admin's rate. A rate fetched before is
shown as "Old automatic rate (history only, not used)". The Exchange rates card keeps only the
manual rate. `fx-source.ts` and `fx-custom-config.ts` are no longer imported by the app (a unit test
enforces this); they stay so their existing tests keep running.
**Tests.** Backend `shipping/m15-fx-retired.unit.spec.ts`; finance DB case "FIN-0221 FIN-0034 ...";
admin unit "FIN-0221 the exchange-rate card offers only the manual rate".

## Old tests changed on purpose
QA suite (not a CI gate), ids kept, every unrelated assertion kept:
`[E2E-BIL-002]` and the storage-usage unit case now assert no rate or amount; `[UT-FX-001..004, 007]`
assert no fetch and the admin rate only; `[RG-F3-005]` accepts 404 (endpoint removed) besides 400;
`[RG-124]` asserts manual mode, readable history and automatic refused.

## Owner checklist (page -> steps -> expected)
Logins: admin `superadmin@emdad.example`, client `client@acme.example` (demo password).

| # | Page | Steps | Expected |
|---|------|-------|----------|
| 1 | Admin: Billing > Plans > Acme | Open the plan page | "Client storage" shows Used, Reserved, Remaining storage in CBM and the note "Volume is shown for information only and is never charged" |
| 2 | Admin: Products | Create a product without length/width/height; receive and put away a few units by inbound | The product is in stock |
| 3 | Admin: Billing > Plans > Acme | Reload the plan page | A warning box: "N products in stock have no dimensions and count as 0 m³ ..." listing the new product's SKU, name and quantity; Used Storage did not grow |
| 4 | Admin: an Acme draft invoice | In "Storage used (information only)" press "Show storage used" | m³ per SKU; the new product shows "Missing dimensions" and 0 CBM; no price, no subtotal, no "Add to invoice" |
| 5 | Admin: Billing > On-demand invoice | Pick Acme, press "Show storage used" | Note shows m³ used and how many products have no dimensions; "information only, not charged"; no dollar amount |
| 6 | Client: Billing | Open the page | Warehouse capacity shows Used / Remaining m³ and a warning that N products have no dimensions, so their volume is not counted, with their SKUs |
| 7 | Admin: Products | Add the missing dimensions to the product | Admin plan page and client billing page no longer list it; Used Storage grows by quantity x volume |
| 8 | Admin: Shipping companies > Exchange rates | Open the card | Only "Manual rate" and "Save manual rate"; no automatic source, custom API or Test source; if a rate was fetched before, it shows as "Old automatic rate (history only, not used)" |
| 9 | Same | Enter a rate, save | "Manual rate saved."; Active rate shows the new rate, Manual |
| 10 | Admin: an SYP carrier cost or SYP COD conversion | Convert with the rate | Uses the manual rate; without one the existing "No USD/SYP exchange rate is available" message appears |
