# Roles and permissions

| | |
|---|---|
| Owner | Member 1 |
| Priority (from the PDF) | 1 |
| PDF source | Row 7 |
| Why this owner | Needs every module, and knowledge of which data counts as financial. |

## Client's wording (Arabic)

> ضبط الأدوار والصلاحيات (Roles): التحقق من صحة الصلاحيات على مستوى الـ API والواجهة وإضافة أدوار مخصصة مثل: قراءة فقط لـ OMS، قراءة فقط لـ WMS، وإخفاء بيانات التحصيلات المالية.

## Requirement

Verify permissions in the API and UI; add custom roles such as OMS read-only, WMS read-only, and hide collection (money) data.

## What the code does today

- Roles: enum `UserRole` in `backend/prisma/schema.prisma`; policy in `backend/src/common/auth/rbac-policy.ts` and `frontend/src/lib/rbac.ts`.
- `ReadOnlyRoleGuard` blocks writes for `viewer` only.
- `CustomRole` tables and `frontend/src/pages/settings/CustomRolesPage.tsx` exist, but no use of their permissions was found in `backend/src/common` or `frontend/src/lib/rbac.ts`.
- The database check `chk_user_company_role` blocks creating `viewer` and `inventory_controller` users (`docs/KNOWN-ISSUES.md`).

## What to do

- Write a role-by-action matrix and get it approved.
- Enforce it centrally (guard plus response filtering for money fields) rather than editing every controller.
- Hide the matching menus, buttons and columns.
- Add a migration for the database check, following `docs/CI-CD.md`.

## Files

- `backend/src/common/auth/`, `backend/src/modules/users/`, `backend/prisma/`
- `frontend/src/lib/rbac.ts`, `frontend/src/auth/`, `frontend/src/components/Layout.tsx`, `frontend/src/router.tsx`

## Done when

- Tests prove each custom role is refused by the API, not only hidden in the UI.

## Merge order and conflicts

- Apply UI hiding on `InventoryPage.tsx` only after Member 2 merges member-two/01.
- Do this late: it touches screens that other issues change.

## Questions to settle before coding

- Which fields are "collection data" (COD amounts, fees, invoices, order totals)?
