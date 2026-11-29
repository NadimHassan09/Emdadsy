# Print the full detailed address on the waybill

| | |
|---|---|
| Owner | Member 2 |
| Priority (from the PDF) | 2 |
| PDF source | Row 11, printing part |
| Why this owner | A pure output fix. |

## Client's wording (Arabic)

> طباعة العنوان التفصيلي الكامل على البوليصة وعدم الاكتفاء بالمنطقة.

## Requirement

The waybill must print the full detailed address, not only the area.

## What the code does today

- `backend/src/modules/oms/oms-waybill.service.ts` sets the recipient address to `order.addressLine1 || order.destinationAddress` (about line 286) and does the same in the Excel export (about line 768).
- `addressLine1` is the neighbourhood; the detailed address is `addressLine2`. City and district are separate fields.

## What to do

- Include both parts, without repeating text; fall back cleanly when `addressLine2` is empty.
- Make sure long Arabic text wraps and still fits one label.

## Files

- `backend/src/modules/oms/oms-waybill.service.ts` (address lines only) and `oms-waybill*.unit.spec.ts`

## Done when

- PDF and Excel show the full address for short, long and empty cases.

## Merge order and conflicts

- Merge early: issue 07 changes another function in this file.
