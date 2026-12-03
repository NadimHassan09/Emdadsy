# Milestone 8: Billing plan

Leaves: **FIN-0063** (fee formula), **FIN-0062** (plan structure), **FIN-0064** (price fixed per order),
**FIN-0061** (plan required at company creation), **FIN-0066** (redesigned plan form), **FIN-0065**
(templates and New plan retired), **FIN-0068** (plan change mid-cycle), **FIN-0215** (suspended company
read only), **FIN-0070** (COD % fee), **FIN-0082** (cycles accumulate, never twice), **FIN-0083**
(subscription while suspended), **FIN-0069** (operational gate, first part), **FIN-0129** (admin plans
list and edit), **FIN-0144** (client billing page).

Status: implemented 2026-12-03 under the working rule D-024; delegated decisions in DECISIONS.md D-030.
Local Docker was down for the whole milestone, so every test ran in GitHub CI; the hands-on browser
check is still pending (see the checklist at the end).

Schema (additive, migration `20270105120000_finance_m8_billing_plan`): `billing_plans.cod_fee_percent`
(0 to 100); `billing_plan_fee_rules` (one row per plan and order type: base weight, base units, base
price, weight step and price, unit step and price); `billing_plan_changes` (old and new prices, warning,
`settlement_status`); `order_fee_snapshots` (one row per order: kind, metrics, fee, applied rule, COD %).

Row-level security (FIN-0211, D-030 point 11): `billing_plan_fee_rules` (with its own `company_id`),
`billing_plan_changes` and `order_fee_snapshots` get the standard policies, ENABLE and FORCE in the same
migration. Tests: unit `finance-rls-tables.unit.spec.ts` (M8 cases); DB "FIN-0211 a client principal sees
only its own company billing plan rows". Policies use `fn_finance_is_internal_role()` (exactly the
app's six internal roles; `finance_missing_values` moved to it by migration
`20270120120000_finance_rls_internal_roles`). Tests: unit "FIN-0211 the finance policy role list is exactly
the app internal roles"; DB "FIN-0211 without the RLS bypass, viewer and inventory_controller may write fee
rows and a client never reads another company" (temporary role, no superuser, no BYPASSRLS, dropped after).

Plans without rates (D-030 point 6): at start-up every active plan with no fee rules is listed once in
Finance > Needs attention (`billing_plan.fee_rules`), finance writers are notified, and saving the rates
closes the marker. Tests: DB "FIN-0062 an active plan without order fee rates is listed once..."; admin
"FIN-0062 a plan without order fee rates in Needs attention links to its plan edit page".

Rules live in `backend/src/modules/billing/plan/plan-rules.ts` (pure) and
`backend/src/modules/billing/plan/plan-store.ts` (database, inside the caller's transaction).

---

## FIN-0063 Fee formula
**Change.** `fee = base price + started weight steps x weight step price + started unit steps x unit step
price`, where a started step is charged in full (`ceil(over / step)`), and weight = sum(product weight x
quantity), units = sum(quantity). Rounded half-up to 2 decimals (FIN-0005).
**Tests.** Unit `plan-rules.unit.spec.ts`: exactly at base, one gram over, one unit over, both add, exact
step boundary, no step size, metrics, unmeasured product, rounding.

## FIN-0062 Plan structure
**Change.** One plan: subscription per cycle, cycle length, COD % and one rule per order type (inbound,
outbound, OMS). The API refuses a missing rule, negative amounts, a COD % above 100, fractional units and
a step price without a step size.
**Tests.** Unit `plan-rules.unit.spec.ts` (FIN-0062 cases).

## FIN-0061 Plan required at company creation
**Change.** `POST /companies` needs `plan`; the company, plan, three rules, first cycle and a
`finance.plan.created` audit row are written in one transaction. The admin New company form contains the
plan form. `POST /billing/plans` still works for a company without a plan (the e2e setup uses it).
**Tests.** DB "FIN-0061 a company cannot be created without a valid plan..."; admin source check.

## FIN-0066 / FIN-0129 / FIN-0065 Admin pages
**Change.** One `PlanFields` form (subscription, cycle, COD %, seven fields per order type, no volume
fee) used by New company and Edit plan, validated like the API. The plans list shows Subscription, OMS
order fee and COD fee. Templates and New plan pages are removed and redirect.
**Tests.** Admin `m8-billing-plan.unit.spec.tsx`.

## FIN-0064 Price fixed when the order leaves the warehouse
**Change.** When an outbound becomes shipped or delivered (OMS sync choke point) or an inbound completes,
one `order_fee_snapshots` row stores the metrics, the fee, the rule used and the COD %. It is written
once (`skipDuplicates`), so a later plan edit never changes it. An OMS-linked outbound is charged as OMS.
**Tests.** DB "FIN-0064 the fee is fixed when the order leaves the warehouse...".

## FIN-0068 Plan change mid-cycle
**Change.** Saving changed prices asks for confirmation with the settlement warning, then records one
`billing_plan_changes` row (`pending`, consumed by Milestone 10) and a `finance.plan.changed` audit row.
Same prices: nothing recorded. Interim until Milestone 10 (D-030 point 5).
**Tests.** DB "FIN-0068 a plan price change records one pending settlement request..."; admin source check.

## FIN-0070 COD % fee
**Change.** `computeCodFee`: % x the current collected amount, only when Available, never on returned,
invalidated or cancelled orders. The settlement uses it in Milestone 10.
**Tests.** Unit `plan-rules.unit.spec.ts` (FIN-0070 cases).

## FIN-0082 / FIN-0083 Cycles
**Change.** Creating the next cycle is idempotent (running the processor twice renews once); each unpaid
cycle keeps its own subscription. A suspended company keeps accruing and stays suspended (renewal never
lifts or downgrades a suspension).
**Tests.** DB "FIN-0082 an expired cycle renews once...", "FIN-0083 a suspended company keeps accruing...".

## FIN-0069 Operational gate (first part)
**Change.** Active company + active plan may operate; a current cycle is no longer required. The cutover
branch stays for Milestone 13 (FIN-0173), so the leaf stays in progress.
**Tests.** Unit `billing-access.m8.unit.spec.ts`; DB "FIN-0069 an active company with an active plan...".

## FIN-0215 Suspended company read only
**Change.** Clients of a suspended company can sign in; their token is read only and every non-GET
request is refused with `COMPANY_SUSPENDED` except `/client/auth/`. Order, product and request creation
(portal, import, API key) is refused with the same message. The client portal shows "Account suspended
(read only)".
**Tests.** Unit `billing-access.m8.unit.spec.ts`; DB "FIN-0215 a suspended company cannot create
anything..."; client `m8-billing-plan.unit.spec.ts`.

## FIN-0144 Client billing page
**Change.** The client billing summary adds the rules per order type, COD %, next billing date and usage
since the cycle start (orders, units, weight, fees from the snapshots); carrier cost never appears. The
page shows a COD fee stat and a "Your order fees" card.
**Tests.** Unit `client-billing-plan.m8.unit.spec.ts`; DB "FIN-0144 the client billing page shows
rates..."; client `m8-billing-plan.unit.spec.ts`.

## Browser flow
`frontend/e2e/flows/m8-billing-plan.spec.ts`: create a company with its plan from Clients, New company;
edit a price and confirm the settlement warning; old template and New plan links redirect.

## Browser checklist (pending: local Docker down)
| Page | Steps | Expected |
| --- | --- | --- |
| Clients | New company, fill the plan, save | Company created; Billing plans lists it with its subscription, OMS fee and COD % |
| Clients | New company with an empty plan field | Field error, nothing saved |
| Billing plans, Edit | Change the OMS base price, Save plan | "Change the plan now?" warning; confirm saves and shows the settlement message |
| Billing plans, Edit | Save without changes | Saved, no warning |
| /billing/templates, /billing/plans/new | Open | Redirect to the plans list and to New company |
| Client portal, Billing | Open as the client | Rates per order type, COD fee, next billing date, usage; no carrier cost |
| Finance > Needs attention | Open with a plan that has no rates | Row "Billing plan order fee rates", link opens the plan edit page; saving rates closes it |
| Client portal (suspended company) | Sign in, try New order | Read-only banner; creation refused with the suspended message |
