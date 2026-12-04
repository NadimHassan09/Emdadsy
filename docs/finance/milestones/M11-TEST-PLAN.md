# Milestone 11: Settlement pages (admin and client)

Leaves: **FIN-0121** (finance dashboard), **FIN-0123** (list with filters and totals), **FIN-0124** (create
and review a draft), **FIN-0125** (statement views reconcile), **FIN-0126** (one table per line type),
**FIN-0127** (carrier cost, margin and flags, admin only), **FIN-0128** (admin COD page: settled link,
Invalid COD flagged), **FIN-0141** (client list and detail, Issued and Settled only), **FIN-0142** (client
statement reconciles like the admin's), **FIN-0218** (export in both portals, Excel and a printable view);
plus **Q-36** (in-app notification on Issued and Settled), carried by FIN-0141.

Out of scope: **FIN-0094** (draft builder from eligibility) is Milestone 10 part B and waits for
Milestone 9. The admin draft shows an "Items ready to settle" panel fed by the `EligibilitySource`; the
default source offers nothing until part B, so the browser flows use custom lines.

Status: implemented 2026-12-04 under the working rule D-024; delegated decisions D-100..D-106.
FIN-0123..FIN-0127 are done (their dependencies are done). FIN-0121 (depends on FIN-0103, FIN-0184,
FIN-0186), FIN-0128 (FIN-0105), FIN-0141, FIN-0142 (FIN-0098) and FIN-0218 (FIN-0141) are in progress
until their dependencies are.

No schema change. New endpoints: admin `GET /finance/settlements/dashboard`,
`GET /finance/settlements/:id/export?format=xlsx|csv`; client `GET /client/settlements/:id/export`,
`GET /client/finance-features`; the admin and client settlement detail now carry `statement`; the
settlement list carries `totals`; the COD list carries `settlement` and the status counts carry
`amounts`.

Both portals reconcile to the same net, each in its own sign: the admin reads -net (+ = the client owes
Emdad), the client reads net (+ = Emdad owes you).

## Test files

- Backend unit: `backend/src/modules/settlements/settlements.m11.unit.spec.ts` (12 cases).
- Finance DB suite: `backend/src/integration-tests/finance/finance-m11.cases.ts` (4 cases, built on the
  Milestone 10 fixtures now exported as `settlementFixtures`).
- Admin unit: `frontend/src/components/finance/m11-settlement-statement.unit.spec.tsx` (10 cases).
- Client unit: `client-frontend/src/lib/m11-client-settlements.unit.spec.tsx` (6 cases; the client
  Vitest config and the tree gate now also run `.unit.spec.tsx`).
- Browser flows: `frontend/e2e/flows/m11-settlement-pages.spec.ts` (4 flows, admin and client portal).

## Cases per leaf

| Leaf | Proven by |
|---|---|
| FIN-0121 | unit: every dashboard figure comes from its own bucket, no carried-forward, zeros when empty. DB: on a throwaway client, free Available COD, COD on a Draft and on an Issued line, Pending and Invalid COD each land in one bucket (Invalid in none); Issued nets split by who owes. Admin: dashboard route, cards drill down to lists that read `?status=`. Flow: dashboard -> "Emdad owes clients" -> filtered list with totals. |
| FIN-0123 | DB: list totals (admin sign, Cancelled left out). Admin: list shows totals. Flow: filtered list shows totals. |
| FIN-0124 | Flow: create a draft for Acme, add signed custom lines, see the statement, export and print. |
| FIN-0125 | unit: summary, overview, tables and lines give the same net; admin: every tab ends on the same net, a mismatch is shown as an error, captions state each sign. Flow: overview and summary tabs show -40.00. |
| FIN-0126 | unit: each line in its own table with only its columns; admin: the "other" table has no fulfillment column. |
| FIN-0127 | unit: carrier cost and margin for the admin only; zero fee, missing carrier cost, negative margin and source change are flagged. Admin: carrier cost, margin and the negative-margin flag are shown. |
| FIN-0128 | DB: a settled COD carries its settlement (id, number); Invalid COD is shown on its own card amount and left out of `allValid`. Admin: settled link, Invalid flag, Settled card. Flow: dashboard -> COD page filtered, Settled card and the totals line (valid total; Invalid not counted). |
| FIN-0141 | unit (Q-36): notification text in the client sign, reference to the settlement. DB: issue and settle each write one notification, a Draft none; the client list never shows a Draft. Client: menu for both roles, gated by `/client/finance-features`; a settlement notification opens `/settlements/:id`. Flow: the client cannot open the Draft, is notified on issue and opens the settlement from the notification. |
| FIN-0142 | unit: the client net is the admin net with the opposite sign. DB: the client detail statement equals the admin's in the client sign and has no carrier cost, margin or flags. Client: every section ends on the same net; no carrier cost or margin; result worded from the client side. Flow: client sees 40.00 where the admin sees -40.00. |
| FIN-0218 | unit: client export has no carrier cost or margin, admin export does; rows and summary equal the statement net; CSV and Excel built. DB: the admin CSV has carrier cost; the client CSV has none and its rows add up to the client net. Admin and client: export button and printable view. Flows: both portals download `settlement-<number>-*.xlsx` and open the printable view. |

## Owner checklist (page -> steps -> expected)

1. Admin -> Settlements -> New draft for Acme -> add a +50 and a -10 custom line -> the statement tabs
   (Overview, COD, Fees, By type, Summary) all end on -40.00 ("Emdad owes the client $40.00").
2. Same page -> Export Excel -> a file `settlement-STL-…xlsx` downloads with the same totals, including
   carrier cost and margin columns.
3. Same page -> Printable view -> every section on one page -> Print opens the browser print dialog.
4. Issue the draft -> client portal -> Notifications shows "Settlement STL-… issued" -> click it -> the
   settlement opens with "Emdad owes you $40.00" and every tab on 40.00; no carrier cost or margin;
   Export Excel and Printable view work.
5. Admin -> Settlements -> Finance dashboard -> each card shows an amount and opens its filtered list;
   the list shows totals for the filter.
6. Admin -> COD -> a Settled card; a settled COD shows its settlement number as a link; Invalid COD
   says "Invalid · not counted"; the line under the cards shows the valid total and the Invalid amount.
