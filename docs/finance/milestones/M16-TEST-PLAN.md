# Milestone 16: end-to-end scenarios and the parent nodes

Leaves: **FIN-0161..FIN-0169**. Then the integration test of every parent node.

Status: implemented 2026-12-04 under the working rule D-024. No owner questions.

## How the scenarios are run

- **Finance database suite** `finance-m16.cases.ts`: the whole application is booted as `main.ts`
  sets it up, and every step is the HTTP request a button, the client portal or a carrier sends.
  The only direct database write is the carrier shipment row, which only a live carrier creates.
- **Browser flows** `frontend/e2e/flows/m16-scenarios.spec.ts`: the scenario steps are clicked in the
  admin portal; the final settlement is read in both portals.
- Each scenario runs on its own new client: plan with subscription 10, fulfillment fee 1 per OMS
  order, inbound free, COD fee 10 %; shipping fee 3 per order. So each settlement is exact.

## Scenarios and expected numbers

Net is shown as the client reads it (+ = Emdad owes the client); the admin reads the opposite sign
(D-097 stages, D-100 signs).

| ID | Scenario | Page -> steps | COD | Charges | Client net | Admin net |
| --- | --- | --- | --- | --- | --- | --- |
| FIN-0161 | Return after delivery | COD page: Available. Order: Create return, Confirm return receipt. Settlements: build, issue, settle | 0.00 | 14.00 | -14.00 | 14.00 |
| FIN-0162 | Reverted return | Order: Create return, Confirm return receipt, Rollback to Out for Delivery, Mark delivered. COD: Available. Settle | 10.00 | 15.00 | -5.00 | 5.00 |
| FIN-0163 | Reverted delivery | COD: Available, then Pending (D-126). Order: Revert delivery (COD shows invalid), Mark delivered. COD: Available. Settle | 20.00 | 16.00 | 4.00 | -4.00 |
| FIN-0164 | Late or repeated webhook | Carrier sends delivered twice and an older in transit: one COD, order stays Delivered. Settle | 10.00 | 15.00 | -5.00 | 5.00 |
| FIN-0165 | Cancel and revert | Order: Cancel order (reason, Are you sure). Carrier delivered changes nothing. Settle: only the subscription. Order: Revert cancellation | 0.00 | 10.00 | -10.00 | 10.00 |
| FIN-0166 | Late order after a settled subscription | First settlement; then the second COD turns Available; second settlement has no subscription | 10.00 / 10.00 | 15.00 / 5.00 | -5.00 / 5.00 | 5.00 / -5.00 |
| FIN-0167 | Positive example | 10 orders of 10 USD COD, build, issue, settle. Carrier cost 20, margin 10 (database suite) | 100.00 | 60.00 | 40.00 | -40.00 |
| FIN-0168 | Everything returned | 3 orders: Failed Delivery, Return pending receipt, Confirm return receipt. Settle | 0.00 | 22.00 | -22.00 | 22.00 |
| FIN-0169 | COD settled through its settlement | COD page shows Settled and is read only; every way back is refused; totals unchanged | 10.00 | 15.00 | -5.00 | 5.00 |

## Parent integration cases

| Nodes | Case (database suite unless said) |
| --- | --- |
| FIN-0001 | roles, half-up rounding of the COD fee, audit rows, another client sees nothing |
| FIN-0010, FIN-0020, FIN-0021, FIN-0025 | admin and client creation store payment, COD and the same fee (or mark it) |
| FIN-0060, FIN-0075 | no client without a plan; a rate change never reprices a dispatched order; undelivered not eligible; suspended is read only |
| FIN-0090, FIN-0091, FIN-0120, FIN-0122, FIN-0140 | remove/add, custom line, fee edit, cancel after issue, rebuild, settle, correction, both exports |
| FIN-0040 | scenarios FIN-0161..0164 and FIN-0169 |
| FIN-0077, FIN-0195 | scenario FIN-0165 |
| FIN-0160 | the scenarios (database suite and browser flows) |

## Not closed by this milestone

The only blockers left are **FIN-0219** (remove carrier status polling) and **FIN-0220** (per-carrier
webhook switch), both D-023. They are not built here, so their area FIN-0198 and the root stay open.
They are assigned to the follow-up shipment-movement work in
`docs/issues/REMAINING-WORK-AGREED.md`, section 3.3.

## Walkthrough on the demo (2026-12-05)

The demo was rebuilt from this branch and the eight browser flows were run against it (real buttons,
both portals). For the webhook scenarios the demo backend got the test-only Fatih secret for the walk
and was restarted without it afterwards. Screenshots (outside the repository):
`D:/Emdadsy-work/m16-shots/` — `0161-admin` .. `0168-admin`, `0164-order`, `0165-settlement`,
`0165-reverted`, `0167-list`, `0167-dashboard`, `0169-cod`, and `admin-<id>` / `client-<id>` for each
settlement. FIN-0167 and the settled COD list were also opened in the built-in browser.

## Runs

See the Progress log entry of Milestone 16.
