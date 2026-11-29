# Logical status order and locking after delivery or payment

| | |
|---|---|
| Owner | Member 1 |
| Priority (from the PDF) | 1 |
| PDF source | Row 2, plus the "lock the status" part of the QR row |
| Why this owner | Needs to know which transitions are legitimate corrections and which are illogical. |

## Client's wording (Arabic)

> ضبط التسلسل المنطقي للحالات (Workflow): منع الرجوع العكسي غير المنطقي في الحالات (مثل العودة لحالة التجهيز أو الخروج من المستودع بعد الوصول لمدينة التسليم أو إتمام الدفع/التسليم). — ومن بند QR: قفل الحالة بعد الدفع أو التسليم.

## Requirement

Block illogical backward moves (back to preparation or "left warehouse" after arrival in the delivery city, payment or delivery). Lock the status after payment or delivery.

## What the code does today

- Explicit allow-list in `backend/src/modules/oms/oms-order-transitions.ts`. It allows `delivered` back to `shipped` (`delivery_revert`) and `return_pending_receipt` back to `out_for_delivery`.
- `backend/src/modules/shipping/shipping-tracking.service.ts` ranks statuses (`STATUS_PROGRESS_RANK`, about line 93) and blocks a lower rank only when the current rank is 4 or higher, or the order is delivered/returned.
- Warehouse sync, cancel-revert, QR scan and COD status changes are other paths that can move a status.

## What to do

- List every writer of order status, then enforce one rule for all of them.
- Apply the guard to the new statuses from issue 01.
- Lock status after delivered or COD paid, on the API and in the buttons.

## Files

- `backend/src/modules/oms/oms-order-transitions.ts`, `backend/src/modules/oms/oms-orders.service.ts`, `backend/src/modules/oms/oms-cancel-revert.ts`, `backend/src/modules/shipping/shipping-tracking.service.ts`, `backend/src/modules/cod/`
- `frontend/src/components/oms/useOmsOrderRowActions.tsx`, `frontend/src/pages/OmsOrdersListPage.tsx`, `frontend/src/pages/OmsOrderDetailPage.tsx`

## Done when

- Each forbidden move is rejected by the API with a clear message and covered by a unit test.
- Allowed corrections still work.

## Merge order and conflicts

- Start after member-two/03, 07 and 09 merge (order detail page, orders list, `cod/`).

## Questions to settle before coding

- Should delivery revert still exist for admins with a reason, or be removed?
- May a super admin override the lock?
