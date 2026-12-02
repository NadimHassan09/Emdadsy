# Problem tree: source of truth, rules and viewer

`problem-tree.json` is the **only** place the tree is written. Everything in `generated/` is
produced from it by `node docs/finance/tools/tree.mjs build` and must never be edited by hand.
`check` fails when the generated files are out of date, so the JSON and the views cannot drift apart.

```
docs/finance/tree/
  problem-tree.json        the tree (edit this)
  viewer.html              open in a browser: collapsible tree, search, filters, dependencies
  generated/
    PROBLEM-TREE.md        outline + Mermaid overview + every node's details
    TRACEABILITY.md        node -> tests -> CI gate, test file -> nodes, gate -> nodes
    PROGRESS.md            counts per status; what needs a decision, what can start
    tree-data.js           data for viewer.html
```

## Commands (Node 22+, no install)

| Command | What it does |
| --- | --- |
| `node docs/finance/tools/tree.mjs build` | Validate, then regenerate `generated/`; refuses if a node present in the last build is missing (`--allow-removal` only for a reviewed removal) |
| `node docs/finance/tools/tree.mjs check` | Validate, and fail if `generated/` is stale (for CI) |
| `node docs/finance/tools/tree.mjs validate` | Validate only |
| `node --test docs/finance/tools` | Self-tests of the validator and generators |
| `node docs/finance/tools/tree.mjs build --example --out <dir outside the repo>` | Build the invented example tree to try the viewer (`viewer.html?data=<dir>/tree-data.js`) |

## Node shape

```json
{
  "id": "FIN-0042",
  "kind": "leaf",
  "title": "Short name of the micro-problem",
  "status": "proposed",
  "parent": "FIN-0007",
  "dependsOn": ["FIN-0031"],
  "classification": "broken",
  "why": "Why it matters (what goes wrong for future data).",
  "expected": "Expected behaviour, or the open question it waits on.",
  "affects": ["ADMIN.oms-order-create", "SVC.shipping-fee"],
  "facts": [
    { "type": "defect", "evidence": "observed", "ref": "demo: create OMS order, admin page", "text": "..." }
  ],
  "decisions": ["D-004"],
  "historicalRefs": [],
  "verify": "How we will know it is solved.",
  "tests": [
    {
      "file": "backend/src/integration-tests/finance.integration.ts",
      "kind": "integration",
      "gate": "backend-db",
      "script": "test:integration:finance",
      "cases": ["FIN-0042 fee is stored when an order is created from the admin page"]
    }
  ],
  "notes": ""
}
```

| Field | Values / meaning |
| --- | --- |
| `id` | `ROOT` or `FIN-####`. Stable forever: never renumber, never reuse. Moving a node changes `parent`, not `id`. |
| `kind` | `root` > `area` (major problem) > `problem` (can nest) > `leaf` (micro-problem, no children) |
| `status` | `proposed` · `analysing` · `needs-decision` · `ready` · `in-progress` · `done` · `dropped` |
| `parent` | One parent in the hierarchy |
| `dependsOn` | Any number of other nodes that must be done first (dependency-aware, not binary). Never an ancestor or descendant. |
| `classification` | Capability state: `working` · `partial` · `broken` · `configuration` · `missing` · `unknown` (see the methodology) |
| `facts[].type` | `requirement` · `capability` · `defect` · `assumption` · `question` |
| `facts[].evidence` | `owner` · `code` · `test` · `observed` · `uncertain` |
| `affects` | Area IDs from [IMPACT-MAP.md](../IMPACT-MAP.md) |
| `decisions` | IDs from [DECISIONS.md](../DECISIONS.md) |
| `historicalRefs` | IDs from [HISTORICAL-ANOMALIES.md](../HISTORICAL-ANOMALIES.md) (only when the anomaly exposes a future defect) |
| `tests[].gate` | CI job that runs it: `backend` (Jest unit) · `backend-db` (database suite; needs `script`) · `frontend` · `client-frontend` · `docker` · `finance-tree` (tree tool self-tests) |

## What the validator enforces

Structure
- exactly one root; every other node's parent exists; kinds nest correctly; leaves have no children;
- dependencies exist, are not the node itself, an ancestor or a descendant, and contain no cycle.

Honesty of statements
- a `requirement` must have evidence `owner` (an assumption can never be recorded as a requirement);
- a `capability` or `defect` with evidence `code`, `test` or `observed` must give a `ref`;
- referenced decisions and historical anomalies must exist in their registers.

Status
- `needs-decision` needs an open `question` or a `proposed` decision;
- a leaf `ready` / `in-progress` / `done` needs `expected` and `verify`, and no open question;
- `dropped` needs `notes`.

Definition of Done (`done`)
- every dependency is done; every referenced decision is `approved`; no `assumption` left;
- a leaf lists at least one test; a parent has all children done or dropped and, when it has two or
  more active children (and always for the root), its own integration tests;
- every test file exists, is a file its CI gate actually runs, and **mentions the node ID in its test
  names**; the gate's job exists in `ci.yml`; a database suite's npm script exists in
  `backend/package.json` and is run by `ci.yml`.

What it cannot check (proved by the test runs in [PROGRESS-LOG.md](../PROGRESS-LOG.md)): that the
tests pass, that the regression tests of dependencies still pass, and that nothing previously
resolved broke.

## Editing rules

1. Change the JSON, run `build`, commit the JSON and `generated/` together.
2. Never delete a node that had tests: set it to `dropped` with `notes` (keeps history and
   traceability).
3. Never remove, skip or weaken a test listed on a done node to make other work pass. If an approved
   requirement changed, add a new decision, update the node, and get approval first.
4. Historical cleanup tasks do not belong in this tree (see the methodology, Phase 7).
