# Main dashboard and OMS dashboard accuracy

| | |
|---|---|
| Owner | Member 1 |
| Priority (from the PDF) | 3 |
| PDF source | Row 15 |
| Why this owner | Correct counting depends on the meaning of each status and date. |

## Client's wording (Arabic)

> الداشبورد الرئيسي وداشبورد OMS: ربط الداشبورد الرئيسي بدقة مع إحصائيات OMS والمخزون وإجمالي الأصناف، وإضافة خيارين في داشبورد OMS لفلترة الحالات حسب تاريخ الإنشاء أو تاريخ الإغلاق مع منع احتساب الطلبية مرتين.

## Requirement

Main dashboard matches OMS, stock and item totals. OMS dashboard filters by creation date or closing date without counting an order twice.

## What the code does today

- `orderSummary` in `backend/src/modules/oms/oms-dashboard.service.ts` builds an OR of status dates (`buildOmsOrderStatusDateFilter`) and groups by status; the query takes only `dateFrom`/`dateTo`.
- Main dashboard: `backend/src/modules/dashboard/dashboard.service.ts`, `frontend/src/pages/DashboardOverviewPage.tsx` (uses the default warehouse).

## What to do

- Add a date-mode parameter and toggle.
- Reconcile every card with its list page.

## Files

- `backend/src/modules/oms/oms-dashboard.service.ts` and its DTO, `backend/src/modules/dashboard/`, `frontend/src/pages/OmsDashboardPage.tsx`, `frontend/src/pages/DashboardOverviewPage.tsx`

## Done when

- Totals equal the filtered lists in both date modes.

## Merge order and conflicts

- Do not edit `useDefaultWarehouse.ts` without telling Member 2.

## Questions to settle before coding

- Which date closes an order (delivered, returned, cancelled)?
