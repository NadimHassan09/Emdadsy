# Milestone 5: shipping fee and carrier cost

Leaves: **FIN-0022, FIN-0023, FIN-0024, FIN-0031, FIN-0026..FIN-0030, FIN-0032, FIN-0033, FIN-0035,
FIN-0213, FIN-0036, FIN-0037, FIN-0038, FIN-0039**.

Status: implemented locally 2026-12-03 under the working rule D-024. No owner questions were needed:
FIN-0023 ("fix it: custom thresholds are saved and used", P10) and Q-38 ("the admin enters the SYP
rate by hand", D-023) were already answered. The delegated decisions are listed at the end and in
DECISIONS.md D-029.

Rules as before: tests first, node ID in every test name, own database (`wms_m5`), PR to `develop`.

---

## Shipping Fee Rates page tells the truth (FIN-0022, FIN-0023)
**Change.** The page no longer starts with invented values (10 kg, +$1 per 5 kg). Settings the
backend does not have are shown as **Not configured** and the calculator lists which ones are
missing (`frontend/src/lib/shipping-fee-rates.ts`). A pricing group may have its own weight policy
(included kg, increment kg, charge per increment): new columns on `shipping_fee_groups`; the drawer
sends and loads them; the fee calculation uses the group's own policy when all three are set,
otherwise the global one (`weightRuleFor` in `shipping-fee.calculator.ts`). A group keeps all three
or none.
**Tests.** Admin `shipping-fee-rates.unit.spec.ts` (not configured, missing list, request body);
backend `shipping-fee-policy.unit.spec.ts` (group vs global, all-or-none, no invented rule).

## Fee never blocks; every skip is recorded (FIN-0024, FIN-0031, FIN-0033)
**Change.** `ShippingFeeService.syncClientRate` never throws on configuration problems. When the fee
cannot be calculated (no_configuration, weight_settings_incomplete, no_rate, missing_weight,
currency_mismatch) the order gets fee 0 and a missing-value marker (`oms_order.shipping_fee`) whose
**reason** is stored (new column `finance_missing_values.reason`); finance staff are notified and the
order is listed on **Finance > Needs attention**. A fee a staff member already entered is kept. A
later successful calculation closes the marker. The fee currency is USD only: saving another
currency is refused.
**Tests.** DB `finance-m5.cases.ts`: incomplete settings approve with fee 0 + marker + notification;
one case per skip reason. Unit: USD only.

## Same fee step on every entry point (FIN-0026..FIN-0030)
**Change.** Admin create, client portal, client Excel import, admin CSV import and the external API
all reach `OmsOrdersService.create`, which runs the shared fee step (not fixed at creation). The
client and the import file can never set a fee.
**Tests.** Unit regression guards: `oms-orders-validation-parity.unit.spec.ts` (FIN-0026, failed
before: admin create fixed the fee at creation), `oms-fee-entry-points.unit.spec.ts` (FIN-0027,
0029, 0030), `m2-04-import.unit.spec.ts` (FIN-0028). The fee step itself is covered by the DB cases
above and FIN-0032.

## Fee fixed when the order leaves the warehouse (FIN-0032, D-004)
**Change.** Create, approve and edits recalculate the fee; it is fixed (`clientShippingRateAppliedAt`)
when the order becomes shipped (outbound dispatch), even when it is 0 with a marker. After that a
rate change never changes the order fee.
**Tests.** DB: recalculated before dispatch, fixed after, later rate change ignored.

## One effective carrier cost, SYP with the admin's rate, margin (FIN-0035, FIN-0213, FIN-0038)
**Change.** `backend/src/common/finance/carrier-cost.ts`: the effective cost is the manual cost when
one was entered, otherwise the carrier value; older manual values kept in the shipment metadata are
still read. A missing cost is reported, never 0. An SYP cost keeps its SYP amount and gets a USD
equivalent only from the admin's rate (SYP per 1 USD, same pound unit as the amount) and its date;
the USD value is stored next to it (`carrier_shipments.cost_usd`). Margin = fee - cost, with a loss
flag. The order page (admin only), on-demand billing and the margin all use it; client responses
never carry cost, rate or margin. The order page shows the effective cost, the margin and an **Edit**
button (super_admin, wh_manager) to enter a USD or SYP cost with rate, or only the rate.
**Tests.** Unit `carrier-cost.unit.spec.ts` (manual wins, legacy read, missing, SYP with and without
rate, client scrub, margin 3 - 2 = 1 and x10, loss). DB: SYP cost keeps both values. Admin:
`carrierCostLine`.

## Carrier cost updates idempotent; missing cost flagged (FIN-0036, FIN-0037)
**Change.** The webhook cost update moved to `shipping/carrier-cost.store.ts`: the same event never
applies twice, an older event never overwrites a newer value, a manual cost is never replaced (the
carrier value is still recorded). When an order with a carrier shipment leaves the warehouse with no
cost (or an SYP cost without a rate) it gets a `oms_order.carrier_cost` marker; entering the cost or
rate closes it. Needs attention can bulk-correct it with a USD value.
**Tests.** DB: repeated, older and manual cases; missing cost flagged at dispatch and closed.

## Manual edits need a reason and are audited (FIN-0039)
**Change.** Adjusting a shipping fee or a carrier cost needs a reason (3+ characters) and writes one
finance audit row (`finance.shipping_fee.adjusted`, `finance.carrier_cost.adjusted`) with who, when,
why, before and after. The edit modals require the reason.
**Tests.** DB: refused without reason (nothing changes), audited with reason. Admin: reason rule.

---

## Delegated decisions (D-024, recorded as D-029)
1. The group's area category is a display label only; a group has its own weight policy when all
   three values are set, otherwise the global one.
2. A fee entered by staff is kept when the calculation is skipped; the fee is fixed at dispatch even
   when it is 0 with a marker.
3. A missing carrier cost is flagged at dispatch only for orders with a carrier shipment; the marker
   closes itself when the cost (or rate) arrives.
4. The admin's SYP rate uses the same pound unit as the carrier amount; billing falls back to the
   old platform rate for a carrier SYP cost without an admin rate until FIN-0221 retires it.
5. The block on edits once an order is in a Settled settlement comes with settlements (Milestone 10);
   until then edits are allowed with a reason and audit.
6. Entry points are verified by unit regression guards plus the shared DB fee-step tests.
7. Existing adjust-fee tests got a reason added (no assertion removed); the bulk fee edit needs a
   reason per row or a common one.

## Browser check (2026-12-03, private stack on wms_m5)
Every checklist item was clicked through in the admin app and the client portal (own API, admin
and client containers on `wms_m5`; the shared demo was not touched). Five problems were found and
fixed, each with a test written first:
1. **FIN-0022**: Cancel in the weight-settings dialog left the unsaved currency (EUR) on the page.
   The dialog now reloads the saved values when it closes.
2. **FIN-0031**: Needs attention did not say why a fee was missing, and the notification showed
   codes (`weight_settings_incomplete`). The page has a **Why** column and the notification is
   plain words (`missing-reasons.ts`, `missingValueReason`).
3. **FIN-0035**: the client order timeline listed the carrier cost edits, and their payload carried
   the USD cost, the SYP amount and the rate. The client scrubber now drops carrier-cost events and
   any key containing `carrierCost`.
4. **FIN-0038**: a loss was written `$-2.00`; it is now `-$2.00 · loss`.
5. **FIN-0023**: the example of an empty custom policy read `+$ per kg started`; it now says
   **Not configured**.

Not clicked in the browser: a calculated (not staff-entered) fee staying fixed when the rate
changes after dispatch. The database test FIN-0032 covers it.

## Owner checklist (page -> steps -> expected)
Logins: admin `superadmin@emdad.example`, client `client@acme.example` (demo password).

| # | Page | Steps | Expected |
|---|------|-------|----------|
| 1 | Shipping > Shipping Fee Rates | Open the page with no weight settings saved | Weight policy shows **Not configured**; no 10 kg / +$1 per 5 kg anywhere; the calculator lists the missing settings |
| 2 | Same, Global Weight & Currency Settings | Change the currency to EUR, press Cancel | The page still shows USD (nothing unsaved stays) |
| 3 | Same dialog | Save with currency EUR | Refused: "Shipping fees are charged in USD only" |
| 4 | Same dialog | Save 3 kg included, 1 kg step, $0.5 per step | Table shows "Up to 3 kg, +$0.5 per started 1 kg" |
| 5 | Add rate group | Acme, Damascus, base $4, Weight policy: Custom 2 kg / 1 kg / $1; save; reopen | Row says "Custom: Up to 2 kg, +$1 per started 1 kg"; the reopened drawer is still Custom 2 / 1 / 1 |
| 6 | Same drawer, Weight policy step | Empty the custom fields | Example says **Not configured** (never "+$ per kg") |
| 7 | Test a delivery price | Acme, Damascus, 5 kg | $7.00 (4 + 3 started kg x $1) |
| 8 | OMS > New order (no weight settings saved) | Create and approve an order | Not blocked; fee 0 |
| 9 | Finance > Needs attention | Filter shipping fee | The order is listed; **Why** says "The global weight policy is not configured"; the bell notification says it in words |
| 10 | Order before dispatch | Save weight settings, edit the order | Fee recalculated; the Needs attention row closes |
| 11 | Order detail, shipping fee Edit | Change the fee without a reason, then with "Agreed with client" | Save disabled without a reason; with it the fee changes and Audit logs show before, after and the reason |
| 12 | Order detail, carrier cost (carrier sent 300 SYP) | Look at Actual carrier cost | "300.00 SYP · rate needed" |
| 13 | Carrier cost Edit | Enter only the rate 120 with a reason | "$2.50 (300.00 SYP at 120 SYP/USD, date) · carrier"; margin = fee - 2.50 |
| 14 | Carrier cost Edit | Enter $9 USD with a reason (fee 8) | "$9.00 · manual"; margin "-$1.00 · loss" in red |
| 15 | Dispatch an order that has a carrier shipment but no cost | Plan, pick, ship, dispatch | Order shipped; Needs attention lists the carrier cost, Why "The carrier has not sent a cost"; a bulk correction of $3 closes it |
| 16 | After dispatch | Change the rate group price | The shipped order's fee does not change |
| 17 | Client portal > the same order | Open the order page and its timeline | The shipping fee shows; no carrier cost, rate, margin or carrier cost events anywhere |
