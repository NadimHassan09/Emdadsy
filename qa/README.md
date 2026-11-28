# EMDAD QA suite (phase 2) — staging only

Hybrid design (owner decision, 15 Nov 2026): hand-written critical tests + data-driven batteries generated from the phase-1 inventories.

```
qa/
  playwright.config.ts   projects: api · admin-{desktop,laptop,tablet,mobile} · client-{…}
  lib/                   env (no secrets, staging guard), api helpers, tags (note/blocked), global UI login
  reporters/why-reporter.ts   → qa/reports/results.md|json  (status + WHY + oracle + assumptions + release gate)
  generators/gen_data.py      docs/testing inventories → qa/data/endpoints.json, pages.json
  tests/sanity            SAN-*     hand-written go/no-go
  tests/generated         EP-*      594-endpoint battery (loops over data/endpoints.json)
  tests/security          SEC-*     tenant isolation (IDOR), client_staff RBAC
  tests/money             UT-PAY-*, SYS-*   payer mapping, invoice/COD/currency invariants
  tests/e2e               AUTH-UI-*, PG-*   login + standard battery on every static route × 4 devices
```

## Gate convention
Title tags: `@blocking` = release gate (any failure closes the gate), `@nonblocking` = recorded only; `@P0…@P3`.
Reporter prints **Release gate: OPEN/CLOSED**. `BLOCKED(reason)` is never a pass (missing credentials / missing feature).

## Run
Credentials come from env vars only (never committed): `QA_SUPERADMIN_EMAIL/PASSWORD`, `QA_OPERATOR_*`, `QA_ACCOUNTANT_*`, `QA_MANAGER_*`, `QA_CLIENTADMIN_*`, `QA_CLIENTSTAFF_*`, `QA_CLIENTB_*`. Other vars: see `lib/env.ts`.

```bash
python3 qa/generators/gen_data.py                       # regenerate batteries after inventories change
npm run qa:api                                           # API + unit (on the VPS: QA_API_URL defaults to 127.0.0.1:3001/api)
npm run qa:ui                                            # UI projects (needs QA_IGNORE_TLS=1 for the self-signed staging cert)
npm run qa:blocking                                      # only release-gate tests
```
Safety: `assertStagingOnly()` refuses any non-staging host. The endpoint battery never sends a valid token on mutating routes and denies carrier/backup/webhook/password routes.
