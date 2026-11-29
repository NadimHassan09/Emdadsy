# Automatic switch to Failed Delivery

| | |
|---|---|
| Owner | Member 1 |
| Priority (from the PDF) | 1 |
| PDF source | Row 3 |
| Why this owner | Reverses a deliberate business rule and depends on tracking events and order states. |

## Client's wording (Arabic)

> التحول التلقائي إلى «فشل التسليم» (Auto Delivery Failed): انتقال حالة الطلبية الرئيسية تلقائياً من خارجة للتسليم إلى فشل التسليم في قسم الأدمن وقسم العميل عند تكرار حالات تعذّر التواصل في سجل الحركة (مثل: عدم الرد لعدة مرات، فشل الاتصال المتكرر، أو كون الهاتف مغلقاً بعد محاولات متكررة).

## Requirement

When contact failures repeat in the movement log (no answer, failed call, phone off), move the order from Out for Delivery to Failed Delivery in both panels.

## What the code does today

- The Babel adapter **deliberately** treats `DeliveryContact` and texts such as "لم يتم الرد" or "فشل الاتصال" as `unknown`, with a comment that they must not change the order status.
- `backend/src/modules/oms/oms-order-transitions.ts` lists `failed_delivery` transitions only for the `admin` actor.
- Sena already maps some statuses such as `phone_off` (see `sena-express.mapper.ts`).

## What to do

- Count qualifying contact failures per active shipment (carrier and manual entries).
- At the threshold, transition once; add a `system` transition if the automatic path needs it.
- Make sure a later "delivered" event can still recover the order.

## Files

- `backend/src/modules/shipping/` (tracking service, adapters), `backend/src/modules/oms/oms-order-transitions.ts`

## Done when

- Fixture tests: below threshold no change, at threshold one change, replayed event no double count.

## Merge order and conflicts

- Do after issues 01 and 02.

## Questions to settle before coding

- How many failures trigger the switch, over what period, and must they be consecutive?
- Does a "postponed by agreement" event count or reset the counter?
