# Rule: every issue is closed by tests that CI runs

Applies to Member 1 and Member 2, for every issue in `member-one/` and `member-two/`.

## The rule

1. **No issue is merged without tests.** Every behaviour the issue asks for, and every edge case
   in its test list, has an automated test.
2. **The tests run in CI** on every pull request into `develop` (and again into `main`). A test
   that CI does not run does not count. CI must be green ("CI result") before merging.
3. **The test fails before the fix and passes after it.** Write it first, or check it against
   `develop` once. A test that passes without the fix proves nothing.
4. **Edge cases are written down first.** Before coding, add a "Test list" to the issue (or the
   PR description): every input combination, role, language, empty value, limit and failure. The
   PR is reviewed against that list.
5. **Old behaviour that must not change is tested too.** For example: manual payout still works
   after the scan payout is removed, and pages that scan one product still close after one scan.
6. **Tests that pinned the old rule are changed, not deleted.** When an issue removes a rule (for
   example the 10-character street), the old test is turned into a test of the new rule.
7. **Name the issue in the test** so it can be found: `describe('M2-08 optional street', ...)`.
8. **Never against production, never live carriers.** Carrier calls are mocked. Data created
   on staging starts with `QA-`.

## Where each kind of test goes (and what CI runs)

| What you are testing | Test file | Run locally | CI job |
| --- | --- | --- | --- |
| Backend logic: DTO validation, services with mocked Prisma, mappers, carrier preflight, PDF HTML | `backend/src/**/<name>.unit.spec.ts` (Jest) | `cd backend && npm run test:unit` | Backend |
| Backend against a real database: queries, totals, transactions, RLS | `backend/src/integration-tests/<name>.integration.ts` plus a `test:integration:<name>` script in `backend/package.json` **and** a step in the "Backend (database)" job of `ci.yml` (each suite is listed there by name) | `npm run test:integration:<name>` (needs a database) | Backend (database) |
| Label/PDF layout (fits one page, text present) | `oms-waybill-layout.unit.spec.ts` runs `oms-waybill-layout.probe.ts` with Chrome | `npm run test:unit -- oms-waybill-layout` | Backend |
| Admin portal logic | `frontend/src/**/<name>.unit.spec.ts` (Vitest, **node environment**) | `cd frontend && npm run test:rbac` | Admin portal |
| Admin portal components (clicks, what is shown) | Not possible yet (no DOM in Vitest); see "Setup needed" | — | — |
| Client portal | Not possible yet (no test runner); see "Setup needed" | — | — |
| Whole flows in a browser | `qa/` Playwright | against staging only | not in CI |

Only files that match the pattern are run. Jest runs only `*.unit.spec.ts` under
`backend/src`, and Vitest runs only `src/**/*.unit.spec.ts`. A file named `foo.spec.ts` or
`foo.test.ts` is silently ignored.

**Keep logic out of components.** Put the decision in a small pure function next to the
component and test that function, for example:
- `buildWhatsAppLink(order)`;
- `addScanToList(list, code, result)`;
- `waybillSelectionPlan(rows)`.

The component only calls it. This works today, with no setup.

## Setup needed (one-time, Member 2 owns packages)

These go first, as their own small PR, before the issues that need them:

1. **Admin portal component tests**: add `jsdom` and `@testing-library/react` to `frontend`. Use
   the `jsdom` environment only for files named `*.dom.spec.tsx`, so the existing node tests stay
   as they are. Needed for M2-06 (scan list) and M2-03 (button state).
2. **Client portal tests**: add Vitest to `client-frontend` (same setup as `frontend`) with a
   `test` script. In `ci.yml`, run it in the "Client portal" job before the build. Needed for
   M2-02 and for Member 1's client-side work (M1-07 edit rights, M1-11 billing).
3. **Optional, later**: run a few `qa/` Playwright checks in the CI "Docker" job against the
   stack that `docker-smoke.sh` already starts (fresh database and demo data, no carriers). This
   gives real end-to-end checks without staging.

## Checklist in every PR

The pull request template (`.github/pull_request_template.md`) asks for:
- the issue;
- the test list;
- where the tests are;
- confirmation that they failed before the fix;
- confirmation that CI runs them.
