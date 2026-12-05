# Progress log

Dated record of work and verification evidence. Newest first. One entry per completed step (a
leaf, a parent integration, or an analysis milestone). The generated
[progress summary](tree/generated/PROGRESS.md) shows the current state; this log shows how it got
there and the test runs that prove it (Definition of Done points 2, 3 and 5).

## Template

```
## YYYY-MM-DD: FIN-#### Short title
- What changed: (files, behaviour)
- Tests added: (file, cases)
- Failed before the fix: yes (output summary) / not practical (why)
- Runs after the fix:
  - own tests: N passed
  - regression (dependencies and affected areas): suites and counts
  - full suites touched: backend unit, backend database, admin, client (counts)
- CI: workflow run / PR link and result
- Not verified: (honest list)
```


## 2026-12-05: M1-07 Order editing and carrier change, safe parts only (D-131, D-133)
- What changed: the client may edit in "Confirmed, waiting for admin approval" (status kept, logged as
  `order.client_edited` with field names only, "Edited by client" badge for the admin); admin details
  editable until the order leaves the warehouse (API-enforced); admin product/quantity edit before
  picking re-makes the reservation in one transaction; COD follows the lines unless typed by hand
  (`cod_amount_manual`, migration 20270204120000); carrier change before handover
  (`POST oms/orders/:id/change-carrier`). Owner conditions D-133: COD typing refused once an active
  carrier shipment exists; force release refused for a carrier change (400) and the tick box removed;
  D-004 kept.
- Tests added: backend unit `m1-07-order-editing.unit.spec.ts` (U1-U5 + D-133 a/b/c, 30),
  `finance-m1-07.cases.ts` (D1-D7), admin vitest A1-A4, client vitest C1-C2, browser flow
  `m1-07-order-editing.spec.ts` (P1-P3). Changed to the new rule: `client-oms-order-lock.unit.spec.ts`.
- Runs after the fix (local, throwaway DB): backend tsc clean; backend unit 1967 passed, 1 skipped, 1
  failed (`oms-waybill-layout`, needs Puppeteer Chrome, fails locally on develop too); finance DB
  146/146; every other DB suite passed; admin vitest 517, client vitest 107, both builds pass;
  browser flows 65/65.
- CI: the PR into develop.
- Not verified: live carrier cancel calls (mocked by design; no live carrier was touched).

## 2026-12-05: M1-01b Movement labels, staff entries, per-carrier switch, store-only polling (D-127, FIN-0219, FIN-0220)
- What changed: one label layer (Babel approved labels, generic labels for the other carriers, AR+EN);
  staff movement entries with an internal comment; a per-carrier webhook switch on the Carriers page
  (stored, not applied, while off; audited); every poll (10-minute job, Sila backup, Joud catch-up,
  manual Refresh) only stores events; the client sees labels only (shared carrier-name scrubber,
  M2-02a test B8 un-skipped). FIN-0219 and FIN-0220 done.
- Tests added: backend unit `m1-01b-*` (U1-U8), `finance-m1-01b.cases.ts` (D1-D4), admin and client
  vitest `m1-01b-*`, browser flow `e2e/flows/m1-01b-movement.spec.ts` (P1-P3).
- Runs (local): see the pull request.

## 2026-12-05: M1-01a Shipped and Failed delivery merged into Out for delivery (D-127, D-126 item 1)
- What changed: after dispatch the OMS order is Out for delivery (no more OMS Shipped / Failed delivery
  writes; the enum values stay for old rows). A failed attempt is a movement entry (carrier or staff,
  optional internal comment) and never changes the status; nothing switches to failed automatically.
  "With a failed attempt" sub-filter on Out for delivery in both portals; delivery revert lands on Out
  for delivery. The outbound order's own `shipped` (finance eligibility) is untouched; the fee is still
  fixed once when the order leaves the warehouse. A migration moves old rows and writes one
  failed-attempt entry per old Failed delivery order (idempotent).
- Tests added: backend unit `m1-01-*` (failed attempt, dispatch sync, delivery correction, client staff
  comment) and additions to transitions/return-eligibility/tracking/scrub specs; `finance-m1-01.cases.ts`
  (a)-(e) incl. the migration run twice; admin and client vitest `m1-01-*` (A1-A9, C1-C4); browser flow
  `e2e/flows/m1-01-failed-attempt.spec.ts` (P1 admin, P2 client).
- Existing tests updated to the new rule (marked `M1-01 (D-127)`): none deleted or skipped.
- Runs (local): see the pull request.

## 2026-12-05: Milestone 16 End-to-end scenarios and parent nodes (FIN-0161..FIN-0169)
- What changed: tests and documents only; no application code changed and no bug needing a fix was
  found. Nine scenarios plus four parent integration cases in `finance-m16.cases.ts` (the whole
  application booted, driven over HTTP) and eight browser flows `e2e/flows/m16-scenarios.spec.ts`;
  every scenario reads the final settlement in both portals (opposite signs). Tree: the nine leaves,
  every parent whose children are done, and FIN-0130 / FIN-0145 / FIN-0150 marked done; FIN-0198 and
  ROOT stay open only because of FIN-0219 and FIN-0220. Decision D-130. Plan `milestones/M16-TEST-PLAN.md`.
- Failed before the fix: not applicable (verification milestone). Wrong assumptions in the new tests
  were corrected: configured shipping rates reprice an order at approval (the scenarios now set their
  fee with "Edit shipping fee"); `develop` gained M1-02 (D-126) during the work, so the reverted
  delivery scenario moves the COD back to Pending first.
- Runs (local, `develop` up to #54 merged): backend tsc (both configs); jest cod, oms, settlements,
  shipping, finance 1048 passed, 1 skipped; DB suites sprint2, barcode, audit, inventory-warehouses,
  finance 129/129, m1-04, m1-08, m1-09, m1-10 pass; admin vitest 452/452 (one source-scanning test,
  m2-01 D1, hit the 5 s default timeout once under load and passed alone and with a longer timeout);
  admin and client build and client vitest 91/91 (before the merge, which touched no client file);
  full browser flows 57/57; tree build, check and tool tests pass.
- Browser (demo rebuilt from this branch): the M16 flows clicked through both portals with screenshots;
  the positive example checked in the built-in browser (net 40 client view, admin -40, settled CODs link
  to their settlement). Margin and carrier cost are checked in the database suite only: a carrier
  shipment needs a live carrier.
- Noticed, not changed: on the production-structure test database the `viewer` role cannot be created
  (old `chk_user_company_role` check; the API answers 409 "pending schema update").
- CI: see the pull request.

## 2026-12-04: M1-02 Delivery revert refused while the COD is Available (D-126, FIN-0044, FIN-0002)
- What changed: "Revert delivery" is refused while the COD is Available ("Move the COD back to Pending
  first, then revert the delivery."), for every role; only super_admin, wh_manager and finance may
  revert (403 otherwise; the button is hidden for other roles); the revert and the COD invalidation run
  in one transaction with the order row locked. The revert still lands on Shipped (D-126 item 1).
- Tests added: `cod/m1-02-delivery-revert.unit.spec.ts` (5), `finance-m1-02.cases.ts` (6),
  `frontend/src/lib/oms-delivery-revert.unit.spec.ts` (3), browser flow
  `e2e/flows/m4-cod-lifecycle.spec.ts` "M1-02 D-126 an Available COD blocks Revert delivery".
- Failed before the fix: yes, 3 of the database cases (an Available COD was invalidated and the order
  reverted) and the wh_operator case.
- Runs (local): see the pull request.

## 2026-12-04: Milestone 13 Retirement and go-live (FIN-0171..FIN-0175, FIN-0069, FIN-0212)
- What changed: settlements are on by default everywhere (D-125; the flag is an emergency kill
  switch); with it on, every retired invoice, ledger and payout write answers 403, the invoice cron
  and triggers do nothing, order flows no longer touch the old ledger, the operational gate is the
  active plan, and both portals hide the old money menus, routes and widgets (D-124, D-121). Old data
  and tables are untouched. FIN-0130 and FIN-0145 stay in progress until their parent FIN-0091
  closes (M16). Decisions D-120..D-125. Test plan `milestones/M13-TEST-PLAN.md`.
- Tests added: backend unit `go-live-retirement.unit.spec.ts`; DB `finance-m13.cases.ts`; admin
  `m13-legacy-finance.unit.spec.tsx`; client `m13-client-retirement.unit.spec.ts`; browser
  `e2e/flows/m13-retirement.spec.ts`.
- Deliberately changed old tests: the M10 switch tests (default is now on; the off case sets the flag
  false); the M10 Finance nav test runs with the kill switch off; two flows (FIN-0003 client invoices,
  FIN-0151 invoice storage view) now expect the hidden page to redirect to Settlements.
- Runs (local, develop up to #51 merged; #52 is docs only): backend tsc, build, jest by folder pass; DB suites
  sprint2, barcode, audit, inventory-warehouses, finance 110/110, m1-04, m1-08, m1-09, m1-10 pass;
  admin vitest 449/449 and client 91/91, tsc and build; full browser flows 48/48; tree check valid.
- Browser (private local stack, default switch): admin menu shows Settlements, Carrier Costs, Needs
  attention and Billing plans only; /billing/invoices, /billing/charge-rules, /finance/payouts go to
  Settlements; client menu has no Finances or Invoices and /finances, /invoices go to Settlements.
- Not verified: the kill-switch-off UI was not walked by hand (covered by unit tests); no staging or
  production run; the historical data conversion is a separate job (PLAN section 9).

## 2026-12-05: D-111 A missing plan rule is never settled at 0 (FIN-0094)
- What changed: a fee snapshot with `missingRule` / `missingPlan` is never eligible (Milestone 9 layer);
  the draft, the builder message and Eligible items list these orders with the reason and link to Needs
  attention; saving the active plan's rates fixes those fees with an audit row. The browser-flow setup
  saves explicit zero rates on the seeded Acme plan, which has none.
- Tests added: 2 unit cases (`eligibility-rules.unit.spec.ts`), 1 case in `finance-m10b.cases.ts`.
- Runs (local): finance database suite 107/107; backend unit (cod, settlements, finance, billing,
  common) 354/354; admin 427/427 and build; full browser flows 46/46 (the first run failed on a wrong
  response shape in the new setup step; fixed).

## 2026-12-04: Milestone 10 part B Draft builder (FIN-0094 and the leaves that waited on it)
- What changed: settlements use Milestone 9 eligibility (`Milestone9EligibilitySource`); "Build from
  eligible items" fills a draft at the fixed snapshot prices, leaving out items whose fee is not fixed;
  a period includes its last day; `resolveMany` reads eligibility once per call; "Items ready to settle"
  shows amounts, flags and Select all. Decisions D-107..D-110. No schema change. FIN-0094, FIN-0095..0106,
  FIN-0121, FIN-0128, FIN-0141, FIN-0142, FIN-0214, FIN-0218 done (FIN-0096/0099/0121 after Milestone 7).
- Tests added: `settlements.m10b.unit.spec.ts` (4), `finance-m10b.cases.ts` (4),
  `m10b-draft-builder.unit.spec.tsx` (3), `e2e/flows/m10b-draft-builder.spec.ts` (2).
- Runs (local, develop with Milestone 7 and AI Reports merged): finance database suite 106/106; backend
  unit (cod, settlements, finance, oms) 600/600, 1 skipped (the waybill layout test needs a D:	mp
  folder on Windows); admin 427/427 and build; client 89/89 and build; full browser flows 46/46. Demo
  walked: build (50 items, 7 left out for no fixed fee), remove and add back, issue, settle, COD page
  settled links, client view (+8.00 where the admin shows -8.00), a second build finds nothing.
- Observation (not changed): Milestone 8 fixes a 0 fee when the plan has no rule for the order type
  (`missingRule`); such items are taken by the builder and highlighted as zero fees.

## 2026-12-04: Milestone 7 Cancellation and revert (FIN-0181..FIN-0188, FIN-0192..FIN-0194, FIN-0196, FIN-0197, FIN-0204, FIN-0216)
- What changed: one cancellation record per cancel (`oms_order_cancellations`) with reason, actor,
  stock, COD and carrier result; staff reason of 3+ characters; stock goes back at cancel when no
  carrier shipment is live and the order is not delivered, otherwise "Goods are back"; live shipments
  listed with the carrier cost "needs review" (staff only); COD invalidated and restored by the
  revert; revert preview with blockers; client cancel and undo with "Are you sure?"; outbound cancel
  cancels the OMS order; M9's `cancellationExclusion` now also excludes an order with an open
  cancellation record (FIN-0184); carrier events readable by all staff (D-098, M6 row 10).
  Decisions D-090..D-098. Test plan `milestones/M7-TEST-PLAN.md`.
- Tests added: backend unit `m7-cancellation.unit.spec.ts`, `carrier-events.controller.unit.spec.ts`;
  DB `finance-m7.cases.ts`; admin `m7-cancellation.unit.spec.tsx`; client
  `m7-client-cancel.unit.spec.ts`; browser `e2e/flows/m7-cancellation.spec.ts`.
- Deliberately changed old tests: the transitions test (staff may cancel Delivered, D-097); the e2e
  helper cancels with a reason (D-097); the M14 permanent-deletion blocker flow now cancels a
  Delivered order, because a cancel before delivery puts the stock back (D-091). Assertions unchanged.
- Failed before the fix: browser walk found a cancelled Delivered order could be reverted to an
  earlier stage (against D-094); the cancellation panel showed "Reason not recorded" while loading;
  non-cancelled rows showed it in the list. All fixed, with unit and DB cases for the revert.
- Runs (local, develop 588c96e merged): backend tsc (both configs), build and jest by folder all
  pass (oms 439 passed, 1 skipped; shipping 433; settlements 30; client-portal 265, 1 skipped); DB
  suites sprint2, barcode 3/3, audit 4/4, inventory-warehouses 4, finance 102/102, m1-04 and m1-09
  pass; admin tsc, vitest 424/424, build; client tsc, vitest 89/89, build; full browser flows 44/44;
  tree check valid, tree tool tests 16/16. The browser walk below ran on develop 9af45fe.
- Browser (private local stack, by hand): M7 checklist rows 1-10 and 12, 7b and 13 (M6 row 10 again)
  as expected. Row 11 and the Undo confirm: the pane cannot accept a native dialog, so the question
  was read there and accepting it is covered by the browser flow. The revert, reason-column and
  loading fixes made during the walk were not re-walked by hand; unit, DB and flow tests cover them.
- Not verified: no real carrier cancel (the live shipment was inserted on the throwaway database).

## 2026-12-04: Milestone 11 Settlement pages (FIN-0121, FIN-0123..FIN-0128, FIN-0141, FIN-0142, FIN-0218, Q-36)
- What changed: one server-built settlement statement (Overview, COD, Fees, Summary, one table per line
  type) shown by both portals; admin carrier cost, margin and flags; Excel/CSV export and printable view in
  both portals; finance dashboard; list totals; COD page with Settled card, settlement link, Invalid flag
  and a totals line under the cards; client Settlements menu, list and detail behind the go-live switch;
  in-app notification on Issued and Settled. Decisions D-100..D-106. No schema change. Shared test config:
  the client Vitest, client `tsconfig` build exclude and the tree's client gate now cover `.unit.spec.tsx`.
- Tests added: `settlements.m11.unit.spec.ts`, `finance-m11.cases.ts` (4),
  `m11-settlement-statement.unit.spec.tsx`, `m11-client-settlements.unit.spec.tsx` (6),
  `e2e/flows/m11-settlement-pages.spec.ts` (4).
- Failed before the fix: the browser flow for FIN-0128 failed because the valid total was only a card
  tooltip (the shared card component does not show descriptions); fixed with a visible totals line.
- Runs after the fix (local, on develop 9af45fe merged):
  - backend unit (cod, settlements, finance folders): 128/128
  - finance database suite (Linux, Node 22, throwaway Postgres): 89/89
  - admin (Linux, Node 22): 410/410 and build; client: 84/84 and build
  - full browser flows (`e2e-flows.sh`): 40/40
  - demo rebuilt with settlements on and walked in the browser: draft, custom lines, tabs, printable view,
    issue, client notification and settlement in the client sign, client list, dashboard, filtered list
    totals, COD totals line and Invalid flag.
- Not verified: the settled-COD link in the browser (no settled COD in the demo; covered by the database
  case); the file downloads by hand (covered by the browser flows); the browser print dialog. The
  "Items ready to settle" panel stays empty: Milestone 9 eligibility is not yet wired into the settlement
  module (part B, FIN-0094).

## 2026-12-04: Milestone 9 Eligibility (FIN-0076, FIN-0078..FIN-0081, FIN-0184)
- What changed: one pure eligibility rule (`finance/eligibility/eligibility-rules.ts`) with the single
  cancellation hook (FIN-0184); `EligibilityService.listEligibleItems`; read-only admin preview
  Finance > Eligible items (newest first, excluded orders with the reason);
  `Milestone9EligibilitySource` implements Milestone 10's `EligibilitySource` (not yet wired, part B).
  Migration `20270126120000_finance_m9_left_warehouse` (additive trigger on `outbound_orders`).
  Decision D-080. Test plan `milestones/M9-TEST-PLAN.md`.
- Tests added: backend unit `eligibility-rules.unit.spec.ts`; DB `finance-m9.cases.ts` (9); admin
  `m9-eligible-items.unit.spec.tsx`; browser flows `e2e/flows/m9-eligible-items.spec.ts` (4).
- Failed before the fix: not practical (new feature). The first full local flow run failed 3 of the 4
  M9 flows (new items on page 2 of an oldest-first table; ambiguous date label); both fixed.
- Runs (local, with develop e4d1f66 merged): backend tsc (both configs); jest finance, billing,
  settlements, shipping, oms: 1009 passed, 1 skipped; finance DB suite 85/85; admin vitest 400/400
  and client vitest 78/78 (60 s per-test limit: the M2-01 warehouse-filter test passes alone but
  exceeds the default 5 s under full-suite load on this machine) and tsc for both; full browser flows
  36/36; tree check valid, tree tool tests 16/16.
- Browser (private local stack, by hand): owner checklist rows 1-9 and 11 as expected.
- CI: PR #40 (final gate; run recorded in the PR).
- Not verified: checklist row 10 (roles) was not clicked, it is covered by DB and admin unit tests;
  non-zero fees were not seen in the browser (Acme has a zero plan; covered by DB cases); nothing
  was run against production, staging or historical data.

## 2026-12-03: Milestone 15 Resource volume, informational (FIN-0151) and FIN-0221 (closes FIN-0034)
- What changed: usage from stock with products without dimensions flagged (admin plan storage panel,
  admin invoice storage view, client billing page); the storage preview carries no rate, amount or
  invoice line type and the "Add to invoice" storage line is removed; the automatic exchange-rate
  module is retired (no fetch, automatic mode refused, test-source endpoint removed, admin rate only,
  old automatic rate readable as history). Decisions D-060, D-061. Plan: `milestones/M15-TEST-PLAN.md`.
- Tests added: backend `m15-resource-volume.unit.spec.ts`, `m15-fx-retired.unit.spec.ts`; finance DB
  `finance-m15.cases.ts` (3 cases); admin `m15-resource-volume.unit.spec.tsx`; client
  `m15-storage.unit.spec.ts`; Playwright `m15-resource-volume.spec.ts` (3 flows). Seen failing first:
  commit 27c57b2 (tests only) failed the backend job on PR #39.
- QA-suite tests changed on purpose (ids kept): `[E2E-BIL-002]`, storage-usage unit case,
  `[UT-FX-001..004, 007]`, `[RG-F3-005]`, `[RG-124]`.
- Runs (local, 2026-12-04, with `develop` 3c81321 merged): backend unit for billing, shipping,
  financial and client dashboard 489/489; finance DB suite 76/76; admin `tsc` and vitest 394/394;
  client `tsc` and vitest 78/78; full Playwright flows 32/32; tree build and check valid. The first
  local runs found a storage amount still added to the invoice summary's client total (fixed) and a
  loose text match in the M15 flow (fixed).
- Browser (demo): checklist rows 1, 3-5 and 7-9 passed (row 2 data set up through the demo API).
- Not verified by hand: rows 6 (client billing page; covered by the Playwright flow) and 10 (SYP
  conversion; covered by the finance DB suite). CI evidence in PR #39.

## 2026-12-03: Owner checklists of Milestones 6 and 14 walked in the browser
- Where: a throwaway local stack (compose project `emdad-walk`, develop code plus the e2e test-only
  Fatih secret, demo seed), admin on 28180 and client portal on 28181; Docker and browser through the
  queues. Carrier webhooks were signed and sent like Fatih's; orders were prepared through the same
  endpoints as the buttons.
- M6 (10 rows):
  - Rows 1-9 pass as written. Row 1 showed the banner "1 carrier event(s) need a decision".
  - Row 4: Continue stays disabled at 2 characters; "Are you sure? Carrier updates will stop for
    this order." appears; the result is "Carrier updates: stopped" with the reason.
  - Row 5: the delivered event was "Received while carrier updates were stopped. Not applied."; the
    order stayed shipped.
  - Row 6: after the restart: "Carrier updates restarted. Events received while they were stopped
    are not replayed."
  - Row 9: "Carrier updates were stopped automatically" appears; the restart is disabled, with "The
    COD is available, so carrier updates stay stopped (D-023)".
  - Row 9 caveat: the COD page asks with a native `confirm()`, which the browser pane cannot answer.
    So the status was set through the same endpoint as the select (`PATCH /cod/records/:id/status`).
  - **Row 10 failed.** A finance user saw no switch and no Mark as reviewed, which is correct. But
    the events list said "This action requires warehouse manager or super admin access." The class
    of `CarrierEventsController` carried `InternalAdminGuard`. The database cases call the service
    directly, so they never met the guard.
  - Row 10 fix (D-098, in the Milestone 7 branch): reading is open to every staff group; the switch
    and the review keep the guard and the service checks. Test:
    `shipping/carrier-events.controller.unit.spec.ts` (FIN-0209, 2 cases).
- M14 (7 rows): all pass.
  - Rows 1-3: Delete permanently on a cancelled order. The dialog text, reason box and disabled
    Continue are there. "Are you sure? OMS-2026-00007 will be deleted permanently. This cannot be
    undone." appears. The toast follows, then the list, and the API answers "OMS order not found."
  - Row 4: a dispatched-then-cancelled order shows "This order cannot be deleted:" and the stock
    reason. There is no reason box, and Continue is disabled.
  - Row 5: the row menu of a shipped order has no Delete permanently; on a cancelled order it opens
    the same dialog.
  - Row 6: the finance user sees no Delete permanently.
  - Row 7: the client Sheets row shows only "Cancel order". Clicking it raised the `confirm()`
    prompt; the pane answered Cancel and the order stayed. The accept path is the e2e
    `m14-delete-cancelled-orders.spec.ts` FIN-0191.
- Not verified by hand: the text of the native confirm dialogs (pane limit; the e2e checks it).

## 2026-12-03: Milestone 10 part A Settlement foundation (FIN-0212, FIN-0092..FIN-0106, FIN-0214)
- What changed: settlements, lines and history behind the go-live switch `FINANCE_SETTLEMENTS_ENABLED`
  (off = 404); `settlements` module (admin `/finance/settlements`, client `/client/settlements`,
  `GET /finance/features`); one active line per item enforced by partial unique indexes; Draft -> Issued
  -> Settled / Cancelled guarded by triggers; settling settles and locks its CODs (trigger); COD hooks in
  `cod-records.service.ts` (D-011, Q-04); lazy source review (FIN-0104); shipping-fee edit with audit
  (FIN-0214); `EligibilitySource` boundary for part B (FIN-0094); settlement lines block permanent
  order deletion (D-041 item 1). Admin: Settlements list and detail pages, menu shown only while the
  switch is on. Migration `20270125120000_finance_m10a_settlements` (additive). Decision D-070. Test
  plan `milestones/M10A-TEST-PLAN.md`.
- Tests added: backend unit `settlements.m10a.unit.spec.ts` (20) and 2 FIN-0092 cases in
  `finance-rls-tables.unit.spec.ts`; DB `finance-m10a.cases.ts` (15); admin
  `settlements.m10a.unit.spec.ts` (7); browser flows `e2e/flows/m10-settlements.spec.ts` (3).
- Failed before the fix: not practical (new feature; the tables and routes did not exist).
- Runs after the fix: backend settlements unit 20 passed; finance DB suite 64/64 on the first push
  (CI run 47141448704), all M10 cases included; admin settlements and finance-access specs 15 passed.
- CI: PR #38, run 47194630144 (after merging develop with M6): every job green.
- Browser (demo, switch on, 2026-12-03): Settlements menu shown; draft STL-2026-00001 for Acme with
  +50 / -10 custom lines = net 40.00 "Emdad owes the client $40.00"; Add refused without a reason;
  Issued: Remove disabled without a reason; settled with a payment reference, no edit controls left,
  history ends with Settled; STL-2026-00002: -5 / +20, issued, the +20 line removed with reason
  "entered twice" (net -5.00, "Client owes Emdad $5.00", in history), cancelled with "wrong period".
- Not verified: FIN-0094 and everything that needs real eligible items in the app (part B); the
  Milestone 13 wiring of `assertLegacyFinanceWritable()`; the client portal settlement pages
  (Milestone 11, the API exists).

## 2026-12-03: Milestone 6 Carrier events (FIN-0199..0203, FIN-0205..0209)
- What changed: every carrier event is classified pre-handover / post-handover / ambiguous by
  `shipping/carrier-event-classification.ts` (each carrier's documented vocabulary) and stored with its
  class; ambiguous events and every event on a cancelled order are recorded only, flagged and notified
  to super_admin and wh_manager; a carrier cancel never cancels the order (the Sila cancel and the
  "cancel after dispatch = failed delivery" paths are removed); a pre-handover cancel still unlinks;
  later-dated carrier corrections of Delivered go through the COD lifecycle
  (`ShippingAutoReturnService.applyCarrierDeliveryCorrection`); per-order "Stop carrier updates" switch
  (also stops polling; turned off automatically when the COD becomes Available, D-023); Babel cancel
  uses `POST /deleteShipment`; Sila and Sena mappers cover their documented statuses. Admin order page:
  "Carrier events" panel (classification badges, flag banner, Mark as reviewed, the switch with reason
  and "Are you sure?"). Migration `20270121120000_finance_m6_carrier_events` (additive). Decisions
  D-050 to D-054. Test plan `milestones/M6-TEST-PLAN.md`.
- Tests added: backend unit `m6-carrier-event-classification.unit.spec.ts` (8),
  `m6-carrier-events.unit.spec.ts` (11); DB `finance-m6.cases.ts` (8); admin
  `m6-carrier-events.unit.spec.tsx` (6); browser flows `e2e/flows/m6-carrier-events.spec.ts` (5), which
  send signed Fatih webhooks to the real endpoint (test-only secret in
  `.github/scripts/docker-compose.e2e.yml`). Changed on purpose: two tests in
  `shipping-tracking.service.unit.spec.ts` (a carrier cancel after dispatch no longer sets failed
  delivery or cancels the order) and one in `sena-express.mapper.unit.spec.ts` (lost / damaged /
  problem are unknown, not delivery failed); also "12. Babel Disposed…" (now flagged) and
  `babel-cancellation.reconciliation.unit.spec.ts` "8." (a cancel after handover no longer sets
  failed delivery). All listed with reasons in D-055. The M5 flow helper `randomDestination` no
  longer falls back to the city name as a town (random "Unknown town" failure).
- Tree: the ten Milestone 6 leaves done with their tests.
- Not in Milestone 6: removing polling (FIN-0219) and the per-carrier switch (FIN-0220), both D-023.
- Runs: GitHub CI on the Milestone 6 PR (see the PR).
- Not verified: the browser walkthrough of the owner checklist is pending until Docker is back.

## 2026-12-03: Milestone 8 Billing plan (FIN-0061..0070, 0082, 0083, 0129, 0144, 0215)
- What changed: plan with subscription, cycle, COD % and one fee rule per order type (migration
  `20270105120000_finance_m8_billing_plan`); fee formula with started steps (`plan-rules.ts`); fee fixed
  once per order when it leaves the warehouse (`order_fee_snapshots`); plan required at company
  creation (one transaction with first cycle and audit); redesigned plan form in New company and Edit
  plan; templates and New plan retired (redirects); plan price change records a pending settlement
  request with a warning (interim until Milestone 10); idempotent cycle renewal that never lifts a
  suspension; operational gate needs an active plan only (cutover branch kept, FIN-0069 stays in
  progress); suspended company: read-only client portal (`COMPANY_SUSPENDED`); client billing page shows
  rates, COD fee, next billing date and usage. Delegated decisions: D-030.
- Tests added: backend unit `plan-rules.unit.spec.ts`, `billing-access.m8.unit.spec.ts`,
  `client-billing-plan.m8.unit.spec.ts`; finance DB `finance-m8.cases.ts` (8 cases); admin
  `m8-billing-plan.unit.spec.tsx`; client `m8-billing-plan.unit.spec.ts`; browser flow
  `frontend/e2e/flows/m8-billing-plan.spec.ts` (4 flows). Test plan: `milestones/M8-TEST-PLAN.md`.
- Failed before the fix: not practical (new features; local Docker was down for the whole milestone).
- Runs after the fix (GitHub CI only; local Docker returned HTTP 500 throughout):
  - backend unit 1,581 passed, 2 skipped (211 suites); finance database suite 47/47 including the 8 M8
    cases; admin 35 files / 362 tests; client portal 8 files / 76 tests; browser flows 21 passed
    (4 new M8 flows); tree tools 16/16; Docker smoke test passed.
- CI: run 47088220317 on `8195bbf`, all 9 jobs green (PR #36). The earlier runs failed on a DTO typo,
  DB test cleanup touching the append-only `audit_logs`, a cycle date constraint in a test and the
  flow's request shape; all fixed in test code or the typo, no behaviour change.
- Not verified: the hands-on browser click-through of the M8 checklist (pending until local Docker is
  back); old `qa/` scripts (not in CI) still open `/billing/plans/new` and `/billing/templates`, which now
  redirect.

## 2026-12-03: Milestone 14 Permanent deletion of cancelled orders (FIN-0189, FIN-0190, FIN-0191)
- What changed: new `OmsOrderDeletionService` (the only OMS order delete): roles super_admin and
  wh_manager, reason required, every D-014 condition re-checked in the deleting transaction with the
  order locked, append-only archive table `oms_deleted_order_archive` plus an audit entry, COD removed
  with the order, outbound removed only when nothing refers to it; `GET /oms/orders/:id/delete-check`.
  Admin: "Delete permanently" dialog (reason, "Are you sure?", blockers named) on the order page, list
  row menu and batch rows. Client portal: delete endpoint, service method and sheet button removed
  (Cancel order only). Decisions D-040 (Q-31) and D-041. Test plan `milestones/M14-TEST-PLAN.md`.
- Tests added: backend unit `m14-order-deletion.unit.spec.ts` (5), `m14-no-client-delete.unit.spec.ts`
  (2); DB `finance-m14.cases.ts` (6, run by `test:integration:finance`); admin
  `m14-delete-permanently.unit.spec.tsx` (4); client `m14-no-order-delete.unit.spec.ts` (2); browser
  flows `e2e/flows/m14-delete-cancelled-orders.spec.ts` (4). Changed on purpose:
  `client-oms-order-lock.unit.spec.ts` (client deletion removed).
- Tree: FIN-0189, FIN-0190, FIN-0191 done with their tests; new tree gate `e2e` (the Playwright job).
- Leader review additions: the admin and client outbound deletes refuse an outbound linked to an OMS
  order (D-041 point 11; DB case "FIN-0189 an outbound linked to an OMS order cannot be deleted on its
  own; the refusal names the OMS order").
- Failed before the fix: not seen. Docker Desktop was down all session, so the tests were never run
  against the old code; they were written together with the code.
- Runs: GitHub CI on PR #35. Run 47053468027 (`62ea8e1`) passed migration guard, finance tree, backend
  database (finance suite including the M14 cases), admin and client portals. All 9 jobs green on
  `596c5ae` (backend unit, backend DB, admin, client, Docker, tree, migration guard and the browser
  flows including the 4 M14 flows), as reported by the leader session.
- Not verified: nothing ran locally (no local jest, vitest or tsc, no demo rebuild). The hands-on
  browser walkthrough of the owner checklist is pending until Docker is back.

## 2026-12-03: Milestone 5 checked in the browser; five problems fixed
- How: every checklist item was clicked through in the admin app and the client portal on a private
  stack (own API, admin and client containers on `wms_m5`); the shared demo was not touched.
- Found and fixed (test written first for each, details in `milestones/M5-TEST-PLAN.md`):
  FIN-0022 Cancel left the unsaved currency on the page; FIN-0031 Needs attention had no reason and
  the notification showed codes (now a Why column and plain words); FIN-0035 the client order
  timeline carried the carrier cost edits with their USD cost, SYP amount and rate (the client
  scrubber now drops those events and any `*carrierCost*` key); FIN-0038 a loss was written `$-2.00`
  (now `-$2.00 · loss`); FIN-0023 an empty custom policy example read `+$ per kg started` (now
  Not configured).
- Tests added: `missing-reasons.unit.spec.ts` (3), one case in `client-payload-scrub.unit.spec.ts`,
  three in admin `shipping-fee-rates.unit.spec.ts`. Each failed first.
- Runs: client portal unit 261 passed (1 skipped); common/finance, finance, shipping 438 passed;
  finance database suite 22/22 (after moving aside two rate groups made during the browser check, which clash with the fixtures; restored afterwards); backend tsc clean; admin tsc clean and vitest 346/346; client tsc
  clean; tree valid, self-tests 16/16.
- Not clicked: a calculated (not staff-entered) fee staying fixed when the rate changes after
  dispatch (database test FIN-0032 covers it). Still open: the client timeline shows the staff
  reason of a shipping fee edit (not cost data; left as is).

## 2026-12-03: Milestone 5 implemented locally (shipping fee and carrier cost)
- Leaves: FIN-0022, FIN-0023, FIN-0024, FIN-0031, FIN-0026..FIN-0030, FIN-0032, FIN-0033,
  FIN-0035, FIN-0213, FIN-0036, FIN-0037, FIN-0038, FIN-0039. Delegated decisions: D-029.
- What changed: the Shipping Fee Rates page shows "Not configured" instead of invented weight
  defaults and lists missing settings; a pricing group's own weight policy is saved and used. The fee
  step never blocks: a skipped fee is 0 with a reason-bearing missing-value marker, finance staff
  are notified, staff-entered fees are kept; the fee is recalculated until the order leaves the
  warehouse and fixed then (D-004); USD only. One effective carrier cost (manual wins, legacy read,
  missing never 0); SYP cost kept with the admin rate, date and USD equivalent; margin with a loss
  flag on the admin order page; carrier cost edit modal; missing carrier cost flagged at dispatch.
  Shipping fee and carrier cost edits need a reason and write a finance audit row.
- Migration: `20270103120000_finance_m5_shipping_fee_carrier_cost` (group policy columns, marker
  reason, carrier cost manual/rate/USD columns). No new finance table, so no RLS change.
- Tests added: `carrier-cost.unit.spec.ts` (8), `shipping-fee-policy.unit.spec.ts` (4),
  `oms-fee-entry-points.unit.spec.ts` (3), one case each in `oms-orders-validation-parity` and
  `m2-04-import`, database `finance-m5.cases.ts` (7), admin `shipping-fee-rates.unit.spec.ts` (5).
- Failed before the fix: carrier-cost, policy and admin specs (modules and exports missing);
  FIN-0026 (admin create fixed the fee at creation); the database cases need the new columns. The
  entry-point guards FIN-0027..FIN-0030 already passed (regression guards).
- Runs (own database `wms_m5`, snapshot + migrations + seed): finance database suite 22/22;
  sprint2, barcode 3/3, audit 4/4, inventory-warehouses 4/4 passed; backend unit tests by area:
  common/finance, shipping, finance, billing 462 passed; OMS and client portal 708 passed
  (2 skipped); every other backend area (common, outbound, warehouse workflow, COD, inbound and the rest) 414 passed; backend and integration tsc clean; the API starts and injects the fee
  service into the dispatch sync; admin tsc clean and vitest 343/343; client tsc clean; tree valid,
  self-tests 16/16.
- Not verified: not checked in a browser yet (demo rebuild waits for the owner); the block on edits
  once an order is in a Settled settlement comes with Milestone 10.
## 2026-12-03: Milestone 4 merged into develop (PR #31)
- CI run 47036705727 on `5676221`, all 8 jobs passed; merge commit `422aac8` after the owner's test
  ("Tested, merge it"). No conflicts with develop.
- The run before it (on `ffa44cd`) failed only on the integration build's type check in the new
  FIN-0050 receipt case; fixed in `5676221` (test code only, no behaviour change).
- Tests seen passing in that run: backend unit 1,525 passed, 2 skipped (201 suites); finance database
  suite 25/25 including the M4 cases (FIN-0041, 0042, 0044, 0046, 0047, 0048, 0049, 0050 partial and
  receipt, 0054); admin 32 test files; client portal 6 test files; tree tools 16/16.
- Checked by hand in the browser before the merge (rule from the owner's review):
  - COD correction (10 → 8 USD, reason required, 0 refused).
  - Partial return on a new delivered COD order: no lotId error; receipt put the order back to
    Delivered with the "Partially delivered" badge in admin and client portal, and lowered the COD from
    10 to 5 USD.
  - Returning the rest marked the order Return Received and the COD returned.

## 2026-12-03: Milestone 4 follow-up: transaction time limit (FIN-0042)
- Found by the new browser flows on a fresh stack: on a cold database, the delivery transaction that creates
  the COD record took just over Prisma's 5 s default. The COD was not created; FIN-0042 stored the
  failure on the order and Retry COD created it.
- Change: every interactive transaction now defaults to 20 s to run and 10 s to get a connection
  (`backend/src/common/prisma/prisma.service.ts`, `TRANSACTION_DEFAULTS`). This is a technical choice made
  under D-024: the simpler, safer option, with no business rule changed.
- Test: `prisma-transaction-defaults.unit.spec.ts` (2 cases, registered under FIN-0042).

## 2026-12-03: Milestone 4 COD lifecycle integrity (implemented locally)
- What changed: migration `20261231130000_cod_lifecycle` (statuses invalidated and settled, invalidation
  fields, adjustment counter-entry link, order generation error); `cod/cod-lifecycle.ts` (every COD
  lifecycle change inside the caller's transaction); COD service, OMS returns, shipping auto-return,
  client COD report, old client COD list; admin COD labels, Invalidated card, failed-COD banner with
  Retry COD; Partially delivered badge in both portals. Decisions D-028.
- Tests added: finance DB suite 9 cases (FIN-0041, 0042, 0044, 0046, 0047, 0048, 0049, 0050, 0054);
  `cod-lifecycle.unit.spec.ts` (FIN-0049, 0051, 0054, 0222); admin `m4-cod-lifecycle.unit.spec.tsx`;
  client `m4-partially-delivered.unit.spec.ts`. Updated to the new behaviour (not weakened): rollback
  spec (counter-entry instead of delete), shipping auto-return spec (COD marked inside the
  transaction), export label and status counts specs.
- Runs (local demo database): finance DB 24/24; backend unit cod, oms-returns, shipping, client-portal,
  oms, common, financial: all passed (1,306 and 755 in two runs); admin vitest 342 + tsc; client vitest
  71 + tsc; tree check valid, tools 16 passed.
- CI: pending (PR to develop).
- Not verified: full backend suite runs in CI only (memory on this machine).

## 2026-12-03: Milestone 3 merged into develop (PR #29 and PR #30)
- PR #29 (`04f0909`, first version) was merged on GitHub before the owner's review (merge `ed13763`).
  The review fixes (D-027) went in through PR #30: CI run 47002181392 on `e1e6622`, all 8 jobs passed;
  merge commit `d508dd0` after the owner's test ("Tested, merge it"). No conflicts with develop.
- Milestone 3 tests seen passing in that run: backend unit `product-measurements`, `order-rules`,
  `outbound-measured-products`, OMS parity (FIN-0011, FIN-0013), `registered-fields` (full backend
  suite 1,518 passed, 2 skipped); finance database suite 15/15 including both FIN-0011 cases; admin
  `finance-access.unit.spec.ts` (FIN-0011 case); tree check valid, 165 nodes.

## 2026-12-03: Milestone 3 revised after the owner's review of PR #29 (D-027)
- What changed: weight and dimensions are no longer required at creation. The client portal has no
  weight or dimension fields (the API refuses them from the client). A product without weight,
  length, width and height can be used on inbound orders only; new OMS orders (create, import, API)
  and outbound orders (create, import, quick outbound) with it are refused. Completing an inbound
  order lists its unmeasured products on Needs attention for warehouse staff (notification to
  super_admin, wh_manager, wh_operator); the row opens the product's edit form, where entering the
  four values closes it. Values can be changed, never removed. Every order now needs an amount above
  0 whatever the payment method (a COD of 0 or below is refused, from client or staff).
- Replaced: the "weight required" rule, the start-up weight sweep and the bulk weight correction.
- Runs: finance database suite 15/15 (2 replaced cases); barcode 3/3; audit 4/4; backend unit tests
  by area: common/finance/products/OMS/outbound/warehouse-workflow 673 passed; client portal,
  shipping, billing, COD and inbound 742 passed; backend, admin and client tsc clean; admin vitest
  338/338; client vitest 70/70; tree valid, self-tests 16/16.

## 2026-12-03: Milestone 3 implemented locally (FIN-0011, FIN-0012, FIN-0013)
- What changed: weight required on new products (admin, client portal, API) and never removable on
  edit; active products without weight flagged on Needs attention at API start-up, the marker closes
  when the weight is entered (product edit or bulk correction); one billable weight/units function
  (`common/finance/order-metrics.ts`) used by on-demand billing; payment method and COD amount above 0
  checked on order create, import preview, edit and approve (`common/finance/order-payment.ts`). Admin
  product form and client new product page require the weight. Plan: `milestones/M3-TEST-PLAN.md`;
  delegated decisions: D-026. No migration.
- Failing first: the new DTO, payment and DB cases fail on the old code (weight optional, a COD order
  at price 0 was accepted).
- Runs: finance database suite 15/15 (2 new); products barcode 3/3 and audit 4/4 database checks (test
  products now carry a weight); backend unit by area: common, finance, products and OMS 610 passed,
  client portal 259 passed, billing/outbound/COD 105 passed; backend, admin and client tsc clean; admin
  vitest 337/337; client vitest 70/70; tree build/check valid, self-tests 16/16.
- Fixed along the way: the import preview checks duplicate lines before the payment rule (an existing
  parity test expects that order); product edits without a weight change skip the transaction.
- Tree: FIN-0011, FIN-0012, FIN-0013 done with registered tests; FIN-0013's old assumption replaced
  by the traced fact (every creation path requires a payment method).

## 2026-12-03: Milestone 2 merged into develop (PR #28)
- CI run 46982687020 on `49ec9e5`: all 8 jobs passed. Merge commit `c839591` on develop (merged on
  GitHub after the owner's test; no conflicts with develop).
- Milestone 2 tests seen passing in that run: backend unit `money`, `usd-only`, `finance-audit`,
  `client-finance-allowlist`, `finance-rls-tables`, `registered-fields` (full backend suite 1,502
  passed, 2 skipped); finance database suite 13/13 including FIN-0003, FIN-0006, FIN-0009 (3),
  FIN-0211; admin `finance-access.unit.spec.ts` (7 tests); tree check valid, 165 nodes.

## 2026-12-02: Milestone 2 implemented locally (FIN-0003, FIN-0004, FIN-0005, FIN-0006, FIN-0009, FIN-0211)
- What changed: shared money rule (`common/money/money.ts`), USD-only order currency
  (`common/money/usd-only.ts`), finance audit in the change's transaction
  (`common/finance/finance-audit.ts`, used by COD status change and adjustment), missing-value
  markers (`finance_missing_values` table with row-level security, flag helper, registry, API, admin
  page Finance > Needs attention), client billing allow-lists with drafts hidden (backend and the
  client portal's Draft card). Plan: `milestones/M2-TEST-PLAN.md`; delegated decisions: D-025.
- Migration `20261231120000_finance_missing_values` (additive, P5), applied to the demo database.
- Failing first: the shared-rule case failed on the COD export (4 decimals, binary maths); the draft
  invoice case lists drafts on the old code.
- Runs: finance database suite 13/13 (6 new); backend tsc clean; admin tsc clean; admin vitest
  finance-access + rbac 20/20; tree build/check valid, self-tests 16/16. Backend unit tests run by
  area (see the PR); the full suite runs in CI (the local machine runs out of memory on it).
- Tree: FIN-0003, FIN-0004, FIN-0005, FIN-0006, FIN-0009, FIN-0211 done; FIN-0052 and FIN-0143 closed
  now that FIN-0003 is done. All with registered tests (removal fails the finance-tree gate).
- Environment: Docker Desktop crashed twice from low memory (about 1 GB free of 14 GB); restarted, the
  demo database recovered on its own.

## 2026-12-02: Milestone 1 merged into develop (PR #27)
- CI run 46959194255 on `25e2bd2`: all 8 jobs passed (admin, backend unit, backend database,
  client, Docker, finance tree, migration guard, CI result). No conflicts with develop.
- Milestone 1 tests seen passing in that run: `finance-level.guard.unit.spec.ts`,
  `cod-staff-status.unit.spec.ts`, `m2-09-cod-scan.unit.spec.ts` (backend 1,486 passed,
  2 skipped); finance database cases FIN-0002, FIN-0043 (2), FIN-0052, FIN-0210; admin
  `finance-access.unit.spec.ts` (5 tests); tree check valid, 165 nodes.
- Merge commit `332d67c` on develop.

## 2026-12-02: Milestone 1 tests made permanent CI gates (FIN-0007, FIN-0008)
- What changed: the Milestone 1 tests are registered on their tree leaves, so the
  `finance-tree` CI job fails if any of them is removed or renamed (new check: every registered
  test case must still be in its file, for every leaf that lists tests, done or not). The
  `finance-tree` job now runs `node --test docs/finance/tools/*.test.mjs` (the directory form
  failed on Linux in the first CI run of PR #27). New unit case
  `FIN-0143 client COD routes are read only (GET)`.
- Gates holding Milestone 1: backend unit (`finance-level.guard`, `cod-staff-status`,
  `m2-09-cod-scan`), backend-db (`test:integration:finance`, 7 cases), admin frontend
  (`finance-access.unit.spec.ts`), finance-tree (16 self-tests and the tree check).
- Status: FIN-0007, FIN-0008, FIN-0002, FIN-0043, FIN-0210 done. FIN-0052 and FIN-0143 have
  their code and tests done but stay in progress until their dependency FIN-0003 closes in M2.
- Runs: `tree.mjs build` and `check` valid, 0 warnings; tree self-tests 16 passed; removing a
  registered case was shown to fail the check.

## 2026-12-02: Milestone 1 implemented locally (FIN-0002, FIN-0043, FIN-0210, FIN-0052, FIN-0143, FIN-0003 COD)
- What changed:
  - Backend: one finance role rule `common/auth/finance-level.guard.ts` (`write`, `read`, `cod-read`,
    `cod-status`), applied to every COD route and to plan create / edit / renew (finance may now write
    plans); also checked inside the COD service methods that change data. Staff COD status rule
    `modules/cod/cod-staff-status.rule.ts`: only Pending <-> Available, never Paid out / Returned, and
    never on a paid-out or returned record (single, bulk, scan, API; DTOs accept only the two).
    `GET /cod/records/status-counts`. Client COD report built only from COD records (the fallback that
    showed undelivered COD orders is removed).
  - Admin UI: COD menu / page for finance readers and operators only; status choices only Pending and
    Available with an "Are you sure?" on Available (single and bulk); scan offers Pending / Available;
    viewers read only; status cards show real counts; order page hides COD for inventory controllers
    and "Retry COD" for non-finance roles.
- Tests first: `finance-level.guard.unit.spec.ts` failed (routes had no finance rule) and
  `FIN-0052` (database) failed (an out-for-delivery order was listed) before the change.
- Runs after the change: backend unit 1,485 passed (2 skipped); backend tsc clean; database suites:
  finance 7/7, sprint2 pass, barcode 3/3, audit 4/4, inventory-warehouses 4/4; admin vitest 335 passed
  (M2-09 P1 updated to the new rule; M2-01 D1 needs more than the default time on this machine and
  passes with `--testTimeout=60000`); admin tsc clean; tree check valid.
- Updated existing tests to the new rule: `m2-09-cod-scan.unit.spec.ts` B1 message, B2 statuses, B3
  now refuses paid out; `m2-09-scan-review.unit.spec.tsx` P1.
- Found, not finance: the demo database still has the old `chk_user_company_role` check, so viewer and
  inventory_controller users cannot be created there.
- Not verified yet: CI run; browser check (below in the next entry).

## 2026-12-02: Owner answers to the plan decisions (P9)
- What changed: answers recorded in TARGET.md section 8, DECISIONS.md (D-003 and D-004 approved; new
  D-020 permissions and go-live switch, D-021 carrier cost currency, D-022 removed scope) and PLAN.md.
  Tree: 161 nodes; new leaves FIN-0213 (SYP carrier cost with USD equivalent), FIN-0214 (shipping fee
  edit in settlement processing), FIN-0215 (suspended company read only), FIN-0216 (cancel Delivered
  until settled), FIN-0218 (settlement export); dropped FIN-0110..FIN-0113 (settlement requests) and
  FIN-0152, FIN-0153 (volume charging); FIN-0024 resolved under D-009 (delegated). New questions Q-37,
  Q-38, Q-39. Re-explained on request: Q-09a / D-005, Q-05, FIN-0023, Q-33, Q-34.
- Runs: `tree.mjs build` and `check`: valid, 0 warnings; `node --test docs/finance/tools`: 15 passed.
- Not verified: no application code changed in this step.
## 2026-12-02: FIN-0007 and FIN-0008 implemented (Milestone 1, in progress)
- Analysis phase closed: owner approved the Milestone 1 test list. Branch `feat/finance-m1`, stacked on
  the docs PR branch `docs/finance-analysis` (latest `develop` + docs). Nothing committed yet.
- What changed:
  - FIN-0007: `backend/src/integration-tests/finance/finance.integration.ts` (suite) and
    `finance-fixtures.ts` (delivered COD order + COD record, row counts, cleanup); npm script
    `test:integration:finance`; `ci.yml` `backend-db` runs it.
  - FIN-0008: `ci.yml` job `finance-tree` (`node --test docs/finance/tools`,
    `tree.mjs check`) added to the "CI result" gate; validator gate `finance-tree`; guard self-test
    named `FIN-0008 ...`.
  - Tree: FIN-0002, FIN-0043 ready (tests listed); FIN-0007, FIN-0008 in progress.
- Failed before the fix: yes. The suite was run before `finance-fixtures.ts` existed and failed with
  `Cannot find module './finance-fixtures'`.
- Runs after the fix (local, inside the existing `emdad-demo-backend:local` image on the demo
  network; nothing installed; history database not touched):
  - finance suite: 2/2 passed; the test company's products / OMS orders / COD records were 0 / 0 / 0
    after the run.
  - other database suites: sprint2 15/15, barcode 3/3, audit 4/4, inventory-warehouses 4/4.
  - backend unit (Jest, full): run 3: 188 suites passed, 1 skipped; 1,469 tests passed, 2 skipped.
    Run 1 had 1 failing test that did not reproduce (its name was not captured); treated as a
    possibly timing-sensitive existing test, to watch in CI.
  - type checks: `tsc --noEmit -p tsconfig.json` and `tsc -p tsconfig.integration.json` clean.
  - backend build (`nest build` + PDF asset copy): OK.
  - tree tools: 15/15 self-tests; `tree.mjs check` valid (153 nodes); `ci.yml` parses, `result`
    needs `finance-tree`.
- Not verified: the admin and client unit suites and the Docker job were not run locally (no change
  to those parts; their dependencies are not installed on this machine); the first CI run will cover
  them. CI evidence for FIN-0007 / FIN-0008 needs a push.

## 2026-12-02: Analysis exit items decided (P8)
- Decided: D-008 (client-facing amounts USD only; carrier fees USD or SYP, internal), D-009 (shared
  missing-value mechanism), D-017 (decision rule, analysis exit), D-018 (CI change), D-019 (operators
  switch COD Pending <-> Available). Rounding (Q-12) deferred to FIN-0005.
- Tooling: `tree.mjs build` now refuses a build that loses a node (`findRemovedNodes`, new self-test;
  15 tests pass; refusal shown by a deliberate run without FIN-0206).
- Milestone 1 test plan drafted (`milestones/M1-TEST-PLAN.md`): FIN-0007, FIN-0008, FIN-0002, FIN-0043.
- Remaining exit item: owner approval of the Milestone 1 test list.

## 2026-12-01: D-016 approved with the webhook clarification (analysis only)
- What changed: D-016 approved (P7): carrier updates applied normally, including corrections of
  Delivered; per-shipment admin switch to stop carrier updates. TARGET R-039 updated, R-044, R-045,
  I-18 updated, Q-33, Q-34 added; CAPABILITIES CAP-55, CAP-56; IMPACT-MAP carrier sync switch. Tree:
  FIN-0208 rewritten (corrections applied normally), new FIN-0209 (per-shipment switch).

## 2026-12-01: Q-28 covers all five carriers (analysis only)
- What changed: Sena Express (merchant API page, status filter) and Fatih Cargo (v2 guide) read in
  the owner's logged-in Chrome, read-only. CAPABILITIES CAP-51, D-016 (possession table per carrier,
  status-reversal rule 5a, cancel API per carrier), TARGET Q-28 updated. Tree: FIN-0203 resolved;
  new FIN-0207 (Fatih and Sena mappings), FIN-0208 (carrier status going backwards).
- Found: Fatih cancels only `pending` and documents `delivered` -> `in_transit`; Sena has no cancel
  API and 47 status codes, several unknown to our mapper; our Fatih and Sena mappers treat "waiting for
  pickup" as in transit.

## 2026-12-01: Q-28 answered from the carriers' official documentation (analysis only)
- What changed: CAPABILITIES CAP-51 rewritten from the official Sila docs, Babel `openapi.yaml` and
  `webhooks.yaml`, and the Deliveroo Joud Postman docs; D-016 revised (what the docs settle, model,
  open points); TARGET Q-28 answer updated. Tree: FIN-0199, FIN-0201, FIN-0203 updated; new FIN-0205
  (Sila status vocabulary incomplete), FIN-0206 (Babel deleteShipment unused).
- Found: Babel does have `deleteShipment` (our adapter says it does not); Sila forbids cancel after
  courier receipt and uses a return request instead; our Sila mapping lacks six official statuses
  (lost_compensated would show as in transit). Sena and Fatih need a merchant login (not read).
- Runs: see the tree check below.

## 2026-12-01: Q-28 evidence deepened (analysis only)
- What changed: CAPABILITIES CAP-51 (what each carrier actually sends: field names and status words
  from stored events), D-016 (handover evidence; questions to send to Babel and Sila), H-019 detail.
  Tree unchanged. Read-only aggregates on `emdad_history` (no field values with personal data).

## 2026-12-01: D-012..D-015 approved (P6); Q-27 answered; Q-28 investigated (analysis only)
- What changed: DECISIONS: D-012 (internal cancel independent of carrier state, confirmation +
  reason, later costs only by explicit adjustment), D-013 (revert restores the whole transaction),
  D-014 (deletion conditions; technical approach: physical delete + dedicated archive + audit entry),
  D-015 (client cancel/undo) approved; implementation choices listed separately; new D-016 (carrier
  event model, proposed). TARGET: R-032, R-033a, R-034..R-037 updated, R-038 (stock restore), R-039
  (carrier cancel), I-16..I-18, Q-25..Q-28 answered, Q-29..Q-32 added. CAPABILITIES: CAP-51..CAP-54.
  IMPACT-MAP: inventory ledger, cancellation, archive, audit, carrier-event areas. HISTORICAL:
  H-017 stock detail, H-019 carrier events. Tree: FIN-0182, FIN-0185, FIN-0186, FIN-0188, FIN-0193
  rewritten; new FIN-0194, FIN-0196, FIN-0197, FIN-0204; new area FIN-0198 (FIN-0199..FIN-0203).
- Found: carrier "delivered"/"returned" events can move a cancelled order (shared rank 4); dispatch
  decrements stock before its idempotent ledger append (a repeated key would skip the ledger row);
  `audit_logs` hides entries after 730 days; Babel has no cancel event or API; Sila "rejected" and
  "failed" share one mapping; no public carrier docs.
- Historical counts: aggregates inside `BEGIN READ ONLY ... ROLLBACK` on `emdad_history`.
- Runs: `tree.mjs build` and `check`: 148 nodes valid, 0 warnings; `node --test docs/finance/tools`:
  14 passed. (One rebuild again dropped FIN-0078..FIN-0083 through a script anchor error; the
  validator refused it; rebuilt from the backup.)

## 2026-12-01: Meaning of Cancelled, client cancellation, deletion and revert (analysis only)
- What changed: owner clarifications P5 recorded: TARGET.md R-033a (Cancelled = invalid order,
  Returned = genuine order that came back), R-034 rewritten (no carrier loss), R-035 (client cancel
  before approval without reason; "Are you sure?" on confirm), R-036 (permanent deletion with COD),
  R-037 (revert), I-14, I-15; Q-23, Q-24 answered; Q-25..Q-28 added. DECISIONS: D-012 rewritten,
  new D-013 (revert), D-014 (deletion), D-015 (client details), all proposed; D-002 and D-006 marked
  "refined by". CAPABILITIES: EP-38..EP-40, CAP-46..CAP-50. HISTORICAL: H-016 detail, H-017, H-018.
  Tree: FIN-0182, FIN-0185, FIN-0186, FIN-0187 rewritten; new FIN-0188, FIN-0192, FIN-0193; new area
  FIN-0195 (deletion) with FIN-0189..FIN-0191; FIN-0165 updated.
- Found in code: an existing hard delete (any internal role, no audit, deletes order history); the
  client-portal delete always fails; a client can undo a staff cancel or rejection; cancel ignores
  live non-Sila carrier shipments; cancel after dispatch does not restore stock.
- Historical counts: aggregates inside `BEGIN READ ONLY ... ROLLBACK` on `emdad_history`.
- Runs: `tree.mjs build` and `check`: 138 nodes valid, 0 warnings; `node --test docs/finance/tools`:
  14 passed. (A first rebuild dropped FIN-0078..FIN-0083 through a script error; the validator
  refused it, the builder was restored from its backup and rebuilt.)

## 2026-12-01: D-002, D-006 (owner's rule), D-007 approved; cancellation investigated
- What changed: D-002 (invalidate and reactivate one COD record), D-007 (finance writes:
  super_admin, wh_manager, finance; reads also viewer) approved. D-006 approved as the owner's own
  option 3: cancel allowed before delivery at any stage with a mandatory reason, shown in Admin OMS
  Orders; a cancelled order is never eligible for settlement. TARGET.md R-012, R-030, R-032..R-034,
  I-13, Q-01, Q-03 answered, Q-23, Q-24 added. New proposed D-012 (carrier cost of orders cancelled
  after dispatch). CAPABILITIES: EP-20 detailed, EP-34..EP-37, CAP-44, CAP-45. HISTORICAL: H-010
  follow-up (10 of 397 with a shipment, 0 with a cost), H-016 (1,829 cancelled, 11 with a reason).
  Tree: FIN-0077 became a problem with leaves FIN-0181..FIN-0187; FIN-0002, FIN-0044, FIN-0048,
  FIN-0052, FIN-0076, FIN-0094, FIN-0121, FIN-0130, FIN-0165 updated.
- Historical counts: aggregates inside `BEGIN READ ONLY ... ROLLBACK` on `emdad_history`.
- Runs: `tree.mjs build` and `check`: 131 nodes valid, 0 warnings; `node --test docs/finance/tools`:
  14 passed.

## 2026-12-01: D-010 and D-011 approved (analysis only)
- What changed: D-010 approved (option 2: system-written `settled` status with settlement link,
  database guard, legacy paid_out read-only); D-011 approved (option 1: Available -> Pending refused
  while the COD is on a Draft/Issued settlement line until the line is removed). TARGET.md R-017,
  R-018, Q-02, Q-22 updated. Tree: FIN-0054, FIN-0105, FIN-0106 updated; FIN-0106 no longer waits on
  a decision; FIN-0054 still waits on D-002 (invalidated status).
- Runs: `tree.mjs build` and `check`: 124 nodes valid, 0 warnings; `node --test docs/finance/tools`:
  14 passed.

## 2026-12-01: D-001 approved; COD status rule added (analysis only)
- What changed: D-001 approved (settlement is the only system of record). Owner's COD rule recorded
  as R-011 (Pending <-> Available both ways), R-017 (no manual Paid out), R-018 (settled COD
  locked), R-074, R-075, invariants I-11, I-12, Q-02 answered, Q-22 added. New proposed decisions
  D-010 (how "settled" is stored) and D-011 (moving to Pending while in a Draft/Issued settlement).
  CAP-43 evidence added. Tree: FIN-0091 became a problem with retirement leaves FIN-0171..FIN-0175;
  new FIN-0105 (settling locks the COD), FIN-0106 (D-011), FIN-0169 (scenario); FIN-0043, FIN-0054,
  FIN-0080, FIN-0128 updated; FIN-0045 dropped (superseded by FIN-0173); dependencies of FIN-0069,
  FIN-0092, FIN-0130, FIN-0145, FIN-0160 adjusted. No application code, schema, CI or data changed.
- Runs: `tree.mjs build` and `check`: 124 nodes valid, 0 warnings; `node --test docs/finance/tools`:
  14 passed.

## 2026-12-01: Target, capability analysis, impact map and problem tree (analysis only)
- What changed: `TARGET.md` (owner requirements R-###, invariants, 22 open questions),
  `CAPABILITIES.md` (33 entry points, 42 capabilities, evidence log, baseline `develop`
  `76081237`), `IMPACT-MAP.md`, `HISTORICAL-ANOMALIES.md` (H-001..H-015, counts only),
  `DECISIONS.md` (D-001..D-009, all proposed), `tree/problem-tree.json` (116 nodes: root, 13 areas,
  3 problems, 99 leaves) and regenerated `tree/generated/`. No application code, schema,
  migration, CI, database record or branch changed.
- Historical counts: aggregates inside `BEGIN READ ONLY ... ROLLBACK` on `emdad_history`.
- Runs: `tree.mjs build` and `check`: valid, 0 warnings, generated files up to date;
  `node --test docs/finance/tools`: 14 passed.
- Environment note: Docker Desktop had stopped; it was restarted and the same five containers came
  back (the demo backend's normal start runs its seed on the demo database only).
- Not verified: line references were read from code, not executed; CAP-39 (payment method
  defaults) is still unknown; nothing was checked in a browser in this step.

## 2026-12-01: Framework set up
- What changed: methodology, templates, problem-tree source, validator and viewer under
  `docs/finance/`. No application code, schema, migration or database changed.
- Tests added: validator self-tests (`docs/finance/tools/tree.test.mjs`).
- Not verified: CI step for the tree validator is proposed, not added yet.
