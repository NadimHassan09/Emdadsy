# Shipment statuses, carrier mapping and manual entry

| | |
|---|---|
| Owner | Member 1 |
| Priority (from the PDF) | 1 |
| PDF source | Row 1 and section 2 |
| Why this owner | Needs the order, outbound and carrier-shipment lifecycle and how each carrier reports. |

## Client's wording (Arabic)

> تتبع الحالات وربط شركات الشحن: اعتماد الحالات الجديدة، وبناء محرك ربط (Mapping) لجميع شركات الشحن مع إعطاء الأولوية الحالية لبابل، مع دعم الإدخال اليدوي وإضافة تعليق حر خاص خارج النصوص الجاهزة.

## Requirement

Adopt the approved EMDAD statuses, map every carrier to them (Babel first), allow manual entry with a free comment.

| Babel status | Approved EMDAD status |
|---|---|
| وصلت الشحنة الى نقطة التحويل | وصلت إلى مركز الانطلاق / وصلت إلى مدينة التسليم (depends on transport stage and destination) |
| الشحنة ضمن النقل | الشحنة في طريقها إلى مدينة التسليم |
| خرجت الشحنة للتسليم | خرجت للتسليم مع المندوب |
| تم الاتصال بالمستلم والاتفاق على تفاصيل التسليم | تم التواصل مع العميل والاتفاق على موعد التسليم |
| تم تسليم الشحنة | تم التسليم بنجاح |

Extra manual statuses (follow-up / closing): خرجت من المستودع الرئيسي إلى مركز الانطلاق · وصلت إلى مدينة التسليم · تم التواصل مع العميل ولم يتم الرد · هاتف العميل مغلق، تم إرسال رسالة للمتابعة · تم الاتفاق مع العميل على تأجيل التسليم · تعذّر التسليم، العميل أغلق هاتفه بعد التواصل · مرتجعة، العميل رفض الاستلام · plus a free-text comment.

Privacy rule: the external carrier's name must **never** appear to the client or merchant on shipment tracking. Carrier details stay internal.

## What the code does today

- Babel status codes and Arabic labels: `backend/src/modules/shipping/providers/babel-express/babel-express.adapter.ts` (labels about line 54, code switch about line 443, free-text matching about line 545).
- Events are normalised and applied in `backend/src/modules/shipping/shipping-tracking.service.ts` (`processTrackingEvent`, `targetOmsStatus`). `ArrivedToHub` and `EnRoute` both collapse to `in_transit`.
- Events are stored in `carrierShipmentEvent` with `sourceType` and `isCarrierEvent`. The only `sourceType: manual` write found is shipment cancellation (about line 1560).
- Client privacy is partly handled: `backend/src/modules/client-portal/oms/client-oms-orders.service.ts` (about lines 479-533) blanks provider name/code and strips carrier brand names from titles and notes.

## What to do

- Add one mapping layer (carrier raw status to EMDAD status) used by all adapters; fill Babel completely first.
- Add manual status entry with a free comment (API plus admin UI).
- Show the approved labels in both panels; verify the privacy rule on every client screen, export and webhook.

## Files

- `backend/src/modules/shipping/` (adapters, tracking service, new mapping files)
- `frontend/src/components/oms/OmsShipmentMovementPanel.tsx`, `frontend/src/components/oms/OmsOrderTrackingPanel.tsx`
- `client-frontend/src/components/ClientShipmentMovementPanel.tsx`, `client-frontend/src/components/ClientOrderTrackingPanel.tsx`
- `backend/prisma/` if a new column or table is needed

## Done when

- Every Babel row in the table shows the approved label, from recorded fixtures.
- A manual status with a comment appears in the movement log.
- No carrier name is visible anywhere in the client portal.

## Merge order and conflicts

- Rebase on member-two/02 PR 2a before changing the client order service, and on member-two/08 before `shipping.service.ts`.
- Member 2 restyles the two client tracking panels only after this issue merges.
- Member 2 reads the last movement for the client table (member-two/02). Keep the client movement response shape backward compatible and tell Member 2 if you change it.

## Questions to settle before coding

- Which rule decides "departure centre" versus "delivery city" for ArrivedToHub?
- Do manual entries change the main order status, or only add to the movement log?
