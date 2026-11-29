# Remove "Paid out by QR" and add confirmations

| | |
|---|---|
| Owner | Member 2 |
| Priority (from the PDF) | 2 |
| PDF source | Row 13, removal and confirmations (library and list are issue 06; status lock is member-one/02) |
| Why this owner | Removing one scan action and adding confirmation dialogs. |

## Client's wording (Arabic)

> مع حذف Paid out by QR وإضافة نوافذ تأكيد.

## Requirement

Remove the "Paid out" scan action and add confirmation windows for status changes by scan.

## What the code does today

- `frontend/src/pages/OmsCodReturnsPages.tsx` renders one scan button per COD status (about line 618), including `paid_out`.
- It posts to `/cod/status-by-scan` (`backend/src/modules/cod/cod.controller.ts`).
- Order status scans on the orders list apply immediately.

## What to do

- Remove the paid-out scan button and refuse `paid_out` on the scan endpoint.
- Add confirmation in the pages' scan handlers, not inside the scan modals.

## Files

- `frontend/src/pages/OmsCodReturnsPages.tsx`, `frontend/src/pages/OmsOrdersListPage.tsx`, `backend/src/modules/cod/`

## Done when

- Paid out cannot be set by scan; manual payout still works.

## Merge order and conflicts

- Do after issue 06 (scan modals). Put the confirmation in the pages' scan handlers.
- Merge before member-one/02 (orders list, `cod/`) and member-one/05 (`OmsCodReturnsPages.tsx`).

## Questions to settle before coding

- Confirm per scan, or once for the whole scanned list?
