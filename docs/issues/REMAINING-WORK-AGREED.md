# Remaining client issues: what the owner approved, and how to build them safely

Written 2026-12-04 for the person who builds the remaining issues after Finance Milestone 16 (M16).
It covers every issue in `docs/issues/` that is still open:

| Issue | Short name | Verdict |
|---|---|---|
| [M1-01](member-one/01-status-mapping-and-manual-entry.md) | Status labels, carrier mapping, manual entries | Build, in the approved form (section 3) |
| [M1-02](member-one/02-status-workflow-guard.md) | No illogical backward moves, lock after payment | Mostly done; one small rule left (section 4) |
| [M1-03](member-one/03-auto-failed-delivery.md) | Automatic Failed Delivery | Build the safer form only: notify staff (section 5) |
| [M1-05](member-one/05-one-click-return-and-partial-receipt.md) | One-click return, partial receipt | Build, with conditions (section 6) |
| [M1-06](member-one/06-roles-and-permissions.md) | Roles and permissions | Fixed roles only; do it last (section 7) |
| [M1-07](member-one/07-order-edit-permissions-and-carrier-change.md) | Order editing, carrier change | Only the safe parts (section 8) |
| [M1-11](member-one/11-billing-net-credit-debit.md) | Net credit and debit on Billing | Already covered by Settlements (section 9) |
| [M2-02](member-two/02-client-portal-ui.md) PR 2b | Client pages restyle | Remaining part, unblocked by the above (section 10) |

Where this document and an issue file disagree, **this document wins**: it records what the owner
approved after the finance rebuild. The issue files were written before it.

---

## 1. Why this document exists: do not break the finance system

The finance system (`docs/finance/`) was rebuilt in milestones M1-M16. Money now flows through
**Settlements**. These issues touch the same orders, shipments, COD records and returns, so a
careless change can silently break money or stock. Read these before writing code:

- `docs/finance/DECISIONS.md`: every rule below cites a D-number from it.
- `docs/finance/TARGET.md`, `docs/finance/PLAN.md`, `docs/finance/METHODOLOGY.md`.
- The problem tree `docs/finance/tree/problem-tree.json` (FIN-xxxx ids).

**What finance depends on (never change these meanings):**

| Signal | Where | Used for |
|---|---|---|
| The **outbound** order "left the warehouse" (outbound status `shipped`, `out_for_delivery`, `delivered`, `returned`; `shipped_at`) | `backend/src/modules/finance/eligibility/eligibility-rules.ts` (`OUTBOUND_LEFT_STATUSES`) | Fees are fixed at this moment (D-004) |
| OMS **delivered** / **returned** | same file (`OMS_DELIVERED_STATUSES`, candidates) | Which orders enter a settlement |
| **COD record status** (Pending, Available, Paid out, Settled) | `backend/src/modules/cod/` (`cod-lifecycle.ts`) | Paid out and Settled are locked (D-010) |

Finance does **not** use the OMS `failed_delivery` status. That is why section 3 is safe.

**Rules that must keep holding:**
- D-004: fees are fixed when the order leaves the warehouse. Mistakes are corrected inside the settlement, never by editing the order afterwards.
- D-010, D-094, D-095: a Paid out or Settled COD is locked; cancel and revert are refused.
- D-011: Available to Pending is blocked while the COD is on a settlement line.
- D-016, D-050 to D-053: the carrier event model. Events are classified, unclear events are flagged for staff (never acted on automatically), a per-order switch stops carrier updates, and a carrier correction of Delivered must carry a later time.
- D-023: carriers update orders through **webhooks only**, with a switch per carrier and per order.
- D-041: an order on a settlement line can't be cancelled or deleted.
- D-124 (added by M13): the old money pages (cycle invoices, on-demand invoices, ledger balances, payout requests) are **hidden** in both portals. Do not bring them back, and do not build anything on top of them. Settlements are the only money screens.
- D-125 (added by M13): `FINANCE_SETTLEMENTS_ENABLED` is on by default; it is only an emergency switch.
- FIN-0035: one carrier cost per order.

---

## 2. Working rules (owner rules; all in force)

- Branch from the latest `origin/develop`; pull requests target **`develop`**, never `main`. One branch per issue.
- **CI gates and tests are only ever added to.** Never delete, skip or weaken an existing test or CI job, including the finance tests (`FIN-…` test names) and the Playwright flows. If a behaviour is deliberately changed (for example `failed_delivery` stops being a main status), update the affected test to the new rule and say so in the PR; never delete it.
- **Run everything locally before pushing**: backend unit tests for the touched folders, the finance database suite (`npm run test:integration:finance`), admin and client `vitest` plus `tsc`, and the full Playwright flow suite with `bash .github/scripts/e2e-flows.sh` (it uses the throwaway Docker project `emdad-e2e`). GitHub CI is the final gate only.
- Add Playwright flow tests for every new screen behaviour (`frontend/e2e/flows/`, see the existing specs).
- Never connect to production. Never print personal data (counts only).
- Database changes go through a Prisma migration (`docs/CI-CD.md`). Old data is converted with a migration, keeping history; nothing is deleted.

---

## 3. M1-01 + the shipment-movement model (approved by the owner, 5 conditions)

### 3.1 Status versus movement

The owner separates two things:
- **Main status**: where the order is in its life. Shown as the order's status, used by filters, cards and money.
- **Shipment movement**: the log of what happened to the parcel (carrier events, staff notes). Shown in the "Shipment movement" box on the order page, in both portals.

### 3.2 The approved main statuses after dispatch

`Ready to ship` → **`Out for delivery`** → `Delivered`, or `Return pending receipt` → `Returned`.

- **"Shipped" is merged into "Out for delivery".** In the code, OMS `shipped` is set when the warehouse completes dispatch (`backend/src/modules/oms/oms-outbound-sync.service.ts`, mapping from the outbound status; it already stamps `outForDeliveryAt`). The owner's rule: once the parcel is handed from our warehouse to the carrier (or to our own driver for manual shipping), the order is **Out for delivery**.
  - On dispatch the OMS order goes straight to `out_for_delivery`.
  - Carrier events such as "in transit" or "arrived at hub" (today ranked as `shipped` in `STATUS_PROGRESS_RANK`, `shipping-tracking.service.ts`) become movement entries only.
  - **Do not change the outbound (warehouse) order's own `shipped` status.** Finance reads it as "left the warehouse" (section 1).
- **"Failed delivery" is no longer a main status.** A failed attempt keeps the order in Out for delivery and adds a movement entry ("failed attempt").
  - Every path that sets OMS `failed_delivery` today must instead add the movement entry: carrier events, the admin "mark failed" action, the delivered-correction target and the legacy post-OFD cancel path (`shipping-tracking.service.ts` around lines 1106-1164 and 2324-2342 at the time of writing).
- **Existing data:** a migration moves existing OMS `shipped` and `failed_delivery` orders to `out_for_delivery`. For each former `failed_delivery` order it writes a "failed attempt" movement entry (keep `deliveryFailedAt`). Keep the enum values in the database, unused; don't drop them.

### 3.3 The owner's 5 conditions

1. **A movement entry never changes the main status.**
2. **The main status changes only in two ways:**
   - **(a) Staff:** warehouse staff or admins, through the existing audited buttons and actions.
   - **(b) Carrier webhook**, and only while webhooks are **enabled for that carrier and for that order**.
   - The per-order switch exists (FIN-0209, D-052).
   - The **per-carrier switch is not built yet** (FIN-0220): add an admin switch per carrier on the Carriers page. While it is off, incoming webhooks are stored and shown in the movement log but not applied, and the change is audited.
   - **Polling must go** (FIN-0219): no scheduled carrier status sync (`shipping-sync.scheduler.ts`); carriers update orders only by webhook.
   - First check whether M16 already built FIN-0219 and FIN-0220 (`docs/finance/tree/problem-tree.json`, status `done`). If it did, reuse it.
3. **The Out for delivery card and filter get two sub-filters**, in both portals: **"All out for delivery"** and **"With a failed attempt"**. The second one is derived from the movement log. This replaces every "Failed delivery" card, tab, filter and count. Places that count `failed_delivery` today include:
   - `frontend/src/pages/OmsDashboardPage.tsx` (`CANCELLED_OR_FAILED`), `frontend/src/lib/m1-08-dashboards.ts`, `backend/src/modules/dashboard/dashboard.service.ts`;
   - `OmsOrdersStatusNav.tsx`, `ClientOmsOrdersStatusNav.tsx`, `client-frontend/src/pages/DashboardPage.tsx`.

   Search for `failed_delivery` and `'shipped'` in `backend/src`, `frontend/src` and `client-frontend/src` and decide each hit. Return eligibility (`oms-return-eligibility.ts`, both copies) must keep allowing a return from Out for delivery.
4. **The movement log:**
   - Carrier raw statuses are mapped to the **approved EMDAD Arabic labels** through one mapping layer used by all adapters. Fill **Babel first**; the label table is in the M1-01 issue file.
   - Staff can add an entry from a list of **built-in labels** (the "extra manual statuses" in the M1-01 file, plus "failed attempt") **with a free comment**, also for manual (own-driver) shipping.
   - **The client never sees the carrier's name or code**: on screens, exports, notifications and the API. Reuse the sanitising in `client-oms-orders.service.ts` and check every client surface.
   - For "arrived at hub", if the carrier can't tell "departure centre" from "delivery city", show the safer generic label "Arrived at a transfer point". Don't guess.
5. **M1-03 (section 5) only notifies staff; nothing changes automatically.**

### 3.4 Done when
- Every Babel row in the M1-01 table shows its approved label (fixture tests).
- A staff entry with a comment appears in both portals' movement logs, and the status is unchanged.
- Dispatch sets Out for delivery; carrier transit events don't change the status.
- Webhooks are ignored (but logged) while the carrier switch or the order switch is off; nothing polls.
- The two sub-filters return the right orders.
- No carrier name appears anywhere in the client portal.
- The finance database suite is still green, with the same settlement results.

---

## 4. M1-02: what is left (small)

Already done by the finance work:
- Out-of-order carrier events can't move an order backwards (M6, D-053).
- Payment locks: Available stops carrier updates (D-052); Paid out or Settled locks the COD (D-010, D-094); an order on a settlement line can't be cancelled (D-094, D-041).
- There is no backward move to preparing or picking except the audited cancel and revert flow.

**Not to build:** a total "lock after Delivered". The owner decided (P7, D-016) that carrier corrections of Delivered are applied, and a total lock would break that rule.

**The one gap to build:** "Revert delivery" must be **refused while the order's COD is Available**, with the message "Move the COD back to Pending first". This is the same pattern as D-011.
- Where: `voidForDeliveryRevert` in `backend/src/modules/cod/cod-records.service.ts` and the delivery-revert action.
- After section 3, the delivery-revert target becomes `out_for_delivery`, not `shipped`. Update `oms-order-transitions.ts` accordingly.
- Add the new movement entries to the guard: a movement entry can never move the status at all.

---

## 5. M1-03: notify staff, never switch automatically

**Not approved as written.** It conflicts with D-016 and D-051, and the carrier is often still trying to deliver: the order would flip for the admin and the client while the parcel is out. It also no longer fits, because Failed delivery is not a main status anymore (section 3).

**Build this instead:**
- Count contact-failure movement entries per active shipment: "no answer", "failed call", "phone off", from the carrier and from staff entries. Re-sending the same event must not count twice (use the event id).
- When the count reaches **N** (a setting; default **3**, no time window, "postponed by agreement" resets the count):
  - flag the order "needs follow-up";
  - send staff an admin notification (the M1-10 notifications);
  - show it in the "With a failed attempt" sub-filter.
- Staff decide: one click to add a "failed attempt" entry, or to start the return flow. **Nothing changes the main status automatically.**
- Tests: below threshold, no flag; at threshold, exactly one flag and notification; a replayed event doesn't double count; a later Delivered still works.

---

## 6. M1-05: one-click return and partial receipt

- One-click "arrange return": the express-return flow already exists (`backend/src/modules/oms-returns/`). Add the button where it is missing (order list row action and order page).
- Partial receipt: on arrival, staff confirm the **good quantity per line, from 0 to the expected quantity**. Today the DTO minimum is 0.0001 (`receive-return-line.dto.ts`) and receiving takes everything (`completeReceivingAdmin`), so both need changing. Then the return can be closed.
- **Conditions (money and stock safety):**
  - The rest (expected minus good) must be **recorded and posted** with the existing **damaged** disposition (scrap or quarantine), never silently dropped. Stock and the ledger must still match.
  - The **returned-order fee still applies at receipt**, even when 0 good units came back (FIN-0081). Don't change fee rules.
  - COD is decided by delivery or return, not by the condition of the goods: don't touch COD here.
- Tests: close with full, partial and zero good quantity. Stock, the ledger and the settlement line must be correct in each case.

---

## 7. M1-06: roles, fixed roles only (do this LAST)

- **Build fixed, predefined roles** with central enforcement in the backend (a guard plus response filtering), not edits in every controller:
  - "OMS read-only", "WMS read-only";
  - and a rule that a role without finance rights **never receives** COD amounts, fees or settlement data from the API.
  - The UI then hides the matching menus, buttons and columns.
  - Respect D-007 and D-019: who may do money actions.
- **Hide or remove `frontend/src/pages/settings/CustomRolesPage.tsx`.** Its permissions are enforced nowhere, so the owner could believe a role hides money when it doesn't. Don't build a free permission editor: free combinations could give settlement rights by accident.
- Fix the database check `chk_user_company_role`, which blocks creating `viewer` and `inventory_controller` users, with a migration.
- Tests must prove the **API refuses** each role, not only that the UI hides things.
- Do it last: it touches screens the other issues change.

---

## 8. M1-07: order editing and carrier change, safe parts only

| Request | Build? |
|---|---|
| Client edits everything (including addresses) before approval, **including `confirmed_waiting_for_admin_approval`** (`client-oms-order-lock.ts`) | **Yes.** Nothing is reserved or charged yet. |
| Admin edits address and details **before dispatch** | **Yes** (mostly allowed already). |
| Admin edits product or quantity **before picking starts** | **Yes, if** the stock reservation is released and re-made in one transaction. |
| Admin edits price, product or quantity **after the order left the warehouse** | **No.** It breaks D-004, the stock ledger and the audited COD correction. Real mistakes use the existing audited paths: the COD amount correction (with a reason, refused once settled), and settlement corrections. |
| Change carrier **before the carrier has the parcel** | **Yes.** Reuse the M6 pre-handover cancel-and-unlink so exactly one active shipment exists. |
| Change carrier **after handover** | **No.** Sila, Fatih and Sena can't cancel at that point, so there would be two live shipments and two carrier costs (FIN-0035). Staff use the return flow. Show this reason in the UI. |

Tests: edits keep stock, reservations and charges consistent, and a changed carrier leaves exactly one active shipment.

---

## 9. M1-11: already covered, nothing to build

- Settlements show one **net** amount per settlement: what EMDAD owes the client, or what the client owes EMDAD. The admin and client views add up to the same figure (D-097, D-100).
- The old Billing pages are hidden (M13, D-124). **Do not add a total to them or show them again.**
- Only check that the Settlements pages show the net credit or debit clearly in both portals. If a wording change is needed, make it there.

---

## 10. M2-02 PR 2b: the remaining client restyle (unblocked by the above)

M2-02 PR 2a is merged (#16 list columns, #21 design). What is left:

| Page | Waits for | Note |
|---|---|---|
| `client-frontend/src/pages/CreateEcommerceOrderPage.tsx`, `EcommerceOrderDetailPage.tsx` | Section 8 (M1-07) | Restyle after the editing rules land |
| `client-frontend/src/components/ClientShipmentMovementPanel.tsx`, `ClientOrderTrackingPanel.tsx` | Section 3 (M1-01) | Must show the new labels and staff entries, and never a carrier name |
| **Client Settlements pages** (`client-frontend/src/pages/SettlementsPages.tsx`) | Nothing | **Replaces `BillingPage.tsx`** in the original plan: BillingPage is hidden (D-124) |

Restyle only (fonts, spacing, components to the admin quality). Don't change the data or the money shown.

---

## 11. Suggested order

1. Section 4: the small M1-02 rule.
2. Section 3: M1-01 and the movement model, including the per-carrier switch and polling removal. This is the biggest piece.
3. Section 5: M1-03 notify-only (needs section 3 and the M1-10 notifications).
4. Section 8: M1-07 safe parts.
5. Section 6: M1-05.
6. Section 10: M2-02 PR 2b.
7. Section 7: M1-06, last.

Each step is one PR into `develop` with all CI jobs green. Before each, merge the latest `develop`, and check `docs/finance/PROGRESS-LOG.md` for anything newer than this document.
