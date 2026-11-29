# Order editing rights and carrier change

| | |
|---|---|
| Owner | Member 1 |
| Priority (from the PDF) | 2 |
| PDF source | Row 10 |
| Why this owner | Editing after approval affects stock reservation, warehouse orders, billing and carrier shipments. |

## Client's wording (Arabic)

> صلاحيات تعديل الطلبات وتغيير الناقل: السماح للعميل بتعديل كامل تفاصيل الطلب وعناوين الزبائن قبل الموافقة فقط، ومنح الأدمن صلاحية التعديل الكامل على كل شيء حتى بعد الموافقة (السعر، المنتج، العدد، العنوان)، وإتاحة تغيير الناقل حتى بعد التأكيد أو الشحن.

## Requirement

Client edits everything (including addresses) only before approval. Admin edits everything after approval too (price, product, quantity, address) and can change carrier after confirmation or shipping.

## What the code does today

- Client editing is limited to `draft` and `waiting_for_confirmation` (`backend/src/modules/client-portal/oms/client-oms-order-lock.ts`). `confirmed_waiting_for_admin_approval` is excluded, so "before approval" is wider than today.
- Admin edit: `update()` in `backend/src/modules/oms/oms-orders.service.ts` (about line 1393). Shipping settings lock after `ready_to_ship` (`backend/src/modules/shipping/shipping-config.util.ts`).
- Carrier cancellation exists in `backend/src/modules/shipping/shipping-tracking.service.ts`; the admin screen warns that some carriers have no cancel API.

## What to do

- Define per field what happens to reservation, outbound order, waybill and charges.
- Extend client editing, admin editing and carrier change accordingly.

## Files

- `backend/src/modules/oms/`, `backend/src/modules/outbound/`, `backend/src/modules/shipping/`
- `backend/src/modules/client-portal/oms/client-oms-order-lock.ts` and `updateEditable` in `client-oms-orders.service.ts`
- `frontend/src/components/oms/OmsOrderFormModal.tsx`, `client-frontend/src/pages/EcommerceOrderDetailPage.tsx`, `client-frontend/src/pages/CreateEcommerceOrderPage.tsx`

## Done when

- Edits after approval keep stock, ledger and charges consistent (tests).
- A changed carrier leaves exactly one active shipment.

## Merge order and conflicts

- Start after member-two/08 merges (same `update()` method and forms).
- Member 2 edits the list query in `client-oms-orders.service.ts` and `EcommerceOrdersPage.tsx` (member-two/02, PR 2a); rebase after it merges.

## Questions to settle before coding

- Does "before approval" include orders the client already confirmed?
- What happens when the old carrier shipment cannot be cancelled?
- May lines be edited after picking has started?
