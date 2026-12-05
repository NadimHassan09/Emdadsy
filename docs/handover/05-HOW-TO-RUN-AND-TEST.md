# 5. How to run and test

## Local demo stack (for clicking through and the owner's testing)
- Docker Compose project **`emdad-demo`**. The root `.env` has `COMPOSE_PROJECT_NAME=emdad-demo`. Database `wms_db`.
- URLs:
  - admin: http://localhost:8080
  - client: http://localhost:8081
  - API: http://localhost:3000/api
- Logins (demo data only):
  - admin `superadmin@emdad.example` / `demo123`;
  - client `client@acme.example` / `demo123`.
- Rebuild after your changes: `docker compose up -d --build backend frontend client-frontend` (only the services you changed).
  - Never `down -v` on this project.
  - It holds extra "Scenario Client" test data from Milestone 16. That's fine.
- Browser checks: use the built-in browser pane or Chrome, and walk your checklist through the real buttons.
- **Settlements switch:** keep it on, the default (`FINANCE_SETTLEMENTS_ENABLED` unset or `true`).

## Test suites (all must be green locally before you push)

| Suite | Command (from the folder) | CI job |
|---|---|---|
| Backend type check | `cd backend && npx tsc --noEmit` | backend |
| Backend unit (Jest) | `cd backend && NODE_OPTIONS=--max-old-space-size=3072 npx jest --maxWorkers=1 <folders you touched>` (CI runs the full suite) | backend |
| Backend DB suites | `npm run test:integration:finance`, plus `:sprint2`, `:barcode`, `:audit`, `:inventory-warehouses`, `:m1-04`, `:m1-08`, `:m1-09`, `:m1-10`, and any you add | backend-db |
| Admin portal | `cd frontend && npx vitest run && npx tsc -b && npm run build` | frontend |
| Client portal | `cd client-frontend && npx vitest run && npm run build` | client-frontend |
| Browser flows (Playwright, full) | from the repo root: `bash .github/scripts/e2e-flows.sh` | e2e |
| Finance tree | `node docs/finance/tools/tree.mjs check && node --test docs/finance/tools/` (only if you touch the tree) | finance-tree |
| Migrations | the CI "Migration guard" checks new migrations | migrations |

## Notes per suite

**DB suites (`backend-db`):**
- They need a **throwaway** Postgres with production's structure. Follow the CI steps in `.github/workflows/ci.yml` (`backend-db` job):
  1. `psql -f prisma/snapshot/production-schema.sql` then `production-migrations.sql`;
  2. `npx prisma migrate deploy`;
  3. `npm run db:seed`;
  4. run the suites.
- Do this in a separate container (for example `postgres:16-alpine` on another port). **Never against emdad-demo's database, and never against production.**
- This also rehearses your migration on the production structure.
- Add a script `test:integration:<issue>` in `backend/package.json` for a new suite, **and** add it as a new step in the `backend-db` job of `ci.yml`. That's adding a gate, which is allowed.

**Browser flows:**
- `e2e-flows.sh` builds the four images, starts a throwaway stack (project `emdad-e2e`, ports 23000 / 28080 / 28081), seeds demo data, runs every spec in `frontend/e2e/flows/`, then deletes its data. It refuses to run against emdad-demo.
- It takes a while; run it once at the end, wrapped in the queue if present.
- New flow specs go in `frontend/e2e/flows/<issue>-*.spec.ts`:
  - set up data with `helpers/setup.ts`;
  - log in with `helpers/ui.ts`;
  - follow existing specs such as `m1-01b-movement.spec.ts` or `m16-scenarios.spec.ts`.

**Known flakes, not yours:**
- `oms-waybill-layout` unit test fails locally without Puppeteer Chrome; it passes in CI.
- The `m1-10` DB suite can fail locally right after midnight in UTC+2.
- One admin vitest (`m2-01` D1) can hit its 5 s timeout under heavy load.

## PR flow
1. `git fetch && git checkout -b feat/m1-0X-<short-name> origin/develop`.
2. Tests first, then code, then docs:
   - a decision in `docs/finance/DECISIONS.md` if you decided anything;
   - optionally a short test plan in the PR body.
3. All suites above green locally, plus the browser walkthrough on the rebuilt demo.
4. Push, then open the PR into **develop**.
   - The body lists: what changed, the decisions, tests added, tests deliberately updated, local results and the owner checklist.
   - End it with the Claude Code footer.
5. Watch CI until every job is green. If `develop` moves, merge `origin/develop` into your branch and re-run.
6. Tell the owner: PR link, CI result, the checklist (page → steps → expected), and what's left.
