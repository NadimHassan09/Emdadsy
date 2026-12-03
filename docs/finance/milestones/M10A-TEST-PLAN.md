# Milestone 10 part A: Settlement foundation (behind the go-live switch)

Leaves: **FIN-0212** (go-live switch), **FIN-0092** (settlement and line model), **FIN-0093** (one active
line per item), **FIN-0095** (add and remove lines), **FIN-0096** (custom lines), **FIN-0097** (net and
sign), **FIN-0098** (Draft -> Issued -> Settled, immutable), **FIN-0099** (correction lines),
**FIN-0100** (cancel), **FIN-0101** (Settled is never undone), **FIN-0102** (Issued edits with reason and
history), **FIN-0103** (no carried-forward amounts), **FIN-0104** (source changes after inclusion),
**FIN-0105** (settling settles and locks the COD), **FIN-0106** (Available -> Pending refused while on a
line), **FIN-0214** (shipping-fee edit in a settlement); plus D-041 item 1 (FIN-0189).

Out of scope: **FIN-0094** (draft builder) needs Milestone 9 eligibility and is part B. Part A defines the
boundary `EligibilitySource` (`backend/src/modules/settlements/eligibility-source.ts`); the default source
offers nothing, so in the app only custom and correction lines can be added until part B. The database
cases use a small test source (an OMS order with an Available COD).

Status: implemented 2026-12-03 under the working rule D-024; delegated decisions in DECISIONS.md D-070.
FIN-0092 and FIN-0093 are done; every other leaf is in progress because it depends on FIN-0094 (part B)
or, for FIN-0212, on Milestone 13 wiring the retired flows to the switch.

Schema (additive, migration `20270125120000_finance_m10a_settlements`): enums `settlement_status`,
`settlement_line_type`; sequence `settlement_number_seq`; tables `settlements`, `settlement_lines`,
`settlement_events` (all with finance RLS: policies, ENABLE, FORCE); `cod_records.settlement_id`,
`settled_at`, `settled_by`; triggers `fn_settlement_guard`, `fn_settlement_line_guard`,
`fn_cod_settled_guard`, `fn_cod_adjustment_settled_guard`.

## Test files

- Backend unit: `backend/src/modules/settlements/settlements.m10a.unit.spec.ts` (20 cases);
  `backend/src/modules/finance/finance-rls-tables.unit.spec.ts` (2 new FIN-0092 cases).
- Finance DB suite: `backend/src/integration-tests/finance/finance-m10a.cases.ts` (15 cases).
- Admin unit: `frontend/src/lib/settlements.m10a.unit.spec.ts` (7 cases).
- Browser flows: `frontend/e2e/flows/m10-settlements.spec.ts` (3 flows; `e2e-flows.sh` turns the switch on).

## Cases per leaf

| Leaf | Proven by |
|---|---|
| FIN-0212 | unit: off unless true/1/yes/on; off = 404 and nothing written; on = routes open, legacy writes refused (for M13). DB: switch off refuses and writes nothing, on creates a draft. Admin: menu hidden while off, shown to finance readers while on. Flow: the Settlements menu opens the list. |
| FIN-0092 | DB: a line keeps its amounts, COD, carrier cost and rule snapshot; RLS with a role without BYPASSRLS: a client reads only its own settlements, lines and history, a viewer reads the history. Unit: number format; client view has no carrier cost, rule snapshot or staff ids; RLS guard for the M10 tables. DB: an order that was ever on a settlement line cannot be deleted permanently (D-041). |
| FIN-0093 | DB: a second settlement is refused (409), and of two concurrent adds exactly one wins. Unit: P2002 becomes a clear 409. |
| FIN-0095 | DB: removing frees the item for another settlement; on Issued a reason is required and recorded. Flow: a line removed with a reason leaves the totals. |
| FIN-0096 | DB: reason required, 0 refused, sign decides who owes whom. Admin: amount rules. Flow: signed custom lines. |
| FIN-0097 | Unit: the $40 worked example, the all-returned example, rounding per line, removed lines ignored. DB: ten $10 CODs less $60 = $40. Admin: who-owes text. Flow: net 40.00, "Emdad owes the client $40.00". |
| FIN-0098 | Unit: allowed moves only; editable statuses. DB: Draft -> Issued -> Settled; settled settlement and lines refuse change and delete in SQL; empty issue and wrong moves refused; two status audit rows. Flow: settled with a payment reference, edit controls gone. |
| FIN-0099 | DB: correction line linked to a settled line with a reason; a line of an unsettled settlement is refused. |
| FIN-0100 | DB: cancel needs a reason, frees the lines, cancelled settlement never changes. Flow: Issued settlement cancelled with a reason. |
| FIN-0101 | Unit: no move out of Settled. |
| FIN-0102 | DB: the client sees nothing while Draft, sees Issued with its own sign and the history from issue on, never internal fields or another client's settlement. Admin: reason optional on Draft, required on Issued. |
| FIN-0103 | Unit: a settlement total is its own lines only. |
| FIN-0104 | DB: COD correction on a Draft refreshes the line; on Issued it is refused (Q-04); a fee change only flags an Issued line; settle refused while flagged; apply needs a reason; an item no longer eligible is flagged. Unit: Q-04 hook. |
| FIN-0105 | DB: after settling, the COD is settled with its link and time, the order follows; status change, correction, SQL update, adjustment insert and delete are all refused; a COD cannot become settled outside a Settled settlement. |
| FIN-0106 | Unit: refused on Draft and Issued with the settlement number. DB: refused while on the line, allowed after removal. |
| FIN-0214 | DB: reason required; line, net and margin follow; order shipping fee and manual-override breakdown updated; audit row; refresh keeps the edited fee; editable on Issued, refused on Settled. |

## Owner checklist (demo, switch on)

1. Finance > Settlements: the menu item shows (it does not show while the switch is off).
2. New draft for a client: the page opens as Draft with an STL number.
3. Add a custom line +50 "lost parcel" and -10 "extra pallets": Net 40.00, "Emdad owes the client $40.00".
4. A custom line without a reason cannot be added.
5. Issue: status Issued; Remove is disabled until a reason is typed.
6. Mark settled with a payment reference: status Settled with the reference; no edit, remove or cancel controls; history lists Settled.
7. Second draft: add lines, issue, remove one with a reason (history shows it), cancel with a reason: status Cancelled.
