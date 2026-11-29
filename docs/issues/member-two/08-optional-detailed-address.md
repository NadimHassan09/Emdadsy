# Make the detailed address optional

| | |
|---|---|
| Owner | Member 2 |
| Priority (from the PDF) | 2 |
| PDF source | Row 11 (printing the address is issue 05) |
| Why this owner | Removing a validation rule from the places listed below; no workflow knowledge needed. |

## Client's wording (Arabic)

> تسهيل العنوان التفصيلي والبوليصة: إلغاء شرط الحد الأدنى (10 أحرف أو كلمات) في حقل Address Detailed والسماح بتركه فارغاً.

## Requirement

Remove the 10-character minimum on the detailed address and allow it to be empty.

## What the code does today

- Backend: `backend/src/modules/oms/dto/oms-order.dto.ts` (about line 107), `backend/src/modules/client-portal/oms/dto/create-client-oms-order.dto.ts` (about 75-78), `backend/src/modules/oms/oms-orders.service.ts` (about 473-481 and 1395-1405), `backend/src/modules/client-portal/order-import/oms-client-import.service.ts` (about 196-204) and the template note in `import-template-xlsx.ts` (about 317).
- Frontend: `frontend/src/pages/OmsOrderCreatePage.tsx` (about 319), `frontend/src/components/oms/OmsOrderFormModal.tsx` (about 216-245), `frontend/src/components/oms/OmsSingleShippingModal.tsx` (line 95), `client-frontend/src/pages/CreateEcommerceOrderPage.tsx` (about 276-400).
- `resolveSyriaAddress` already accepts an empty street. `backend/src/modules/shipping/shipping.service.ts` (about line 401) requires one in one path.

## What to do

- Remove the rule everywhere listed, including the external API path.
- Check each carrier request builder with an empty street using its test fixtures; send a fallback (neighbourhood and city) where a street is required. Ask Member 1 if a carrier rule is unclear.

## Files

- The files listed above

## Done when

- Orders save with an empty detailed address from admin, client, import and API; carrier fixtures still build a valid request.

## Merge order and conflicts

- **Merge this first of all.** `oms-orders.service.ts`, `shipping.service.ts` and the order forms are changed later by Member 1, and `order-import/` by issue 04.

## Questions to settle before coding

- Does Babel (or any carrier) reject a shipment without a street?
