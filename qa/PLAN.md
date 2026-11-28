# QA plan — from "all tests written" to "stable enough to hand over"

Owner goal (15 Nov 2026): **no bug that stops an admin / warehouse user / client from working, and the data/money shown is correct.** Not "100 % green". Failures are expected — their job is to show where the problems are.

## A. Writing (what "done" means)
1. Every plan ID (≈ 811 IDs in `docs/testing/01–13`) + every page case (`PAxxx.n`, 363) + the 594-endpoint battery has a Playwright test or a data-driven loop. Proof: `python3 qa/generators/gen_trace.py` → `qa/TRACE.md` shows **0 MISSING**.
2. A test is written even if we suspect it will fail. If the feature does not exist yet (rounding modes A-18, profit view A-31) the test still exists and is tagged `@nonblocking` + `BLOCKED(feature)`.
3. Tags: `@blocking` (release gate) / `@nonblocking`, `@P0…P3`, area tag in the ID.

## B. Run order (cheap → expensive; stop early when a gate fails)
| Wave | What | Where | Time | Stop rule |
|---|---|---|---|---|
| 0 | Sanity (`SAN-*`) | VPS, API | 1 min | any blocking fail → stop, fix env first |
| 1 | API: endpoint battery, security, money invariants, integration flows, perf-API | VPS (`QA_API_URL=127.0.0.1:3001/api`) | ~10 min | none; collect everything |
| 2 | UI batteries × 4 devices (+RTL, dark) | a machine with Chrome (Cursor/PC), `QA_IGNORE_TLS=1` | sharded, ~30–60 min | none |
| 3 | Slow: a11y (axe), visual baselines, Lighthouse/perf-UI | same | 30 min | baselines created on first run (never "fail" the first time) |
| 4 | UAT scenarios (`13`) | owner / client | 1–2 h | last gate before handover |

Cursor runs 1–3 and commits `qa/reports/results.json|md`; Claude reads the report.

## C. Triage — every failure gets exactly one label
| Label | Meaning | Action | Who |
|---|---|---|---|
| **T** test bug | wrong selector / field name / timing / data | fix the test (one pass, cheap) | Claude |
| **E** env/data | missing creds, no data, flaky infra, 429 | fix env/seed; rerun | Cursor |
| **D** real defect | system behaves wrongly | severity below, goes to fix queue | dev |
| **F** missing feature | owner requirement not built (A-18, A-31…) | backlog item, owner decides priority | owner |
| **A** assumption disputed | oracle was inferred (`I`) | owner answers in `17`; test updated | owner |

Rules to avoid wasted effort:
* **Cluster before fixing.** Group failures by root cause (same endpoint / same component / same error text). One fix usually clears dozens. Report = clusters, not raw rows.
* If **> 30 %** of one battery fails with the same message → almost certainly **T/E**, fix the test first.
* A failure in the first run is *never* trusted as a defect until it is reproduced by hand or by a second run (`retries: 1` already in config).

## D. Severity (by what the user feels)
* **S1** money/data wrong, data loss, security hole, user cannot do a daily job (login, create/approve/ship an order, invoice).
* **S2** feature broken but workaround exists; visible error toast on a normal path; wrong status/number shown.
* **S3** misleading text, wrong label, layout glitch, untranslated string.
* **S4** cosmetic.

## E. Fix order (fastest route to "users feel nothing")
1. S1 (all) — stop-the-line.
2. Any failure on a **daily P0 flow** (login, OMS create→confirm→approve→ship, inbound→putaway, outbound pick/pack, invoice, COD, returns), whatever its label.
3. S2 on pages that real users open daily (dashboard, orders, inventory, finance, client orders).
4. S3 visible to clients/admins (wrong numbers/labels > layout).
5. S4 and non-blocking noise → defer, list in release notes.
Cursor fixes by **module in parallel agents** (no two agents on the same files); after each batch rerun only the affected tests (`--last-failed` / `--grep @area`), then the full blocking suite once at the end.

## F. Release gate ("stable to hand over")
1. **0 open S1.**
2. **0 open S2 on P0 flows**; other S2 have a written workaround accepted by the owner.
3. `@blocking` suite green **twice in a row** (second run proves no flakiness) — failures waived only with an owner-signed waiver line in the report.
4. Money checks (`SYS-BIL/FIN/CUR/ORD`) all green or waived by the owner.
5. UAT (`13`) scenarios signed off by the owner.
6. Freeze: only S1/S2 fixes after this point; rerun blocking suite after each.

## G. Expected loop (≈ 3–4 iterations)
`run → cluster → fix (parallel) → rerun failed → … → full blocking ×2 → UAT → handover`.
Iteration 1 is the biggest (many T/E labels); iteration 2–3 are mostly real D; iteration 4 is confirmation.

## H. What can go wrong and what we do
| Situation | Decision |
|---|---|
| Hundreds fail in UI battery on one device only | layout defect for that device (real) or viewport helper bug (T) → check one screenshot first |
| Many tests BLOCKED | creds/data missing (E) — never counted as pass |
| New defect found while fixing | add a regression test (RG-*) in the same PR |
| Owner disagrees with an oracle | change the oracle in `17`, update test, rerun just that group |
| Time pressure | ship with non-blocking failures listed; never ship with S1 / P0-flow S2 |
