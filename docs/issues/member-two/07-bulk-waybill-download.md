# Bulk waybill download for any selection

| | |
|---|---|
| Owner | Member 2 |
| Priority (from the PDF) | 2 |
| PDF source | Row 9 |
| Why this owner | Two status filters in known places; what an unconfirmed label shows is a question for the client. |

## Client's wording (Arabic)

> تحميل البوالص المجمعة عند التحديد: تفعيل إمكانية تحديد عدة طلبات وتحميل بوالصها مجمعة في أي وقت بمجرد التحديد، وعدم حصر هذه الميزة بحالة أن تكون الطلبيات "جاهزة" فقط.

## Requirement

Select several orders and download their waybills together at any time, not only when they are ready.

## What the code does today

- Admin list shows the button only for rows passing `canOrderHaveWaybill` (`frontend/src/pages/OmsOrdersListPage.tsx`, about line 256).
- `generateCombinedWaybillPdf` in `backend/src/modules/oms/oms-waybill.service.ts` (about line 677) drops orders that `shippingLabelReadiness` calls `not_confirmed` (`backend/src/modules/oms/oms-label-ready.ts`).
- No waybill download was found in the client portal.

## What to do

- Remove the status restriction in both places, after settling what an unconfirmed order prints.
- Report skipped orders to the user instead of dropping them silently.

## Files

- `frontend/src/pages/OmsOrdersListPage.tsx`, `backend/src/modules/oms/oms-label-ready.ts`, `backend/src/modules/oms/oms-waybill.service.ts` (only the readiness filter in `generateCombinedWaybillPdf`)

## Done when

- Any selection downloads one PDF; the count matches what the user was told.

## Merge order and conflicts

- Do after issue 05 (same file). Member 1 does not edit `oms-waybill.service.ts`.
- `OmsOrdersListPage.tsx` is also changed by member-one/02: merge this first.

## Questions to settle before coding

- Ask the client (through Member 1): what should a label show when there is no carrier or tracking number yet?
- Is this wanted in the client portal too?
