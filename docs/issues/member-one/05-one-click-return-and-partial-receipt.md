# One-click return and partial receipt

| | |
|---|---|
| Owner | Member 1 |
| Priority (from the PDF) | 1 |
| PDF source | Row 6 |
| Why this owner | Touches return stages, stock posting and the link to the original order. |

## Client's wording (Arabic)

> تنسيق المرتجع واستلامه الجزئي: إضافة زر تنسيق مرتجع بنقرة واحدة، وعند وصول المرتجع للمستودع يتم تأكيد الكمية السليمة الفعلية (حتى لو كانت 0 بسبب التلف) لإغلاق المرتجع دون الإجبار على إعادة كامل المخزون.

## Requirement

A one-click "arrange return" button. On arrival, confirm the actual good quantity (even 0) and close the return without forcing the full quantity back to stock.

## What the code does today

- `completeReceivingAdmin` in `backend/src/modules/oms-returns/oms-returns.service.ts` (about line 1499) receives **all** remaining quantity.
- `completePutawayAdmin` refuses to continue while received is lower than expected, then restocks every received line.
- `backend/src/modules/returns/dto/receive-return-line.dto.ts` requires a quantity of at least 0.0001, so 0 is rejected.
- Express return and confirm-by-scan already exist (`backend/src/modules/oms-returns/`).

## What to do

- Add the one-click action.
- Let receiving record a good quantity from 0 to expected per line, record the rest as damaged/not restocked, and allow closing.
- Check ledger, expected-return hold and billing effects.

## Files

- `backend/src/modules/oms-returns/`, `backend/src/modules/returns/`
- `frontend/src/pages/OmsCodReturnsPages.tsx` (online returns list), `frontend/src/pages/OmsReturnDetailPage.tsx`, `frontend/src/pages/returns/`, `frontend/src/api/returns.ts`

## Done when

- Returns closed with full, partial and zero good quantity leave correct stock and ledger rows.

## Merge order and conflicts

- `OmsCodReturnsPages.tsx` is changed by member-two/09: rebase after it merges.

## Questions to settle before coding

- Where does a damaged quantity go: scrap location, written off, or only recorded?
