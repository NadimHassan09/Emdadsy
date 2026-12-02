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
