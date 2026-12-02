# Methodology: how the Finance, Billing and COD work is done

This is the working method for the whole project. Every analysis, decision, implementation task
and test follows it. Changes to this method need the project owner's approval.

## The two fundamental rules

1. **Future data must be correct by design.** The goal is not pages that look right. A newly
   created client, product, order, COD record, billing operation and settlement must complete its
   whole lifecycle with correct, explainable and traceable financial results, through every entry
   point (admin portal, client portal, Excel and CSV imports, external API, outbound workflows,
   scheduled jobs, integrations).
2. **Define the target before analysing the existing implementation.** First what the system must
   do; only then what it currently does.

## Two databases, two purposes

| Environment | Purpose | Never |
| --- | --- | --- |
| Demo (`emdad-demo`, database `wms_db`) | Understand and test normal future workflows; build and validate the new system | Use it to describe historical problems |
| Historical (`emdad-history`, database `emdad_history`) | Understand real data patterns and historical anomalies; later, design audited corrections | Define future business rules from it; write to it without an approved, audited correction; run the demo seed or tests against it |

Tests that create, change or delete records target an isolated test database only (the demo or a
dedicated test database, as CI does). Never the historical database, never production.

## Vocabulary (use these words exactly)

### What kind of statement is it?

Every claim recorded in the analysis is one of these. An assumption is never silently promoted to
a requirement or decision.

| Type | Meaning | Who makes it true |
| --- | --- | --- |
| `requirement` | Confirmed business requirement | The project owner |
| `decision` | Approved choice between options (logged in [DECISIONS.md](DECISIONS.md)) | The project owner |
| `capability` | Confirmed fact about what the application can do | Evidence |
| `defect` | Observed wrong behaviour of an existing capability | Evidence |
| `assumption` | Something believed but not yet confirmed | Nobody yet: must be confirmed or dropped |
| `question` | Open question that blocks a decision or a design | The project owner answers it |
| `anomaly` | Historical data problem (lives in [HISTORICAL-ANOMALIES.md](HISTORICAL-ANOMALIES.md), not in the tree) | Evidence from the historical database |

### How strong is the evidence?

| Evidence | Meaning |
| --- | --- |
| `owner` | Stated or approved by the project owner |
| `code` | Confirmed by reading the code (file and line given) |
| `test` | Confirmed by an automated test (test given) |
| `observed` | Seen in the running application (environment and steps given) |
| `uncertain` | Not confirmed yet |

### What state is a capability in?

Never confuse these. Empty values in old records do not prove that a feature never existed.

| Classification | Meaning |
| --- | --- |
| `working` | Exists and behaves as the target requires |
| `partial` | Exists but covers only part of the target (some entry points, some cases) |
| `broken` | Exists but produces wrong results or fails |
| `configuration` | Exists and works, but is not configured (settings, data the admin must enter) |
| `missing` | Does not exist at all |
| `unknown` | Not analysed yet |

A *historical data-quality problem* is not a capability state: it is an anomaly in old records and
goes to the historical register.

## The phases

### Phase 1: Define the target ([TARGET.md](TARGET.md))
Describe the business outcome independently of the current code: actors, workflows, inputs,
outputs, state transitions, financial consequences. The owner provides the business requirements;
we document and clarify them without adding unapproved business decisions. The current schema or
architecture does not define the target.

### Phase 2: Analyse the existing capabilities ([CAPABILITIES.md](CAPABILITIES.md))
Inspect the latest `develop`: frontend pages and components (admin and client), backend modules,
controllers, services, Prisma models and relations, migrations, APIs, integrations, scheduled
jobs, event handlers, permissions, existing tests. Find every workflow that creates, changes or
affects financial data, through every entry point. Classify each capability (table above) and give
its evidence. Use the demo database for running workflows; use the historical database only to
understand real patterns.

### Phase 3: Map the impact surface ([IMPACT-MAP.md](IMPACT-MAP.md))
List everything a change could touch: admin portal (all clients) and client portal (one client,
own data only) pages and components, backend modules and services, database entities and
relations, APIs, order workflows, inventory interactions, integrations, permissions,
notifications, reports, calculations, existing tests. Record shared components and dependencies
between modules. No changes in this phase.

### Phase 4: Build the dependency-aware problem tree ([tree/](tree/README.md))
- The root is the overall target. Areas (major problems) break into problems, then into
  **leaves**: micro-problems that are independently understandable, have a clear expected outcome
  or a single open question, and can be implemented and tested on their own.
- Dependency-aware, not binary: a node has one parent in the hierarchy and any number of
  dependencies. A shared problem exists once; others depend on it.
- Cover the combinations of future workflows: every entry point, state changes, COD changes,
  returns (full and partial), corrections, sequences (for example a settlement created before or
  after a related record changes), permissions.
- Each leaf records: the problem, why it matters, expected behaviour or open question,
  dependencies, affected areas, and how it will be verified.
- The tree is about future-data correctness only. Historical anomalies go to
  [HISTORICAL-ANOMALIES.md](HISTORICAL-ANOMALIES.md), unless an investigation proves they expose a
  real future defect (then the defect, not the cleanup, becomes a leaf).

### Phase 5: Work bottom-up
1. Take the smallest independent leaves first (all dependencies done).
2. For each leaf: is the correct behaviour clear, or does it need a decision? If it needs one,
   present **only that decision**: the options, their consequences, a recommendation when the
   evidence supports one. Small, focused decisions; never a pile of unrelated questions.
3. Define the tests before the code. Show they fail against the current behaviour where practical.
4. Implement, verify, add the tests permanently to CI.
5. When the children of a node are done, integrate and verify the parent with its own integration
   tests. A done leaf does not prove its parent is correct.
6. A newly found issue is classified (missing dependency, overlooked edge case, wrong assumption,
   regression) and added to the right place in the tree; the plan is updated.

### Phase 6: Edge cases and coverage
Look for situations where the intended system could fail: combinations of inputs, states,
operations, permissions and entry points, and the order in which they happen. Prioritise by risk,
but do not skip important combinations because they are rare. Prefer automated unit and
integration tests for logic and database behaviour, plus browser checks for whole workflows.
Report coverage and remaining uncertainty honestly; never claim every edge case is covered without
evidence.

### Phase 7: Historical remediation (separate, later)
Only after the new system is validated on clean future data. Historical anomalies are documented
with their likely root cause. Where a safe fallback exists, it is used **and the fact that the value
was missing is kept**; administrators and authorized employees can find, review and correct the
records (indicators, filtered lists, bulk editing, notifications, audit records). Where a value
cannot be safely inferred, a person reviews it. Never invent financial facts; distinguish a real
zero from a value that was never recorded. Historical handling never becomes a permanent set of
exceptions inside the new business logic.

## Permanent regression gates (cumulative protection)

Every resolved leaf leaves behind permanent automated tests. The suite only grows: after Leaf A
(5 tests) and Leaf B (4 tests), Leaf C must keep all 9 passing plus its own.

1. Before implementing a leaf, define its expected behaviour and its test cases.
2. Where practical, show the tests fail against the current wrong behaviour.
3. After implementation, the leaf's tests pass **and** the existing regression tests of its
   dependencies and affected areas still pass.
4. The tests stay in the repository and run in CI (unit specs by file name; database suites as a
   named step in the "Backend (database integration tests)" job; see
   [`docs/issues/TESTING-RULE.md`](../issues/TESTING-RULE.md)).
5. Never remove, skip, weaken or rewrite an existing regression test to make later work pass. If an
   approved requirement changes, explain why, document it, and get approval before changing the
   protection.
6. Integration of children into a parent runs the combined tests of all those leaves plus the
   parent's own integration tests. The root target must pass the whole accumulated suite.
7. Tests use isolated test databases only.
8. A pull request that breaks a previously resolved leaf is not safe, even if its own tests pass.
   Existing CI checks are preserved, never replaced or weakened.

### Traceability
Each leaf in [tree/problem-tree.json](tree/problem-tree.json) records its tests: file, cases, kind,
CI gate, and (for database suites) the npm script. Test names contain the leaf ID (for example
`describe('FIN-0123 ...')`) so a leaf's protection can always be found. The generated
[TRACEABILITY.md](tree/generated/TRACEABILITY.md) shows, for each leaf, its expected behaviour, tests,
gate and the parents and dependents it protects, plus the reverse index (test file -> leaves).

### Definition of Done (leaf, parent and root)
A node is done only when:
1. its expected behaviour is implemented;
2. its own tests pass;
3. the relevant existing regression tests still pass;
4. its tests are in the automated suite and in CI;
5. it does not break previously resolved dependent behaviour;
6. its documentation and traceability are updated.

The tree validator enforces what a machine can check (tests listed, files exist, files mention the
leaf ID, CI gate exists, dependencies done, decisions approved, no open questions). Points 2, 3 and
5 are proved by the test run recorded in [PROGRESS-LOG.md](PROGRESS-LOG.md).

## Decision rule (owner-approved, D-017)

Keeps implementation moving without weakening correctness.

| Kind of question | Who decides | When |
| --- | --- | --- |
| **Blocking**: changes an amount, what a client sees, permissions, deletion or another irreversible action, or contradicts an approved decision | The owner | Before the leaf it affects starts; batched once per leaf or milestone, each with a recommendation |
| **Technical**: changes none of the above (data model, code structure, query, library, test technique) | The analyst, recorded in DECISIONS.md as "delegated technical decision" with the reasoning | During the leaf; the owner may override it |
| **Deferred**: only affects a later leaf | The owner, when that leaf is next | Parked on the leaf as a `question`; not asked earlier |
| **Reopening an approved decision** | The owner | Only with concrete evidence (code, data or carrier documentation) of a contradiction or a serious risk, presented as a new decision that supersedes the old one |

## Analysis exit and implementation start

The analysis phase ends, and implementation of the first leaf starts, when all of these hold
(milestone plan in [milestones/M1-TEST-PLAN.md](milestones/M1-TEST-PLAN.md)):

1. D-008 (currency) and D-009 (missing-value pattern) decided (done, 2026-12-02; rounding deferred
   to FIN-0005 under the decision rule).
2. This decision rule recorded (done).
3. The tree build refuses to lose a node (done: `build` compares with the previous generated data).
4. Milestone 1 leaves (FIN-0007, FIN-0002, FIN-0043) are `ready` with a test list approved by the
   owner.
5. The owner approved the CI change for the finance database suite and the tree check (done, D-018).
6. The owner decided whether `docs/finance/` is committed (PR to `develop`) before code changes
   (done: docs-only PR).

After that point, new questions follow the decision rule; they do not reopen the analysis phase.

## Working loop (every prompt that changes the analysis)

1. Update the Markdown documents (target, capabilities, impact, decisions, anomalies) as needed.
2. Edit `tree/problem-tree.json` (the only place the tree is written).
3. Run `node docs/finance/tools/tree.mjs build` (validates, then regenerates the outline,
   traceability, progress and viewer data).
4. Commit the source and the generated files together. `node docs/finance/tools/tree.mjs check`
   fails if they are out of date.
