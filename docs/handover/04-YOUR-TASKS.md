# 4. Your tasks: M1-03, M1-05, M1-06

Each issue below has:
- an **approved safe form**, already decided by the owner. Don't re-open it;
- code facts, checked on `develop` at `83c202d`. Line numbers drift, so search by name;
- tests and done-when.

Order: **M1-05** (can start now) → **M1-03** (uses M1-01b movement entries, already merged) → **M1-06** (last: it touches screens everywhere).
M1-03 and M1-05 are independent, so you may swap them.

One branch and one PR per issue, into `develop`.

---

## M1-05: one-click return and partial receipt (decision D-129)

**Sources:**
- `docs/issues/member-one/05-one-click-return-and-partial-receipt.md`
- `REMAINING-WORK-AGREED.md` section 6
- `DECISIONS.md` D-129

**What the client asked:**
- a one-click "arrange return" button;
- on arrival, confirm the real good quantity, even 0 when everything is damaged;
- close the return without forcing everything back into stock.

**Approved safe form:**
- **One-click return:** the express-return flow already exists in `backend/src/modules/oms-returns/`. Add a button where it's missing: the order list row action and the order detail page, in the admin portal. Reuse the existing service; don't build a second return path.
- **Partial receipt:**
  - Staff enter the **good quantity per line, from 0 to the expected quantity**.
  - For each line's **remainder** (expected minus good), staff choose **scrap or quarantine**; **quarantine is preselected**.
  - The remainder is **posted through the existing damaged disposition**, so stock and the ledger match. Never drop it silently.
  - Then the return can be closed.
- **Money rules (don't change):**
  - The **returned-order fee still applies at receipt** (FIN-0081), even with 0 good units.
  - **COD is not touched.** COD is decided by delivery or return, not by the condition of the goods.
- **Client view:** the client sees the good and damaged quantities only; no internal locations.

**Code facts:**
- `backend/src/modules/returns/dto/receive-return-line.dto.ts` has `@Min(0.0001)`, so 0 is rejected today.
  - Allow 0, but only through the partial-receipt path with a remainder disposition.
  - Keep validation that good ≤ expected, and that good + remainder = expected.
- `completeReceivingAdmin` (`oms-returns.service.ts`, around line 1539) receives **all** remaining quantity.
- `completePutawayAdmin` (around line 1575) refuses while received < expected, then restocks every received line.
- Both are also called by the express flow (around lines 731 and 1277). Keep the express flow working for the full-quantity case.
- Disposition rules live in `backend/src/modules/returns/return-disposition.policy.ts` and `dto/apply-return-disposition.dto.ts`. Use them; don't invent a new stock movement type unless the policy truly lacks one.
- Admin UI:
  - `frontend/src/pages/OmsReturnDetailPage.tsx`
  - `frontend/src/pages/returns/`
  - `frontend/src/pages/OmsCodReturnsPages.tsx`
  - `frontend/src/api/returns.ts`
- M1-04 (merged) already fixed bugs in the returns screens. Read `backend/src/integration-tests/m1-04-cycle-count-returns.integration.ts` for the patterns.

**Tests (write first):**
- **Backend unit:** DTO accepts 0 only with a remainder disposition, refuses good > expected, refuses a missing disposition.
- **DB integration** (add `m1-05` cases, or extend the finance suite): close a return with **full**, **partial** and **zero** good quantity. In each case assert:
  - stock on hand and quarantine/scrap quantities;
  - ledger rows;
  - the **returned fee line is charged once**;
  - the **COD record is unchanged**;
  - the settlement line for the order is unchanged apart from the expected fee.
- **Admin vitest:** the receipt form (quantity 0 to expected, remainder shown, quarantine preselected).
- **Playwright** `frontend/e2e/flows/m1-05-partial-receipt.spec.ts`: one-click return → receive 1 of 2 → remainder to quarantine → close → stock correct; the client portal shows the good and damaged quantities.

**Done when:** all of the above pass, and the full finance suite and flows are unchanged and green.

---

## M1-03: contact failures notify staff; the status never changes (decision D-128)

**Sources:**
- `docs/issues/member-one/03-auto-failed-delivery.md`. Its "automatic switch" is **rejected**.
- `REMAINING-WORK-AGREED.md` section 5
- `DECISIONS.md` D-128

**Why the original request was rejected:**
- The carrier is often still trying to deliver. An automatic switch would flip the order for admin and client while the parcel is out, starting the return path and fees.
- It conflicts with D-016 and D-051: unclear events are flagged for staff, never acted on automatically.
- Failed delivery is no longer a main status anyway (D-127).

**Approved safe form:**
- **Count** contact-failure movement entries per active shipment. They come from the carrier and from staff entries: "no answer", "failed call", "phone off".
  - A replayed or duplicate event must **not** count twice. Key on the event id.
- At **N** failures the order is **flagged "needs follow-up"**. N is a setting, default **3**, with no time window.
  - An **admin notification** goes to every active `super_admin` and `wh_manager`, the same audience as D-051.
- **The flag clears** on any of:
  - Delivered;
  - a return starts;
  - a "postponed by agreement" entry;
  - staff clicking **"Mark followed up"**.
  - **Clearing is audited.**
- Flagged orders show in the Out for delivery → **"With a failed attempt"** sub-filter, plus a visible "needs follow-up" badge.
- **Nothing changes the main status automatically.** Staff decide: record a failed attempt, start a return, or deliver.

**Code facts:**
- Contact-failure labels already exist, from M1-01b:
  - `backend/src/modules/shipping/movement-labels.ts`: `contacted_no_answer`, `phone_off_message_sent`, `delivery_postponed`, and `CONTACT_FAILURE_PHRASES` around line 192;
  - `carrier-event-classification.ts`: `phone_off`, `postponed`.
  - Reuse these labels to decide what counts; don't write a second text matcher.
- Staff movement entries: M1-01b added them. See `carrier-events.service.ts` and the M1-01b flow `frontend/e2e/flows/m1-01b-movement.spec.ts`.
- Admin notifications: `backend/src/modules/notifications/notifications.service.ts` (M1-10, merged; see `m1-10-admin-notifications.integration.ts`).
  - Find how D-051 notifies super_admin and wh_manager for flagged carrier events (`carrier-events.service.ts`), and use the same path.
- Settings: look for an existing settings/policy table, for example `financialPolicy` or a shipping settings key, before adding a new one. A new column or table needs a migration.
- The flag must **not** be written into the OMS status column. Use a separate field or a flag table, plus an audit entry.

**Tests:**
- **Unit:** below the threshold, no flag; at the threshold, exactly one flag and one notification per recipient; a replayed event doesn't double count; "postponed by agreement" resets the count; Delivered clears the flag.
- **DB integration:** the same through the real webhook/event entry point and the staff entry endpoint. Assert the **OMS status stays `out_for_delivery`** and no COD or finance row changes.
- **Playwright:** 3 staff "no answer" entries → the badge and notification appear → "Mark followed up" clears it (audited); the status is still Out for delivery.

---

## M1-06: fixed roles and hidden money fields (decision D-132). Do it LAST

**Sources:**
- `docs/issues/member-one/06-roles-and-permissions.md`
- `REMAINING-WORK-AGREED.md` section 7
- `DECISIONS.md` D-132

**Approved safe form:**
- **Fixed, predefined roles only**, enforced **centrally in the backend**: a guard plus response filtering, not edits in every controller.
  - **"OMS read-only"** and **"WMS read-only"**. They see client names, phones and addresses (D-132).
  - **A role without finance rights never receives** COD amounts, fees, settlement data, **order totals or product unit prices** from the API. Filter them in the response; hiding them in the UI is not enough.
- The UI then hides the matching menus, buttons and columns.
- **Hide `frontend/src/pages/settings/CustomRolesPage.tsx` and its menu entry.**
  - Its permissions are enforced nowhere, so the owner could believe a role hides money when it doesn't.
  - Keep the `CustomRole` tables and data; don't build a free permission editor.
- **Fix the DB check `chk_user_company_role`** with a migration. It blocks creating `viewer` and `inventory_controller` users (`docs/KNOWN-ISSUES.md`; it's in `backend/prisma/migrations/0_init/migration.sql` and the production snapshot `backend/prisma/snapshot/production-schema.sql`).
- Respect D-007 and D-019 (`finance-level.guard.ts`): money **writes** stay with `super_admin`, `wh_manager` and `finance`; reads add `viewer`; `wh_operator` keeps COD read and the Pending/Available switch; `inventory_controller` has no finance access.

**Code facts:**
- Roles: `enum UserRole` in `schema.prisma`: `super_admin`, `wh_manager`, `wh_operator`, `finance`, `viewer`, `inventory_controller`, `client_admin`, `client_staff`.
- Policy:
  - `backend/src/common/auth/rbac-policy.ts`, `auth-groups.ts`, `finance-access.guard.ts`, `finance-level.guard.ts`;
  - `ReadOnlyRoleGuard` (blocks writes for `viewer`);
  - `frontend/src/lib/rbac.ts` (`navItemsForRole`).
- **Watch out:** today `viewer` is a **finance reader** (`finance-level.guard.ts`: "`read`: the writers plus viewer").
  - The new OMS/WMS read-only roles must **not** inherit that.
  - Decide carefully: add new enum values (migration), or map the new roles onto existing ones. Record the choice as a decision.
  - Don't silently remove `viewer`'s finance read; that changes an existing rule. Ask the owner if unsure (one simple question).
- Settlement pages and APIs are in `backend/src/modules/settlements/` and `frontend/src/pages/finance/…`, `client-frontend/src/pages/SettlementsPages.tsx`. Make sure the money filter covers them, the COD pages, order lists and details, exports (CSV/XLSX) and the AI reports API (M1-09, `backend/src/modules/ai/`).
- Client-portal roles (`client_admin`, `client_staff`) are out of scope unless the issue file says otherwise.

**Tests:**
- **Backend, for each role × each money endpoint:** the **API refuses**, or returns the response **without** the money fields. Prove it at the API, not only in the UI.
- Writes are refused for both read-only roles.
- The migration allows creating `viewer` and `inventory_controller`. Run it twice: idempotent.
- **Admin vitest:** `navItemsForRole` for the new roles has no money entries and no custom-roles page.
- **Playwright:** log in as OMS read-only → orders visible, no totals or COD columns, no Settlements menu, no write buttons.
- **Finance suite unchanged.**

---

## Owner answers (2026-12-05)
- **M1-05, where partial receipt lives: A.**
  - Partial receipt is built on **"Confirm return receipt"** (order page and row menu), the path staff and the finance tests use.
  - The return detail page's stage buttons stay full-quantity, unchanged. There's one implementation only.
- **M1-06, who loses the money fields: A.**
  - The two new read-only roles, **plus `inventory_controller`**: D-007 and D-019 already give it no finance access, so this enforces an existing rule.
  - `wh_operator` keeps COD (D-019) and order totals; `viewer` keeps finance read (D-007). No other existing role changes.
  - Before switching, count `inventory_controller` users on the demo (counts only) and state the count in the PR.

## Coordination with GUEST72
- He is doing **M1-07** (order edit; COD recalculation D-131) and then **M2-02 PR 2b** (client restyle).
- **Files he's likely to touch:**
  - `oms-orders.service.ts` `update()`;
  - order forms (`OmsOrderFormModal.tsx`, client `CreateEcommerceOrderPage.tsx`, `EcommerceOrderDetailPage.tsx`);
  - `client-oms-order-lock.ts`;
  - shipping cancel and change carrier;
  - client tracking panels.
- Avoid editing those files while his PRs are open. If you must, keep the change small and merge `develop` before opening your PR.
- **M1-06 touches many screens:** do it after his PRs merge.
- **Decision numbers:** the next free one is **after D-132**. Check open PRs before taking one, because he adds decisions too.
