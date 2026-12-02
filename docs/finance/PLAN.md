# Finance, Billing and COD: implementation plan

The full plan for solving the problem tree bottom-up, from the micro-problems (leaves) to the root.
It covers every leaf in [tree/problem-tree.json](tree/problem-tree.json) (156 nodes, 135 leaves on
2026-12-02), the decisions still needed and when, the assumptions made, how every fix is verified
in code **and in the UI**, the risks, and the estimates.

> Status: **proposed, waiting for the owner's approval** (2026-12-02). Once approved, work proceeds
> milestone by milestone without further approval, except for the decisions listed in section 4 at
> the moment each milestone starts, and the process permissions in section 3.

## 1. Principles (from the methodology and the owner's rules)

- Bottom-up: a leaf starts only when its dependencies are done; a parent closes when all its children
  are done and its own integration test passes; the root closes with the end-to-end scenarios.
- Test-first: tests written first and seen failing, smallest change, every test name starts with the
  node ID, all previous regression gates kept and never weakened.
- Future data correct by design; historical data handled separately (section 9), never by special
  cases in the new rules.
- Decision rule (D-017): blocking decisions are asked before the leaf; technical details are decided by
  me and recorded; later questions wait for their leaf; approved decisions are reopened only with
  concrete evidence.
- Every fix is verified in code (tests, type checks, builds) **and** in the UI (browser), on the demo
  environment; never on the historical database or production.

## 2. Verification protocol (every leaf)

1. **Re-check the evidence** on the current `develop` (line numbers drift; for example `develop` moved
   `oms-orders.service.ts` lines after 435 by +32 since the analysis).
2. **Write the tests** listed for the leaf (backend unit `*.unit.spec.ts`, finance database suite,
   admin / client page tests). Run them: they must **fail** for the right reason; record the failure.
3. **Implement** the smallest change. Schema changes only as **new additive migrations** (new tables,
   columns, enum values); never edit or delete an existing migration (the CI migration guard enforces
   it).
4. **Run everything**: backend unit suite (full), both type checks (`tsconfig.json`,
   `tsconfig.integration.json`), all database suites (sprint2, barcode, audit, inventory-warehouses,
   finance), backend build; admin and client unit suites and builds whenever they are touched (both
   when shared code changes); tree `check` and tool self-tests.
5. **Rebuild the demo containers** with the change (`docker compose up -d --build`) and **check the
   UI in the browser** for every page the leaf touches:
   - as each relevant role (super_admin, wh_manager, finance, viewer, wh_operator,
     inventory_controller; client_admin for the client portal);
   - the main path, the refused path (correct message, nothing changed) and the empty state;
   - Arabic (right-to-left) as well as English for new or changed labels;
   - browser console free of new errors; screenshots kept for the progress log.
6. **Record**: tree node status, progress log entry (what changed, failed-before evidence, all run
   results, what was not verified), and for the owner a **test checklist** (page → steps → expected
   result) and the **remaining work** for the milestone and the whole tree.
7. **Milestone end**: one PR to `develop` (never `main`), CI green ("CI result"), the owner merges.
   A leaf becomes `done` only after its tests pass in CI.

## 3. Process permissions needed to work alone (owner's yes needed once)

| # | Permission | Why | Proposed |
| --- | --- | --- | --- |
| P1 | Commit, push and open **one PR per milestone** to `develop` without asking each time; never merge | Working alone; CI evidence is part of "done" | Yes |
| P2 | Pull the official `node:22-bookworm-slim` image and install the **admin and client portal dependencies** from their lockfiles inside a throwaway container (separate Docker volume, nothing installed on Windows) | The admin and client unit tests cannot run locally today | Yes |
| P3 | Create **test users for every role** and test data (companies, products, orders) in the **demo** database through the app or the test fixtures | The demo seed has only 3 users and no orders; UI checks per role need them | Yes |
| P4 | Rebuild and restart the **demo containers** after each change; this replaces whatever build they run (today the approve-dialog session's build) | UI verification on the real build | Yes |
| P5 | Additive database migrations (new tables, columns, enum values) inside the milestones, rehearsed on the production-structure snapshot in CI | Several leaves need schema | Yes |
| P6 | When a blocking decision is missing, continue with other unblocked leaves and ask the questions in one batch | Keeps work moving | Yes |

Never, without an explicit request: merge a PR, push to `main`, touch production, run anything against
the historical database other than read-only counts, run seeds/resets on anything but the demo, delete
volumes, change secrets.

## 4. Milestones (dependency order)

Each milestone lists its leaves in the order they will be done, the decisions it needs (asked when it
starts), and what the owner will be able to see in the UI at the end.

### M1 COD staff rules and correct COD pages (in progress)
Leaves: FIN-0007 (finance suite in CI, implemented locally), FIN-0008 (tree check in CI, implemented
locally), FIN-0002 (finance permissions, D-007, D-019), FIN-0043 (Pending <-> Available only, no
manual Paid out / Returned), **FIN-0210** (admin COD cards show real counts; owner item 4),
**FIN-0052** (client COD page shows only real COD records, that is, delivered orders; owner item 1),
FIN-0143 (client COD page read only), and the COD part of FIN-0003 (client COD response built from an
allow-list).
Decisions: none open.
UI result: admin COD page offers only Pending / Available with a confirmation; cards count correctly;
operators can still use the COD page and scan; inventory controllers cannot see it; the client COD
page lists only delivered orders' COD.

### M2 Foundations: audit, missing values, currency, isolation
Leaves: FIN-0006 (one audit pattern for every financial change), FIN-0211 (tenant isolation for new
tables), FIN-0009 (shared missing-value marker + notification + filtered list + bulk edit, D-009),
FIN-0003 (rest of the client allow-lists), FIN-0004 (USD only, D-008), FIN-0005 (rounding).
Decisions: answered (P9): Q-11 USD only with the trader, new orders in another currency refused
(D-021); Q-12 half-up, 2 decimals per line, totals = sum of lines.
UI result: an admin "Needs attention" list with filters and bulk edit (empty until later milestones
feed it).

### M3 Order data completeness
Leaves: FIN-0011 (weight required on new products, every entry point), FIN-0013 (payment method and COD
amount on every new order; starts by tracing CAP-39, still unknown), FIN-0012 (billable weight and
units).
Decisions at start: **Q-09a / D-005** fulfillment fee steps (recommended: a started step is charged in
full; weight and unit increments both add; weight = sum of product weight x quantity; units = sum of
quantities).
UI result: product and order forms (admin, client, imports, API) refuse missing weight / payment
method with clear messages; existing products without weight appear in the "Needs attention" list.

### M4 COD lifecycle integrity
Leaves: FIN-0054 (status model: invalidated, settled, legacy paid out; D-002, D-010), FIN-0044
(delivery revert invalidates, never deletes), FIN-0041 (COD on every delivered path), FIN-0042
(generation failures visible, retry), FIN-0046 (return cancels COD reliably), FIN-0047 (regression:
return pending keeps COD), FIN-0048 (return revert), FIN-0051 (one source of truth for COD state),
FIN-0049 (current amount correction with mandatory reason), FIN-0050 (partial return).
Decisions at start: **Q-05** partial delivery / return (recommended: keep today's return-line
reduction, no new partial-delivery flow); **Q-04** can wait until M10 (settlements do not exist yet).
UI result: COD detail shows full status history including invalidation; failed generation is listed
with a retry button.

### M5 Shipping fee and carrier cost
Leaves: FIN-0022 (no invented defaults on Shipping Fee Rates), FIN-0023 (custom group policy),
FIN-0024 (approval with incomplete settings), FIN-0031 (fee skip reasons recorded and notified),
FIN-0026..FIN-0030 (fee on every OMS entry point), FIN-0032 (when the fee is fixed), FIN-0033
(non-USD), FIN-0035 (one effective carrier cost), **FIN-0213** (SYP carrier cost kept with its USD
equivalent and rate, D-021), FIN-0036 (idempotent cost updates), FIN-0037
(missing carrier cost flagged), FIN-0038 (margin, admin only), FIN-0039 (manual edits with reason).
Decisions at start: **FIN-0023** may a pricing group override the global weight policy (re-explained
2026-12-02); **Q-38** exchange-rate source, which day's rate, source unavailable. Answered: D-004 price
fixed when the order leaves the warehouse; FIN-0024 follows D-009 (fee 0 marked, notified, listed).
UI result: Shipping Fee Rates shows "not configured" honestly; the calculator works; orders without a
computable fee are flagged, never blocked silently; an SYP carrier cost shows its SYP amount, rate and
USD equivalent to admins only.

### M6 Carrier events (D-016)
Leaves: FIN-0199 (classify pre-handover / post-handover / ambiguous), FIN-0205 (Sila vocabulary),
FIN-0207 (Fatih and Sena mappings), FIN-0202 (regression: pre-handover rejection unlinks), FIN-0201
(carrier cancel never cancels the order), FIN-0200 (events on a cancelled order recorded only),
FIN-0208 (carrier corrections of Delivered applied through the lifecycle), FIN-0209 (per-shipment
switch to stop carrier updates), FIN-0206 (Babel `deleteShipment`), FIN-0203 (carrier
documentation, closed when every documented status is covered by the carrier unit tests).
Decisions at start: **Q-33** carrier corrects Delivered when its COD is Available (recommended: COD
follows D-002; once settlements exist, a COD on a Draft / Issued line is flagged and blocks issuing /
settling, a Settled one raises a correction task); **Q-34** the switch also stops polling
(recommended yes), roles super_admin and wh_manager, can be re-enabled, missed events shown to staff,
not replayed.
UI result: order details show carrier events with their classification, the "stop carrier updates"
control, and staff flags.

### M7 Cancellation and revert
Leaves: FIN-0181 (mandatory reason, confirmation dialog), FIN-0182 (system reason for outbound sync),
FIN-0183 (reason shown in OMS Orders), FIN-0187 (regression: client cancel before approval), FIN-0192
(client "Are you sure?" on confirm; client undoes only its own cancels), FIN-0197 (internal cancel
never waits for the carrier), FIN-0194 (dispatch ledger key unique per dispatch), FIN-0196
(cancellation record), FIN-0193 (stock restored to original locations by ledger movements), FIN-0204
(cancel invalidates COD, revert restores it), FIN-0185 (revert restores the whole transaction),
FIN-0186 (no automatic charge or loss), FIN-0188 (live shipment on a cancelled order listed),
FIN-0184 (single exclusion rule; finished in M9), **FIN-0216** (cancel a Delivered order until it is
settled, "Are you sure?", COD invalidated).
Decisions: answered (P9): Q-29 yes until settled; Q-30 at cancel time without a live shipment,
otherwise after the goods are confirmed back; Q-32 refuse and let staff choose a location. FIN-0197 is
a delegated technical decision (cancel never waits; optional separate carrier cancel).
UI result: cancel dialog with confirmation and reason everywhere; reason column in OMS Orders; revert
shows exactly what will be restored or why it cannot.

### M8 Billing plan
Leaves: FIN-0063 (fulfillment fee formula), FIN-0062 (plan structure), FIN-0064 (price preserved per
order), FIN-0061 (plan required at company creation), FIN-0066 (redesigned plan form), FIN-0065
(templates retired), FIN-0068 (plan change mid-cycle creates a settlement at once), **FIN-0215**
(suspended company: client portal read only, no new orders), FIN-0070 (COD % fee), FIN-0082 (subscription cycles
accumulate, never twice), FIN-0083 (subscription while inactive / suspended), FIN-0069 (operational
gate), FIN-0129 (admin plans page), FIN-0144 (client billing page).
Decisions at start: **Q-09a / D-005** fee steps (re-explained 2026-12-02), **Q-37** old or new price for
an order that left under the old plan but is not eligible yet, **Q-39** subscription accrual while
suspended. Answered (P9): Q-07 templates retired; Q-06 immediate settlement on a plan change with a
warning; Q-10 % of the collected COD; Q-18 suspended = read only, no new orders.
UI result: company creation requires a plan; new plan form per order type; client billing page shows
rates, cycle and usage without carrier cost.

### M9 Eligibility
Leaves: FIN-0076 ("left the warehouse" moment), FIN-0078 (inbound), FIN-0079 (outbound, never double
with OMS), FIN-0080 (delivered OMS only with Available COD), FIN-0081 (returned OMS fees only after
receipt), FIN-0184 (cancelled excluded, completed).
Decisions: answered (P9): Q-09 outbound `shipped` timestamp; Q-21 charged once as OMS.
UI result: none on its own (read by the settlement builder); an admin "eligible items" preview per
client to check it.

### M10 Settlement engine (behind the go-live switch)
Leaves: FIN-0212 (go-live switch), FIN-0092 (settlement and line model with rule snapshot), FIN-0093
(database uniqueness), FIN-0094 (draft builder), FIN-0095 (add / remove lines), FIN-0096 (custom and
correction lines), FIN-0097 (net and sign convention), FIN-0098 (Draft -> Issued -> Settled,
immutable), FIN-0105 (settling settles the COD and locks it), FIN-0106 (Available -> Pending refused
while on a line), FIN-0104 (source changes after inclusion), FIN-0099..FIN-0103, **FIN-0214** (admin edits an order's
shipping fee on a Draft or Issued settlement, with reason).
Decisions: answered (P9): R1 switch; D-003 correction line in the next settlement; Q-13 Issued edits
audited and visible to the client; Q-15 cancel Issued allowed, frees lines; Q-16 Settled never undone;
Q-19 no carried-forward amounts; Q-04 refused on Issued / Settled lines, correction line instead.
UI result: behind the switch on the demo: create a draft, add / remove lines, issue, settle with a
payment reference; numbers match the target's worked examples.

### M11 Settlement pages (admin and client)
Leaves: FIN-0123, FIN-0124, FIN-0125, FIN-0126, FIN-0127 (admin list, create, statement views,
per-type tables, carrier cost and margin), **FIN-0218** (settlement export, both portals), FIN-0121
(finance dashboard), FIN-0128 (admin COD page
completed: settled link, invalid COD flagged), FIN-0141, FIN-0142 (client settlements and statement
views).
Decisions: answered (P9): Q-35 export added (Excel and a printable view assumed, confirmed at the
start); Q-36 in-app notification on Issued and Settled.
UI result: the full settlement statement in both portals, reconciling to the same net, in each
portal's sign convention.

### M12 Client settlement request: removed
Dropped by the owner (P9, Q-17, D-022): traders ask the admin outside the system. FIN-0110..FIN-0113 are
`dropped`; the old payout requests are still retired in M13 (FIN-0174).

### M13 Retirement and go-live
Leaves: FIN-0171 (cycle invoices stop), FIN-0172 (on-demand invoices stop), FIN-0173 (ledger balances
stop), FIN-0174 (payout requests stop), FIN-0175 (history read-only), FIN-0069 (gate finished),
FIN-0130 (admin pages retired), FIN-0145 (client pages retired).
Decisions at start: go-live date; the historical first-settlement approach (section 9) must be ready
before the switch is turned on in production.
UI result: old invoice, ledger and payout pages gone or read-only; settlements are the only money
view.

### M14 Permanent deletion of cancelled orders
Leaves: FIN-0191 (roles; client delete removed), FIN-0189 (safety conditions), FIN-0190 (archive
record, COD removed with the order).
Decisions at start: **Q-31** may an order whose stock was taken and exactly restored be deleted
(recommended: yes, the outbound and its ledger stay; the safety condition is otherwise unchanged).
UI result: "Delete permanently" on eligible cancelled orders with reason; refusal names the blocking
condition.

### M15 Resource volume (informational only)
Leaves: FIN-0151 (consumption from stock, shown only). FIN-0152 and FIN-0153 dropped: no volume charging
(P9, Q-20, D-022); the plan form no longer offers volume fees (FIN-0066).
UI result: usage views show consumption with missing dimensions flagged; no volume charge anywhere.

### M16 End-to-end scenarios and root
Leaves: FIN-0161..FIN-0169 (return after delivery, reverted return, reverted delivery, late / repeated
webhook, cancel and revert, late order after a settled subscription, positive and negative worked
examples, COD settled through its settlement); then every parent's integration test and the root.
UI result: each scenario walked through in both portals on the demo, with screenshots.

## 5. Decisions (answered 2026-12-02, P9) and still open

Answered (recorded in TARGET.md section 8 and DECISIONS.md D-003, D-004, D-020, D-021, D-022): P1..P6,
R1, Q-04, Q-06, Q-07, Q-08, Q-09, Q-10, Q-11, Q-12, Q-13, Q-14, Q-15, Q-16, Q-17 (requests removed),
Q-18 (access part), Q-19, Q-20 (no volume charge), Q-21, Q-29, Q-30, Q-31, Q-32, Q-35, Q-36, go-live
approach (date later).

Still open, asked when the milestone starts:

| Asked at | ID | Question | My recommendation |
| --- | --- | --- | --- |
| M3 | Q-09a / D-005 | Fee step rules (re-explained 2026-12-02) | A started step is charged in full; both increments add |
| M4 | Q-05 | Partial delivery (re-explained 2026-12-02) | Keep partial return; no new partial-delivery flow |
| M5 | FIN-0023 | Group override of the weight policy (re-explained 2026-12-02) | Remove the "custom" option |
| M5 | Q-38 | Exchange-rate source, which day, source unavailable | Rate of the day the carrier cost is recorded; admin enters the rate when no source answers, flagged |
| M6 | Q-33 | Carrier corrects Delivered with Available COD (re-explained 2026-12-02) | COD invalidated (D-002), Pending again when re-delivered; staff flagged; Settled never changed |
| M6 | Q-34 | Per-shipment switch details (re-explained 2026-12-02) | Stops polling too; super_admin, wh_manager; re-enable without replay |
| M8 | Q-37 | Order that left under the old plan, not eligible yet at a plan change | Old price (fixed when it left, D-004) |
| M8 | Q-39 | Subscription while suspended | Keeps accruing; the admin can waive it with a correction line |
| M13 | Go-live | Date, and the historical first-settlement approach | Owner's choice |

## 6. Assumptions (stated so they can be corrected)

- A1 Base branch is `develop`; milestone branches are stacked on the docs PR (#26) until it is merged,
  then rebased; the approve-dialog work (`feat/approve-warehouse-stock`) is merged separately by the
  owner and may need a rebase of M7 (both touch OMS / outbound approval and cancellation code).
- A2 No historical data is changed by this plan; legacy values (`paid_out`, `OmsOrder.codStatus`,
  invoices, ledger rows) stay readable; no backfill migrations here (section 9).
- A3 Every new label is bilingual (English and Arabic) following the existing pattern; the client
  portal keeps its current design system.
- A4 Amounts are shown with 2 decimals in USD; weights in kg; dates and settlement periods in
  `Asia/Damascus` (+03:00), the time zone the carriers and the app already use.
- A5 One settlement per client across all warehouses.
- A6 Payment methods are COD, PREPAID and CREDIT; non-COD orders never have COD or a COD fee.
- A7 Notifications use the existing in-app system only (no email / SMS / WhatsApp).
- A8 New settlement actions follow D-007 / D-019 roles; operators get nothing beyond COD status.
- A9 Data volumes stay small (about 10,000 orders a year), so no special performance work beyond
  indexes.
- A10 Carriers in scope: Babel and Sila (have history) and Fatih, Sena, Joud (code paths exist); all
  follow D-016.
- A11 Realtime (websocket) updates are added to new finance pages only where the existing pages use
  them (COD, orders); settlement pages refresh on action.
- A12 Settlement and request numbers use the existing database sequence pattern (for example
  `STL-2026-00001`); technical.

## 7. Risks and blind spots, and how each is handled

| Risk | Handling |
| --- | --- |
| Evidence line numbers drift as `develop` moves | Step 1 of the protocol re-checks every reference |
| One existing backend unit test failed once and did not reproduce | Watch it in CI; if it fails again, isolate it as a separate fix |
| Demo has no orders or role users | P3: create them; fixtures for database tests |
| Admin / client tests cannot run locally | P2 |
| New tables leaking across clients | FIN-0211, tested per table |
| Settlement built over many milestones while old systems still run | FIN-0212 switch (R1); go-live with retirement |
| Merge conflicts with the approve-dialog branch | Merge order agreed with the owner; rebase M7 |
| Carriers change their APIs or statuses | Unknown statuses are ambiguous (case 3) by default; carrier unit tests use documented values |
| Tree tooling edits losing nodes | Build refuses lost nodes (guard in `tree.mjs`) |
| Scope creep from new findings | New problems become new tree nodes and follow the decision rule; they do not reopen approved decisions |
| Docker Desktop stops between sessions | Restart and re-check containers at the start of each session |

## 8. Estimates (honest ranges, one working session = a few focused hours)

| Milestone | Leaves | Sessions |
| --- | --- | --- |
| M1 | 8 | 2-3 |
| M2 | 6 | 2-3 |
| M3 | 3 | 1-2 |
| M4 | 10 | 3-4 |
| M5 | 15 | 3-4 |
| M6 | 9 | 2-3 |
| M7 | 14 | 4-5 |
| M8 | 13 | 3-4 |
| M9 | 6 | 1-2 |
| M10 | 15 | 5-7 |
| M11 | 9 | 3-4 |
| M12 | 0 (dropped) | 0 |
| M13 | 8 | 2 |
| M14 | 3 | 1 |
| M15 | 1 | 0.5 |
| M16 | 9 + parents + root | 2-3 |
| **Total** | **134 active leaves** | **about 35-48 sessions** |

What changes the estimate most: how fast decisions are answered at each milestone start, review and
merge speed of the milestone PRs, and surprises in M7 (stock) and M10 (settlement engine).

## 9. After the tree: historical remediation (Phase 7, separate plan)

Not part of the tree, planned and approved separately before go-live: the first settlement for
existing clients (Available COD taken automatically; paid-out COD never again; returned / inbound /
outbound orders from before the cutover added by hand with a warning; "Already settled" marking),
clients without a plan (zero plan with a 30-day cycle + notification, D-022), missing weights / fees / carrier costs fed into the
"Needs attention" lists, the 30 cancelled orders with live shipments, and the old invoices (owner's
open items N1, N2 in the knowledge file).
