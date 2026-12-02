# Finance, Billing and COD programme

Working documents for rebuilding Finance, Billing and COD on the latest `develop`. Start with the
[methodology](METHODOLOGY.md): it defines the rules, the vocabulary and the workflow every document
below follows.

| Document | Phase | Purpose |
| --- | --- | --- |
| [METHODOLOGY.md](METHODOLOGY.md) | all | Rules, vocabulary, phases, regression gates, Definition of Done |
| [TARGET.md](TARGET.md) | 1 | What the system must do (owner's requirements and approved decisions) |
| [CAPABILITIES.md](CAPABILITIES.md) | 2 | What `develop` actually does: entry points, capabilities, evidence |
| [IMPACT-MAP.md](IMPACT-MAP.md) | 3 | Every area a change can touch (admin, client, backend, database, jobs, tests) |
| [tree/](tree/README.md) | 4-6 | The dependency-aware problem tree: source, rules, viewer, generated views |
| [DECISIONS.md](DECISIONS.md) | all | Every decision with context and approval |
| [HISTORICAL-ANOMALIES.md](HISTORICAL-ANOMALIES.md) | 7 | Historical data problems, kept out of the tree |
| [PROGRESS-LOG.md](PROGRESS-LOG.md) | 5-6 | Dated work and test-run evidence |
| [PLAN.md](PLAN.md) | 5-6 | Implementation plan: milestones M1-M16, decisions and timing, assumptions, verification |
| [milestones/](milestones/M1-TEST-PLAN.md) | 5 | Milestone test plans (M1: FIN-0007, FIN-0008, FIN-0002, FIN-0043) |

Generated views (do not edit): [problem tree](tree/generated/PROBLEM-TREE.md) ·
[traceability](tree/generated/TRACEABILITY.md) · [progress](tree/generated/PROGRESS.md) ·
viewer: open `docs/finance/tree/viewer.html` in a browser.

## Environments

| Environment | How | Use |
| --- | --- | --- |
| Demo (clean) | `docker compose ...` (root `.env`: `COMPOSE_PROJECT_NAME=emdad-demo`), database `wms_db` | Analyse and test future workflows; build the new system |
| Historical | `docker compose -p emdad-history -f docker/history/docker-compose.yml ...`, database `emdad_history` | Read-only study of real data and anomalies |

Business input kept outside the repository: `D:\Emdadsy-finance-knowledge\FINANCE-KNOWLEDGE.md`
(read-only until it is restructured for the Finance Business Model).

## Status

Implementation started (2026-12-02): the owner approved the plan, permissions P1-P6 and the go-live
switch R1, and answered most plan decisions (P9; see [PLAN.md](PLAN.md) section 5 for what is still
open). Tree: 161 nodes, 6 dropped. Decisions approved: D-001 to D-004, D-006 to D-022; proposed: D-005.
Milestone 1 is in progress (FIN-0007, FIN-0008 implemented locally).
