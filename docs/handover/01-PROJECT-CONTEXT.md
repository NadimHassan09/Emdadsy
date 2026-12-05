# 1. Project context

## The product
**EMDAD**: a 3PL (third-party logistics) system in Syria.
- **WMS**: warehouse, stock, picking, packing, dispatch, returns, cycle count.
- **OMS**: client e-commerce orders, carrier shipments, COD (cash on delivery), billing and settlements.
- Two web portals:
  - **Admin** (`frontend/`): EMDAD staff.
  - **Client** (`client-frontend/`): merchants who store goods with EMDAD.
- Both are bilingual: Arabic (RTL) and English. Every new label needs both languages.

## Stack and repo (GitHub `NadimHassan09/Emdadsy`)
| Part | Tech | Folder |
|---|---|---|
| API | NestJS 11, Prisma 5.22, Postgres 16 | `backend/` (modules in `backend/src/modules/`, schema `backend/prisma/schema.prisma`) |
| Admin portal | React + Vite + TanStack Query, Vitest | `frontend/` (Playwright flows in `frontend/e2e/flows/`) |
| Client portal | React + Vite, Vitest | `client-frontend/` |
| Shared design system | | `shared/` |
| CI | GitHub Actions | `.github/workflows/ci.yml`, `.github/scripts/` |

Carriers integrated: **Babel** (main), Sila, Fatih, Sena, Joud. Code is in `backend/src/modules/shipping/providers/`.

## Branches
- `main`: production. **Never** target it.
- `develop`: integration branch. Protected: the "CI result" check is required and the branch must be up to date. **All PRs go to `develop`.**

## People
- **Owner**: the person who gives you instructions. They decide; you propose the safer option.
- **GUEST72**: the owner's friend, working in parallel on other issues (see the split below). Don't edit
  his files while his PRs are open. Merge `develop` into your branch often.

## What has been done (state on 2026-12-05)

### Finance rebuild: complete
The old money system (cycle invoices, on-demand invoices, ledger balances, payout requests) was replaced
by **Settlements**, built in 16 milestones (M1-M16; M12 dropped). See `docs/finance/PLAN.md` and
`docs/finance/PROGRESS-LOG.md`. All of it is merged into `develop`.

**What the system is now:**
- **Settlements:** one settlement per client and period, with one net amount: EMDAD owes the client, or the client owes EMDAD. Admin and client views agree.
- **Old money pages:** hidden in both portals; their writes are refused (M13).
- **Kill switch:** `FINANCE_SETTLEMENTS_ENABLED` is on by default. It exists only as an emergency switch.
- **Open items:** only two finance tree items stayed open after M16, FIN-0219 and FIN-0220 (carrier polling and the per-carrier switch). GUEST72 built them in M1-01b (PR #58, merged).

### Client issues (`docs/issues/`)
The client sent a list of change requests, split into "member one" and "member two" files. Since the
finance rebuild, the owner approved a **safer form** of each remaining member-one issue so it can't break
finance. That form is in `docs/issues/REMAINING-WORK-AGREED.md`, and it wins over the older issue files.

| Issue | Who | State |
|---|---|---|
| M1-01a: Shipped and Failed delivery fold into Out for delivery (D-127) | GUEST72 | Merged (PR #57) |
| M1-01b: movement labels, staff movement entries, per-carrier switch, store-only polling (D-127) | GUEST72 | Merged (PR #58) |
| M1-02: no delivery revert while the COD is Available (D-126) | GUEST72 | Merged (PR #54) |
| M1-04, M1-08, M1-09, M1-10 | GUEST72 | Merged earlier |
| M1-07: order editing, safe parts; COD recalculation (D-131) | GUEST72 | In progress |
| M2-02 PR 2b: client pages restyle | GUEST72 | After M1-07 |
| M1-11: net credit/debit | — | Covered by Settlements; nothing to build |
| **M1-03: notify staff on contact failures (D-128)** | **you** | To do |
| **M1-05: one-click return and partial receipt (D-129)** | **you** | To do |
| **M1-06: fixed read-only roles and hidden money fields (D-132)** | **you** | To do, **last** |

### The shipment-movement model (important background for M1-03)
- **Main status after dispatch:** `Ready to ship` → **`Out for delivery`** → `Delivered`, or `Return pending receipt` → `Returned`.
- **Shipped and Failed delivery** are no longer main statuses. The enum values stay in the DB, unused.
- **A failed attempt is a movement entry.** The order stays Out for delivery.
- **Out for delivery sub-filters:** the card and filter have two: "All" and "With a failed attempt".
- **A movement entry never changes the main status.** The status changes only in two ways:
  - by staff, through the audited buttons;
  - by a carrier webhook, while webhooks are on for that carrier and that order.
- **Polling** only stores events. It never applies them.
- **The client never sees the carrier name.** Staff comments are internal.
- Code: `backend/src/modules/shipping/` (`movement-labels.ts`, `carrier-event-classification.ts`, `carrier-events.service.ts`, `shipping-tracking.service.ts`).
