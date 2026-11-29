# Net credit and debit in Billing totals

| | |
|---|---|
| Owner | Member 1 |
| Priority (from the PDF) | 3 |
| PDF source | Row 16, part 3 |
| Why this owner | Needs the billing and finance model. |

## Client's wording (Arabic)

> التأكد من إظهار صافي الدائن والمدين في إجمالي شاشة Billing.

## Requirement

The Billing screen total must show the net credit and debit.

## What the code does today

- Billing screens: `frontend/src/pages/billing/`, `client-frontend/src/pages/BillingPage.tsx`; finance data in `backend/src/modules/financial/` and `backend/src/modules/billing/`.
- A text search of the admin billing pages found no credit/debit net total.

## What to do

- Define the formula, compute it in the backend, show it.

## Files

- `backend/src/modules/billing/`, `backend/src/modules/financial/`, `frontend/src/pages/billing/`, `client-frontend/src/pages/BillingPage.tsx`

## Done when

- The total matches the ledger for test clients.

## Merge order and conflicts

- Member 2 restyles `BillingPage.tsx` only after this issue merges (member-two/02, PR 2b).

## Questions to settle before coding

- Which screen (admin, client or both) and what exactly is netted (invoices, payments, COD)?
