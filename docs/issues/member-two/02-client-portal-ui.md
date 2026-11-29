# Client portal design and richer orders table

| | |
|---|---|
| Owner | Member 2 |
| Priority (from the PDF) | 2 |
| PDF source | Row 8 |
| Why this owner | Design and front-end work, plus two extra columns. |

## Client's wording (Arabic)

> تطوير واجهة قسم العميل (Client UI): تحسين الخطوط والتصميم ليصبح بمستوى جودة لوحة الأدمن، مع إظهار تفاصيل محتوى الشحنة وآخر حالة حركة للشحنة بشكل واضح في جدول الطلبات.

## Requirement

Bring fonts and design up to admin-panel quality. In the orders table show shipment contents and the latest movement.

## What the code does today

- Orders table: `client-frontend/src/pages/EcommerceOrdersPage.tsx` (columns about lines 669-676: number, status, recipient, total, created).
- Admin design system: `shared/design-system-next/`. Client styles: `client-frontend/src/index.css`, `client-frontend/src/style.css`, `client-frontend/tailwind.config.js`.
- The list API is `list()` in `backend/src/modules/client-portal/oms/client-oms-orders.service.ts` (about line 96). The same file removes carrier details before the client sees them.

## What to do

- Align fonts, spacing and components with the admin panel.
- Return line summary and latest movement from the list API (one query, not one per row).
- **Never expose the carrier company name or code.** Pass movement text through the existing sanitising logic.

## Files

- `client-frontend/src/` styles, layout, `design-v2/`, `pages/EcommerceOrdersPage.tsx`, `client-frontend/tailwind.config.js`
- `backend/src/modules/client-portal/oms/client-oms-orders.service.ts` (only the list query and its result mapping)

## Done when

- Both columns are correct in Arabic and English, on mobile too; no carrier name appears.

## Merge order and conflicts

- **Two pull requests.**
- PR 2a, early: list query, the two new columns, `EcommerceOrdersPage.tsx`, global styles, fonts, layout, `design-v2/`.
- PR 2b, later: restyle `CreateEcommerceOrderPage.tsx` and `EcommerceOrderDetailPage.tsx` (after member-one/07), `BillingPage.tsx` (after member-one/11), `ClientShipmentMovementPanel.tsx` and `ClientOrderTrackingPanel.tsx` (after member-one/01).
- Member 1 edits other parts of the order service: keep your change inside `list()` or a new helper file.
