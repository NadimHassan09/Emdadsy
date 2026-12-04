# Milestone 13 test plan: retirement and go-live

Leaves: FIN-0171, FIN-0172, FIN-0173, FIN-0174, FIN-0175, FIN-0069, FIN-0130, FIN-0145, FIN-0212.
Decisions: D-001, D-124 (owner); D-070; D-120 to D-123 (delegated, D-024).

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
| 1 | on | Admin menu | Look | No old Finance entry; Settlements, Carrier Costs, Billing (plans) present |
| 2 | on | Admin, /billing/invoices, /billing/charge-rules, /finance/payouts | Open by URL | Goes to Settlements |
| 3 | on | Admin dashboard and a plan page | Open | No revenue, invoice or overdue widgets; no Recent invoices table |
| 4 | on | Client menu, search and dashboard | Look | No Finances or Invoices entries; no invoice obligation card |
| 5 | on | Client, /finances and /invoices | Open by URL | Goes to Settlements |
| 6 | off | The same pages | Open | As before; no Settlements menu |
