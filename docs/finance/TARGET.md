# Target: Finance, Billing and COD

Phase 1 of the [methodology](METHODOLOGY.md). What the system must do, independently of the
current code. Every statement is an owner `requirement` (ID `R-###`) or an `approved` decision in
[DECISIONS.md](DECISIONS.md). Anything not confirmed is an open question (section 8), never a rule.

> Status: **defined, under review** (2026-12-01; P3..P6 decisions added the same day).
> Sources: **P2** = the owner's Finance Business Model (Prompt 2, 2026-12-01, authoritative);
> **K** = earlier owner rules kept in `D:\Emdadsy-finance-knowledge\FINANCE-KNOWLEDGE.md`
> (still valid unless P2 says otherwise; differences are open questions, section 8).
> **P3** = the owner's message of 2026-12-01 approving D-001 and clarifying COD status management.
> **P4** = the owner's answers to D-002, D-006 and D-007 (2026-12-01), including the cancellation rule.
> **P5** = the owner's clarifications of 2026-12-01 on the meaning of Cancelled (D-012) and on client
> cancellation (Q-24).
> **P6** = the owner's message finalising D-012..D-015, Q-27 and Q-28 (2026-12-01).
> **P7** = the owner's approval of D-016 with the webhook clarification (2026-12-01).
> **P8** = the owner's answers to the analysis-exit questions (2026-12-02): D-008, D-009, D-018, D-019.
> Where P4 differs from K ("cancelled is only used inside the warehouse"), P4 applies.
> Screenshots supplied with P2 are references, not specifications.

## 1. Business outcome

A reliable, auditable, integrated COD, Billing and Settlement system that correctly calculates all
financial obligations and balances for every future client and every future eligible order.
For every client, at any time, Emdad and the client can see the same numbers: which COD Emdad
collected for the client, which charges Emdad made and why, what was settled, and who owes whom.
Every amount is traceable to an order, a billing cycle, a fee rule or a correction, nothing is
charged or settled twice, and a settled statement never changes.

## 2. Actors and what each may see or do

| Actor | Portal | May see | May do |
| --- | --- | --- | --- |
| Finance-authorized admin (super_admin, wh_manager, finance; D-007) | Admin | All clients: COD, plans, shipping fee rates, carrier cost, margin, settlements in every state, settlement requests, finance dashboard | Correct COD (with reason), confirm Pending to Available, edit plans, create / edit / issue / settle settlements, add custom and correction lines, handle settlement requests |
| Other admin staff | Admin | viewer: finance pages read only; wh_operator: COD records (D-019); inventory_controller: no finance access (D-007) | Operational order work, including cancelling with a reason (R-032); wh_operator also switches COD Pending <-> Available (D-019) |
| Client user | Client | Own company only: own COD (original, current, status), own plan (informational, no carrier cost), own Issued and Settled settlements (client sign convention) | Read only; request a settlement (one active request at a time) |
| Carrier (Babel Express, Sila) | Webhook / integration | n/a | Report shipment status and carrier cost |
| System (scheduled jobs) | n/a | n/a | Billing cycle roll-over, notifications |

R-001 (P2) Authorization is enforced by the backend for every financial read and write, not only
by hiding UI. A client can never read another client's data, drafts, carrier cost or margin.

## 3. Financial entities

| Entity | Meaning | Created by | States / values |
| --- | --- | --- | --- |
| COD record | Cash the carrier collects for the client on a delivered COD order | System, when an OMS order is delivered | Pending (not yet received from the carrier) <-> Available (received by Emdad), changed by staff; Settled / paid out only as a consequence of its settlement reaching Settled (never set by hand); invalidated by a delivery revert; cancelled by a return; keeps an original and a current amount |
| Billing plan | The client's price agreement | Admin, at company creation (required) | Subscription + cycle, fulfillment fee rules per order type, COD fee % |
| Subscription cycle | One period of the fixed subscription | System per configured cycle | Unsettled -> included in a settlement -> settled (never charged again) |
| Fulfillment fee | Plan fee for an inbound, outbound or OMS order (base threshold + increments by weight and units) | Calculated from the plan in force at the preserved moment (Q-08) | Chargeable / not chargeable (W-05) |
| Shipping fee | Emdad's delivery charge to the client, from Shipping Fee Rates | Calculated per OMS order | Amount per order |
| Carrier cost | What the carrier charges Emdad; internal | Carrier report or admin | Never visible to clients |
| Margin | Shipping fee minus carrier cost | Derived | Admin only |
| COD fee | Plan percentage applied to collected COD | Derived | Only on delivered, collected COD; never on returns |
| Settlement | A financial statement for one client: COD minus Emdad charges | Admin (draft) | Draft -> Issued -> Settled |
| Settlement line | One traceable item: inbound, outbound, OMS order, subscription cycle, custom, correction | Draft builder or admin | Included / removed (draft and issued only) |
| Correction entry | A change to a settled amount, linked to the original, with a reason | Admin | Model to be approved (Q-14) |
| Cancelled OMS order | An invalid order, created by mistake: treated as if it never existed (R-033a) | Client (before approval) or staff (with reason) | No COD, no fees, no settlement, no carrier loss; may be permanently deleted (R-036) |
| Returned OMS order | A genuine order that entered the shipping process and came back (R-033a) | Return workflow | Fees chargeable, no COD, no COD fee (R-063) |
| Settlement request | A client's request that Emdad prepares a settlement | Client | pending, reviewed, rejected, completed (Q-17) |
| Resource volume | Reserved volume plus current consumption from stock | Plan + inventory | Conversion from weight not defined (Q-20) |

## 4. Workflows

### W-01 COD lifecycle
- **Trigger and entry points:** an OMS order reaches Delivered through any path (admin status
  change, bulk status change, carrier webhook, scan, import of statuses if any).
- **Actors:** system; finance admin; client (read only).
- **Inputs:** the order's COD amount and currency; the payment method.
- **Steps and state transitions:**
  - R-010 (P2) Delivered -> a COD record is created. Orders not delivered, or cancelled before
    delivery, have no active COD.
  - R-011 (P2, P3) Authorized administrators and employees change a COD between Pending and
    Available **in either direction** on the admin COD page. Pending = Emdad has not yet confirmed
    receiving the amount from the carrier; Available = Emdad received it and it may be considered
    for settlement. Pending -> Available asks for confirmation in a dialog (P2).
  - R-017 (P3) There is **no manual Paid Out** action, on the COD page or anywhere else (single,
    bulk, scan, API). A COD becomes settled / paid out automatically when the settlement that
    includes it reaches Settled. Paid out is not an editable COD status but a financial consequence
    of the completed settlement, which is the authoritative proof. The COD page reflects that link
    (which settlement settled it) instead of letting staff bypass the settlement workflow.
    Representation: D-010 (approved): a system-written `settled` status linked to the settlement
    line, set in the same transaction as the settlement becoming Settled, guarded by the database.
  - R-018 (P3) A COD included in a Settled settlement can never be moved back to Pending or
    Available, or otherwise changed in a way that alters or invalidates that settlement. Its status
    history and the settlement audit trail are preserved. While its settlement is only Draft or
    Issued, moving it from Available to Pending is refused until the admin removes its line from that
    settlement (D-011, approved).
  - R-012 (P2) Delivery revert -> the COD is invalidated, its audit history is kept (never
    destroyed). D-002 (approved): the same record is marked invalidated and reactivated as Pending
    if the order is delivered again.
  - R-013 (P2) Return -> the COD is cancelled and excluded from totals. A return revert restores it
    according to the order's current state.
  - R-014 (P2) The record keeps an original amount and a current amount. An authorized admin may
    correct the current amount with a reason (effect on available, issued and settled amounts:
    Q-04).
  - R-015 (P2) Partial delivery or partial return: if the application supports it, COD is the
    delivered portion only. No new workflow is invented (Q-05). Normal business is one product per
    order.
  - R-016 (K) Every order has a payment method; COD amount 0 and COD fee 0 only for non-COD payment
    methods. A delivered COD order always has a COD record.
- **Outputs:** COD record with original, current, status and audit trail; admin COD page; client
  COD page (read only).
- **Financial consequences:** Available COD on a delivered order is owed to the client until
  settled. Pending COD is never counted as available.
- **Rules and limits:** invalid COD (on cancelled or returned orders) is easy to find and never in
  totals (R-064).
- **Source:** P2 "COD", K section 2.

### W-02 Billing plan
- **Trigger and entry points:** company creation (admin); plan edit (admin); client billing page
  (read only).
- **Steps:**
  - R-020 (P2) Every client has a plan; the plan is required when the company is created.
  - R-021 (P2) The separate "New Plan" / "Template" workflow is removed if it is not needed (Q-07).
  - R-022 (P2) A plan holds: a fixed subscription per configurable cycle; inbound, outbound and OMS
    fulfillment fee rules, each with its own base weight, base units, base price, weight increment
    (step and price) and unit increment (step and price); a COD percentage fee.
  - R-023 (P2) The price that applies to an order is preserved at order creation or completion
    (Q-08), so later plan edits never change past charges.
- **Outputs:** client billing page shows rates, cycle, next billing date and usage; never carrier
  cost; no editing.
- **Source:** P2 "Billing".

### W-03 Fulfillment fee eligibility
- R-030 (P2, P4) An OMS / outbound fulfillment fee becomes chargeable when the order leaves the
  warehouse into delivery, and stays chargeable whether it is then delivered or returned. It is not
  chargeable if the order is cancelled, whether before leaving or after (P4, R-033). The exact
  transition is to be identified (Q-09).
- R-031 (P2) Inbound and outbound orders are eligible for settlement when operationally complete.
- R-032 (P4, P6) An authorized administrator or employee may cancel an OMS order at any stage before
  delivery (Q-29 for Delivered), including Shipped and Out for Delivery, **even when a carrier
  shipment is still associated with it**; the system never blocks the cancellation because of the
  carrier's state. Every staff cancellation shows an explicit confirmation dialog and requires a
  reason; the reason is stored in the order history and shown next to the cancelled order in the
  Admin OMS Orders page. Cancel records the internal decision that the whole OMS transaction is
  invalid; the carrier shipment state is recorded separately (D-012).
- R-033 (P4) A cancelled OMS order is never eligible for settlement, whatever stage it was cancelled
  from: it contributes no COD, no COD fee, no fulfillment fee and nothing else to any settlement.
  This is an intentional rule, not an exception; the reason is the audit trail.
- R-033a (P5) **Cancelled** means the order was invalid or created by mistake and is treated as if it
  never existed. **Returned** means a genuine order that entered the operational shipping process and
  came back. A genuine order handed to a shipping company that is refused or sent back is processed
  through the return lifecycle (return pending receipt, then returned when physically received).
  Cancel is used only when staff decide the whole transaction is invalid; that decision may be taken
  even while a carrier shipment exists (P6, R-032), and it is the employee's responsibility. This
  distinction holds throughout the system.
- R-034 (P5, P6) A cancelled order generates no COD and has no active COD eligibility, fulfillment
  fee, COD fee or settlement eligibility, and creates no client-facing obligation; its related
  financial records are invalidated consistently and enough history is kept to revert and audit. It is
  not automatically treated as an internal carrier loss. If an actual carrier cost or other financial
  consequence is discovered afterwards, it is handled only through an explicitly recorded adjustment
  or correction in a settlement with a description and reason; a cancelled order is never turned back
  into a billable order and no charge is added silently.
- R-035 (P5, answers Q-24) A client may cancel its own OMS order, without a reason, only before
  admin approval: while **Waiting for Confirmation** (`waiting_for_confirmation`, effectively a
  draft) and while **Waiting for Admin Approval** (`confirmed_waiting_for_admin_approval`; legacy rows
  `pending_approval`). After admin approval (`processing` and later) the client cannot cancel in the
  Client Portal; the client contacts the administration team and staff cancel under R-032. Client
  confirmation of an order requires an explicit "Are you sure?" step (single and bulk), because a
  confirmed order can still be cancelled by the client only until approval. An optional client
  reason may be offered but never required. The client can undo only cancellations initiated by that
  client, and only back into the two pre-approval stages; after approval the client can neither cancel
  nor undo in the Client Portal. Enforced in the backend (D-015).
- R-036 (P5, P6) An order must be cancelled before it can be permanently deleted. Deletion is allowed
  only when all hold: cancelled; never on any settlement line (including removed lines) and neither
  was its COD; no return of any kind; no live carrier shipment; no stock movement on its outbound
  order (Q-31). Only super_admin and wh_manager may delete; the Client Portal offers no permanent
  deletion. Deletion writes a permanent audit record (what was deleted, original cancellation reason,
  who deleted, deletion reason). No COD or dependent record is left orphaned: deleting the order
  removes the invalid transaction and its associated records from the operational system. A deleted
  order cannot be reverted; a new order must be created. Technical approach: D-014.
- R-037 (P5, P6) Reverting a cancellation reverses the cancellation operation and restores the
  transaction to its state immediately before cancellation, across related records: OMS order,
  outbound order, stock, COD (valid again only if it was valid because the order was delivered; an
  undelivered order never gets a COD from a revert) and every other related record. Cancel and revert
  are each one consistent transaction. Staff give a reason; the audit history is kept; records that
  are no longer valid or were changed independently are not restored blindly. The order then follows
  the normal lifecycle. A permanently deleted order cannot be reverted (D-013).
- R-038 (P6, answers Q-27) When an OMS order is cancelled after its outbound was dispatched, the stock
  is restored to the locations (and lots) it was taken from, through proper inventory movements with
  audit history, never by silently editing quantities. Reverting the cancellation returns inventory to
  its state immediately before the cancellation, without duplicate or inconsistent movements.
  Timing when the goods may still be with the carrier: Q-30.
- R-039 (P6, P7) A carrier cancellation (the carrier cancels its own shipment or cargo record) is a
  different operation from an internal cancellation and never by itself cancels the OMS order or
  restores stock as a cancellation. Carrier events are classified pre-handover / post-handover /
  ambiguous (D-016, approved).
- R-044 (P7) While the carrier manages a shipment, its status updates (webhooks and polling) are
  applied normally, including corrections of a previously reported Delivered and a later move into a
  return; they are not rejected because the order was Delivered before. Their consequences follow
  the normal lifecycle (D-002 for COD). Behaviour when that COD is already Available or on a
  settlement line: Q-33.
- R-045 (P7) From the Order Details page an authorized admin can disable carrier update processing for
  one shipment. Afterwards incoming carrier events no longer change that shipment or its OMS order;
  staff manage the status manually. Scoped to that shipment only; the event history is kept and who
  disabled it and when is recorded. Scope, roles and re-enable: Q-34.

### W-04 Shipping fee and carrier cost
- R-040 (P2) The client is charged Emdad's shipping fee from Shipping Fee Rates (destination, and
  weight and quantity where required).
- R-041 (P2) The carrier cost (Babel Express, Sila) is stored separately, is internal and is never
  shown to the client (no client API, page, export or settlement view exposes it).
- R-042 (P2) Margin = shipping fee - carrier cost, shown to admins only.
- R-043 (K) A shipping fee is calculated for every new order on every creation path; a missing
  value uses the safe default with a "was missing" marker and admin notification.

### W-05 COD percentage fee
- R-050 (P2) COD fee = plan percentage x collected COD (10% of $100 = $10). Which amount (original
  or current) and which status qualify: Q-10.
- R-051 (P2) No COD fee on returned orders.

### W-06 Settlement creation and eligibility
- **Trigger:** admin creates a settlement for one client, optionally for a date period (none = all
  eligible unsettled items) (R-060). A client settlement request (W-09) is a prompt, not creation.
- **Steps:**
  - R-061 (P2) The draft is built from eligible unsettled items; the admin reviews it and can add or
    remove eligible lines.
  - R-062 (P2) Line types: inbound, outbound, OMS order, subscription cycle, and other supported
    lines (custom, correction). Each line is traceable to its source and to the billing rule that
    produced its amount.
  - R-063 (P2) Eligibility:
    - inbound and outbound: operationally complete;
    - delivered OMS order: only when its COD is Available;
    - returned OMS order: fees only, after the return is received and complete; no COD, no COD fee;
    - cancelled OMS orders (cancelled at any stage, R-033) and still-processing OMS orders: never
      eligible;
    - subscription cycles: every unpaid cycle accumulates (months 1-3 can all go into one later
      settlement); a cycle in a Settled settlement is never included again.
  - R-064 (P2) Nothing is charged or settled twice.
- **Outputs:** settlement with lines, totals (COD, fees, net) and history.
- **Source:** P2 "Settlements", K sections 2-4.

### W-07 Settlement lifecycle and corrections
- R-070 (P2) Draft: admin only, never visible to the client.
- R-071 (P2) Issued: visible to the client; an authorized admin can still edit it until it is
  finalized; the client cannot modify it.
- R-072 (P2) Settled: immutable; a payment reference is recorded. The transfer happens outside the
  app (Vodafone Cash, InstaPay, bank); the app does not verify money.
- R-073 (P2) A Settled settlement is corrected only through a new settlement or a correction entry
  linked to the original, with a reason. The model is to be approved (Q-14).
- R-074 (P3, D-001) The settlement is the only system of record for what Emdad and each client owe
  one another. Cycle and on-demand invoices, client ledger balances and payout requests are retired
  from active financial operations: they no longer generate, calculate or independently represent
  new obligations; their historical records stay readable for reference and audit.
- R-075 (P3) When a settlement reaches Settled, every COD it includes is recognised as settled /
  paid out in the same step (R-017).

### W-08 Sign convention (presentation)
- R-080 (P2) Client view: positive = Emdad owes the client. Admin view: reversed, positive = the
  client owes Emdad. One underlying calculation; only the presentation differs. Applies to details,
  lists and dashboards.

### W-09 Request settlement (client)
- R-090 (P2) A client can request a settlement with an optional message. It creates an actionable
  admin notification and an entry in an admin queue.
- R-091 (P2) Only one active request per client at a time.
- R-092 (P2) Allowed only when new eligible unsettled items exist.
- R-093 (P2) States: pending, reviewed, rejected, completed (transitions and meaning: Q-17).

### W-10 Resource volume
- R-100 (P2) Resource volume = reserved volume plus current consumption, calculated from the
  products and quantities in stock.
- R-101 (P2) Dimensions may be impractical; an operational volume based on weight may be preferred,
  but no conversion factor is defined and none may be invented (Q-20).

### W-11 Admin pages
- R-110 (P2) Finance dashboard: Emdad owes clients (issued), clients owe Emdad (issued), available
  unsettled COD, pending COD, unpaid subscriptions, carried-forward amounts and adjustments, and a
  drafts/issued table (client, status, COD, fees, net). Drill-down; no double counting; pending
  never confused with available.
- R-111 (P2) Settlements: list filtered by client and status; create; details with included orders,
  fees, other lines, corrections and history; totals for COD, fees and net; carrier cost and margin
  for admins only; missing information flagged; custom lines and corrections with description,
  reason and audit.
- R-112 (P2) COD: list across clients; search and filters (client, order, status, dates); original
  and current amounts; Pending -> Available with confirmation; corrections with reason; invalid COD
  easy to spot and never in totals.
- R-113 (P2) Billing: view and edit client plans in a redesigned form; company creation requires
  the plan.

### W-12 Client pages
- R-120 (P2) Billing: informational (rates, cycle, next billing date, usage); no carrier cost; no
  editing.
- R-121 (P2) Settlements: Issued and Settled only, never drafts; totals, status, date, COD, fees,
  net, payment reference and breakdown, in the client sign convention; no actions.
- R-122 (P2) COD: own records, original and current amounts, Pending or Available; read only.

### W-13 Settlement as a financial statement (both portals)
- R-130 (P2) Separate Inbound, Outbound and OMS tables, each with only its relevant columns (COD and
  COD fee only on OMS).
- R-131 (P2) Views: Overview, COD, Fees, Summary (COD collected, Emdad charges, adjustments, net,
  who owes whom). Every view reconciles to the same total; every amount is traceable to its order,
  cycle, fee or correction.

### W-14 Entry points and scenarios that must stay correct
- R-140 (P2) Every entry point: manual creation in both portals, API, Excel/CSV imports, bulk
  operations, carrier webhooks, status transitions, returns, delivery reversals, COD corrections,
  billing changes, scheduled jobs.
- R-141 (P2) Scenarios: return after delivery; reverted return; reverted delivery; late or repeated
  webhook; cancel during processing; an order becoming eligible after its period's subscription was
  already included in a settlement.

## 5. Calculations

All client-facing amounts are in USD (D-008); carrier fees may be USD or SYP and are internal. Rounding of every derived amount: Q-12.

**Fulfillment fee (per order type, R-022).** With base weight `Wb`, base units `Ub`, base price
`P`, weight step `Ws` priced `Pw`, unit step `Us` priced `Pu`, order weight `W` and units `U`:

`fee = P + steps(W - Wb, Ws) x Pw + steps(U - Ub, Us) x Pu`, where `steps(x, s) = 0` if `x <= 0`.

How a partial step counts, whether both increments add, and how order weight is derived: Q-09a.
Illustrative only (P2): base 5 kg / 3 units for P; +$1 per extra 5 kg; +$1 per extra 3 units.

**Shipping fee and margin (R-040..R-042).** Example: fee $3, carrier $2, margin $1; for 10 orders:
fees $30, carrier cost $20, margin $10.

**COD fee (R-050).** `COD fee = rate x collected COD`; 10% of $100 = $10. Returned orders: 0.

**Settlement net (P2).** `net = COD collected - (subscription + fulfillment + shipping + COD fee
+ other charges) + adjustments` (adjustment sign: Q-14). Positive, negative or zero.
- Positive example: 10 orders x $10 COD = $100; deductions: subscription $10, fulfillment $10,
  shipping $30, COD fee $10 = $60; net = $40 (Emdad owes the client $40). Carrier cost $20 is
  internal; Emdad's shipping margin is $10.
- Negative example: every order returned: COD $0, no COD fee, fulfillment and shipping still
  charged (R-030) plus subscription: net negative, the client owes Emdad.

**Presentation (R-080).** Client amount = net; admin amount = -net.

## 6. Invariants

- I-01 An order, subscription cycle or charge is in at most one settlement that is not removed;
  nothing is charged or settled twice (R-064).
- I-02 A Settled settlement and its lines never change; corrections are new linked records (R-072,
  R-073).
- I-03 Carrier cost and margin are never returned by a client-facing API (R-001, R-041).
- I-04 A client never sees a draft (R-070).
- I-05 Invalidated or cancelled COD is never in any total; Pending COD is never counted as
  Available (R-012, R-013, R-110).
- I-06 Every view of a settlement reconciles to the same net (R-131); the dashboard never double
  counts (R-110).
- I-07 Financial history is never destroyed: reverts, corrections and status changes keep an audit
  trail (R-012, R-014).
- I-08 A charge uses the price preserved for that order, not today's plan (R-023).
- I-09 Every client has exactly one plan in force (R-020).
- I-10 Historical records are remediated operationally; future rules contain no special cases for
  them (K section 0).
- I-11 No person or code path sets a COD to settled / paid out except the transition of its
  settlement to Settled; a COD in a Settled settlement never returns to Pending or Available and
  never changes in a way that alters that settlement (R-017, R-018).
- I-12 Only settlements create or represent obligations between Emdad and a client; retired
  invoices, ledger balances and payout requests are read-only history (R-074).
- I-13 A cancelled OMS order never contributes any amount to a settlement or to a client-facing
  total (R-033); every cancellation by staff has a stored reason (R-032).
- I-14 A cancelled order has no active COD, fee or settlement eligibility; nothing about it is
  charged automatically; a refused or sent-back genuine order is returned, not cancelled (R-033a,
  R-034).
- I-16 Cancel and its revert are each one consistent transaction across the OMS order, outbound
  order, stock and COD; revert never creates a record that did not exist before the cancel (R-037).
- I-17 Every stock change caused by a cancel or a revert is a ledger movement with its own audit;
  no movement is applied twice (R-038).
- I-18 No carrier event cancels an OMS order internally or restores stock as a cancellation
  (R-039); carrier status updates are applied through the normal lifecycle unless carrier updates are
  disabled for that shipment (R-044, R-045).
- I-15 After a permanent deletion no financial record points to the deleted order (no orphan COD),
  and a permanent audit record says what was deleted, by whom and why (R-036, D-014).

## 7. Out of scope

- Payment gateways and verifying that a transfer really happened (R-072).
- Remediation of historical records: handled in [HISTORICAL-ANOMALIES.md](HISTORICAL-ANOMALIES.md)
  and a later phase.
- A weight-to-volume factor until the owner defines one (R-101).

## 8. Open questions

Each question belongs to a tree node (section numbers refer to this file). "Asked" = date put to the
owner.

| ID | Question | Why it matters | Asked | Answer |
| --- | --- | --- | --- | --- |
| Q-01 | Which admin roles may perform finance actions (COD correction, Pending -> Available, plan edit, issue, settle)? | Backend authorization (R-001) | 2026-12-01 | Writes: super_admin, wh_manager, finance; reads also viewer; operators none (D-007). |
| Q-02 | COD statuses: P2 names Pending and Available; K had paid_out and returned. When a settlement is Settled, does its COD get a "settled" marker/status, or is "settled" read from the settlement? | COD page totals; never settling twice | 2026-12-01 | Business rule answered (P3, R-017, R-018): staff only switch Pending <-> Available; settled is a consequence of the Settled settlement. Representation approved in D-010 (system-written `settled` status with settlement link, database guard). |
| Q-03 | Cancelling an OMS order after delivery is not allowed today (returned instead). Confirm: a COD record is only ever "invalidated" (delivery revert) or "cancelled" (return), never deleted. | R-012, R-013 | 2026-12-01 | Never deleted; one record, invalidated then reactivated (D-002). |
| Q-04 | Correcting the current COD amount when the COD is already in an Issued or Settled settlement: blocked, or creates a correction line? | R-014, R-073 | 2026-12-01 | Refused while the COD is on an Issued or Settled line; correction line instead (P9). |
| Q-05 | Partial delivery / partial return (K says: keep the delivered part). Is it needed if the application has no partial flow today? | R-015 | 2026-12-01 | Delivered + return of refused items; COD = collected; a "partially delivered" badge, not a status (P10). |
| Q-06 | Can a plan be changed mid-cycle, and does it apply from the next cycle or immediately? | R-023, subscription | 2026-12-01 | A plan change creates a settlement at once with the items already eligible under the old plan; orders still in progress follow the new plan and are settled next cycle; the admin is warned (P9). Follow-up: Q-37. |
| Q-07 | Plan templates: remove entirely, or keep as a prefill helper inside company creation? | R-021 | 2026-12-01 | Templates and the separate "create new plan" workflow retired; every new company must get a plan at creation; companies without a plan get a zero plan with a 30-day cycle (historical remediation) (P9). |
| Q-08 | Which moment preserves the price: order creation, leaving the warehouse, or completion? (May differ for fulfillment fee vs shipping fee.) | R-023 | 2026-12-01 | When the order leaves the warehouse (D-004 option 1); mistakes corrected in the settlement (P9). |
| Q-09 | Which exact status is "left the warehouse into delivery" for OMS and for outbound orders? | R-030 | 2026-12-01 | Outbound `shipped` (warehouse dispatch), recorded as a timestamp (P9). |
| Q-09a | Fulfillment fee steps: is a partial step charged in full (ceil)? Do weight and unit increments both add? Is order weight = sum of product weight x quantity? | Section 5 | 2026-12-01 | Started step charged in full; both increments add; weight = sum(weight x qty) (P10). |
| Q-10 | COD fee base: current amount or original? Charged when the COD is Available only? | R-050 | 2026-12-01 | Plan % of the COD actually collected (current amount after partial returns), when Available, never on returns (P9). |
| Q-11 | Currency: one settlement currency (USD)? Orders in another currency (SYP seen in history): convert, refuse, or separate settlement? | Every total | 2026-12-01 | USD only between Emdad and the trader; new orders in another currency refused. Carrier costs USD or SYP: an SYP cost keeps the original SYP amount and its USD equivalent from a reliable rate source; admins compare shipping fee vs carrier cost per order and may edit the shipping fee during settlement processing; never shown to the trader (D-008, P8, P9). Follow-up: Q-38. |
| Q-12 | Rounding: 2 decimals per line, half-up? Totals as the sum of rounded lines? | Reconciliation | 2026-12-01 | Half-up, 2 decimals per line; totals = sum of rounded lines (P9). |
| Q-13 | Issued settlement edited by an admin: does the client see a change history? Is there a "finalize" step besides Settled? | R-071 | 2026-12-01 | Edits audited and visible to the client; no finalize step besides Settled (P9). |
| Q-14 | Correction of a Settled settlement: correction entry carried into the client's next settlement, or a new standalone settlement linked to the original? | R-073 | 2026-12-01 | Correction line in the next settlement (D-003 option 1, P9). |
| Q-15 | Can an Issued settlement be cancelled, and does that free its lines? (K D5) | I-01 | 2026-12-01 | Allowed with a reason; frees its lines; audited (P9). |
| Q-16 | Undo a wrong "Settled" click: allowed (with audit) or never? (K D7) | I-02 | 2026-12-01 | Never (P9). |
| Q-17 | Settlement request: who moves it to reviewed / rejected / completed; is "completed" automatic when a settlement for that client is issued or settled? | R-093 | 2026-12-01 | Settlement requests removed from the system; traders ask outside the system; R-090..R-093 retired (P9). |
| Q-18 | Subscription for a client whose plan is inactive or whose company is suspended: does it keep accruing? (K D8) | R-063 | 2026-12-01 | Suspended: client portal read only, no new orders (P9). Accrual: Q-39. |
| Q-19 | "Carried-forward amounts" on the dashboard: are negative settled nets carried into the next settlement, or settled outside? | R-110 | 2026-12-01 | No carried-forward amounts; settled orders are never edited; corrections only as a manual correction line in a new settlement (P9). |
| Q-20 | Resource volume: how is it charged (part of the plan? over-reservation fee?), and what conversion from weight, if any? | R-100, R-101 | 2026-12-01 | No volume charging (P9). |
| Q-21 | Outbound order that is part of an OMS order: charged once as OMS (fulfillment) and never as outbound? | I-01 | 2026-12-01 | Yes, once as OMS (P9). |
| Q-23 | Carrier cost of an order cancelled after leaving the warehouse: internal loss only, or recharge by explicit admin choice (D-012)? | R-034, margin | 2026-12-01 | Neither: a cancelled order is not a genuine shipment and has no carrier loss; genuine shipments are returned (P5). Recognition rule: D-012. |
| Q-24 | When a client cancels its own order (allowed only before admin approval), must it give a reason too? | R-032 covers staff | 2026-12-01 | No; optional at most (R-035, D-015). |
| Q-25 | Conditions, audit record and roles for permanent deletion (D-014) | R-036, I-15 | 2026-12-01 || Approved (D-014): conditions, roles super_admin and wh_manager, permanent archive record; Q-31 open. |
| Q-26 | Cancellation revert rules (D-013) | R-037 | 2026-12-01 || Approved (D-013): restore the whole transaction, check first, reason required. |
| Q-27 | Stock of an order cancelled after its outbound was dispatched: dispatch decrements on-hand stock and cancel does not restore it (396 historical orders). Must cancel restore stock, and when? | Inventory accuracy for orders "that never existed" | 2026-12-01 || Yes: restore stock to the original locations by ledger movements; revert reverses without duplicates (R-038). Timing: Q-30. |
| Q-28 | When a carrier reports that it cancelled the cargo (Sila), today the OMS order becomes Cancelled automatically with no reason. Under R-033a, should it instead only unlink the shipment and leave staff to cancel (with a reason) or reship? | A carrier cancel does not prove the order was invalid | 2026-12-01 || Carrier cancellation never cancels the order by itself (R-039). Official docs read for all five carriers: Sila and Fatih cancel only before pickup (after: return request); Babel has no cancel event, only deleteShipment and "not found"; Sena has no cancel API; Joud documents no statuses. Model proposed in D-016. |
| Q-29 | May staff cancel a **Delivered** order? Today Delivered cannot be cancelled (`oms/oms-orders.service.ts:1867-1869`); the P6 revert example mentions a COD that was valid because the order was delivered. | R-032, R-037, D-010 lock | 2026-12-01 | Yes, with an "Are you sure?" confirmation and reason, as long as the order is not settled (P9). |
| Q-30 | When a cancelled order's goods may still be with the carrier (cancelled at Shipped / Out for Delivery with a live shipment), is stock restored at cancel time, or only when the warehouse confirms the goods are physically back? | R-038 vs physical stock | 2026-12-01 | At cancel time without a live shipment; otherwise after the warehouse confirms the goods are back (P9). |
| Q-31 | Deletion condition "no stock movement on the outbound" makes every order whose stock was taken and then restored by R-038 undeletable (408 historical cancelled orders have stock taken). Keep it strict, or allow deletion when every dispatch movement is exactly reversed by a cancel-restore movement (the outbound and its ledger stay)? | R-036 vs R-038 | 2026-12-01 | Yes (P9). |
| Q-32 | When the original location or lot can no longer receive the restored stock (archived, blocked, lot expired), refuse and let staff choose a location (audited), or restore anyway? | R-038 | 2026-12-01 | Refuse and let staff choose a location, audited (P9). |
| Q-33 | A carrier corrects a Delivered order (for example Delivered -> in transit) when its COD is already Available, or on a Draft / Issued / Settled settlement line. The order status follows the carrier (R-044); what happens to the COD? | D-002 vs D-010 lock and D-011 | 2026-12-01 | Cannot happen: COD Available disables the order's carrier webhooks (P10, D-023). |
| Q-34 | Per-shipment switch (R-045): does it stop polling as well as webhooks; who may switch it (super_admin, wh_manager?); can it be re-enabled, and are events received while disabled applied on re-enable or only shown to staff? | R-045 | 2026-12-01 | No polling; webhooks only; disable per carrier and per order (P10, D-023). |
| Q-35 | Does a settlement need a printable PDF / Excel export, in the admin and the client portal? | R-131, owner workflow | 2026-12-02 | Yes, settlement export (P9). |
| Q-36 | Is the client notified in-app when a settlement is Issued and when it is Settled? | R-121 | 2026-12-02 | Yes, in-app (P9). |
| Q-37 | An order that left the warehouse under the old plan (price fixed there, Q-08) but is not eligible yet when the plan changes (Q-06): old price or new plan? | Q-06 vs Q-08 | 2026-12-02 | Old price (P10). |
| Q-38 | SYP carrier cost: which exchange-rate source, which day's rate applies (carrier charge date, shipment date, settlement date), and what happens when the source is unavailable? | Q-11 answer, margin | 2026-12-02 | Rate entered by the admin by hand; exchange-rate module retired (P10, D-023). |
| Q-39 | Does the subscription keep accruing while the company is suspended or its plan inactive? | Q-18 answer covers access only | 2026-12-02 | Suspended = fully read only; in-progress orders charged with the last active plan (P10). |
| Q-22 | Moving a COD from Available back to Pending while it is on a line of a Draft or Issued settlement (D-011) | R-011 vs R-063; client-visible Issued statements | 2026-12-01 | Refused until the admin removes the line from that settlement (D-011 option 1, approved). |
