# Milestone 10 part B: Draft builder (Milestone 9 eligibility feeds settlements)

Leaf: **FIN-0094** (draft builder per client with optional period). With it, the leaves that waited only
on FIN-0094 are done (D-109): FIN-0095, FIN-0097, FIN-0098, FIN-0100..FIN-0106, FIN-0128, FIN-0141,
FIN-0142, FIN-0214, FIN-0218, and (once Milestone 7 completed FIN-0186) FIN-0096, FIN-0099 and
FIN-0121. FIN-0212 stays in progress (Milestone 13).

Out of scope: the go-live switch refusing the retired invoice, ledger and payout writes (FIN-0212, M13).

Status: implemented 2026-12-04 under the working rule D-024; delegated decisions D-107..D-110. No schema
change.

What changed:
- `SettlementsModule` imports `FinanceModule` and binds `SETTLEMENT_ELIGIBILITY_SOURCE` to
  `Milestone9EligibilitySource` (D-107). The settlement module makes no eligibility or cancel check of its
  own: fixed prices come from the Milestone 8 snapshot of each order, cancelled orders and items on a line
  that is not removed are never offered (Milestone 9, FIN-0184), and the database refuses a second active
  line (FIN-0093).
- `POST /finance/settlements` takes `build: true`: the Draft gets every eligible item of the client in the
  period; items whose fee is not fixed are left out and counted (D-108). Admin: "Build from eligible
  items" next to "New draft" (which stays empty).
- A settlement period includes its last day (D-110, `settlement-builder.ts`).
- The source contract gains an optional `resolveMany`; Milestone 9 implements it, so add, refresh, issue
  and settle read eligibility once per call instead of once per line.
- "Items ready to settle" lists the amounts, highlights an item whose fee is not fixed, and has Select all.

## Test files

- Backend unit: `backend/src/modules/settlements/settlements.m10b.unit.spec.ts` (4 cases).
- Finance DB suite: `backend/src/integration-tests/finance/finance-m10b.cases.ts` (4 cases, real
  Milestone 9 source, Milestone 9 fixtures now exported as `eligibilityFixtures`).
- Admin unit: `frontend/src/components/finance/m10b-draft-builder.unit.spec.tsx` (3 cases).
- Browser flows: `frontend/e2e/flows/m10b-draft-builder.spec.ts` (2 flows).

## Cases per leaf

| Leaf | Proven by |
|---|---|
| FIN-0094 | unit: the builder takes every item except `fee_not_fixed`; the period's last day is included; the module injects Milestone 9 eligibility; many items resolve in one read. DB: a build adds the Available COD order (COD 20, fee 2 from the snapshot, shipping 4, COD fee 2), the dispatched outbound and the started cycle, not a Pending COD order, not the OMS outbound, not an unpriced item (counted); totals equal the lines; a second build finds nothing and adding an item on another draft is 409. DB: an earlier period leaves today out, a period ending today includes it. Admin: the build button and the API flag. Flow: build from the list page puts the new order on the draft with COD 10.00. |
| FIN-0095 | DB and flow: a removed line is ready to settle again. Admin: the panel shows amounts, flags an unpriced item, Select all. |
| FIN-0104 | DB with the real source: a changed shipping fee refreshes a Draft line, flags an Issued line, refuses settle, and "Apply source change" updates it. |
| FIN-0105, FIN-0106 | DB: a COD on a draft cannot go back to Pending; settling settles the COD with the settlement link; neither the order nor the subscription cycle is eligible again. Flow: item added from the panel, issued and settled. |
| FIN-0128 | Flow: the COD page filtered to Settled links the COD to its settlement number and opens it. |
| FIN-0141 | Flow: the client opens the settled settlement and sees the order line, without carrier cost or margin. |

The other leaves completed by D-109 keep their Milestone 10 part A and Milestone 11 tests.

## Owner checklist (page -> steps -> expected)

1. Admin -> COD -> set a delivered COD Available.
2. Admin -> Settlements -> choose the client -> "Build from eligible items" -> a Draft opens with that order
   (COD, fulfillment, shipping, COD fee from the fixed price) and the other eligible items; the toast says
   how many were added and how many were left out (fee not fixed).
3. Remove the order line -> it appears under "Items ready to settle"; tick it -> "Add selected" -> it is
   back.
4. Issue -> enter a payment reference -> Mark settled -> the COD page (Settled) links the COD to the
   settlement; the client portal shows the order line in the settlement.
5. "Build from eligible items" again for the client -> nothing already settled or on another draft comes
   back.

## Follow-up: no plan rule is never eligible (D-111)

Orders whose fee was fixed without a rule are left out by eligibility itself and listed with the type;
saving the plan's rates fixes them. Tests: 2 unit cases (`eligibility-rules.unit.spec.ts`) and 1 DB case
(`finance-m10b.cases.ts`). The browser flows' setup saves explicit zero rules on the seeded Acme plan.
