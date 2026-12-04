# Milestone 13 test plan: retirement and go-live

Leaves: FIN-0171, FIN-0172, FIN-0173, FIN-0174, FIN-0175, FIN-0069, FIN-0130, FIN-0145, FIN-0212.
Decisions: D-001, D-070 (owner / M10); D-120 to D-123 (delegated, D-024).

## Tests

- Backend unit `common/finance/go-live-retirement.unit.spec.ts`: switch default; every retired write
  route carries the gate; plans and carrier costs stay open.
- Finance database cases `finance-m13.cases.ts`: no invoice created or overdued; no ledger account,
  balance or transaction written; the operational gate with the switch on and off.
- Admin unit `m13-legacy-finance.unit.spec.tsx`, client unit `m13-client-retirement.unit.spec.ts`.
- Browser flows `e2e/flows/m13-retirement.spec.ts` (switch on).

## Owner checklist (page -> steps -> expected)

| # | Switch | Page | Steps | Expected |
| --- | --- | --- | --- | --- |
| 1 | on | Admin, Billing > Invoices | Open | "Read-only history" notice; old invoices listed; no Charge rules or New on-demand invoice buttons |
| 2 | on | Admin, /billing/invoices/on-demand | Open | Storage information only; no Preview |
| 3 | on | Admin, /billing/charge-rules | Open | "This page is retired" with a link to Settlements |
| 4 | on | Admin, Finance > Payouts and Client accounts | Open | Notice; no Approve, Record Paid, Adjust or Manual Adjustment |
| 5 | on | Client, Finances | Open | Notice; history shown; no Request Payout |
| 6 | on | Client, Invoices | Open | Notice; old invoices readable |
| 7 | off | The same pages | Open | No notice; buttons as before; no Settlements menu |
