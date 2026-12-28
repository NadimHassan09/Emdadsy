// Builds docs/finance/tree/problem-tree.json (Prompt 2 analysis). Run: node build-tree.mjs <out>
import { writeFileSync } from 'node:fs';

const M = 'backend/src/modules/';
const req = (text, ref = 'TARGET.md') => ({ type: 'requirement', evidence: 'owner', ref, text });
const cap = (text, ref, evidence = 'code') => ({ type: 'capability', evidence, ref, text });
const def = (text, ref, evidence = 'code') => ({ type: 'defect', evidence, ref, text });
const q = (text, ref) => ({ type: 'question', evidence: 'uncertain', ...(ref ? { ref } : {}), text });
const asm = (text) => ({ type: 'assumption', evidence: 'uncertain', text });

const APPROVED = new Set(['D-005', 'D-023', 'D-003', 'D-004', 'D-001', 'D-002', 'D-006', 'D-007', 'D-010', 'D-011', 'D-012', 'D-013', 'D-014', 'D-015', 'D-016', 'D-008', 'D-009', 'D-017', 'D-018', 'D-019', 'D-027', 'D-028', 'D-030', 'D-040', 'D-041', 'D-070', 'D-100', 'D-101', 'D-102', 'D-103', 'D-104', 'D-105', 'D-106', 'D-107', 'D-108', 'D-109', 'D-110', 'D-111']);
const nodes = [];

// ---- Owner answers P9 (2026-12-02): question facts become requirements; expected texts updated.
const P9 = 'owner P9, 2026-12-02';
const ANSWERS = {
  'Q-04': 'Refused while the COD is on an Issued or Settled settlement line; the change is made as a correction line instead.',
  'Q-06': 'A plan change creates a settlement at once with the items already eligible under the old plan; orders still in progress follow the new plan and are settled in the next cycle; the admin is warned of this when changing the plan.',
  'Q-07': 'Templates and the separate "create new plan" workflow are retired; every new company must get a plan at creation; companies without a plan get a zero plan with a 30-day cycle (historical remediation) for the admin to fix.',
  'Q-08': 'The price is fixed when the order leaves the warehouse (D-004 option 1); mistakes are fixed in the settlement with corrections.',
  'Q-09': 'Outbound `shipped` (warehouse dispatch), recorded as a timestamp.',
  'Q-10': 'COD fee = plan % x the COD actually collected (current amount after partial returns), when Available, never on returns. Example: products $5 + $10, buyer returns the $5 one: fee on $10.',
  'Q-11': 'Every amount between Emdad and the trader is USD only (new orders in another currency are refused). Carrier costs may be USD or SYP; an SYP cost keeps its original SYP amount plus a USD equivalent from a reliable exchange-rate source, both stored. Admins compare the shipping fee charged with the USD carrier cost per order and may edit the shipping fee during settlement processing. Never shown to the trader.',
  'Q-12': 'Half-up to 2 decimals per line; totals = sum of rounded lines.',
  'Q-13': 'Edits to an Issued settlement are audited and visible to the client; no finalize step besides Settled.',
  'Q-14': 'Correction line in the next settlement, linked to the original (D-003 option 1).',
  'Q-15': 'Allowed with a reason; frees its lines; audited.',
  'Q-16': 'Never.',
  'Q-17': 'Settlement requests are removed from the system; a trader asks the admin outside the system. R-090..R-093 retired.',
  'Q-18': 'Suspended company: the client portal is read only (orders and their progress, COD, settlements) and cannot create new orders. Subscription accrual while suspended: Q-39.',
  'Q-19': 'No carried-forward amounts; once an order is settled nothing about its money or fees can be edited; corrections only as a manual correction line in a new settlement.',
  'Q-20': 'No volume charging.',
  'Q-21': 'Yes, charged once as OMS, never as outbound.',
  'Q-29': 'Yes: staff may cancel a Delivered order after an "Are you sure?" confirmation (and the mandatory reason), as long as the order is not settled.',
  'Q-30': 'At cancel time when there is no live carrier shipment; otherwise after the warehouse confirms the goods are back.',
  'Q-31': 'Yes: deletable when every dispatch movement was exactly reversed; the outbound and its ledger stay.',
  'Q-32': 'Refuse and let staff choose a location (audited).',
  'Q-35': 'Yes: settlements can be exported.',
  'Q-36': 'Yes: in-app notification when a settlement is Issued and when it is Settled.',
  'Q-09a': 'A started step is charged in full; weight and unit increments both add; weight = sum(product weight x quantity), units = sum(quantity) (P10).',
  'Q-05': 'No partial-delivery status: Delivered plus a return of the refused items; COD = collected amount; the order carries a visible "partially delivered" marker for admins and traders (P10).',
  'Q-33': 'Cannot happen by design: setting a COD to Available disables carrier webhooks for that order, so the carrier can no longer change it (P10, D-023).',
  'Q-34': 'No polling at all: carriers update only through webhooks; webhooks can be disabled per carrier (Carriers page) and per order (Order details) (P10, D-023).',
  'Q-37': 'Old price: fixed when the order left the warehouse (P10).',
  'Q-38': 'The admin enters the SYP rate by hand; no external source; the existing exchange-rate module is retired (P10, D-023).',
  'Q-39': 'Suspended: fully read only (no orders, products or requests); orders already in progress are charged with the last active plan (P10).',
  'FIN-0023': 'Fix it: custom weight thresholds of a pricing group are saved and used (P10).',
  R1: 'Yes: settlements are built behind an off-by-default switch, turned on together with the retirement at a go-live date the owner chooses.',
  'D-012 implementation choice 2': 'Delegated technical decision (D-017): an internal cancel never contacts or waits for the carrier; a separate carrier-cancel request may be offered.',
};
const EXPECTED = {
  'FIN-0049': 'A manual correction needs a reason (at least 3 characters, never a default) and is refused on a paid out, settled, returned or invalidated COD; the original amount never changes. Correction lines inside an Issued settlement follow D-003 in Milestone 10.',
  'FIN-0006': 'One audit pattern (recordFinanceAudit): who, when, why, before and after, written in the same transaction as the change; manual corrections need a reason. COD changes and missing-value corrections use it; later milestones (charges, plans, settlements) use the same helper.',
  'FIN-0009': 'A missing financial value gets a safe default and a marker (finance_missing_values), finance writers are notified, and the Needs attention page lists, filters and bulk-corrects them (value checked, reason required, audited). Fields become correctable when their milestone registers them.',
  'FIN-0004': 'Every client-facing amount is USD; a new order, price or COD in another currency is refused with a clear message. Carrier costs may be USD or SYP (FIN-0213). D-160, D-162: new orders are in the currency of the switch, dollars or new lira; a request in another currency is refused, and an order keeps its currency.',
  'FIN-0005': 'Half-up to 2 decimals per line; totals = sum of rounded lines; one shared money helper used by every calculation.',
  'FIN-0032': 'Fixed when the order leaves the warehouse (D-004); edits before that recalculate; afterwards only an admin edit with a reason inside a Draft or Issued settlement (FIN-0214) or a correction line.',
  'FIN-0033': 'The shipping fee charged to the client is USD only (D-008, FIN-0004); non-USD carrier costs are handled by FIN-0213.',
  'FIN-0038': 'Per order, per line and per settlement for admins: shipping fee charged (USD), effective carrier cost (USD, with the original SYP amount and rate when it was SYP), margin and a loss flag; never in client responses.',
  'FIN-0064': 'Fees and the applied rule snapshot are stored on the order when it leaves the warehouse (D-004); later plan edits never change them; mistakes are corrected inside the settlement (FIN-0214, FIN-0096).',
  'FIN-0065': 'Retired: the templates page and the separate "New plan" page are removed; a plan is created only inside company creation (FIN-0061) and edited from the company. Companies without a plan get a zero plan with a 30-day cycle in historical remediation (Phase 7).',
  'FIN-0068': 'Changing a plan mid-cycle first creates a settlement Draft with the items already eligible under the old plan; the admin is warned that orders still in progress are not in it and follow the new plan; they are settled in the next cycle. Q-37 decides orders that left the warehouse under the old plan but are not eligible yet.',
  'FIN-0070': 'COD fee = plan % x the collected COD (current amount after any partial return), charged when the COD is Available, never on a returned or cancelled order.',
  'FIN-0076': 'One recorded timestamp per order when its outbound becomes `shipped` (warehouse dispatch); OMS and plain outbound use the same moment.',
  'FIN-0079': 'Plain outbound eligible when dispatched; an outbound that belongs to an OMS order is charged once, as OMS, never as outbound.',
  'FIN-0083': 'Suspended company: client portal read only, no new orders (FIN-0215). Subscription accrual while suspended or with an inactive plan: Q-39.',
  'FIN-0099': 'Correction line in the client\'s next settlement, linked to the original line, with a reason; the Settled settlement never changes (D-003).',
  'FIN-0100': 'An Issued settlement can be cancelled with a reason; its lines are freed and become eligible again; audited.',
  'FIN-0101': 'Never: a Settled settlement cannot be undone; mistakes are corrected with a correction line (FIN-0099).',
  'FIN-0102': 'Admins may edit an Issued settlement; every edit is audited and the client sees the change history; no finalize step besides Settled.',
  'FIN-0103': 'No carried-forward amounts: every settlement stands alone; once Settled nothing about its orders or fees can be edited; a later correction is a manual correction line in a new settlement. The dashboard shows no carried-forward figure.',
  'FIN-0151': 'Consumption = on-hand stock x product volume (stored, or L x W x H / 1e6); a product without a positive length, width and height counts 0 m3 and is listed by name and SKU (D-009 marker) in the admin plan storage panel, the admin invoice storage view and the client billing page; no rate, amount or invoice line is derived from volume (D-060).',
  'FIN-0221': 'No rate is fetched from the internet: no automatic mode, no custom source, no source test endpoint, no refresh; every SYP conversion uses the rate a super admin entered; an old automatic rate is shown as read-only history and never used (D-061). D-160, D-161: the client asked for an API again (2026-12-27). The retired module stays gone; the money module may read the rate from the Central Bank page or an own service, only when a super admin chooses it.',
  'FIN-0150': 'Volume is informational only and never charged (Q-20): consumption shown from stock; reserved-volume and excess-volume fees are not used in any charge.',
  'FIN-0023': 'The custom weight thresholds of a pricing group (included kg, increment kg, charge per increment) are saved and used by the fee calculation for that group; the default policy stays the global one.',
  'FIN-0050': 'A partial return reduces the current COD to the collected amount; the order shows a "partially delivered" marker (not a status) in both portals (FIN-0222).',
  'FIN-0063': 'Pure function: base covers base weight and units; every started weight step and every started unit step adds its price; weight = sum(product weight x quantity); units = sum(quantity).',
  // ---- Milestone 5 (D-029)
  'FIN-0022': 'Weight settings the backend does not have are shown as "Not configured" (never 10 kg / 5 kg); the calculator lists which settings are missing.',
  'FIN-0024': 'Follows D-009: missing or incomplete weight settings never block create or approve; the order gets a shipping fee of 0 with a "was missing" marker naming the reason, finance staff are notified, and the order is listed on Needs attention until the fee is entered.',
  'FIN-0031': 'Every skip (no_configuration, weight_settings_incomplete, no_rate, missing_weight, currency_mismatch) stores the reason on the order\'s missing-value marker, notifies finance staff and lists the order on Needs attention (filter: shipping fee); a fee entered by staff is kept; a later successful calculation closes the marker.',
  'FIN-0026': 'Admin create runs the shared fee step (recalculated, not fixed at creation); same fee or marker as every other entry point.',
  'FIN-0027': 'Client portal create goes through the shared create and fee step; the client can never set a fee.',
  'FIN-0028': 'Every row of a client Excel import goes through the shared create and fee step; the file never sets a fee.',
  'FIN-0029': 'Every row of an admin CSV import goes through the shared create and fee step; never approved at import.',
  'FIN-0030': 'An external API order goes through the shared create and fee step with no fee of its own.',
  'FIN-0035': 'One function returns the effective carrier cost (manual wins over the carrier value, older manual values in the shipment metadata still read) with its source; missing is reported, never 0. The order page, billing and margin all use it.',
  'FIN-0036': 'The same carrier event never changes the cost twice; an older event never overwrites a newer value; a manual cost is never replaced by a later carrier value (the carrier value is still recorded).',
  'FIN-0037': 'When an order with a carrier shipment leaves the warehouse without a carrier cost (or an SYP cost without a rate), it gets a missing-value marker and is listed on Needs attention; entering the cost or the rate closes it.',
  'FIN-0039': 'Every manual shipping fee or carrier cost change needs a reason (3+ characters) and writes one finance audit row (who, when, why, before, after). The block once the order is in a Settled settlement arrives with settlements (FIN-0214, Milestone 10).',
  'FIN-0012': 'One function: weight = sum(product weight x quantity); units = sum(quantity); lines whose product has no weight are reported, never guessed.',
  'FIN-0011': 'Weight and dimensions are measured by warehouse staff: the client never enters them; staff may create a product without them. Owner 2026-12-13 (D-139): inbound, outbound and OMS orders with a product without weight, length, width and height (all above 0) are accepted on every path (page, import, API; the client gets its order number) and the client can confirm them; an OMS or outbound order with it carries needsMeasuring and waits at admin approval until the warehouse measures the product (inbound orders are approved as usual: that is how the product arrives); only Quick outbound, which ships at once, refuses it. When its first inbound order is completed it is listed on Needs attention for warehouse staff (FIN-0009); entering the values on the product edit form closes the row. Once entered they can be changed, never removed.',
  'FIN-0013': 'Every order creation path (admin, client portal, import, API) needs a payment method and an order amount (price x quantity - discount) above 0, so a COD amount is always positive; checked when an order is created, imported, edited and approved. D-159: a prepaid order has no COD and needs no amount.',
  'FIN-0208': 'Carrier webhook updates are applied normally while the order\'s webhooks are enabled; once the COD is Available they are disabled for that order (FIN-0209), so a carrier can never change a cash-confirmed delivery.',
  'FIN-0209': 'Webhooks can be disabled per order (Order details) and per carrier (Carriers page); setting a COD to Available disables them for that order automatically; actor and time recorded; events received while disabled are stored and shown, never applied.',
  'FIN-0083': 'Suspended company: client portal fully read only (FIN-0215); orders already in progress are charged with the last active plan; no subscription waiver logic.',
  'FIN-0068': 'Changing a plan mid-cycle first creates a settlement Draft with the items already eligible; the admin is warned; orders that already left the warehouse keep the old price (D-004), the others follow the new plan.',
  'FIN-0213': 'An SYP carrier cost stores the original SYP amount, the rate entered by the admin and its date, and the USD equivalent; the original is never overwritten; internal only. The old exchange-rate module is retired (FIN-0221).',
  'FIN-0204': 'A COD existing at cancel time is invalidated with reason "order cancelled" (distinct from delivery-revert invalidation); the revert of that cancel reactivates it; an order never gets a COD from a revert. Cancelling a Delivered order: FIN-0216.',
};
const DROP = {
  'FIN-0110': 'Dropped 2026-12-02 (owner P9, Q-17): settlement requests are removed; traders ask the admin outside the system. Payout requests are still retired by FIN-0174.',
  'FIN-0111': 'Dropped with FIN-0110 (Q-17).',
  'FIN-0112': 'Dropped with FIN-0110 (Q-17).',
  'FIN-0113': 'Dropped with FIN-0110 (Q-17).',
  'FIN-0152': 'Dropped 2026-12-02 (owner P9, Q-20): no volume charging, so no weight-to-volume conversion is needed.',
  'FIN-0153': 'Dropped 2026-12-02 (owner P9, Q-20): volume is never charged.',
};
// Milestone progress (a leaf is done only after its tests pass in CI).
const STATUS = {
  // Milestone 10 part A: FIN-0092/FIN-0093 done; the rest waits on FIN-0094 (part B) or Milestone 13 (FIN-0212).
  // Milestone 10 part B (D-109): FIN-0094 done and what waited on it (FIN-0096/0099/0121 after M7's FIN-0186); FIN-0212 on M13.
  'FIN-0094': 'done',
  'FIN-0092': 'done',
  'FIN-0093': 'done',
  'FIN-0095': 'done',
  'FIN-0096': 'done',
  'FIN-0097': 'done',
  'FIN-0098': 'done',
  'FIN-0099': 'done',
  'FIN-0100': 'done',
  'FIN-0101': 'done',
  'FIN-0102': 'done',
  'FIN-0103': 'done',
  'FIN-0104': 'done',
  'FIN-0105': 'done',
  'FIN-0106': 'done',
  'FIN-0212': 'done',
  // Milestone 13: retirement and go-live
  'FIN-0171': 'done',
  'FIN-0172': 'done',
  'FIN-0173': 'done',
  'FIN-0174': 'done',
  'FIN-0175': 'done', // waits on its parent dependency FIN-0091 (closed at M16)
  // Milestone 11: pages whose dependencies are done are done; the rest wait on part B / M9 / M13.
  'FIN-0123': 'done',
  'FIN-0124': 'done',
  'FIN-0125': 'done',
  'FIN-0126': 'done',
  'FIN-0127': 'done',
  'FIN-0121': 'done',
  'FIN-0128': 'done',
  'FIN-0141': 'done',
  'FIN-0142': 'done',
  'FIN-0218': 'done',
  'FIN-0214': 'done',
  'FIN-0007': 'done',
  'FIN-0008': 'done',
  'FIN-0002': 'done',
  'FIN-0043': 'done',
  'FIN-0210': 'done',
  'FIN-0052': 'done',
  'FIN-0143': 'done',
  'FIN-0003': 'done',
  // Milestone 2
  'FIN-0004': 'done',
  'FIN-0005': 'done',
  'FIN-0006': 'done',
  'FIN-0009': 'done',
  'FIN-0211': 'done',
  // Milestone 3
  'FIN-0011': 'done',
  'FIN-0012': 'done',
  'FIN-0013': 'done',
  // Milestone 4
  'FIN-0054': 'done',
  'FIN-0044': 'done',
  'FIN-0041': 'done',
  'FIN-0042': 'done',
  'FIN-0046': 'done',
  'FIN-0047': 'done',
  'FIN-0048': 'done',
  'FIN-0049': 'done',
  'FIN-0050': 'done',
  'FIN-0051': 'done',
  'FIN-0222': 'done',
  // Milestone 8 (FIN-0069 only its first part: the cutover branch goes with FIN-0173 in Milestone 13)
  'FIN-0061': 'done',
  'FIN-0062': 'done',
  'FIN-0063': 'done',
  'FIN-0064': 'done',
  'FIN-0065': 'done',
  'FIN-0066': 'done',
  'FIN-0068': 'done',
  'FIN-0069': 'done',
  'FIN-0070': 'done',
  'FIN-0082': 'done',
  'FIN-0083': 'done',
  'FIN-0129': 'done',
  'FIN-0144': 'done',
  'FIN-0215': 'done',
  // Milestone 9
  'FIN-0076': 'done',
  'FIN-0078': 'done',
  'FIN-0079': 'done',
  'FIN-0080': 'done',
  'FIN-0081': 'done',
  'FIN-0184': 'done',
  // Milestone 14
  'FIN-0189': 'done',
  'FIN-0190': 'done',
  'FIN-0191': 'done',
  // Milestone 5
  'FIN-0022': 'done',
  'FIN-0023': 'done',
  'FIN-0024': 'done',
  'FIN-0031': 'done',
  'FIN-0026': 'done',
  'FIN-0027': 'done',
  'FIN-0028': 'done',
  'FIN-0029': 'done',
  'FIN-0030': 'done',
  'FIN-0032': 'done',
  'FIN-0033': 'done',
  'FIN-0035': 'done',
  'FIN-0213': 'done',
  'FIN-0036': 'done',
  'FIN-0037': 'done',
  'FIN-0038': 'done',
  'FIN-0039': 'done',
  // Milestone 15 (+ FIN-0221, the last open child of FIN-0034)
  'FIN-0151': 'done',
  'FIN-0221': 'done',
  'FIN-0034': 'done',
  // Milestone 6
  'FIN-0199': 'done',
  'FIN-0200': 'done',
  'FIN-0201': 'done',
  'FIN-0202': 'done',
  'FIN-0203': 'done',
  'FIN-0205': 'done',
  'FIN-0206': 'done',
  'FIN-0207': 'done',
  'FIN-0208': 'done',
  'FIN-0209': 'done',
  // Milestone 7
  'FIN-0181': 'done',
  'FIN-0186': 'done',
  'FIN-0182': 'done',
  'FIN-0183': 'done',
  'FIN-0185': 'done',
  'FIN-0187': 'done',
  'FIN-0188': 'done',
  'FIN-0192': 'done',
  'FIN-0193': 'done',
  'FIN-0194': 'done',
  'FIN-0196': 'done',
  'FIN-0197': 'done',
  'FIN-0204': 'done',
  'FIN-0216': 'done',
  // Milestone 16: the scenarios, then every parent whose children are all done. FIN-0198 (FIN-0219, FIN-0220) and ROOT stay open.
  'FIN-0161': 'done',
  'FIN-0162': 'done',
  'FIN-0163': 'done',
  'FIN-0164': 'done',
  'FIN-0165': 'done',
  'FIN-0166': 'done',
  'FIN-0167': 'done',
  'FIN-0168': 'done',
  'FIN-0169': 'done',
  'FIN-0001': 'done',
  'FIN-0010': 'done',
  'FIN-0020': 'done',
  'FIN-0021': 'done',
  'FIN-0025': 'done',
  'FIN-0040': 'done',
  'FIN-0060': 'done',
  'FIN-0075': 'done',
  'FIN-0077': 'done',
  'FIN-0090': 'done',
  'FIN-0091': 'done',
  'FIN-0120': 'done',
  'FIN-0122': 'done',
  'FIN-0140': 'done',
  'FIN-0195': 'done',
  'FIN-0160': 'done',
  'FIN-0130': 'done',
  'FIN-0145': 'done',
  'FIN-0150': 'done',
};

// Permanent regression tests per leaf (the tree check fails if a listed case disappears).
const FIN_DB = 'backend/src/integration-tests/finance/finance.integration.ts';
const COD_RULE = 'backend/src/modules/cod/cod-staff-status.unit.spec.ts';
const GUARD = 'backend/src/common/auth/finance-level.guard.unit.spec.ts';
const ADMIN_FIN = 'frontend/src/lib/finance-access.unit.spec.ts';
const FIN_DB_M5 = 'backend/src/integration-tests/finance/finance-m5.cases.ts';
const db5 = (cases) => ({ file: FIN_DB_M5, kind: 'integration', gate: 'backend-db', script: 'test:integration:finance', cases });
const CARRIER = 'backend/src/common/finance/carrier-cost.unit.spec.ts';
const POLICY = 'backend/src/modules/shipping/shipping-fee-policy.unit.spec.ts';
const FEE_PAGE = 'frontend/src/lib/shipping-fee-rates.unit.spec.ts';
const ENTRY = 'backend/src/modules/oms/oms-fee-entry-points.unit.spec.ts';
const unit = (file, cases) => ({ file, kind: 'unit', gate: 'backend', cases });
const fe = (cases) => ({ file: FEE_PAGE, kind: 'unit', gate: 'frontend', cases });
const M5E2E = 'frontend/e2e/flows/m5-shipping-fee.spec.ts';
const flow5 = (cases) => ({ file: M5E2E, kind: 'e2e', gate: 'e2e', cases });
const db = (cases) => ({ file: FIN_DB, kind: 'integration', gate: 'backend-db', script: 'test:integration:finance', cases });
const LC = 'backend/src/modules/cod/cod-lifecycle.unit.spec.ts';
const M4FE = 'frontend/src/components/oms/m4-cod-lifecycle.unit.spec.tsx';
const M8DB = (cases) => ({ file: 'backend/src/integration-tests/finance/finance-m8.cases.ts', kind: 'integration', gate: 'backend-db', script: 'test:integration:finance', cases });
const M8RULES = 'backend/src/modules/billing/plan/plan-rules.unit.spec.ts';
const M8ACCESS = 'backend/src/modules/billing/billing-access.m8.unit.spec.ts';
const M8FE = 'frontend/src/components/billing/m8-billing-plan.unit.spec.tsx';
const M8CLIENT = 'client-frontend/src/lib/m8-billing-plan.unit.spec.ts';
const flow8 = (cases) => ({ file: 'frontend/e2e/flows/m8-billing-plan.spec.ts', kind: 'e2e', gate: 'e2e', cases });
const M14U = 'backend/src/modules/oms/m14-order-deletion.unit.spec.ts';
const M14FE = 'frontend/src/components/oms/m14-delete-permanently.unit.spec.tsx';
const M14E2E = 'frontend/e2e/flows/m14-delete-cancelled-orders.spec.ts';
const M15DB = (cases) => ({ file: 'backend/src/integration-tests/finance/finance-m15.cases.ts', kind: 'integration', gate: 'backend-db', script: 'test:integration:finance', cases });
const M15E2E = 'frontend/e2e/flows/m15-resource-volume.spec.ts';
const db14 = (cases) => ({ ...db(cases), file: 'backend/src/integration-tests/finance/finance-m14.cases.ts' });
const db6 = (cases) => ({ ...db(cases), file: 'backend/src/integration-tests/finance/finance-m6.cases.ts' });
const M6C = 'backend/src/modules/shipping/m6-carrier-event-classification.unit.spec.ts';
const M6U = 'backend/src/modules/shipping/m6-carrier-events.unit.spec.ts';
const M6TRK = 'backend/src/modules/shipping/shipping-tracking.service.unit.spec.ts';
const M6SENA = 'backend/src/modules/shipping/providers/sena-express/sena-express.mapper.unit.spec.ts';
const M6FE = 'frontend/src/components/oms/m6-carrier-events.unit.spec.tsx';
const M6E2E = 'frontend/e2e/flows/m6-carrier-events.spec.ts';
const flow6 = (cases) => ({ file: M6E2E, kind: 'e2e', gate: 'e2e', cases });
const M10DB = (cases) => ({ file: 'backend/src/integration-tests/finance/finance-m10a.cases.ts', kind: 'integration', gate: 'backend-db', script: 'test:integration:finance', cases });
const M10U = (cases) => ({ file: 'backend/src/modules/settlements/settlements.m10a.unit.spec.ts', kind: 'unit', gate: 'backend', cases });
const M10RLS = (cases) => ({ file: 'backend/src/modules/finance/finance-rls-tables.unit.spec.ts', kind: 'unit', gate: 'backend', cases });
const M10FE = (cases) => ({ file: 'frontend/src/lib/settlements.m10a.unit.spec.ts', kind: 'unit', gate: 'frontend', cases });
const M10E2E = (cases) => ({ file: 'frontend/e2e/flows/m10-settlements.spec.ts', kind: 'e2e', gate: 'e2e', cases });
const M7U = 'backend/src/modules/oms/m7-cancellation.unit.spec.ts';
const M7FE = 'frontend/src/components/oms/m7-cancellation.unit.spec.tsx';
const M7CL = 'client-frontend/src/lib/m7-client-cancel.unit.spec.ts';
const db7 = (cases) => ({ ...db(cases), file: 'backend/src/integration-tests/finance/finance-m7.cases.ts' });
const flow7 = (cases) => ({ file: 'frontend/e2e/flows/m7-cancellation.spec.ts', kind: 'e2e', gate: 'e2e', cases });
const u7 = (cases) => unit(M7U, cases);
const fe7 = (cases) => ({ file: M7FE, kind: 'unit', gate: 'frontend', cases });
const cl7 = (cases) => ({ file: M7CL, kind: 'unit', gate: 'client-frontend', cases });
const M11U = (cases) => ({ file: 'backend/src/modules/settlements/settlements.m11.unit.spec.ts', kind: 'unit', gate: 'backend', cases });
const M11DB = (cases) => ({ file: 'backend/src/integration-tests/finance/finance-m11.cases.ts', kind: 'integration', gate: 'backend-db', script: 'test:integration:finance', cases });
const M11FE = (cases) => ({ file: 'frontend/src/components/finance/m11-settlement-statement.unit.spec.tsx', kind: 'unit', gate: 'frontend', cases });
const M11CL = (cases) => ({ file: 'client-frontend/src/lib/m11-client-settlements.unit.spec.tsx', kind: 'unit', gate: 'client-frontend', cases });
const M11E2E = (cases) => ({ file: 'frontend/e2e/flows/m11-settlement-pages.spec.ts', kind: 'e2e', gate: 'e2e', cases });
const M9RULES = 'backend/src/modules/finance/eligibility/eligibility-rules.unit.spec.ts';
const db9 = (cases) => ({ ...db(cases), file: 'backend/src/integration-tests/finance/finance-m9.cases.ts' });
const M9FE = 'frontend/src/pages/finance/m9-eligible-items.unit.spec.tsx';
const flow9 = (cases) => ({ file: 'frontend/e2e/flows/m9-eligible-items.spec.ts', kind: 'e2e', gate: 'e2e', cases });
const M13U = 'backend/src/common/finance/go-live-retirement.unit.spec.ts';
const db13 = (cases) => ({ ...db(cases), file: 'backend/src/integration-tests/finance/finance-m13.cases.ts' });
const M13FE = 'frontend/src/components/finance/m13-legacy-finance.unit.spec.tsx';
const M13CL = 'client-frontend/src/lib/m13-client-retirement.unit.spec.ts';
const flow13 = (cases) => ({ file: 'frontend/e2e/flows/m13-retirement.spec.ts', kind: 'e2e', gate: 'e2e', cases });
const F13A = 'FIN-0171 FIN-0172 FIN-0175 FIN-0130 the old money pages are hidden; no new invoice can be created and old rows stay stored';
const F13B = 'FIN-0173 FIN-0174 FIN-0145 the client portal hides balances, payouts and invoices';
const M10BU = (cases) => ({ file: 'backend/src/modules/settlements/settlements.m10b.unit.spec.ts', kind: 'unit', gate: 'backend', cases });
const M10BDB = (cases) => ({ file: 'backend/src/integration-tests/finance/finance-m10b.cases.ts', kind: 'integration', gate: 'backend-db', script: 'test:integration:finance', cases });
const M10BFE = (cases) => ({ file: 'frontend/src/components/finance/m10b-draft-builder.unit.spec.tsx', kind: 'unit', gate: 'frontend', cases });
const M10BE2E = (cases) => ({ file: 'frontend/e2e/flows/m10b-draft-builder.spec.ts', kind: 'e2e', gate: 'e2e', cases });
const TESTS = {
  // ---- Milestone 13 (retirement and go-live)
  'FIN-0171': [
    unit(M13U, ['FIN-0171 FIN-0172 every invoice and order-charge write is retired; plans and cycles stay']),
    db13(['FIN-0171 after go-live no trigger or cron creates, changes or overdues an invoice']),
    flow13([F13A]),
  ],
  'FIN-0172': [unit(M13U, ['FIN-0171 FIN-0172 every invoice and order-charge write is retired; plans and cycles stay']), flow13([F13A])],
  'FIN-0173': [
    unit(M13U, ['FIN-0173 FIN-0174 every ledger and payout write is retired; carrier costs stay']),
    db13(['FIN-0173 FIN-0175 after go-live reading a ledger creates none and no balance or transaction is written']),
    flow13([F13B]),
  ],
  'FIN-0174': [
    unit(M13U, ['FIN-0173 FIN-0174 every ledger and payout write is retired; carrier costs stay']),
    { file: M13CL, kind: 'unit', gate: 'client-frontend', cases: ['FIN-0174 the menu, search and dashboard drop the old money entries, so no payout can be requested'] },
    flow13([F13B]),
  ],
  'FIN-0175': [
    db13(['FIN-0173 FIN-0175 after go-live reading a ledger creates none and no balance or transaction is written']),
    { file: M13FE, kind: 'unit', gate: 'frontend', cases: ['FIN-0130 FIN-0175 with the switch on a direct URL goes to Settlements and the old page never renders'] },
    flow13([F13A]),
  ],
  'FIN-0130': [
    { file: M13FE, kind: 'unit', gate: 'frontend', cases: [
      'FIN-0130 with the switch off the old page opens as before',
      'FIN-0130 FIN-0175 with the switch on a direct URL goes to Settlements and the old page never renders',
      'FIN-0130 with the switch on the old Finance menu entry is gone; carrier costs and settlements stay',
    ] },
    flow13([F13A]),
  ],
  'FIN-0145': [
    { file: M13CL, kind: 'unit', gate: 'client-frontend', cases: ['FIN-0145 the invoices and finances routes redirect to Settlements once it is live'] },
    flow13([F13B]),
  ],
  'FIN-0094': [
    M10BU([
      'FIN-0094 the builder takes every eligible item and leaves out one whose fee is not fixed',
      'FIN-0094 a settlement period includes its last day: eligibility gets the next day as its exclusive end',
      'FIN-0094 the app injects Milestone 9 eligibility as the settlement source',
      'FIN-0094 many items are resolved with one eligibility read when the source supports it',
    ]),
    M10BDB([
      'FIN-0094 building a draft adds every eligible item at its fixed price, leaves out an unpriced one, and never adds an item twice',
      'FIN-0094 the period takes the items that became eligible in it, its last day included',
    ]),
    M10BFE([
      'FIN-0094 the list page offers "Build from eligible items" next to an empty "New draft"',
      'FIN-0094 the API sends build only when asked',
    ]),
    M10BE2E([
      'FIN-0094 FIN-0095 building a draft adds the Available COD order at its fixed price; a removed line is ready to settle again',
    ]),
    { file: 'backend/src/modules/finance/eligibility/eligibility-rules.unit.spec.ts', kind: 'unit', gate: 'backend', cases: [
      'FIN-0094 missing rule or missing plan means never eligible; a rule, even a zero one, is a price',
      'FIN-0094 the reason names the order type',
    ] },
    M10BDB([
      'FIN-0094 an order whose plan had no rule for its type is left out and listed; saving the rates fixes its price and makes it eligible',
    ]),
  ],
  // ---- Milestone 7 (cancellation and revert)
  'FIN-0181': [
    u7(['FIN-0181 a staff cancel without a reason (or with fewer than 3 characters) is refused']),
    db7(['FIN-0181 FIN-0196 a staff cancel needs a reason; the reason, the actor and the before-state are recorded']),
    fe7([
      'FIN-0181 the cancel dialog needs a reason of 3 characters, asks "Are you sure?" and sends the reason',
      'FIN-0181 a bulk cancel sends one reason for all orders',
    ]),
    flow7(['FIN-0181 FIN-0183 staff cancel with a reason and "Are you sure?"; the reason shows on the order and in the cancelled list']),
  ],
  'FIN-0182': [
    u7(['FIN-0182 the outbound-cancel reason names the outbound order and the user']),
    db7(['FIN-0182 cancelling the outbound cancels its OMS order with a system reason naming the outbound and the user']),
  ],
  'FIN-0183': [
    fe7(['FIN-0183 an older cancel without a record reads "Reason not recorded"']),
  ],
  'FIN-0185': [
    u7(['FIN-0185 a revert is blocked by every change since the cancel, each listed']),
    db7(['FIN-0185 a revert lists every blocker and changes nothing; once clear it takes the stock again']),
    fe7([
      'FIN-0185 a revert with blockers lists each one and cannot continue',
      'FIN-0185 a clear revert shows what comes back, needs a reason and asks "Are you sure?"',
    ]),
    flow7(['FIN-0193 FIN-0185 a dispatched order without a live shipment gets its stock back at cancel; the revert shows what comes back and takes it again']),
  ],
  'FIN-0186': [
    db7(['FIN-0186 the carrier cost of a cancelled order is listed for staff to review and never charged by itself']),
    fe7(['FIN-0186 the order page shows the carrier cost of a cancelled order with a live shipment as needing review']),
  ],
  'FIN-0187': [
    u7([
      'FIN-0187 a client reason is optional and never blocks',
      'FIN-0187 clients cancel only before admin approval; staff from every stage before delivery and Delivered',
    ]),
    db7(['FIN-0187 a client cancels before approval without a reason; after approval the client is refused']),
    cl7([
      'FIN-0187 a client reason is optional: sent trimmed when given, left out when empty',
      'FIN-0187 the order page and the bulk cancel ask "Are you sure?" before cancelling',
      'FIN-0187 a bulk client cancel covers every stage before admin approval (D-097)',
    ]),
  ],
  'FIN-0188': [
    db7(['FIN-0193 FIN-0188 with a live shipment the stock waits; it is listed; only managers put it back, once']),
  ],
  'FIN-0192': [
    u7(['FIN-0192 a client undoes only its own company cancel, back to a pre-approval stage']),
    db7(['FIN-0192 a client undoes its own cancel only; a warehouse cancel stays for the warehouse']),
    cl7([
      'FIN-0192 the client undo sends no reason (it is optional for a client)',
      'FIN-0192 confirming an order (single or bulk) asks "Are you sure?" first',
    ]),
    flow7(['FIN-0187 FIN-0192 a client cancels its own order with "Are you sure?" and may undo it; a warehouse cancel has no Undo']),
  ],
  'FIN-0193': [
    u7([
      'FIN-0193 what left the warehouse is the picks minus what came back, per product, lot and location',
      'FIN-0193 stock goes back at cancel only without a live shipment, not delivered and with usable locations (Q-30, Q-32)',
    ]),
    db7(['FIN-0193 FIN-0197 a cancel without a live shipment puts the picked stock back at once, once, without calling the carrier']),
    fe7([
      'FIN-0193 FIN-0188 waiting stock and a live shipment: only managers get "Goods are back" and "Mark handled"',
      'FIN-0193 Q-32 a location that cannot hold stock must be replaced before "Goods are back" continues',
    ]),
  ],
  'FIN-0194': [
    u7(['FIN-0194 the first dispatch keeps its historical key; a dispatch after a restore gets its own']),
  ],
  'FIN-0196': [
    db7(['FIN-0181 FIN-0196 a staff cancel needs a reason; the reason, the actor and the before-state are recorded']),
  ],
  'FIN-0197': [
    fe7(['FIN-0197 the carrier cancel is an option for an order with the carrier, sent with the cancel']),
  ],
  'FIN-0204': [
    u7(['FIN-0204 a COD invalidated by something else than this cancel blocks the revert']),
    db7([
      'FIN-0204 a cancel invalidates the COD with "Order cancelled"; the revert puts it back; a paid out COD refuses the cancel',
      'FIN-0216 FIN-0204 an order on a Draft settlement cannot be cancelled until its line is removed',
    ]),
  ],
  'FIN-0216': [
    u7([
      'FIN-0216 staff may cancel a Delivered order; a returned or failed delivery order may not',
      'FIN-0216 a cancelled Delivered order has no revert target, even when earlier events name one',
    ]),
    db7(['FIN-0216 staff cancel a Delivered order (stock waits, COD invalidated); a client may not']),
    fe7(['FIN-0216 a Delivered order is cancelled one at a time, with a warning naming the COD']),
    flow7(['FIN-0216 FIN-0204 a Delivered order is cancelled with a COD warning; its stock waits until "Goods are back"']),
  ],
  // ---- Milestone 11 (settlement pages)
  'FIN-0121': [
    M11U([
      'FIN-0121 every figure comes from its own bucket; no carried-forward amount exists',
      'FIN-0121 an empty system shows zeros',
    ]),
    M11DB([
      'FIN-0121 the dashboard puts each COD in one bucket and splits Issued nets by who owes',
    ]),
    M11FE([
      'FIN-0121 the dashboard and print routes are under the settlements group',
      'FIN-0121 the dashboard cards drill down to filtered lists that read ?status=',
    ]),
    M11E2E([
      'FIN-0121 FIN-0123 the dashboard opens the filtered list, which shows totals',
    ]),
  ],
  'FIN-0123': [
    M11DB([
      'FIN-0128 FIN-0123 a settled COD links to its settlement, Invalid COD is out of the total, list totals match',
    ]),
    M11FE([
      'FIN-0123 FIN-0218 the list shows totals and the detail page exports and prints',
    ]),
    M11E2E([
      'FIN-0121 FIN-0123 the dashboard opens the filtered list, which shows totals',
    ]),
  ],
  'FIN-0124': [
    M11E2E([
      'FIN-0124 FIN-0125 FIN-0218 the admin statement tabs agree, export Excel and print',
    ]),
  ],
  'FIN-0125': [
    M11U([
      'FIN-0125 summary, overview and lines all reconcile to the same net',
    ]),
    M11FE([
      'FIN-0125 overview, COD, fees and summary tabs all end on the same net',
      'FIN-0125 a statement that does not reconcile is shown as an error',
      'FIN-0125 net captions state each audience sign',
    ]),
    M11E2E([
      'FIN-0124 FIN-0125 FIN-0218 the admin statement tabs agree, export Excel and print',
    ]),
  ],
  'FIN-0126': [
    M11U([
      'FIN-0126 each line goes into its own table with only that table columns',
    ]),
    M11FE([
      'FIN-0126 each table shows only its own columns',
    ]),
  ],
  'FIN-0127': [
    M11U([
      'FIN-0127 the admin sees carrier cost and margin; the client never does',
      'FIN-0127 zero fee, missing carrier cost, negative margin and source change are flagged',
    ]),
    M11FE([
      'FIN-0127 the admin sees carrier cost, margin and the negative-margin flag',
    ]),
  ],
  'FIN-0128': [
    M11DB([
      'FIN-0128 FIN-0123 a settled COD links to its settlement, Invalid COD is out of the total, list totals match',
    ]),
    M11FE([
      'FIN-0128 the COD page links settled COD and flags Invalid COD',
    ]),
    M11E2E([
      'FIN-0128 the COD page has a Settled card and the dashboard opens it filtered',
    ]),
    M10BE2E([
      'FIN-0105 FIN-0128 FIN-0141 an item added from the panel is settled: the COD links to the settlement and the client sees the order line',
    ]),
  ],
  'FIN-0141': [
    M11U([
      'FIN-0141 Q-36 the notification states the result in the client sign and links to the settlement',
    ]),
    M11DB([
      'FIN-0141 Q-36 issuing and settling each write one notification to the client company',
      'FIN-0141 FIN-0142 FIN-0218 the client statement and export equal the admin net in the client sign',
    ]),
    M11CL([
      'FIN-0141 the Settlements menu exists for both client roles and is gated by the server switch',
      'FIN-0141 Q-36 a settlement notification opens the settlement',
    ]),
    M11E2E([
      'FIN-0141 FIN-0142 Q-36 the client is notified on issue and sees the same net with its own sign',
    ]),
    M10BE2E([
      'FIN-0105 FIN-0128 FIN-0141 an item added from the panel is settled: the COD links to the settlement and the client sees the order line',
    ]),
  ],
  'FIN-0142': [
    M11U([
      'FIN-0142 the client sees the same net with the opposite sign',
    ]),
    M11DB([
      'FIN-0141 FIN-0142 FIN-0218 the client statement and export equal the admin net in the client sign',
    ]),
    M11CL([
      'FIN-0142 every section ends on the same net in the client sign',
      'FIN-0142 the client never sees carrier cost or margin',
      'FIN-0142 the result is worded from the client side',
    ]),
    M11E2E([
      'FIN-0141 FIN-0142 Q-36 the client is notified on issue and sees the same net with its own sign',
    ]),
  ],
  'FIN-0218': [
    M11U([
      'FIN-0218 the client export has no carrier cost or margin; the admin export does',
      'FIN-0218 the export rows and summary equal the statement net',
    ]),
    M11DB([
      'FIN-0141 FIN-0142 FIN-0218 the client statement and export equal the admin net in the client sign',
    ]),
    M11FE([
      'FIN-0218 the printable view shows every section at once',
      'FIN-0123 FIN-0218 the list shows totals and the detail page exports and prints',
    ]),
    M11CL([
      'FIN-0218 the detail page exports Excel and has a printable view',
    ]),
    M11E2E([
      'FIN-0124 FIN-0125 FIN-0218 the admin statement tabs agree, export Excel and print',
    ]),
  ],
  // ---- Milestone 9
  'FIN-0076': [
    { file: M9RULES, kind: 'unit', gate: 'backend', cases: [
      'FIN-0076 the left-the-warehouse statuses are shipped and every later outbound status, never before dispatch',
      'FIN-0076 the period is from inclusive, to exclusive; an unknown moment is kept (flagged by the service)',
    ] },
    db9([
      'FIN-0076 the outbound records one left-the-warehouse moment when it is dispatched; it is never changed later',
      'FIN-0076 the period filters on the eligibility moment (from inclusive, to exclusive); an item without a price is flagged',
    ]),
    { file: M9FE, kind: 'unit', gate: 'frontend', cases: ['FIN-0076 the chosen "to" day is included: the API receives the next day as its exclusive end'] },
    flow9(['FIN-0076 a period that ends before today hides the items of today']),
  ],
  'FIN-0078': [
    { file: M9RULES, kind: 'unit', gate: 'backend', cases: ['FIN-0078 inbound is eligible from completedAt, never before completion'] },
    db9(['FIN-0078 an inbound is eligible once completed, with the fee fixed at completion; before completion or cancelled never']),
    flow9(['FIN-0080 FIN-0078 a delivered COD order becomes eligible only once its COD is Available; the inbound that stocked it is eligible']),
  ],
  'FIN-0079': [
    { file: M9RULES, kind: 'unit', gate: 'backend', cases: [
      'FIN-0079 a plain outbound is eligible once it left the warehouse, at its shipped timestamp, also when delivered or returned',
      'FIN-0079 an outbound made from an OMS order is never eligible as outbound (charged once, as OMS)',
    ] },
    db9(['FIN-0079 a plain outbound is eligible when dispatched; an OMS outbound is never eligible as outbound, only once as OMS']),
    { file: M9FE, kind: 'unit', gate: 'frontend', cases: ['FIN-0079 every row links to its own source order'] },
  ],
  'FIN-0080': [
    { file: M9RULES, kind: 'unit', gate: 'backend', cases: [
      'FIN-0080 a delivered COD order is eligible only with Available COD, from the later of delivery and Available',
      'FIN-0080 a delivered COD order with %s COD is not eligible (%s)',
      'FIN-0080 a delivered COD order without a COD record is not eligible (Retry COD first)',
      'FIN-0080 a delivered prepaid or credit order is eligible from delivery, without COD',
      'FIN-0080 orders still in progress are never eligible',
    ] },
    db9([
      'FIN-0080 a delivered COD order is eligible only while its COD is Available; Pending again removes it',
      'FIN-0080 the Milestone 10 eligibility source gives the fixed amounts and the COD fee, leaves out an item on a settlement line and still resolves it',
    ]),
    { file: M9FE, kind: 'unit', gate: 'frontend', cases: ['FIN-0080 FIN-0081 FIN-0184 the page lists eligible items with fee and COD, and excluded orders with the reason; it has no action button'] },
    flow9(['FIN-0080 FIN-0078 a delivered COD order becomes eligible only once its COD is Available; the inbound that stocked it is eligible']),
  ],
  'FIN-0081': [
    { file: M9RULES, kind: 'unit', gate: 'backend', cases: ['FIN-0081 a returned order is eligible for fees only after the return is received; never while pending receipt'] },
    db9(['FIN-0081 a returned order is eligible for fees only after the return is received; never while pending receipt']),
    flow9(['FIN-0081 a returned order is eligible for fees only after the return is received']),
  ],
  'FIN-0184': [
    { file: M9RULES, kind: 'unit', gate: 'backend', cases: [
      'FIN-0184 an OMS order cancelled from %s is never eligible, even delivered with Available COD',
      'FIN-0184 an OMS order whose outbound was cancelled is excluded even when the OMS status says delivered',
      'FIN-0184 a rejected (legacy) OMS order is excluded as cancelled',
      'FIN-0184 cancelled outbound and inbound orders are excluded; the rule lists exactly the cancelled statuses',
      'FIN-0184 an OMS order with a cancellation that was not reverted stays excluded whatever its status says',
    ] },
    db7([
      'FIN-0184 (Milestone 7 side) a cancelled order keeps no live COD: the cancel invalidates it',
      'FIN-0184 an order with an open cancellation record is never listed as eligible, even if its status is written back',
    ]),
    db9([
      'FIN-0184 a cancelled order with a fixed fee, an Available COD and a shipping fee produces no item',
      'FIN-0184 the eligibility preview is read only and refused to roles without finance access',
    ]),
    { file: M9FE, kind: 'unit', gate: 'frontend', cases: [
      'FIN-0184 finance readers (and only they) can open the page, like the backend read level',
      'FIN-0184 the page and its menu entry are registered',
    ] },
    flow9(['FIN-0184 a cancelled order that left the warehouse is never eligible']),
  ],
  // ---- Milestone 15
  'FIN-0151': [
    unit('backend/src/modules/billing/m15-resource-volume.unit.spec.ts', [
      'FIN-0151 consumption is stock x product volume; products without dimensions count 0 and are flagged',
      'FIN-0151 company usage reports the products without dimensions next to the used volume',
      'FIN-0151 the admin storage preview is informational: no rate, no amount, no invoice line type',
    ]),
    M15DB([
      'FIN-0151 consumption is computed from stock; a product without dimensions counts 0 and is flagged',
      'FIN-0151 the admin storage preview lists consumption and flags, with no price, amount or invoice line type',
    ]),
    { file: 'frontend/src/components/billing/m15-resource-volume.unit.spec.tsx', kind: 'unit', gate: 'frontend', cases: [
      'FIN-0151 the plan storage panel shows consumption and flags products without dimensions',
      'FIN-0151 the flag reads correctly for one and many products, and is empty for none',
      'FIN-0151 no admin screen turns volume into an invoice line or a price',
    ] },
    { file: 'client-frontend/src/lib/m15-storage.unit.spec.ts', kind: 'unit', gate: 'client-frontend', cases: [
      'FIN-0151 the client flag names how many products are not counted, in English and Arabic',
      'FIN-0151 the billing page shows the flag next to warehouse capacity and never prices volume',
    ] },
    { file: M15E2E, kind: 'e2e', gate: 'e2e', cases: [
      'FIN-0151 the admin plan page shows consumption from stock and flags a product without dimensions',
      'FIN-0151 the invoice storage view is information only and offers no invoice line',
      'FIN-0151 the client billing page shows used volume and flags products without dimensions',
    ] },
  ],
  'FIN-0221': [
    unit('backend/src/modules/shipping/m15-fx-retired.unit.spec.ts', [
      'FIN-0221 reading the settings never fetches a rate, even for an old automatic row',
      'FIN-0221 conversions use the rate an admin entered, never the last automatic rate',
      'FIN-0221 switching to automatic is refused and the source test endpoint is gone',
      'FIN-0221 no application code imports the retired rate fetchers',
    ]),
    M15DB(['FIN-0221 FIN-0034 an SYP carrier cost converts with the rate an admin entered; an old automatic rate is history only']),
    { file: 'frontend/src/components/billing/m15-resource-volume.unit.spec.tsx', kind: 'unit', gate: 'frontend', cases: [
      'FIN-0221, changed by D-160: the retired source test stays gone; a rate comes from the money module only',
    ] },
  ],
  // FIN-0034 closes with FIN-0221: SYP carrier cost conversion with the admin rate, on one database.
  'FIN-0034': [
    M15DB(['FIN-0221 FIN-0034 an SYP carrier cost converts with the rate an admin entered; an old automatic rate is history only']),
  ],
  // ---- Milestone 10 part A (settlement foundation, behind the go-live switch)
  'FIN-0092': [
    M10U([
      'FIN-0092 settlement numbers read STL-YYYY-00001',
      'FIN-0092 the client view never carries the carrier cost, rule snapshot or staff ids',
    ]),
    M10RLS([
      'FIN-0092 every company-scoped table created by Milestone 10 part A is listed for row-level security',
      'FIN-0092 every settlement table gets the finance policies, ENABLE and FORCE in a migration',
    ]),
    M10DB([
      'FIN-0092 a draft keeps each line with its amounts and rule snapshot; RLS shows a client only its own settlements',
      'FIN-0092 an order that was ever on a settlement line, even a removed one, cannot be deleted permanently (D-041)',
    ]),
  ],
  'FIN-0093': [
    M10U([
      'FIN-0093 a second active line for the same item is a 409',
    ]),
    M10DB([
      'FIN-0093 an item is on at most one active line: a second settlement is refused, even when both add at once',
    ]),
  ],
  'FIN-0095': [
    M10DB([
      'FIN-0095 removing a line frees its item for another settlement; on an Issued settlement it needs a reason',
    ]),
    M10E2E([
      'FIN-0095 FIN-0100 a line removed with a reason leaves the totals; an Issued settlement is cancelled with a reason',
    ]),
    M10BDB([
      'FIN-0095 FIN-0105 FIN-0106 a removed line is ready to settle again; settling settles the COD and the cycle, never again eligible',
    ]),
    M10BFE([
      'FIN-0095 the panel lists amounts, flags an item whose fee is not fixed, and can select all',
    ]),
    M10BE2E([
      'FIN-0094 FIN-0095 building a draft adds the Available COD order at its fixed price; a removed line is ready to settle again',
    ]),
  ],
  'FIN-0096': [
    M10DB([
      'FIN-0096 a custom line always has a reason and its sign decides who owes whom',
    ]),
    M10FE([
      'FIN-0096 a custom amount is signed, at most 2 decimals and never 0',
    ]),
    M10E2E([
      'FIN-0096 FIN-0097 FIN-0098 a draft gets signed custom lines, is issued, then settled with a payment reference and locks',
    ]),
  ],
  'FIN-0097': [
    M10U([
      'FIN-0097 the worked example: 10 x $10 COD less 10+10+30+10 charges = +$40 to the client',
      'FIN-0097 everything returned: no COD, only charges, so the client owes Emdad',
      'FIN-0097 adjustments add with their sign; removed lines do not count; zero is even',
      'FIN-0097 each line is rounded half-up to cents before it is summed',
    ]),
    M10DB([
      'FIN-0097 the worked example: ten $10 CODs less $60 of charges pay the client $40',
    ]),
    M10FE([
      'FIN-0097 the admin reads who owes whom from the admin amount',
    ]),
    M10E2E([
      'FIN-0096 FIN-0097 FIN-0098 a draft gets signed custom lines, is issued, then settled with a payment reference and locks',
    ]),
  ],
  'FIN-0098': [
    M10U([
      'FIN-0098 only Draft -> Issued -> Settled, and Draft/Issued -> Cancelled',
      'FIN-0098 only Draft and Issued are editable; Issued edits need a reason',
      'FIN-0098 the client never sees a Draft',
      'FIN-0098 a trigger refusal is a 409 with its message',
    ]),
    M10DB([
      'FIN-0098 Draft -> Issued -> Settled; a Settled settlement and its lines never change, even in SQL',
    ]),
    M10FE([
      'FIN-0098 Draft: edit, issue, cancel; Issued: edit with reason, settle, cancel; Settled/Cancelled: nothing',
    ]),
    M10E2E([
      'FIN-0096 FIN-0097 FIN-0098 a draft gets signed custom lines, is issued, then settled with a payment reference and locks',
    ]),
  ],
  'FIN-0099': [
    M10DB([
      'FIN-0099 a mistake in a Settled settlement is corrected by a linked line in the next one, with a reason',
    ]),
  ],
  'FIN-0100': [
    M10DB([
      'FIN-0100 cancelling an Issued settlement needs a reason and frees its lines; a cancelled settlement never changes',
    ]),
    M10E2E([
      'FIN-0095 FIN-0100 a line removed with a reason leaves the totals; an Issued settlement is cancelled with a reason',
    ]),
  ],
  'FIN-0101': [
    M10U([
      'FIN-0101 a Settled settlement can never be undone or reopened',
    ]),
  ],
  'FIN-0102': [
    M10DB([
      'FIN-0102 the client sees its settlement from Issued on, with its own sign and history, never a Draft or internal fields',
    ]),
    M10FE([
      'FIN-0102 a reason is optional on a Draft and required on an Issued settlement',
    ]),
  ],
  'FIN-0103': [
    M10U([
      'FIN-0103 no carried-forward amounts: a settlement total is the sum of its own lines only',
    ]),
  ],
  'FIN-0104': [
    M10U([
      'FIN-0104 a COD correction is refused only while on an Issued settlement (Q-04)',
    ]),
    M10DB([
      'FIN-0104 a source change refreshes a Draft line, flags an Issued line until applied with a reason, and a COD correction waits (Q-04)',
    ]),
    M10BDB([
      'FIN-0104 with the real source a changed shipping fee refreshes a Draft line and flags an Issued line until applied',
    ]),
  ],
  'FIN-0105': [
    M10DB([
      'FIN-0105 settling settles and locks its CODs; no COD path changes them afterwards',
    ]),
    M10BDB([
      'FIN-0095 FIN-0105 FIN-0106 a removed line is ready to settle again; settling settles the COD and the cycle, never again eligible',
    ]),
    M10BE2E([
      'FIN-0105 FIN-0128 FIN-0141 an item added from the panel is settled: the COD links to the settlement and the client sees the order line',
    ]),
  ],
  'FIN-0106': [
    M10U([
      'FIN-0106 Available -> Pending is refused while the COD is on a Draft or Issued settlement',
    ]),
    M10DB([
      'FIN-0106 Available -> Pending is refused while the COD is on a Draft or Issued settlement; after removal it works',
    ]),
    M10BDB([
      'FIN-0095 FIN-0105 FIN-0106 a removed line is ready to settle again; settling settles the COD and the cycle, never again eligible',
    ]),
  ],
  'FIN-0212': [
    unit(M13U, ['FIN-0212 on by default the old writes are refused; the kill switch restores them']),
    M10U([
      'FIN-0212 the switch is on unless set to false/0/no/off (D-125)',
      'FIN-0212 off: settlement routes answer 404 and old finance writes stay allowed',
      'FIN-0212 on: settlement routes open and old finance writes are refused (for M13)',
      'FIN-0212 off: the service refuses before touching the database',
    ]),
    M10DB([
      'FIN-0212 with the switch off every settlement action answers 404 and writes nothing; on, it works',
    ]),
    M10FE([
      'FIN-0212 hidden for everyone while the switch is off',
      'FIN-0212 shown to finance readers only while the switch is on',
      'FIN-0212 the Finance menu item is not active on the settlements pages',
    ]),
    M10E2E([
      'FIN-0212 the Settlements menu opens the settlement list',
    ]),
  ],
  'FIN-0214': [
    M10DB([
      'FIN-0214 the shipping fee of an order line is edited on a Draft or Issued settlement with a reason; the order and audit follow',
    ]),
  ],

  // ---- Milestone 6
  'FIN-0199': [
    unit(M6C, [
      'FIN-0199 classifies every documented status (not dispatched, no carrier history)',
      'FIN-0199 after our dispatch, problem events are post-handover and a cancel is ambiguous',
      'FIN-0199 a cancel after the carrier reported possession is ambiguous even before our dispatch',
      'FIN-0199 Joud cancels, Sila pending cancels and undocumented statuses are ambiguous',
    ]),
    unit(M6U, ['FIN-0199 D-016 case 3: a lost parcel is recorded, flagged and staff are notified; the order does not change']),
    db6(['FIN-0199 a carrier webhook event is stored on the order with its classification']),
    { file: M6FE, kind: 'unit', gate: 'frontend', cases: [
      'FIN-0199 each event shows its classification; an ambiguous one is flagged with a banner',
      'FIN-0199 the admin order page shows the carrier events panel',
    ] },
    flow6(['FIN-0199 an in-transit event after dispatch is shown "With the carrier" and applied']),
  ],
  'FIN-0200': [
    unit(M6U, [
      'FIN-0200 an event on a cancelled order is recorded only and flagged for staff',
      'FIN-0200 an in-transit event on a cancelled order is recorded and staff are told; nothing changes',
    ]),
    db6(['FIN-0200 a carrier event on a cancelled order is recorded only']),
    { file: M6FE, kind: 'unit', gate: 'frontend', cases: ['FIN-0200 an event on a cancelled order says it was recorded only'] },
    flow6(['FIN-0200 a carrier event on a cancelled order is recorded only']),
  ],
  'FIN-0201': [
    unit(M6U, ['FIN-0201 a carrier cancel after dispatch never cancels the order: ambiguous, flagged, nothing changes']),
    unit(M6TRK, [
      'FIN-0201 post-OFD cancel is ambiguous: flagged, the order is not changed and no return draft',
      'FIN-0201 an unsolicited Sila cancel after dispatch does not cancel the OMS order; it is flagged',
    ]),
    db6(['FIN-0201 a carrier cancel after dispatch never cancels the order; it is flagged and staff are notified']),
    flow6(['FIN-0201 FIN-0199 a carrier cancel after dispatch is shown as unclear and flagged; the order is not cancelled']),
  ],
  'FIN-0202': [
    unit(M6U, ['FIN-0202 a pre-handover carrier cancel still unlinks the shipment (the order is not cancelled)']),
    db6(['FIN-0202 a carrier cancel before handover still unlinks the shipment and never cancels the order']),
  ],
  'FIN-0203': [
    unit(M6C, ['FIN-0203 every documented status of Sila, Babel, Fatih and Sena is covered by the vocabulary and has an expected class']),
  ],
  'FIN-0205': [
    unit(M6C, ['FIN-0205 Sila maps every documented status; undocumented ones never move the order']),
  ],
  'FIN-0206': [
    unit(M6U, ['FIN-0206 Babel cancel calls POST /deleteShipment and reports a confirmed delete']),
    unit(M6C, ['FIN-0206 "Shipment not found" is pre-handover only after we deleted the shipment at Babel']),
  ],
  'FIN-0207': [
    unit(M6C, ['FIN-0207 Fatih and Sena map their documented statuses']),
    unit(M6SENA, ['FIN-0207 maps lost, damaged and problem outcomes to unknown (recorded and flagged)']),
  ],
  'FIN-0208': [
    unit(M6U, [
      'FIN-0208 a later carrier event corrects Delivered through the COD lifecycle',
      'FIN-0208 a correction the COD blocks is flagged instead; an older event stays a blocked regression',
    ]),
    db6([
      'FIN-0208 a later carrier event corrects Delivered: the order leaves Delivered and its COD is invalidated',
      'FIN-0208 a carrier correction of Delivered whose COD is paid out is refused and flagged; nothing changes',
    ]),
    flow6(['FIN-0208 a later carrier event corrects Delivered and invalidates the COD; an Available COD stops carrier updates']),
  ],
  'FIN-0209': [
    unit(M6U, [
      'FIN-0209 with carrier updates stopped, events are recorded for staff and never applied',
      'FIN-0209 polling skips an order whose carrier updates are stopped',
    ]),
    db6([
      'FIN-0209 stopping carrier updates needs super_admin or wh_manager and a reason; events are then recorded, not applied',
      'FIN-0209 a COD set to Available stops carrier updates automatically; restarting is refused while it stays Available',
    ]),
    { file: M6FE, kind: 'unit', gate: 'frontend', cases: [
      'FIN-0209 "Stop carrier updates" needs a reason and "Are you sure?", then sends the reason',
      'FIN-0209 stopped updates show who stopped them, events missed meanwhile, and a COD block on restarting',
      'FIN-0209 only super_admin and wh_manager get the switch and the review button',
    ] },
    flow6(['FIN-0209 "Stop carrier updates" with a reason: a later Delivered is recorded, not applied; restarting does not replay it']),
    unit('backend/src/modules/shipping/carrier-events.controller.unit.spec.ts', [
      'FIN-0209 finance and operator users can read the carrier events of an order',
      'FIN-0209 the carrier-updates switch and Mark as reviewed stay super admin / warehouse manager only',
    ]),
  ],
  // ---- Milestone 8
  'FIN-0061': [
    M8DB(['FIN-0061 a company cannot be created without a valid plan; with one, company, plan, rules and first cycle are saved together']),
    { file: M8FE, kind: 'unit', gate: 'frontend', cases: ['FIN-0061 the New company form includes the plan and sends it with the company'] },
    flow8(['FIN-0061 FIN-0066 a new company is created with its plan; the plan page shows it']),
  ],
  'FIN-0062': [
    { file: M8RULES, kind: 'unit', gate: 'backend', cases: [
      'FIN-0062 a plan has a subscription, a cycle, one rule per order type and a COD %',
      'FIN-0062 a missing plan or a missing order type rule is refused',
      'FIN-0062 negative amounts, bad cycles, a COD % above 100 and fractional units are refused',
      'FIN-0062 a step price without a step size is refused',
      'FIN-0062 prices are compared in one canonical form',
    ] },
    M8DB(['FIN-0062 an active plan without order fee rates is listed once in Needs attention, notifies finance writers and closes when its rates are saved']),
    { file: M8FE, kind: 'unit', gate: 'frontend', cases: ['FIN-0062 a plan without order fee rates in Needs attention links to its plan edit page'] },
  ],
  'FIN-0063': [{ file: M8RULES, kind: 'unit', gate: 'backend', cases: [
    'FIN-0063 an order exactly at the base weight and units pays the base price',
    'FIN-0063 one gram over the base weight starts a whole weight step',
    'FIN-0063 one unit over the base starts a whole unit step',
    'FIN-0063 weight and unit increments both add',
    'FIN-0063 exactly at a step boundary does not start the next step',
    'FIN-0063 no step size means no step is charged; a zero rule charges nothing',
    'FIN-0063 weight is the sum of product weight x quantity and units the sum of quantities',
    'FIN-0063 a product without a weight counts 0 kg and is reported',
    'FIN-0063 the fee is rounded half-up to 2 decimals',
  ] }],
  'FIN-0064': [M8DB(['FIN-0064 the fee is fixed when the order leaves the warehouse; a later plan edit never changes it'])],
  'FIN-0065': [
    { file: M8FE, kind: 'unit', gate: 'frontend', cases: ['FIN-0065 the templates page and the separate New plan page are retired'] },
    flow8(['FIN-0065 the old template and New plan links lead to the plans list and to New company']),
  ],
  'FIN-0066': [{ file: M8FE, kind: 'unit', gate: 'frontend', cases: [
    'FIN-0066 one form: subscription, cycle, COD % and the seven fields of each order type, no volume fee',
    'FIN-0066 every field is validated before saving, like the API',
    'FIN-0066 a field error is shown under its field and typing updates the value',
    'FIN-0066 the form round-trips the API plan and detects a price change',
  ] }],
  'FIN-0068': [
    M8DB(['FIN-0068 a plan price change records one pending settlement request with the warning; saving the same prices records none']),
    { file: M8FE, kind: 'unit', gate: 'frontend', cases: ['FIN-0068 a price change is confirmed after the settlement warning'] },
    flow8(['FIN-0068 changing a price asks first, then saves with the settlement warning']),
  ],
  'FIN-0069': [
    { file: M8ACCESS, kind: 'unit', gate: 'backend', cases: [
      'FIN-0069 an active company with an active plan may operate, with or without a current cycle',
      'FIN-0069 a company without an active plan is refused',
      'FIN-0069 a restricted company is still refused (expired cycle without renewal)',
    ] },
    M8DB(['FIN-0069 an active company with an active plan may operate without a current cycle; without a plan it may not']),
    db13(['FIN-0069 after go-live the gate is the active plan; the old ledger account decides nothing']),
  ],
  'FIN-0070': [{ file: M8RULES, kind: 'unit', gate: 'backend', cases: [
    'FIN-0070 10% of a collected $100 COD is $10',
    'FIN-0070 the fee is on the current amount after a partial return',
    'FIN-0070 no fee while Pending, nor on a returned, invalidated or cancelled order',
    'FIN-0070 the COD fee is rounded half-up to 2 decimals',
  ] }],
  'FIN-0082': [M8DB(['FIN-0082 an expired cycle renews once even when the processor runs twice; unpaid cycles accumulate with their own subscription'])],
  'FIN-0083': [M8DB(['FIN-0083 a suspended company keeps accruing its subscription and stays suspended'])],
  'FIN-0129': [{ file: M8FE, kind: 'unit', gate: 'frontend', cases: ['FIN-0129 the plans list shows subscription, OMS order fee and COD fee per client'] }],
  'FIN-0144': [
    { file: 'backend/src/modules/client-portal/billing/client-billing-plan.m8.unit.spec.ts', kind: 'unit', gate: 'backend', cases: [
      'FIN-0144 the client sees the subscription, cycle, COD % and the rule of each order type',
      'FIN-0144 usage rows carry orders, units, weight and fees only (never carrier cost)',
    ] },
    M8DB(['FIN-0144 the client billing page shows rates, cycle, next billing date and usage, never carrier cost']),
    { file: M8CLIENT, kind: 'unit', gate: 'client-frontend', cases: [
      'FIN-0144 each order type rate is described in words, in English and Arabic',
      'FIN-0144 the billing page shows rates, COD fee, next billing date and usage, never carrier cost',
    ] },
    flow8(['FIN-0144 the client billing page shows the rates of each order type and the COD fee']),
  ],
  'FIN-0215': [
    { file: M8ACCESS, kind: 'unit', gate: 'backend', cases: [
      'FIN-0215 creating anything for a suspended company is refused with a clear message',
      'FIN-0215 a suspended company may sign in to the client portal, read only; archived may not',
      'FIN-0215 a read-only client may read and manage its own session but change nothing else',
    ] },
    M8DB(['FIN-0215 a suspended company cannot create anything but its client billing page stays readable']),
    { file: M8CLIENT, kind: 'unit', gate: 'client-frontend', cases: ['FIN-0215 a suspended company sees a read-only banner and cannot create'] },
  ],
  'FIN-0007': [db([
    'FIN-0007 harness connects to the seeded database',
    'FIN-0007 fixture creates a delivered COD order with a COD record and removes it',
  ])],
  'FIN-0008': [{ file: 'docs/finance/tools/tree.test.mjs', kind: 'unit', gate: 'finance-tree', cases: [
    'FIN-0008 a node missing compared with the last build is reported',
    'FIN-0008 a registered test case missing from its file is reported',
  ] }],
  'FIN-0002': [
    { file: GUARD, kind: 'unit', gate: 'backend', cases: [
      'FIN-0002 finance write allowed only for super_admin, wh_manager, finance',
      'FIN-0002 finance read allowed also for viewer',
      'FIN-0002 wh_operator may read COD and switch Pending and Available but not adjust, retry or touch plans',
      'FIN-0002 inventory_controller has no finance access',
      'FIN-0002 every COD route declares its finance access level',
      'FIN-0002 plan write routes allow finance',
      'FIN-0002 guard without a level fails closed',
    ] },
    db(['FIN-0002 a refused role cannot change a COD record (row unchanged)']),
    { file: ADMIN_FIN, kind: 'unit', gate: 'frontend', cases: [
      'FIN-0002 COD menu and page roles match the backend rule',
      'FIN-0002 COD status change for writers and operators, not viewers',
    ] },
  ],
  'FIN-0043': [
    { file: COD_RULE, kind: 'unit', gate: 'backend', cases: [
      'FIN-0043 pending to available allowed',
      'FIN-0043 available to pending allowed',
      'FIN-0043 paid_out is never a staff target',
      'FIN-0043 returned is never a staff target',
      'FIN-0043 a paid_out or returned record cannot be changed by staff',
      'FIN-0043 DTOs accept only pending and available',
    ] },
    { file: 'backend/src/modules/cod/m2-09-cod-scan.unit.spec.ts', kind: 'unit', gate: 'backend', cases: [
      'FIN-0043 B3: paid_out by hand is refused on the record page and for selected records; nothing written',
      'FIN-0043 scan path refuses returned',
    ] },
    db([
      'FIN-0043 setStatus to available then pending writes two status events',
      'FIN-0043 paid_out and returned refused and record unchanged',
    ]),
    { file: ADMIN_FIN, kind: 'unit', gate: 'frontend', cases: [
      'FIN-0043 detail page offers only Pending and Available',
      'FIN-0043 scan offers only Pending and Available',
      'FIN-0043 pending to available asks for confirmation',
    ] },
  ],
  'FIN-0210': [
    { file: COD_RULE, kind: 'unit', gate: 'backend', cases: [
      'FIN-0210 counts ignore the status filter but keep the other filters',
      'FIN-0210 every status has a count and all equals their sum',
    ] },
    db(['FIN-0210 status counts match the database and ignore the status filter']),
  ],
  'FIN-0052': [db(['FIN-0052 client COD report lists only orders with a COD record'])],
  'FIN-0143': [{ file: COD_RULE, kind: 'unit', gate: 'backend', cases: ['FIN-0143 client COD routes are read only (GET)'] }],
  // ---- Milestone 2
  'FIN-0003': [
    { file: 'backend/src/modules/client-portal/billing/client-finance-allowlist.unit.spec.ts', kind: 'unit', gate: 'backend', cases: [
      'FIN-0003 invoice, cycle and lines keep only allow-listed fields',
      'FIN-0003 breakdown orders never carry carrier cost or margin',
      'FIN-0003 plan keeps only allow-listed fields',
      'FIN-0003 draft invoices are never shown to the client',
    ] },
    db(['FIN-0003 client invoice list never shows drafts or internal fields']),
  ],
  'FIN-0004': [{ file: 'backend/src/common/money/request-currency.unit.spec.ts', kind: 'unit', gate: 'backend', cases: [
    'FIN-0004 a currency or none reaches the service, which compares it with the switch or the order',
    'FIN-0004 something that is no text, or a long text, is refused',
  ] }],
  'FIN-0005': [{ file: 'backend/src/common/money/money.unit.spec.ts', kind: 'unit', gate: 'backend', cases: [
    'FIN-0005 half-up to 2 decimals, including the binary edge cases',
    'FIN-0005 a total is the sum of the rounded lines',
    'FIN-0005 billing and COD export use the shared rule',
  ] }],
  'FIN-0006': [
    { file: 'backend/src/common/finance/finance-audit.unit.spec.ts', kind: 'unit', gate: 'backend', cases: [
      'FIN-0006 a row keeps who, why, before and after',
      'FIN-0006 a manual correction without a reason is refused',
      'FIN-0006 a row without before and after is refused',
      'FIN-0006 system changes are recorded with a system actor',
    ] },
    db(['FIN-0006 COD status change and adjustment each write one finance audit row']),
  ],
  'FIN-0009': [
    db([
      'FIN-0009 a missing value is flagged once and finance staff are notified',
      'FIN-0009 bulk correction writes the value, resolves the markers and audits each',
      'FIN-0009 a field without a registered correction is refused and nothing changes',
    ]),
    { file: 'backend/src/modules/finance/missing-values/registered-fields.unit.spec.ts', kind: 'unit', gate: 'backend', cases: [
      'FIN-0009 an order shipping fee can be corrected with a 2-decimal USD amount',
    ] },
    { file: ADMIN_FIN, kind: 'unit', gate: 'frontend', cases: [
      'FIN-0009 needs attention page and menu are for finance writers only',
      'FIN-0009 only open, correctable rows can be ticked; a correction needs a value and a reason',
    ] },
  ],
  'FIN-0211': [
    { file: 'backend/src/modules/finance/finance-rls-tables.unit.spec.ts', kind: 'unit', gate: 'backend', cases: [
      'FIN-0211 every finance_* table in the schema is listed for row-level security',
      'FIN-0211 every listed table gets the standard policies, ENABLE and FORCE in a migration',
    ] },
    db(['FIN-0211 a client principal sees only its own company finance rows']),
    { file: 'backend/src/modules/finance/finance-rls-tables.unit.spec.ts', kind: 'unit', gate: 'backend', cases: [
      'FIN-0211 every company-scoped table created by Milestone 8 is listed for row-level security',
      'FIN-0211 every listed billing table gets the standard policies, ENABLE and FORCE in a migration',
      'FIN-0211 the finance policy role list is exactly the app internal roles',
      'FIN-0211 every finance and billing table uses the finance policies',
    ] },
    M8DB([
      'FIN-0211 a client principal sees only its own company billing plan rows (fee rules, plan changes, fee snapshots)',
      'FIN-0211 without the RLS bypass, viewer and inventory_controller may write fee rows and a client never reads another company',
    ]),
  ],
  // ---- Milestone 4
  'FIN-0054': [
    { file: LC, kind: 'unit', gate: 'backend', cases: [
      'FIN-0054 invalidated and returned COD never count in totals; every status has a label',
    ] },
    db(['FIN-0054 the client COD report hides an invalidated COD']),
    { file: M4FE, kind: 'unit', gate: 'frontend', cases: [
      'FIN-0054 every COD status has one wording; legacy paid out reads "Paid out before settlements"',
    ] },
  ],
  'FIN-0044': [db(['FIN-0044 a delivery revert invalidates the COD; delivering again reactivates the same record'])],
  'FIN-0041': [db(['FIN-0041 every delivered path creates the COD once'])],
  'FIN-0042': [
    db(['FIN-0042 a failed COD generation is stored, notified and retried']),
    { file: M4FE, kind: 'unit', gate: 'frontend', cases: [
      'FIN-0042 a failed COD generation shows its reason on the order with Retry COD',
    ] },
    { file: 'backend/src/common/prisma/prisma-transaction-defaults.unit.spec.ts', kind: 'unit', gate: 'backend', cases: [
      'FIN-0042 transactions get at least 15 s to run and 5 s to get a connection',
      'FIN-0042 the Prisma client is built with those defaults',
    ] },
  ],
  'FIN-0046': [db(['FIN-0046 a return whose COD change fails is not saved'])],
  'FIN-0047': [db(['FIN-0047 a return waiting for receipt keeps the COD; delivered again keeps the same record'])],
  'FIN-0048': [db(['FIN-0048 a rolled back return keeps its adjustment, adds one counter-entry and invalidates the COD'])],
  'FIN-0049': [
    { file: LC, kind: 'unit', gate: 'backend', cases: ['FIN-0049 a manual COD correction always carries a reason'] },
    db(['FIN-0049 a manual COD correction needs a reason, an active COD and leaves the amount above 0']),
  ],
  'FIN-0050': [
    db([
      'FIN-0050 a partial return lowers the COD once and keeps it pending',
      'FIN-0050 confirming receipt of a partial return lowers the COD and keeps the order delivered; the rest marks it returned',
    ]),
    { file: LC, kind: 'unit', gate: 'backend', cases: ['FIN-0050 the order is fully returned only when every ordered unit came back'] },
  ],
  'FIN-0051': [{ file: LC, kind: 'unit', gate: 'backend', cases: [
    'FIN-0051 the order COD status is always derived from the COD record',
  ] }],
  'FIN-0222': [
    { file: LC, kind: 'unit', gate: 'backend', cases: [
      'FIN-0222 only a delivered order with a completed return is partially delivered',
    ] },
    { file: M4FE, kind: 'unit', gate: 'frontend', cases: [
      'FIN-0222 a delivered order with a completed return shows a Partially delivered badge beside Delivered',
      'FIN-0222 the order list and the order detail pass the marker to the badge',
    ] },
    { file: 'client-frontend/src/lib/m4-partially-delivered.unit.spec.ts', kind: 'unit', gate: 'client-frontend', cases: [
      'FIN-0222 the orders list and the order detail show the badge when the order is partially delivered',
    ] },
  ],
  // ---- Milestone 14
  'FIN-0189': [
    { file: M14U, kind: 'unit', gate: 'backend', cases: [
      'FIN-0189 a clean cancelled order has no blocker',
      'FIN-0189 each blocking condition is named on its own',
      'FIN-0189 a pending or invalidated COD alone does not block (it is removed with the order)',
      'FIN-0189 Q-31: stock exactly put back counts as restored; partial or elsewhere does not',
    ] },
    db14([
      'FIN-0189 each blocking condition refuses the deletion and is named',
      'FIN-0189 an order whose stock was exactly put back may be deleted; its outbound and ledger stay',
      'FIN-0189 an outbound linked to an OMS order cannot be deleted on its own; the refusal names the OMS order',
    ]),
    { file: M14FE, kind: 'unit', gate: 'frontend', cases: [
      'FIN-0189 a blocked order names the blocking condition and offers no delete',
    ] },
    { file: M14E2E, kind: 'e2e', gate: 'e2e', cases: [
      'FIN-0189 a cancelled order whose stock left the warehouse cannot be deleted; the dialog names why',
    ] },
  ],
  'FIN-0190': [
    db14([
      'FIN-0190 deletion writes one archive row and one audit entry and removes the order with its COD',
      'FIN-0190 the deleted-order archive is append-only',
    ]),
    { file: M14E2E, kind: 'e2e', gate: 'e2e', cases: [
      'FIN-0190 FIN-0191 a cancelled order is deleted permanently from its page with a reason and "Are you sure?"',
    ] },
  ],
  'FIN-0191': [
    { file: M14U, kind: 'unit', gate: 'backend', cases: ['FIN-0191 only super_admin and wh_manager may delete'] },
    { file: 'backend/src/modules/client-portal/oms/m14-no-client-delete.unit.spec.ts', kind: 'unit', gate: 'backend', cases: [
      'FIN-0191 the client portal offers no order delete endpoint',
      'FIN-0191 the admin OMS API has exactly one order delete and a delete check',
    ] },
    { file: 'backend/src/modules/client-portal/oms/client-oms-order-lock.unit.spec.ts', kind: 'unit', gate: 'backend', cases: [
      'FIN-0191 the client may delete no order in any status',
    ] },
    db14([
      'FIN-0191 only super_admin and wh_manager may delete permanently; other roles are refused and nothing changes',
      'FIN-0191 a permanent deletion without a reason is refused',
    ]),
    { file: M14FE, kind: 'unit', gate: 'frontend', cases: [
      'FIN-0191 "Delete permanently" shows only on a cancelled order and only to super_admin and wh_manager',
      'FIN-0191 a reason is required, then "Are you sure?", then the delete sends the reason',
      'FIN-0191 the order page, the list and the batch rows all use the permanent delete dialog',
    ] },
    { file: 'client-frontend/src/lib/m14-no-order-delete.unit.spec.ts', kind: 'unit', gate: 'client-frontend', cases: [
      'FIN-0191 no client code sends a DELETE for an OMS order',
      'FIN-0191 the order sheet offers Cancel order for a saved order, never Delete',
    ] },
    { file: M14E2E, kind: 'e2e', gate: 'e2e', cases: [
      'FIN-0191 the orders list offers "Delete permanently" on a cancelled order only',
      'FIN-0191 the client portal offers no delete: a saved order can only be cancelled',
    ] },
  ],
  // ---- Milestone 3
  'FIN-0011': [
    { file: 'backend/src/common/finance/product-measurements.unit.spec.ts', kind: 'unit', gate: 'backend', cases: [
      'FIN-0011 staff may create a product without weight and dimensions; when given they must be above 0',
      'FIN-0011 the client cannot enter weight or dimensions',
      'FIN-0011 an edit may change weight and dimensions but not remove them',
      'FIN-0011 a product is measured only when weight, length, width and height are all above 0',
      'FIN-0011 (D-139) a quick outbound (ships at once, no approval) with an unmeasured product is refused and names it',
      'FIN-0011 (owner 2026-12-13) the products still to measure on an order, once each, in line order',
      'FIN-0011 (owner 2026-12-13) an OMS order with unmeasured products waits at approval, with the reason in both languages',
    ] },
    { file: 'backend/src/modules/oms/oms-orders-validation-parity.unit.spec.ts', kind: 'unit', gate: 'backend', cases: [
      'FIN-0011 (owner 2026-12-13) an OMS order with a product that has no weight and dimensions is ACCEPTED (held at approval instead)',
    ] },
    { file: 'backend/src/modules/oms/needs-measuring-hold.unit.spec.ts', kind: 'unit', gate: 'backend', cases: [
      'FIN-0011 NM5: create, import check and staff edit never refuse an order for missing measurements',
      'FIN-0011 NM6: approve() holds the order before it leaves for the warehouse (single, bulk and QR approval all use it)',
    ] },
    { file: 'backend/src/modules/outbound/outbound-measured-products.unit.spec.ts', kind: 'unit', gate: 'backend', cases: [
      'FIN-0011 (owner 2026-12-13, D-139) a new outbound order with a product that has no weight and dimensions is ACCEPTED (held at approval instead)',
      'FIN-0011 (D-139) outbound approval holds an order with a product that is not fully measured, naming it in both languages',
      'FIN-0011 (D-139) outbound approval passes once every product is measured; an OMS fulfilment order is held at OMS approval instead',
      'FIN-0011 (D-139) an outbound order before approval lists the products still to measure; after approval or from OMS it lists none',
    ] },
    { file: 'backend/src/modules/finance/missing-values/registered-fields.unit.spec.ts', kind: 'unit', gate: 'backend', cases: [
      'FIN-0011 product measurements are listed but corrected only on the product form',
    ] },
    db([
      'FIN-0011 a product may be created without weight and dimensions; once entered they cannot be removed',
      'FIN-0011 after its first completed inbound an unmeasured product is listed once and closed when measured',
    ]),
    { file: ADMIN_FIN, kind: 'unit', gate: 'frontend', cases: [
      'FIN-0011 an open product measurement row links to the product edit form, others do not',
    ] },
    { file: 'backend/src/integration-tests/finance/finance-m16.cases.ts', kind: 'integration', gate: 'backend-db', script: 'test:integration:finance', cases: [
      'FIN-0011 (D-139) an outbound order with an unmeasured product is accepted from the client page and API, waits at admin approval and continues once measured; inbound approval is never held',
    ] },
  ],
  'FIN-0012': [{ file: 'backend/src/common/finance/order-rules.unit.spec.ts', kind: 'unit', gate: 'backend', cases: [
    'FIN-0012 weight is the sum of product weight x quantity and units the sum of quantities',
    'FIN-0012 lines whose product has no weight are reported, not guessed',
  ] }],
  'FIN-0013': [
    { file: 'backend/src/common/finance/order-rules.unit.spec.ts', kind: 'unit', gate: 'backend', cases: [
      'FIN-0013 an order without a payment method is refused',
      'FIN-0013 a COD order needs a COD amount above 0',
      'D-159 a prepaid order needs no amount at all: empty, 0 and a price are all accepted',
      'FIN-0013 a credit order still needs an amount above 0',
      'FIN-0013 the order amount is price x quantity - discount per line, never below 0',
    ] },
    { file: 'backend/src/modules/oms/oms-orders-validation-parity.unit.spec.ts', kind: 'unit', gate: 'backend', cases: [
      'FIN-0013 a COD order with no COD amount is refused before anything is written',
      'FIN-0013 a zero-priced credit order is refused; priced it is accepted',
      'D-159 a prepaid order without any price is accepted, by create and by the import preview',
    ] },
  ],
  // ---- Milestone 5
  'FIN-0022': [
    fe([
      'FIN-0022 unsaved weight settings are shown as not configured, never as 10 kg / 5 kg',
      'FIN-0022 the calculator explains which settings are missing',
    ]),
    flow5(['FIN-0022 FIN-0033 weight settings: Cancel keeps the saved values; a non-USD currency is refused']),
  ],
  'FIN-0023': [
    unit(POLICY, [
      'FIN-0023 a group with its own weight thresholds uses them; other groups use the global policy',
      'FIN-0023 a group keeps all three thresholds or none (then the global policy applies)',
    ]),
    fe([
      'FIN-0023 a custom group sends its own thresholds; the global policy sends none',
      'FIN-0023 an incomplete custom policy example says not configured, never "+$ per kg"',
    ]),
    flow5(['FIN-0023 a custom weight policy group stays custom after saving; an empty custom policy says not configured']),
  ],
  'FIN-0024': [
    unit(POLICY, ['FIN-0024 no weight policy at all gives no rule (never an invented 10 kg / 5 kg)']),
    db5(['FIN-0024 incomplete weight settings never block: fee 0, marked "was missing" and finance staff notified']),
    flow5(['FIN-0024 FIN-0031 an order whose fee cannot be calculated is approved with fee 0 and Needs attention says why']),
  ],
  'FIN-0031': [
    db5(['FIN-0031 every fee skip reason is stored on the order marker']),
    unit('backend/src/common/finance/missing-reasons.unit.spec.ts', [
      'FIN-0031 every shipping fee skip reason has a plain sentence, never a code',
      'FIN-0031 the same code means different things for the fee and the carrier cost',
      'FIN-0031 an unknown or empty reason gives no text',
    ]),
    fe(['FIN-0031 Needs attention says why the fee or carrier cost is missing, in plain words']),
    flow5(['FIN-0024 FIN-0031 an order whose fee cannot be calculated is approved with fee 0 and Needs attention says why']),
  ],
  'FIN-0026': [
    unit('backend/src/modules/oms/oms-orders-validation-parity.unit.spec.ts', [
      'FIN-0026 admin create runs the shared fee step for the new order and never fixes the fee at creation',
    ]),
  ],
  'FIN-0027': [unit(ENTRY, ['FIN-0027 a client portal order is created through the shared create and the client cannot set a fee'])],
  'FIN-0028': [unit('backend/src/modules/client-portal/order-import/m2-04-import.unit.spec.ts', [
    'FIN-0028 every imported order goes through the shared order create (fee step) with no fee from the file',
  ])],
  'FIN-0029': [unit(ENTRY, ['FIN-0029 an admin CSV import creates each order through the shared create, never approved at import'])],
  'FIN-0030': [unit(ENTRY, ['FIN-0030 an external API order is created through the shared create with no fee of its own'])],
  'FIN-0032': [
    db5(['FIN-0032 the fee is recalculated until the order leaves the warehouse, then fixed']),
    flow5(['FIN-0032 FIN-0035 the fee is fixed when the order leaves the warehouse; the client never sees cost, rate or margin']),
  ],
  'FIN-0033': [unit(POLICY, ['FIN-0033 the shipping fee currency is USD only']), flow5(['FIN-0022 FIN-0033 weight settings: Cancel keeps the saved values; a non-USD currency is refused'])],
  'FIN-0035': [
    unit(CARRIER, [
      'FIN-0035 a manual cost wins over the carrier value and names its source',
      'FIN-0035 an older manual cost kept in the shipment metadata is still read',
      'FIN-0035 no cost at all is reported as missing, never as 0',
    ]),
    unit('backend/src/modules/client-portal/shared/client-payload-scrub.unit.spec.ts', [
      'FIN-0035 the client timeline never shows carrier cost edits, their cost or their rate',
    ]),
    flow5(['FIN-0032 FIN-0035 the fee is fixed when the order leaves the warehouse; the client never sees cost, rate or margin']),
  ],
  'FIN-0213': [
    unit(CARRIER, [
      'FIN-0213 an SYP cost keeps the SYP amount, the admin rate and date, and the USD equivalent',
      'FIN-0213 an SYP cost without a rate has no USD value and is flagged as missing a rate',
      'FIN-0213 client responses never carry the carrier cost, rate or margin',
    ]),
    db5(['FIN-0213 an SYP carrier cost keeps the SYP amount, the admin rate and date, and the USD equivalent']),
    fe(['FIN-0213 an SYP carrier cost shows its SYP amount, rate and USD; a missing one says why']),
  ],
  'FIN-0036': [db5(['FIN-0036 a repeated or older carrier cost event changes nothing; a manual cost is not replaced'])],
  'FIN-0037': [db5(['FIN-0037 an order that leaves the warehouse without a carrier cost is flagged; the cost closes it'])],
  'FIN-0038': [
    unit(CARRIER, [
      'FIN-0038 margin = shipping fee - carrier cost with the target example (3 - 2 = 1; x10 = 30 / 20 / 10)',
      'FIN-0038 a carrier cost above the fee is a visible loss; no cost means no margin',
    ]),
    fe(['FIN-0038 a negative margin is written -$2.00 and marked as a loss']),
  ],
  'FIN-0039': [
    db5(['FIN-0039 a shipping fee or carrier cost edit needs a reason and writes a finance audit row']),
    fe(['FIN-0039 a shipping fee or carrier cost change needs a reason of 3 characters or more']),
    flow5(['FIN-0039 (D-151) a shipping fee change in the edit window is recorded with its note']),
  ],
  // ---- Milestone 16 (end-to-end scenarios and parent integration tests)
  'FIN-0161': [
    { file: 'backend/src/integration-tests/finance/finance-m16.cases.ts', kind: 'integration', gate: 'backend-db', script: 'test:integration:finance', cases: [
      'FIN-0161 return after delivery: the Available COD is cancelled, the fees are charged once with no COD fee',
    ] },
    { file: 'frontend/e2e/flows/m16-scenarios.spec.ts', kind: 'e2e', gate: 'e2e', cases: [
      'FIN-0161 FIN-0040 return after delivery: the COD is cancelled, fees once, no COD fee; client owes 14 in both portals',
    ] },
  ],
  'FIN-0162': [
    { file: 'backend/src/integration-tests/finance/finance-m16.cases.ts', kind: 'integration', gate: 'backend-db', script: 'test:integration:finance', cases: [
      'FIN-0162 reverted return: delivered again, one active COD with its history, no double fee',
    ] },
    { file: 'frontend/e2e/flows/m16-scenarios.spec.ts', kind: 'e2e', gate: 'e2e', cases: [
      'FIN-0162 reverted return: "Rollback to Out for Delivery", delivered again, one COD, no double fee',
    ] },
  ],
  'FIN-0163': [
    { file: 'backend/src/integration-tests/finance/finance-m16.cases.ts', kind: 'integration', gate: 'backend-db', script: 'test:integration:finance', cases: [
      'FIN-0163 reverted delivery: the invalid COD is in no total; delivered again there is one active COD',
    ] },
    { file: 'frontend/e2e/flows/m16-scenarios.spec.ts', kind: 'e2e', gate: 'e2e', cases: [
      'FIN-0163 "Revert delivery": the invalid COD is not offered; delivered again it settles once',
    ] },
  ],
  'FIN-0164': [
    { file: 'backend/src/integration-tests/finance/finance-m16.cases.ts', kind: 'integration', gate: 'backend-db', script: 'test:integration:finance', cases: [
      'FIN-0164 late or repeated webhooks: one COD, the order stays delivered and the carrier cost never goes back',
    ] },
    { file: 'frontend/e2e/flows/m16-scenarios.spec.ts', kind: 'e2e', gate: 'e2e', cases: [
      'FIN-0164 a repeated and a late carrier webhook: one COD, the order stays Delivered',
    ] },
  ],
  'FIN-0165': [
    { file: 'backend/src/integration-tests/finance/finance-m16.cases.ts', kind: 'integration', gate: 'backend-db', script: 'test:integration:finance', cases: [
      'FIN-0165 FIN-0077 FIN-0195 cancel and revert: nothing reaches a settlement, stock returns once, and a deletion leaves one archive record',
    ] },
    { file: 'frontend/e2e/flows/m16-scenarios.spec.ts', kind: 'e2e', gate: 'e2e', cases: [
      'FIN-0165 FIN-0077 "Cancel order" after dispatch: nothing reaches the settlement; "Revert cancellation" brings the order back',
    ] },
  ],
  'FIN-0166': [
    { file: 'backend/src/integration-tests/finance/finance-m16.cases.ts', kind: 'integration', gate: 'backend-db', script: 'test:integration:finance', cases: [
      'FIN-0166 an order that becomes eligible after its subscription was settled joins the next settlement; the subscription is not charged again',
    ] },
    { file: 'frontend/e2e/flows/m16-scenarios.spec.ts', kind: 'e2e', gate: 'e2e', cases: [
      'FIN-0166 FIN-0169 a COD that turns Available after the subscription was settled joins the next settlement; the settled COD is locked',
    ] },
  ],
  'FIN-0167': [
    { file: 'backend/src/integration-tests/finance/finance-m16.cases.ts', kind: 'integration', gate: 'backend-db', script: 'test:integration:finance', cases: [
      'FIN-0167 FIN-0160 FIN-0020 FIN-0120 FIN-0140 positive example: 10 x 10 USD COD, charges 60, net 40 (client) / -40 (admin), margin 10',
    ] },
    { file: 'frontend/e2e/flows/m16-scenarios.spec.ts', kind: 'e2e', gate: 'e2e', cases: [
      'FIN-0167 FIN-0160 FIN-0090 FIN-0120 FIN-0122 FIN-0140 positive example: 10 orders of 10 USD COD, charges 60, net 40 for the client and -40 for the admin',
    ] },
  ],
  'FIN-0168': [
    { file: 'backend/src/integration-tests/finance/finance-m16.cases.ts', kind: 'integration', gate: 'backend-db', script: 'test:integration:finance', cases: [
      'FIN-0168 negative example: everything returned, the client owes the fees and the subscription',
    ] },
    { file: 'frontend/e2e/flows/m16-scenarios.spec.ts', kind: 'e2e', gate: 'e2e', cases: [
      'FIN-0168 negative example: every order came back; the client owes 22',
    ] },
  ],
  'FIN-0169': [
    { file: 'backend/src/integration-tests/finance/finance-m16.cases.ts', kind: 'integration', gate: 'backend-db', script: 'test:integration:finance', cases: [
      'FIN-0169 FIN-0040 FIN-0090 FIN-0091 COD settled through its settlement: it shows settled with the link, every way back is refused, the totals stay',
    ] },
    { file: 'frontend/e2e/flows/m16-scenarios.spec.ts', kind: 'e2e', gate: 'e2e', cases: [
      'FIN-0166 FIN-0169 a COD that turns Available after the subscription was settled joins the next settlement; the settled COD is locked',
    ] },
  ],
  'FIN-0001': [
    { file: 'backend/src/integration-tests/finance/finance-m16.cases.ts', kind: 'integration', gate: 'backend-db', script: 'test:integration:finance', cases: [
      'FIN-0001 foundations together: roles read or write only what they may, money rounds half up, the change is audited, another client sees nothing',
    ] },
  ],
  'FIN-0010': [
    { file: 'backend/src/integration-tests/finance/finance-m16.cases.ts', kind: 'integration', gate: 'backend-db', script: 'test:integration:finance', cases: [
      'FIN-0010 FIN-0021 FIN-0025 FIN-0020 order data together: admin and client creation store payment, COD and the previewed fee (or mark it), and the settlement charges exactly that',
    ] },
  ],
  'FIN-0020': [
    { file: 'backend/src/integration-tests/finance/finance-m16.cases.ts', kind: 'integration', gate: 'backend-db', script: 'test:integration:finance', cases: [
      'FIN-0167 FIN-0160 FIN-0020 FIN-0120 FIN-0140 positive example: 10 x 10 USD COD, charges 60, net 40 (client) / -40 (admin), margin 10',
      'FIN-0010 FIN-0021 FIN-0025 FIN-0020 order data together: admin and client creation store payment, COD and the previewed fee (or mark it), and the settlement charges exactly that',
    ] },
  ],
  'FIN-0021': [
    { file: 'backend/src/integration-tests/finance/finance-m16.cases.ts', kind: 'integration', gate: 'backend-db', script: 'test:integration:finance', cases: [
      'FIN-0010 FIN-0021 FIN-0025 FIN-0020 order data together: admin and client creation store payment, COD and the previewed fee (or mark it), and the settlement charges exactly that',
    ] },
  ],
  'FIN-0025': [
    { file: 'backend/src/integration-tests/finance/finance-m16.cases.ts', kind: 'integration', gate: 'backend-db', script: 'test:integration:finance', cases: [
      'FIN-0010 FIN-0021 FIN-0025 FIN-0020 order data together: admin and client creation store payment, COD and the previewed fee (or mark it), and the settlement charges exactly that',
    ] },
  ],
  'FIN-0040': [
    { file: 'backend/src/integration-tests/finance/finance-m16.cases.ts', kind: 'integration', gate: 'backend-db', script: 'test:integration:finance', cases: [
      'FIN-0161 return after delivery: the Available COD is cancelled, the fees are charged once with no COD fee',
      'FIN-0162 reverted return: delivered again, one active COD with its history, no double fee',
      'FIN-0163 reverted delivery: the invalid COD is in no total; delivered again there is one active COD',
      'FIN-0164 late or repeated webhooks: one COD, the order stays delivered and the carrier cost never goes back',
      'FIN-0169 FIN-0040 FIN-0090 FIN-0091 COD settled through its settlement: it shows settled with the link, every way back is refused, the totals stay',
    ] },
    { file: 'frontend/e2e/flows/m16-scenarios.spec.ts', kind: 'e2e', gate: 'e2e', cases: [
      'FIN-0161 FIN-0040 return after delivery: the COD is cancelled, fees once, no COD fee; client owes 14 in both portals',
      'FIN-0162 reverted return: "Rollback to Out for Delivery", delivered again, one COD, no double fee',
      'FIN-0163 "Revert delivery": the invalid COD is not offered; delivered again it settles once',
      'FIN-0164 a repeated and a late carrier webhook: one COD, the order stays Delivered',
      'FIN-0166 FIN-0169 a COD that turns Available after the subscription was settled joins the next settlement; the settled COD is locked',
    ] },
  ],
  'FIN-0060': [
    { file: 'backend/src/integration-tests/finance/finance-m16.cases.ts', kind: 'integration', gate: 'backend-db', script: 'test:integration:finance', cases: [
      'FIN-0060 FIN-0075 plan and eligibility together: no client without a plan, a changed rate never reprices a dispatched order, a suspended client is read only',
    ] },
  ],
  'FIN-0075': [
    { file: 'backend/src/integration-tests/finance/finance-m16.cases.ts', kind: 'integration', gate: 'backend-db', script: 'test:integration:finance', cases: [
      'FIN-0060 FIN-0075 plan and eligibility together: no client without a plan, a changed rate never reprices a dispatched order, a suspended client is read only',
    ] },
  ],
  'FIN-0077': [
    { file: 'backend/src/integration-tests/finance/finance-m16.cases.ts', kind: 'integration', gate: 'backend-db', script: 'test:integration:finance', cases: [
      'FIN-0165 FIN-0077 FIN-0195 cancel and revert: nothing reaches a settlement, stock returns once, and a deletion leaves one archive record',
    ] },
    { file: 'frontend/e2e/flows/m16-scenarios.spec.ts', kind: 'e2e', gate: 'e2e', cases: [
      'FIN-0165 FIN-0077 "Cancel order" after dispatch: nothing reaches the settlement; "Revert cancellation" brings the order back',
    ] },
  ],
  'FIN-0090': [
    { file: 'backend/src/integration-tests/finance/finance-m16.cases.ts', kind: 'integration', gate: 'backend-db', script: 'test:integration:finance', cases: [
      'FIN-0169 FIN-0040 FIN-0090 FIN-0091 COD settled through its settlement: it shows settled with the link, every way back is refused, the totals stay',
      'FIN-0090 FIN-0091 FIN-0120 FIN-0122 FIN-0140 the settlement engine and both portals together: edit, cancel after issue, rebuild, settle, correct, export',
    ] },
    { file: 'frontend/e2e/flows/m16-scenarios.spec.ts', kind: 'e2e', gate: 'e2e', cases: [
      'FIN-0167 FIN-0160 FIN-0090 FIN-0120 FIN-0122 FIN-0140 positive example: 10 orders of 10 USD COD, charges 60, net 40 for the client and -40 for the admin',
    ] },
  ],
  'FIN-0091': [
    { file: 'backend/src/integration-tests/finance/finance-m16.cases.ts', kind: 'integration', gate: 'backend-db', script: 'test:integration:finance', cases: [
      'FIN-0169 FIN-0040 FIN-0090 FIN-0091 COD settled through its settlement: it shows settled with the link, every way back is refused, the totals stay',
      'FIN-0090 FIN-0091 FIN-0120 FIN-0122 FIN-0140 the settlement engine and both portals together: edit, cancel after issue, rebuild, settle, correct, export',
    ] },
  ],
  'FIN-0120': [
    { file: 'backend/src/integration-tests/finance/finance-m16.cases.ts', kind: 'integration', gate: 'backend-db', script: 'test:integration:finance', cases: [
      'FIN-0167 FIN-0160 FIN-0020 FIN-0120 FIN-0140 positive example: 10 x 10 USD COD, charges 60, net 40 (client) / -40 (admin), margin 10',
      'FIN-0090 FIN-0091 FIN-0120 FIN-0122 FIN-0140 the settlement engine and both portals together: edit, cancel after issue, rebuild, settle, correct, export',
    ] },
    { file: 'frontend/e2e/flows/m16-scenarios.spec.ts', kind: 'e2e', gate: 'e2e', cases: [
      'FIN-0167 FIN-0160 FIN-0090 FIN-0120 FIN-0122 FIN-0140 positive example: 10 orders of 10 USD COD, charges 60, net 40 for the client and -40 for the admin',
    ] },
  ],
  'FIN-0122': [
    { file: 'backend/src/integration-tests/finance/finance-m16.cases.ts', kind: 'integration', gate: 'backend-db', script: 'test:integration:finance', cases: [
      'FIN-0090 FIN-0091 FIN-0120 FIN-0122 FIN-0140 the settlement engine and both portals together: edit, cancel after issue, rebuild, settle, correct, export',
    ] },
    { file: 'frontend/e2e/flows/m16-scenarios.spec.ts', kind: 'e2e', gate: 'e2e', cases: [
      'FIN-0167 FIN-0160 FIN-0090 FIN-0120 FIN-0122 FIN-0140 positive example: 10 orders of 10 USD COD, charges 60, net 40 for the client and -40 for the admin',
    ] },
  ],
  'FIN-0140': [
    { file: 'backend/src/integration-tests/finance/finance-m16.cases.ts', kind: 'integration', gate: 'backend-db', script: 'test:integration:finance', cases: [
      'FIN-0167 FIN-0160 FIN-0020 FIN-0120 FIN-0140 positive example: 10 x 10 USD COD, charges 60, net 40 (client) / -40 (admin), margin 10',
      'FIN-0090 FIN-0091 FIN-0120 FIN-0122 FIN-0140 the settlement engine and both portals together: edit, cancel after issue, rebuild, settle, correct, export',
    ] },
    { file: 'frontend/e2e/flows/m16-scenarios.spec.ts', kind: 'e2e', gate: 'e2e', cases: [
      'FIN-0167 FIN-0160 FIN-0090 FIN-0120 FIN-0122 FIN-0140 positive example: 10 orders of 10 USD COD, charges 60, net 40 for the client and -40 for the admin',
    ] },
  ],
  'FIN-0195': [
    { file: 'backend/src/integration-tests/finance/finance-m16.cases.ts', kind: 'integration', gate: 'backend-db', script: 'test:integration:finance', cases: [
      'FIN-0165 FIN-0077 FIN-0195 cancel and revert: nothing reaches a settlement, stock returns once, and a deletion leaves one archive record',
    ] },
  ],
  'FIN-0160': [
    { file: 'backend/src/integration-tests/finance/finance-m16.cases.ts', kind: 'integration', gate: 'backend-db', script: 'test:integration:finance', cases: [
      'FIN-0161 return after delivery: the Available COD is cancelled, the fees are charged once with no COD fee',
      'FIN-0162 reverted return: delivered again, one active COD with its history, no double fee',
      'FIN-0163 reverted delivery: the invalid COD is in no total; delivered again there is one active COD',
      'FIN-0164 late or repeated webhooks: one COD, the order stays delivered and the carrier cost never goes back',
      'FIN-0165 FIN-0077 FIN-0195 cancel and revert: nothing reaches a settlement, stock returns once, and a deletion leaves one archive record',
      'FIN-0166 an order that becomes eligible after its subscription was settled joins the next settlement; the subscription is not charged again',
      'FIN-0167 FIN-0160 FIN-0020 FIN-0120 FIN-0140 positive example: 10 x 10 USD COD, charges 60, net 40 (client) / -40 (admin), margin 10',
      'FIN-0168 negative example: everything returned, the client owes the fees and the subscription',
      'FIN-0169 FIN-0040 FIN-0090 FIN-0091 COD settled through its settlement: it shows settled with the link, every way back is refused, the totals stay',
    ] },
    { file: 'frontend/e2e/flows/m16-scenarios.spec.ts', kind: 'e2e', gate: 'e2e', cases: [
      'FIN-0161 FIN-0040 return after delivery: the COD is cancelled, fees once, no COD fee; client owes 14 in both portals',
      'FIN-0162 reverted return: "Rollback to Out for Delivery", delivered again, one COD, no double fee',
      'FIN-0163 "Revert delivery": the invalid COD is not offered; delivered again it settles once',
      'FIN-0164 a repeated and a late carrier webhook: one COD, the order stays Delivered',
      'FIN-0165 FIN-0077 "Cancel order" after dispatch: nothing reaches the settlement; "Revert cancellation" brings the order back',
      'FIN-0166 FIN-0169 a COD that turns Available after the subscription was settled joins the next settlement; the settled COD is locked',
      'FIN-0167 FIN-0160 FIN-0090 FIN-0120 FIN-0122 FIN-0140 positive example: 10 orders of 10 USD COD, charges 60, net 40 for the client and -40 for the admin',
      'FIN-0168 negative example: every order came back; the client owes 22',
    ] },
  ],
};
const EXTRA = {
  'FIN-0068': [q('An order that left the warehouse under the old plan (price fixed by Q-08) but is not eligible yet when the plan changes: old price or new plan?', 'TARGET.md Q-37')],
  'FIN-0083': [q('Does the subscription keep accruing while the company is suspended or its plan inactive?', 'TARGET.md Q-39')],
};
function answered(f) {
  if (f.type !== 'question' || !f.ref) return f;
  const m = f.ref.match(/Q-\d+a?|R1\b|FIN-0023|D-012 implementation choice 2/);
  const key = m && m[0];
  return key && ANSWERS[key] ? req(ANSWERS[key], f.ref + ' (answered, ' + P9 + ')') : f;
}
function N(id, kind, parent, title, o = {}) {
  const facts = (o.facts ?? []).concat(EXTRA[id] ?? []).map(answered);
  // A leaf citing a decision that is not approved yet waits on the owner.
  const hasQ =
    facts.some((f) => f.type === 'question') ||
    (kind === 'leaf' && (o.decisions ?? []).some((d) => !APPROVED.has(d)));
  nodes.push({
    id,
    kind,
    title,
    status: DROP[id] ? 'dropped' : STATUS[id] ?? o.status ?? (hasQ ? 'needs-decision' : kind === 'leaf' ? 'analysing' : 'proposed'),
    parent,
    dependsOn: o.dependsOn ?? [],
    classification: o.classification ?? null,
    why: o.why ?? '',
    expected: EXPECTED[id] ?? o.expected ?? '',
    affects: o.affects ?? [],
    facts,
    decisions: o.decisions ?? [],
    historicalRefs: o.historicalRefs ?? [],
    verify: o.verify ?? '',
    tests: TESTS[id] ?? o.tests ?? [],
    notes: DROP[id] ?? o.notes ?? '',
  });
}
const area = (id, title, o) => N(id, 'area', 'ROOT', title, o);
const leaf = (id, parent, title, o) => N(id, 'leaf', parent, title, o);
const prob = (id, parent, title, o) => N(id, 'problem', parent, title, o);
const UNIT = 'Unit tests (gate backend) for the rule';
const DB = 'Finance database suite (gate backend-db, FIN-0007)';

N('ROOT', 'root', null, 'A reliable, auditable, integrated COD, Billing and Settlement system', {
  status: 'proposed',
  why: 'A reliable, auditable, integrated COD, Billing, and Settlement system that correctly calculates all financial obligations and balances for every future client and every future eligible order.',
  expected: 'Every future client and eligible order produces correct, traceable COD, charges and settlements through every entry point; both portals show the same numbers in their own sign convention (TARGET.md).',
  facts: [req('Root objective as stated by the owner (Prompt 2).', 'TARGET.md section 1')],
  verify: 'All leaf and parent regression tests pass together, plus the end-to-end scenarios in FIN-0160 run in the backend-db gate.',
  notes: 'Built 2026-12-01 from TARGET.md, CAPABILITIES.md and IMPACT-MAP.md. Historical cleanup is not in this tree (HISTORICAL-ANOMALIES.md). After Milestone 16 the only blockers are FIN-0219 and FIN-0220 (area FIN-0198), assigned to the follow-up shipment-movement work (docs/issues/REMAINING-WORK-AGREED.md, section 3.3).',
});

// ---------------------------------------------------------------- A. Foundations
area('FIN-0001', 'Foundations: access, money rules, audit, test harness', {
  classification: 'partial',
  why: 'Every other branch relies on who may act, how money is rounded and converted, how history is kept and how finance behaviour is tested.',
  expected: 'Shared rules exist once and are enforced by the backend and by CI.',
  affects: ['PERM.finance', 'SVC.client-scrub', 'TEST.backend-db'],
});
leaf('FIN-0002', 'FIN-0001', 'Finance permissions enforced by the backend', {
  status: 'ready',
  tests: [
    { file: 'backend/src/common/auth/finance-access-policy.unit.spec.ts', kind: 'unit', gate: 'backend', cases: [
      'FIN-0002 finance write allowed only for super_admin, wh_manager, finance',
      'FIN-0002 finance read allowed also for viewer',
      'FIN-0002 wh_operator may read COD and switch Pending and Available but not adjust, retry or touch plans',
      'FIN-0002 inventory_controller has no finance access',
    ] },
    { file: 'backend/src/modules/cod/cod-finance-access.unit.spec.ts', kind: 'unit', gate: 'backend', cases: [
      'FIN-0002 every COD route declares its finance access level',
      'FIN-0002 plan write routes allow finance',
    ] },
    { file: 'backend/src/integration-tests/finance/finance.integration.ts', kind: 'integration', gate: 'backend-db', script: 'test:integration:finance', cases: [
      'FIN-0002 a refused role cannot change a COD record (row unchanged)',
    ] },
    { file: 'frontend/src/lib/rbac-finance.unit.spec.ts', kind: 'unit', gate: 'frontend', cases: [
      'FIN-0002 COD menu and page roles match the backend rule',
    ] },
  ],
  classification: 'partial',
  why: 'Any internal role except viewer can change COD status or adjust COD today.',
  expected: 'Per D-007 and D-019: finance writes (COD corrections, plans, settlements) only super_admin, wh_manager, finance; finance reads also viewer; wh_operator may read COD records and switch Pending <-> Available (single, bulk, scan) and nothing else; inventory_controller refused (403). Test list: milestones/M1-TEST-PLAN.md.',
  affects: ['API.cod', 'API.billing', 'API.settlements', 'PERM.finance'],
  facts: [
    req('Authorization is enforced in the backend, not only by hiding UI.', 'TARGET.md R-001'),
    cap('Internal and client tokens are separated by the JWT strategy.', 'backend/src/modules/auth/strategies (typ client rejected)'),
    def('COD controller has no role guard; wh_operator can set COD status and add adjustments.', M + 'cod/cod.controller.ts:18-118'),
    req('Writes: super_admin, wh_manager, finance; reads also viewer.', 'DECISIONS.md D-007 (approved)'),
    req('wh_operator may view COD and switch Pending <-> Available, nothing else in finance.', 'DECISIONS.md D-019 (approved, P8)'),
  ],
  decisions: ['D-007', 'D-019'],
  verify: 'Guard unit tests per role (gate backend) and a database test that a forbidden role gets 403.',
});
leaf('FIN-0003', 'FIN-0001', 'Client responses never contain carrier cost, margin or drafts', {
  classification: 'partial',
  why: 'Carrier cost is internal (R-041); a deny-list leaks any field whose name does not match.',
  expected: 'Client finance responses are built from explicit allow-listed fields; a test fails if a carrier/margin field appears.',
  affects: ['SVC.client-scrub', 'API.client-cod', 'API.client-settlements', 'API.client-billing'],
  facts: [
    req('Carrier cost is never shown to the client.', 'TARGET.md R-041, I-03'),
    cap('Deny-list scrub with unit tests.', M + 'client-portal/shared/client-payload-scrub.ts:7', 'test'),
  ],
  verify: 'Unit test of each client finance serializer against a payload containing internal fields.',
});
leaf('FIN-0004', 'FIN-0001', 'Settlement currency and conversion of non-USD amounts', {
  classification: 'broken',
  why: 'Fees refuse orders whose currency differs from the fee currency, so those orders are never charged.',
  expected: 'Per D-008: every client-facing amount (COD, order fees, shipping fee, subscription, COD fee, settlement) is USD only; carrier fees may be USD or SYP and stay internal. Open on this leaf: a new order entered in another currency.',
  affects: ['SVC.shipping-fee', 'SVC.cod', 'SVC.settlements'],
  facts: [
    def('Order currency different from fee currency: fee refused.', M + 'shipping/shipping-fee.service.ts:303-310'),
    cap('SYP COD converted to USD account amount at creation with recorded rate.', M + 'cod/cod-records.service.ts:396-403'),
    req('Client-facing amounts USD only; carrier fees USD or SYP, internal.', 'DECISIONS.md D-008 (approved, P8)'),
    q('A new order entered in SYP (or another currency): refuse it, or convert at a recorded rate?', 'TARGET.md Q-11'),
  ],
  decisions: ['D-008'],
  historicalRefs: ['H-011'],
  verify: 'Unit tests of conversion with a recorded rate; database test of a non-USD order reaching a settlement.',
});
leaf('FIN-0005', 'FIN-0001', 'One rounding rule for every financial amount', {
  classification: 'partial',
  why: 'Views must reconcile to the same total (R-131).',
  expected: 'Waiting on Q-12 / D-008; one shared money helper used by every calculation.',
  affects: ['SVC.settlements', 'SVC.billing-on-demand', 'SVC.shipping-fee'],
  facts: [
    cap('roundMoney: half-up to 2 decimals in the fulfillment util.', M + 'billing/on-demand/billing-fulfillment-pricing.util.ts:22-24'),
    q('Rounding per line half-up, totals = sum of rounded lines?', 'TARGET.md Q-12'),
  ],
  decisions: ['D-008'],
  verify: UNIT + ' (boundary values .005).',
});
leaf('FIN-0006', 'FIN-0001', 'Audit trail for every financial change', {
  classification: 'partial',
  why: 'Financial history must never be destroyed (I-07); deletes today break it.',
  expected: 'Every create/change/invalidate of COD, charges, plans and settlements records who, when, why, before and after.',
  affects: ['SVC.cod', 'SVC.settlements', 'SVC.billing-plans', 'DB.cod', 'DB.settlement'],
  facts: [
    req('Reverts, corrections and status changes keep an audit trail.', 'TARGET.md I-07'),
    cap('COD changes write OmsOrderEvent rows.', M + 'cod/cod-records.service.ts:534-545'),
    cap('Billing audit service exists.', M + 'billing/billing-audit.service.ts'),
  ],
  verify: DB + ': each mutation leaves one audit row with reason.',
});
leaf('FIN-0007', 'FIN-0001', 'Finance database test suite runs in CI', {
  status: 'in-progress',
  tests: [
    { file: 'backend/src/integration-tests/finance/finance.integration.ts', kind: 'integration', gate: 'backend-db', script: 'test:integration:finance', cases: [
      'FIN-0007 harness connects to the seeded database',
      'FIN-0007 fixture creates a delivered COD order with a COD record and removes it',
    ] },
  ],
  classification: 'missing',
  why: 'Database behaviour must be proven by an integration suite in CI (methodology); none exists for finance.',
  expected: 'A test:integration:finance script, run by the backend-db job and part of "CI result".',
  affects: ['TEST.backend-db'],
  facts: [
    cap('Integration suites in CI: sprint2, barcode, audit, inventory-warehouses only.', 'backend/package.json:19-22'),
    req('Add test:integration:finance to the backend-db job.', 'DECISIONS.md D-018 (approved, P8)'),
  ],
  decisions: ['D-018'],
  verify: 'ci.yml runs the script; the tree validator check for done nodes accepts it. Test list: milestones/M1-TEST-PLAN.md.',
});
leaf('FIN-0008', 'FIN-0001', 'Problem-tree validator in CI', {
  status: 'in-progress',
  tests: [
    { file: 'docs/finance/tools/tree.test.mjs', kind: 'unit', gate: 'finance-tree', cases: [
      'FIN-0008 a node missing compared with the last build is reported',
    ] },
  ],
  classification: 'missing',
  why: 'Keeps the tree and its generated views honest on every pull request.',
  expected: 'Per D-018: a CI step inside the "CI result" gate runs node --test docs/finance/tools and node docs/finance/tools/tree.mjs check.',
  affects: ['DOC.finance-tree'],
  facts: [req('Tree check and its self-tests run in CI.', 'DECISIONS.md D-018 (approved, P8)')],
  decisions: ['D-018'],
  verify: 'CI fails when problem-tree.json and generated/ disagree.',
});
leaf('FIN-0009', 'FIN-0001', 'Missing-value pattern: safe default, marker, notification, bulk correction', {
  classification: 'missing',
  why: 'Owner principle: never crash, never guess, keep the fact that a value was missing, and let people fix it fast.',
  expected: 'Waiting on D-009; then a shared marker per field, admin notification, filtered list and bulk edit.',
  affects: ['SVC.notifications', 'SVC.shipping-fee', 'SVC.carrier-cost', 'ADMIN.oms-order'],
  facts: [
    req('Safe default + "was missing" marker + notify + bulk correction; no invented values.', 'FINANCE-KNOWLEDGE.md section 0 (owner, 2026-12-01)'),
    cap('Notification infrastructure for admins exists.', M + 'notifications/notifications.service.ts:250'),
  ],
  decisions: ['D-009'],
  verify: DB + ': an order created without weight gets fee from weight 0, a marker and one admin notification.',
});

leaf('FIN-0211', 'FIN-0001', 'New finance tables keep tenant isolation (row-level security)', {
  classification: 'missing',
  why: 'The database has 36 row-level security policies; a new finance table without one could expose one client to another.',
  expected: 'Every new finance table (settlements, lines, requests, markers, cancellation records, archive) gets the same tenant policy pattern as existing company-scoped tables and is reached through withTenantRls; a database test proves a client principal sees only its company.',
  affects: ['DB.settlement', 'DB.cancellation', 'DB.deleted-order-archive', 'PERM.finance'],
  facts: [cap('Existing tables use RLS policies and withTenantRls.', M + 'cod/cod-records.service.ts:410')],
  verify: DB + ': cross-company read refused for each new table.',
});

// ---------------------------------------------------------------- B. Order data
area('FIN-0010', 'Order data completeness: every charge has its inputs', {
  classification: 'partial',
  dependsOn: ['FIN-0009'],
  why: 'Fees and COD can only be right if weight, units and payment data exist on every new order.',
  expected: 'New products and orders cannot be created without the values charges need.',
  affects: ['SVC.products', 'SVC.oms-orders', 'DB.product', 'DB.oms-order'],
});
leaf('FIN-0011', 'FIN-0010', 'Weight and dimensions measured before a product is ordered', {
  classification: 'missing',
  why: '82 of 122 products have no weight, so 2,090 orders cannot be priced by weight.',
  expected: 'Product create/edit (both portals, imports, API) refuses a missing weight; existing products follow FIN-0009.',
  affects: ['SVC.products', 'ADMIN.products', 'CLIENT.products'],
  facts: [
    req('Weight is required on new products and orders.', 'FINANCE-KNOWLEDGE.md section 0'),
    def('weightKg is optional in the product DTO.', M + 'products/dto/create-product.dto.ts:95-106'),
    req('The warehouse measures weight and dimensions after the first inbound; the client never enters them; no OMS or outbound order before that.', 'DECISIONS.md D-027'),
  ],
  decisions: ['D-027', 'D-139'],
  historicalRefs: ['H-001', 'H-002'],
  verify: 'DTO unit test + database test for each product entry point.',
});
leaf('FIN-0012', 'FIN-0010', 'Billable weight and units of an order', {
  classification: 'partial',
  dependsOn: ['FIN-0011'],
  why: 'Fulfillment fee is by weight and units (R-022); today units are counted as distinct lines.',
  expected: 'One function: weight = shipment weight if entered, else sum(product weight x qty); units = sum(qty). Waiting on Q-09a for the exact definition.',
  affects: ['SVC.billing-on-demand', 'SVC.shipping-fee'],
  facts: [
    cap('linesCount = number of SKU lines, weight = sum(qty x product weight).', M + 'billing/on-demand/billing-fulfillment-pricing.util.ts:13-17'),
    cap('Shipping fee uses its own billable weight function.', M + 'shipping/shipping-fee.service.ts:292'),
    q('Is order weight the sum of product weight x quantity, and units the sum of quantities?', 'TARGET.md Q-09a'),
  ],
  decisions: ['D-005'],
  verify: UNIT + '.',
});
leaf('FIN-0013', 'FIN-0010', 'Payment method and COD amount on every new order', {
  classification: 'partial',
  why: 'A delivered COD order needs a COD amount; COD 0 only for non-COD payment (R-016).',
  expected: 'Every creation path stores a payment method; COD orders require COD amount > 0.',
  affects: ['SVC.oms-orders', 'API.external', 'CLIENT.oms-create', 'ADMIN.oms-order'],
  facts: [
    req('Every order has a payment method; COD amount 0 only for non-COD payment.', 'TARGET.md R-016'),
    cap('Every creation path (admin, client portal, import, API) requires a payment method; none defaults it.', M + 'oms/oms-orders.service.ts:142'),
    cap('COD amount above 0 is checked at create, edit and approve (Milestone 3).', M + 'oms/oms-orders.service.ts:824'),
  ],
  historicalRefs: ['H-003'],
  verify: 'Database test per entry point (EP-01..05).',
});

// ---------------------------------------------------------------- C. Shipping fee and carrier cost
area('FIN-0020', 'Shipping fee charged to the client and carrier cost kept internal', {
  classification: 'partial',
  dependsOn: ['FIN-0010'],
  why: 'Shipping is a settlement deduction (R-040) and margin = fee - carrier cost (R-042).',
  expected: 'Every new OMS order has a fee from Shipping Fee Rates (or a marked safe default) and a carrier cost or a "missing" marker.',
  affects: ['SVC.shipping-fee', 'SVC.carrier-cost', 'DB.shipping-fee', 'DB.carrier'],
});
prob('FIN-0021', 'FIN-0020', 'Shipping Fee Rates configuration is truthful', {
  classification: 'broken',
  why: 'The page shows a policy that is not saved, so fees silently fail.',
  expected: 'What the page shows is exactly what the backend uses.',
  affects: ['ADMIN.shipping-fee-rates', 'API.shipping-fee'],
});
leaf('FIN-0022', 'FIN-0021', 'Page shows invented weight defaults (10 kg, +per 5 kg)', {
  classification: 'broken',
  why: 'Admins believe the policy is configured while the backend has none.',
  expected: 'Unsaved values are shown as "not configured"; the calculator explains what is missing.',
  affects: ['ADMIN.shipping-fee-rates'],
  facts: [def('useState defaults 10/5 and fallback when the backend returns null.', 'frontend/src/pages/shipping/ShippingFeeRatePage.tsx:118-130')],
  historicalRefs: ['H-006'],
  verify: 'Page unit test (gate frontend) with null settings.',
});
leaf('FIN-0023', 'FIN-0021', 'Custom weight policy of a pricing group is never saved', {
  classification: 'broken',
  why: 'A "custom" group is priced with the global settings without anyone knowing.',
  expected: 'Either the custom policy is stored and used by the fee calculation, or the option is removed (owner choice).',
  affects: ['ADMIN.shipping-fee-rates', 'API.shipping-fee', 'DB.shipping-fee'],
  facts: [
    def('Custom policy state only displayed, not sent.', 'frontend/src/pages/shipping/ShippingFeeRatePage.tsx:232-235'),
    def('Group DTO has no policy fields.', M + 'shipping/dto/shipping-fee.dto.ts:70-96'),
    q('Should a pricing group be able to override the global weight policy?', 'TARGET.md FIN-0023'),
  ],
  verify: 'Unit test of the request body (gate frontend) and of fee calculation per group (gate backend).',
});
leaf('FIN-0024', 'FIN-0021', 'Approval blocked when weight settings are incomplete', {
  classification: 'broken',
  dependsOn: ['FIN-0009'],
  why: 'With an active group and empty settings, approving any order throws.',
  expected: 'Follows D-009: approval continues with a shipping fee of 0 marked "was missing", the admins are notified and the order appears in the Needs attention list; the fee is set by hand before or during settlement.',
  affects: ['SVC.shipping-fee', 'SVC.oms-orders'],
  facts: [
    def('lock: true throws "Shipping fee weight settings are incomplete."', M + 'shipping/shipping-fee.service.ts:264-273'),
    req('Safe default + marker + notification + bulk correction; never an invented value (applied here as a delegated decision under D-009).', 'DECISIONS.md D-009 (approved, P8)'),
  ],
  decisions: ['D-009'],
  verify: DB + ': approve with incomplete settings.',
});
prob('FIN-0025', 'FIN-0020', 'Every OMS creation path stores a fee or a marked default', {
  classification: 'partial',
  dependsOn: ['FIN-0021', 'FIN-0012'],
  why: 'All OMS paths share OmsOrdersService.create, which skips the fee silently.',
  expected: 'Each entry point produces the same fee for the same order, or the marker from FIN-0031.',
  affects: ['SVC.oms-orders', 'SVC.shipping-fee'],
  facts: [cap('EP-01..05 all call OmsOrdersService.create -> syncClientRate.', M + 'oms/oms-orders.service.ts:911')],
});
leaf('FIN-0031', 'FIN-0025', 'Fee skip reasons are recorded and notified', {
  classification: 'missing',
  dependsOn: ['FIN-0009'],
  why: 'no_configuration, missing_weight, no_rate and currency_mismatch return without trace.',
  expected: 'The skip reason is stored on the order as a marker, the admin is notified, and a filtered list shows the orders.',
  affects: ['SVC.shipping-fee', 'SVC.notifications', 'ADMIN.oms-order'],
  facts: [def('Non-lock path returns {applied:false, reason} and stores nothing.', M + 'shipping/shipping-fee.service.ts:259-311')],
  decisions: ['D-009'],
  historicalRefs: ['H-005'],
  verify: DB + ': one case per skip reason.',
});
const ep = [
  ['FIN-0026', 'Admin OMS create page (EP-01)', M + 'oms/oms-orders.service.ts:565', ['ADMIN.oms-order', 'API.oms']],
  ['FIN-0027', 'Client portal OMS create (EP-02)', M + 'client-portal/oms/client-oms-orders.service.ts:258', ['CLIENT.oms-create', 'API.client-oms']],
  ['FIN-0028', 'Client Excel import (EP-03)', M + 'client-portal/order-import/oms-client-import.service.ts:329', ['CLIENT.oms-create']],
  ['FIN-0029', 'Admin CSV import (EP-04)', M + 'oms/oms-orders-csv.service.ts:310', ['API.oms']],
  ['FIN-0030', 'External API v1/oms (EP-05)', M + 'client-portal/external-api/external-oms.service.ts:158', ['API.external']],
];
for (const [id, name, ref, affects] of ep) {
  leaf(id, 'FIN-0025', `Fee on create: ${name}`, {
    classification: 'partial',
    dependsOn: ['FIN-0031'],
    why: 'Regression guard: this path must keep reaching the shared fee step.',
    expected: 'An order created through this path has the same fee (or marker) as through the admin page.',
    affects: [...affects, 'SVC.shipping-fee'],
    facts: [cap('Reaches OmsOrdersService.create, which calls syncClientRate.', ref)],
    verify: DB + ': create through this entry point and assert fee or marker.',
  });
}
leaf('FIN-0032', 'FIN-0020', 'When the shipping fee is fixed, and recalculation on edits', {
  classification: 'partial',
  why: 'The fee is locked at approval and recomputed on destination change; the target asks to preserve the applicable price (R-023).',
  expected: 'Waiting on Q-08 / D-004.',
  affects: ['SVC.shipping-fee', 'SVC.oms-orders'],
  facts: [
    cap('clientShippingRateAppliedAt lock; later rate edits do not rewrite it.', M + 'shipping/shipping-fee.service.ts:345-355'),
    cap('Approve locks; destination edit recomputes.', M + 'oms/oms-orders.service.ts:1083'),
    q('At which moment is the price fixed?', 'TARGET.md Q-08'),
  ],
  decisions: ['D-004'],
  verify: DB + ': rate change after lock does not change the order fee.',
});
leaf('FIN-0033', 'FIN-0020', 'Shipping fee for non-USD orders', {
  classification: 'broken',
  dependsOn: ['FIN-0004'],
  why: 'Currency mismatch refuses the fee.',
  expected: 'Follows D-008.',
  affects: ['SVC.shipping-fee'],
  facts: [def('Mismatch returns currency_mismatch / throws on lock.', M + 'shipping/shipping-fee.service.ts:303-310')],
  verify: DB + '.',
});
prob('FIN-0034', 'FIN-0020', 'Carrier cost: one stored value per order, internal only', {
  classification: 'partial',
  why: 'Margin needs exactly one carrier cost per order (R-041, R-042).',
  expected: 'One effective carrier cost per order with source and history; admin-only.',
  affects: ['SVC.carrier-cost', 'DB.carrier'],
});
leaf('FIN-0035', 'FIN-0034', 'Single effective carrier cost (carrier value vs manual override)', {
  classification: 'partial',
  why: 'Cost lives in CarrierShipment.shippingCost and in rawResultMeta.carrierCostUsd; readers must agree.',
  expected: 'One function returns the effective cost and its source; every reader uses it.',
  affects: ['SVC.carrier-cost', 'SVC.settlements'],
  facts: [
    cap('Manual override preferred over carrier value when reading.', M + 'billing/on-demand/billing-on-demand.service.ts:473-490'),
    cap('Manual override stored in rawResultMeta.', M + 'oms/oms-orders.service.ts:2985'),
  ],
  verify: UNIT + '.',
});
leaf('FIN-0213', 'FIN-0034', 'Carrier cost in SYP kept with its USD equivalent and rate', {
  classification: 'missing',
  dependsOn: ['FIN-0035', 'FIN-0005'],
  why: 'Some carriers charge Emdad in SYP; margin must be in USD without losing the original amount (owner P9).',
  expected: 'An SYP carrier cost stores the original SYP amount, the exchange rate with its source and date, and the USD equivalent; a USD cost is stored as is; the original is never overwritten; internal only, never in client responses.',
  affects: ['SVC.carrier-cost', 'DB.carrier', 'ADMIN.settlements'],
  facts: [
    req('SYP carrier cost: keep the original and its USD equivalent from a reliable rate source.', 'TARGET.md Q-11 (answered, owner P9, 2026-12-02)'),
    q('Which exchange-rate source, which day\'s rate applies, and what happens when the source is unavailable?', 'TARGET.md Q-38'),
  ],
  verify: UNIT + ' + ' + DB + ': an SYP cost keeps both values; client responses contain neither.',
});

leaf('FIN-0221', 'FIN-0034', 'Retire the automatic exchange-rate module', {
  classification: 'partial',
  why: 'Rates are entered by hand (owner P10); an automatic source adds complexity.',
  expected: 'No automatic rate fetching; SYP conversions use the rate an admin entered; historical rates stay readable.',
  affects: ['SVC.shipping-fx'],
  facts: [cap('Shipping FX service and source exist.', M + 'shipping/shipping-fx.service.ts; ' + M + 'shipping/fx-source.ts'), req('Admin enters the rate manually; retire the exchange-rate module.', 'TARGET.md Q-38 (answered, owner P10)')],
  decisions: ['D-023', 'D-061'],
  verify: UNIT + ' + ' + DB + '.',
});

leaf('FIN-0036', 'FIN-0034', 'Late or repeated carrier cost updates are idempotent', {
  classification: 'partial',
  why: 'Webhooks can arrive late or twice (R-141).',
  expected: 'The same event never changes the cost twice; an older event never overwrites a newer value; manual overrides are not silently replaced.',
  affects: ['SVC.carrier-cost', 'SVC.shipping-tracking'],
  facts: [cap('Cost extraction rules and history table with unit tests.', M + 'shipping/carrier-cost.update.ts', 'test')],
  verify: 'Existing carrier-cost.update.unit.spec.ts plus a database replay test.',
});
leaf('FIN-0037', 'FIN-0034', 'Missing carrier cost is flagged', {
  classification: 'missing',
  dependsOn: ['FIN-0009'],
  why: '1,751 of 1,790 active shipments have no cost; margin would be wrong silently.',
  expected: 'Orders without carrier cost carry the D-009 marker and are listed for entry.',
  affects: ['SVC.carrier-cost', 'ADMIN.settlements'],
  decisions: ['D-009'],
  historicalRefs: ['H-007'],
  verify: DB + '.',
});
leaf('FIN-0038', 'FIN-0034', 'Margin = shipping fee - carrier cost, admin only', {
  classification: 'partial',
  dependsOn: ['FIN-0035', 'FIN-0003'],
  why: 'Example: $3 fee, $2 carrier, $1 margin; x10 = 30/20/10.',
  expected: 'Margin per line and per settlement for admins; never in client responses.',
  affects: ['SVC.settlements', 'ADMIN.settlements'],
  facts: [
    req('Margin = fee - carrier cost, admin only.', 'TARGET.md R-042'),
    cap('Margin computed inside on-demand breakdown only.', M + 'billing/on-demand/billing-on-demand.service.ts:884-888'),
  ],
  verify: UNIT + ' with the target example.',
});
leaf('FIN-0039', 'FIN-0020', 'Admin fee and carrier cost edits carry a reason and audit', {
  classification: 'partial',
  dependsOn: ['FIN-0006'],
  why: 'Manual edits change what the client pays.',
  expected: 'Every manual change records reason, who, when, before and after; blocked once the order is in a Settled settlement.',
  affects: ['SVC.oms-orders', 'ADMIN.oms-order'],
  facts: [cap('adjustShippingFee / adjustCarrierCost exist.', M + 'oms/oms-orders.service.ts:2849')],
  verify: DB + '.',
});

// ---------------------------------------------------------------- D. COD lifecycle
area('FIN-0040', 'COD lifecycle follows the order and is never lost', {
  classification: 'partial',
  dependsOn: ['FIN-0001'],
  why: 'COD is what Emdad owes the client; it must exist exactly when the order is delivered and keep its history.',
  expected: 'W-01 in TARGET.md holds on every path.',
  affects: ['SVC.cod', 'DB.cod', 'SVC.oms-returns', 'SVC.auto-return'],
});
leaf('FIN-0210', 'FIN-0040', 'Admin COD status cards show real counts', {
  classification: 'broken',
  why: 'Per-status cards never receive a count (always "—"); "All statuses" shows the filtered list size, not a total (owner report 2026-12-02).',
  expected: 'The backend returns counts per COD status for the current filters (ignoring the status filter itself); every card shows its count; totals add up to "All statuses".',
  affects: ['API.cod', 'ADMIN.cod'],
  facts: [
    def('Status cards have no count; All uses pagination.total.', 'frontend/src/pages/OmsCodReturnsPages.tsx:163-192', 'observed'),
    req('Admin COD page counts must be correct.', 'owner message 2026-12-02 item 4'),
  ],
  verify: 'Unit test of the count query (gate backend) + ' + DB + ' + page test (gate frontend) + browser check.',
});

leaf('FIN-0041', 'FIN-0040', 'COD generated on every delivered path', {
  classification: 'partial',
  dependsOn: ['FIN-0013'],
  why: 'The webhook path only logs failures.',
  expected: 'Admin single, bulk, webhook/polling and return-pending -> delivered all create exactly one COD record for a COD order.',
  affects: ['SVC.cod', 'SVC.auto-return', 'SVC.oms-orders'],
  facts: [
    req('A COD record is generated when an OMS order is delivered.', 'TARGET.md R-010'),
    cap('Idempotent on omsOrderId (unique).', M + 'cod/cod-records.service.ts:380-388'),
    def('Webhook path catches and logs only.', M + 'shipping/shipping-auto-return.service.ts:996-1000'),
  ],
  historicalRefs: ['H-008'],
  verify: DB + ': deliver through each path, twice, assert one record.',
});
leaf('FIN-0042', 'FIN-0040', 'COD generation failure is visible and retryable', {
  classification: 'partial',
  dependsOn: ['FIN-0041'],
  why: 'Zero amount or missing FX throw before the status is set on some paths.',
  expected: 'Every failure sets codGenerationStatus failed with a reason, notifies admins, and retry works.',
  affects: ['SVC.cod', 'ADMIN.cod'],
  facts: [def('Zero amount / missing FX throw before the try block.', M + 'cod/cod-records.service.ts:390-403')],
  historicalRefs: ['H-008'],
  verify: DB + '.',
});
leaf('FIN-0043', 'FIN-0040', 'Staff switch only Pending <-> Available; no manual Paid Out', {
  status: 'ready',
  tests: [
    { file: 'backend/src/modules/cod/cod-staff-transition.unit.spec.ts', kind: 'unit', gate: 'backend', cases: [
      'FIN-0043 pending to available allowed',
      'FIN-0043 available to pending allowed',
      'FIN-0043 paid_out is never a staff target',
      'FIN-0043 returned is never a staff target',
      'FIN-0043 a paid_out or returned record cannot be changed by staff',
      'FIN-0043 DTOs accept only pending and available',
    ] },
    { file: 'backend/src/integration-tests/finance/finance.integration.ts', kind: 'integration', gate: 'backend-db', script: 'test:integration:finance', cases: [
      'FIN-0043 setStatus to available then pending writes two status events',
      'FIN-0043 paid_out refused and record unchanged',
      'FIN-0043 scan path refuses returned',
    ] },
    { file: 'frontend/src/pages/OmsCodDetailPage.unit.spec.tsx', kind: 'unit', gate: 'frontend', cases: [
      'FIN-0043 detail page offers only Pending and Available',
      'FIN-0043 pending to available asks for confirmation',
      'FIN-0043 bulk status offers only Pending and Available',
    ] },
  ],
  classification: 'broken',
  dependsOn: ['FIN-0002'],
  why: 'Any status, including Paid out and Returned, can be set by select, bulk or API, and Paid out can be undone.',
  expected: 'The only staff-writable COD change is Pending <-> Available (single, bulk, scan, API), on a delivered order whose COD is not settled; Pending -> Available asks for confirmation; Paid out / settled and Returned are never accepted from staff; no page offers them.',
  affects: ['SVC.cod', 'API.cod', 'ADMIN.cod'],
  facts: [
    req('Authorized staff change COD between Pending and Available in either direction; Pending -> Available asks for confirmation.', 'TARGET.md R-011'),
    req('No manual Paid Out action anywhere; paid out is a consequence of a Settled settlement.', 'TARGET.md R-017'),
    def('UpdateCodStatusDto accepts any status; setStatus writes any target, including paid_out -> pending.', M + 'cod/dto/cod.dto.ts:79-82; ' + M + 'cod/cod-records.service.ts:760-830'),
    def('Detail select and bulk "Set selected" offer Paid out and Returned; select mutates immediately.', 'frontend/src/pages/OmsCodDetailPage.tsx:12-17, 154-163'),
    cap('Scan already refuses Paid out.', M + 'cod/cod-records.service.ts:723-728'),
  ],
  historicalRefs: ['H-012'],
  verify: 'Transition unit tests per actor and target (gate backend); API test that paid_out/returned are refused (backend-db); page tests that only Pending/Available are offered and the dialog shows (gate frontend).',
});
leaf('FIN-0044', 'FIN-0040', 'Delivery revert invalidates the COD and keeps history', {
  classification: 'broken',
  why: 'The record (and its adjustments) is deleted.',
  expected: 'Per D-002: the same record is marked invalidated (reason, who, when), excluded from every total, never deleted; a later delivery reactivates it as Pending; status history keeps every step.',
  affects: ['SVC.cod', 'SVC.oms-orders', 'DB.cod'],
  facts: [
    req('A delivery revert invalidates the COD; audit history kept.', 'TARGET.md R-012'),
    def('codRecord.delete on delivery revert.', M + 'cod/cod-records.service.ts:511'),
  ],
  decisions: ['D-002'],
  verify: DB + ': revert then deliver again.',
});
leaf('FIN-0045', 'FIN-0040', 'Delivery revert of an Available COD with balances', {
  status: 'dropped',
  notes: 'Dropped 2026-12-01: D-001 approved retires ledger balances; stopping all balance writes is FIN-0173, and the revert itself is FIN-0044.',
  classification: 'broken',
  dependsOn: ['FIN-0044'],
  why: 'Only pending balance is decremented; available COD stays in the ledger.',
  expected: 'No stale amount remains in any total after a revert (moot if D-001 retires the ledger).',
  affects: ['SVC.cod', 'SVC.financial-ledger'],
  facts: [def('Only pending COD decrements pendingBalance.', M + 'cod/cod-records.service.ts:512-523')],
  decisions: ['D-001'],
  verify: DB + '.',
});
leaf('FIN-0046', 'FIN-0040', 'Return received cancels the COD reliably', {
  classification: 'partial',
  why: 'Errors in the return COD step are swallowed, leaving COD active on returned orders.',
  expected: 'Return completion and COD cancellation succeed or fail together; COD excluded from totals.',
  affects: ['SVC.oms-returns', 'SVC.cod'],
  facts: [
    req('A return cancels the COD and excludes it from totals.', 'TARGET.md R-013'),
    def('markReturnedForOrder / createReturnAdjustment inside empty catch.', M + 'oms-returns/oms-returns.service.ts:1846-1897'),
  ],
  verify: DB + ': force a COD error, assert the return does not complete silently.',
});
leaf('FIN-0047', 'FIN-0040', 'Return pending receipt keeps the COD until received', {
  classification: 'working',
  why: 'The parcel may still be delivered (K section 2).',
  expected: 'COD untouched while return_pending_receipt; delivered again keeps the same record.',
  affects: ['SVC.cod', 'SVC.oms-transitions'],
  facts: [
    cap('delivered -> return_pending_receipt -> delivered transitions exist; COD only changes on return completion.', M + 'oms/oms-order-transitions.ts:118-140'),
  ],
  verify: DB + ' regression test.',
});
leaf('FIN-0048', 'FIN-0040', 'Return revert restores the COD according to the current state', {
  classification: 'broken',
  dependsOn: ['FIN-0046'],
  why: 'Rollback deletes the adjustment, forces pending, and leaves COD on an undelivered order.',
  expected: 'Per D-002: adjustment kept (reversed, not deleted); rollback to out for delivery / ready to ship invalidates the COD; a later delivery reactivates it; history kept.',
  affects: ['SVC.oms-returns', 'SVC.cod'],
  facts: [
    req('A return revert restores COD according to the current state.', 'TARGET.md R-013'),
    def('codAdjustment.delete and status forced to pending.', M + 'oms-returns/oms-returns.service.ts:3099-3124'),
  ],
  decisions: ['D-002'],
  historicalRefs: ['H-009'],
  verify: DB + ': rollback to out for delivery and to delivered.',
});
leaf('FIN-0049', 'FIN-0040', 'Original and current amount; correction with mandatory reason', {
  classification: 'partial',
  dependsOn: ['FIN-0006'],
  why: 'Reason is optional today; effect on issued/settled amounts undefined.',
  expected: 'Reason required; correction blocked or turned into a correction line once in an Issued/Settled settlement (Q-04).',
  affects: ['SVC.cod', 'API.cod', 'ADMIN.cod'],
  facts: [
    req('Original and current amounts; admin correction with reason.', 'TARGET.md R-014'),
    cap('originalAmount never mutated; current = original + adjustments.', 'backend/prisma/schema.prisma:2131-2160'),
    def('Reason defaults to "Manual adjustment".', M + 'cod/cod-records.service.ts:852'),
    q('Correcting a COD already in an Issued or Settled settlement?', 'TARGET.md Q-04'),
  ],
  decisions: ['D-003'],
  verify: DB + '.',
});
leaf('FIN-0050', 'FIN-0040', 'Partial return: COD = delivered portion', {
  classification: 'partial',
  dependsOn: ['FIN-0046'],
  why: 'Return lines reduce COD by their value; owner asked not to invent a workflow.',
  expected: 'Waiting on Q-05.',
  affects: ['SVC.oms-returns', 'SVC.cod'],
  facts: [
    cap('Return adjustment = sum of returned line totals.', M + 'oms-returns/oms-returns.service.ts:1866-1871'),
    q('Is partial delivery/return needed?', 'TARGET.md Q-05'),
  ],
  verify: DB + '.',
});
leaf('FIN-0051', 'FIN-0040', 'One source of truth for COD state', {
  classification: 'partial',
  why: 'CodRecord.status, OmsOrder.codStatus and ledger carrier dates can disagree.',
  expected: 'Follows D-001: one status set, the others derived or removed.',
  affects: ['SVC.cod', 'SVC.financial-ledger', 'DB.cod', 'DB.oms-order'],
  facts: [
    cap('Legacy OmsOrder.codStatus mirrored in setStatus.', M + 'cod/cod-records.service.ts:780-816'),
    cap('Carrier collection/remittance confirmation in the ledger.', M + 'financial/financial-cod.service.ts:67-150'),
  ],
  decisions: ['D-001'],
  historicalRefs: ['H-013'],
  verify: UNIT + ' + ' + DB + '.',
});
leaf('FIN-0222', 'FIN-0040', 'Partially delivered marker on orders (not a status)', {
  classification: 'missing',
  dependsOn: ['FIN-0050'],
  why: 'Owner P10: admins and traders must see an order was delivered only partly.',
  expected: 'A delivered order with a partial return shows a "partially delivered" badge in admin and client order lists and details; the status stays Delivered.',
  affects: ['ADMIN.oms-order', 'CLIENT.orders'],
  facts: [req('Mark partially delivered orders with a badge, not a new status.', 'TARGET.md Q-05 (answered, owner P10)')],
  verify: 'Page tests + browser check in both portals.',
});

leaf('FIN-0052', 'FIN-0040', 'Client COD view shows only real COD records', {
  classification: 'broken',
  dependsOn: ['FIN-0003'],
  why: 'COD orders without a record (not delivered) appear in the client report.',
  expected: 'Client sees own COD records only: original, current, Pending or Available; invalidated/cancelled not counted.',
  affects: ['API.client-cod', 'CLIENT.cod'],
  facts: [
    req('Client COD page: own records, original and current, Pending or Available, read only.', 'TARGET.md R-122'),
    def('Orders with codRecord null are added to the report, whatever their status (cancelled included).', M + 'client-portal/oms/client-oms-orders.service.ts:628-650'),
    req('A cancelled order contributes nothing to client-facing totals.', 'TARGET.md I-13'),
  ],
  verify: DB + ' + client page test (gate client-frontend).',
});
leaf('FIN-0054', 'FIN-0040', 'COD status model: staff statuses, system statuses, settled', {
  classification: 'partial',
  why: 'Rule and "settled" representation approved (R-017, R-018, D-010); "invalidated" still waits on D-002.',
  expected: 'Staff-writable: Pending, Available. System-only: settled (written only by the Settled transition, with settlement link; D-010), invalidated (D-002), returned/cancelled by return. Legacy paid_out read-only, shown as "Paid out before settlements". Every change kept in the status history.',
  affects: ['DB.cod', 'SVC.cod'],
  facts: [
    req('Paid out is not an editable COD status; settled follows the Settled settlement.', 'TARGET.md R-017'),
    cap('CodRecordStatus: pending, available, paid_out, returned.', 'backend/prisma/schema.prisma:451-458'),
    req('Settled is a system-written status linked to the settlement line, set with the Settled transition and guarded by the database; legacy paid_out read-only.', 'DECISIONS.md D-010 (approved)'),
  ],
  decisions: ['D-002', 'D-010'],
  historicalRefs: ['H-012'],
  verify: UNIT + ' (status model) + ' + DB + ' (history rows).',
});

// ---------------------------------------------------------------- E. Billing plan
area('FIN-0060', 'Every client has one plan with the target price structure', {
  classification: 'partial',
  dependsOn: ['FIN-0001'],
  why: 'All Emdad charges come from the plan (R-020..R-023).',
  expected: 'W-02 in TARGET.md.',
  affects: ['SVC.billing-plans', 'DB.billing-plan', 'ADMIN.billing-plans'],
});
leaf('FIN-0061', 'FIN-0060', 'Plan required at company creation', {
  classification: 'missing',
  dependsOn: ['FIN-0062'],
  why: '6 of 33 companies have no active plan.',
  expected: 'Company creation fails without a plan; plan and company are created together.',
  affects: ['SVC.companies', 'API.companies', 'ADMIN.company-create', 'DB.company'],
  facts: [
    req('The plan is required at company creation.', 'TARGET.md R-020'),
    def('Company create has no plan.', M + 'companies/companies.service.ts:99'),
  ],
  historicalRefs: ['H-004'],
  verify: DB + ' + page test (gate frontend).',
});
leaf('FIN-0062', 'FIN-0060', 'Plan holds subscription, per-type fulfillment rules and COD %', {
  classification: 'partial',
  dependsOn: ['FIN-0063'],
  why: 'Price data is split between BillingPlan and BillingChargeRule; units and COD % are missing.',
  expected: 'One plan: subscription + cycle; inbound/outbound/OMS rules (base weight, base units, base price, weight step+price, unit step+price); COD %.',
  affects: ['DB.billing-plan', 'SVC.billing-plans', 'API.billing'],
  facts: [
    req('Plan structure as in R-022.', 'TARGET.md R-022'),
    cap('BillingPlan flat fees; BillingChargeRule lines/kg.', 'backend/prisma/schema.prisma:803-948'),
  ],
  decisions: ['D-001'],
  verify: UNIT + ' + ' + DB + '.',
});
leaf('FIN-0063', 'FIN-0060', 'Fulfillment fee formula (base, weight steps, unit steps)', {
  classification: 'partial',
  dependsOn: ['FIN-0012', 'FIN-0005'],
  why: 'Today linear per kg and per extra SKU line.',
  expected: 'Waiting on Q-09a / D-005; pure function with the P2 example as test.',
  affects: ['SVC.billing-on-demand', 'SVC.settlements'],
  facts: [
    cap('computeFulfillmentFee: base + extra lines x fee + extra kg x fee.', M + 'billing/on-demand/billing-fulfillment-pricing.util.ts:31-41', 'test'),
    q('Partial step in full? Both increments add?', 'TARGET.md Q-09a'),
  ],
  decisions: ['D-005'],
  verify: UNIT + ' including boundaries (exactly at base, one gram over).',
});
leaf('FIN-0064', 'FIN-0060', 'Price preserved per order', {
  classification: 'missing',
  dependsOn: ['FIN-0062'],
  why: 'Fees are computed from today\'s rules at invoice time, so a plan edit changes past charges.',
  expected: 'Waiting on Q-08 / D-004: the rule snapshot and amount are stored on the order at the fixed moment.',
  affects: ['SVC.settlements', 'DB.oms-order', 'DB.outbound', 'DB.inbound'],
  facts: [
    req('Preserve the applicable price at order creation or completion.', 'TARGET.md R-023'),
    def('On-demand preview uses current rules.', M + 'billing/on-demand/billing-on-demand.service.ts:335-344'),
    q('Which moment fixes the price?', 'TARGET.md Q-08'),
  ],
  decisions: ['D-004'],
  verify: DB + ': edit the plan after the moment; charge unchanged.',
});
leaf('FIN-0065', 'FIN-0060', 'Plan templates / New Plan workflow', {
  classification: 'partial',
  why: 'Owner wants the separate workflow removed if not needed.',
  expected: 'Waiting on Q-07.',
  affects: ['ADMIN.billing-templates', 'ADMIN.billing-plans'],
  facts: [
    cap('Templates page and plan create page exist.', 'frontend/src/router.tsx:272-275'),
    q('Remove templates entirely or keep as prefill inside company creation?', 'TARGET.md Q-07'),
  ],
  verify: 'Route test (gate frontend).',
});
leaf('FIN-0066', 'FIN-0060', 'Redesigned admin plan form', {
  classification: 'missing',
  dependsOn: ['FIN-0062'],
  why: 'The form must capture the new structure per order type.',
  expected: 'One form used in company creation and plan edit, validating every field.',
  affects: ['ADMIN.billing-plans', 'ADMIN.company-create'],
  facts: [req('View and edit client plans in a redesigned form.', 'TARGET.md R-113')],
  verify: 'Page tests (gate frontend) + browser check.',
});
leaf('FIN-0068', 'FIN-0060', 'Plan change during a cycle', {
  classification: 'unknown',
  dependsOn: ['FIN-0062'],
  why: 'Decides which price applies to subscription and orders after an edit.',
  expected: 'Waiting on Q-06.',
  affects: ['SVC.billing-plans'],
  facts: [q('Mid-cycle plan change: immediately or from the next cycle?', 'TARGET.md Q-06')],
  decisions: ['D-030'],
  verify: DB + '.',
});
leaf('FIN-0215', 'FIN-0060', 'Suspended company: client portal read only, no new orders', {
  classification: 'unknown',
  why: 'A suspended trader may still be owed money and must see it, but must not create new orders (owner P9).',
  expected: 'While the company is suspended, every client order-creation path (portal, import, API) is refused with a clear message; orders, COD and settlements stay visible; staff see the suspension on the company.',
  affects: ['SVC.billing-access', 'CLIENT.orders', 'API.client-orders'],
  facts: [req('Suspended: read only, sees current orders and what Emdad owes, cannot create new orders.', 'TARGET.md Q-18 (answered, owner P9, 2026-12-02)')],
  decisions: ['D-030'],
  verify: DB + ' + page test + browser check as a client of a suspended company.',
});

leaf('FIN-0069', 'FIN-0060', 'Operational gate consistent with "every client has a plan"', {
  classification: 'partial',
  dependsOn: ['FIN-0061', 'FIN-0173'],
  why: 'The gate mixes plan, cycle and ledger account checks (cutover branch).',
  expected: 'The gate reads one rule that matches the new model (D-001).',
  affects: ['SVC.billing-access'],
  facts: [cap('getOperationalAccess: ledger account if cutover, else plan + active cycle.', M + 'billing/billing-access.service.ts:117-180')],
  decisions: ['D-001'],
  verify: UNIT + '.',
});
leaf('FIN-0070', 'FIN-0060', 'COD percentage fee', {
  classification: 'missing',
  dependsOn: ['FIN-0062', 'FIN-0005'],
  why: '10% of $100 = $10; not on returned orders.',
  expected: 'Waiting on Q-10 (base amount and qualifying status).',
  affects: ['SVC.settlements'],
  facts: [
    req('COD fee = plan % x collected COD; none on returns.', 'TARGET.md R-050, R-051'),
    q('Current or original amount; Available only?', 'TARGET.md Q-10'),
  ],
  verify: UNIT + '.',
});

// ---------------------------------------------------------------- F. Chargeable events
area('FIN-0075', 'Eligibility: which items are chargeable and when', {
  classification: 'partial',
  dependsOn: ['FIN-0040', 'FIN-0060'],
  why: 'A settlement can only be right if each item becomes eligible at the right moment, once.',
  expected: 'R-030, R-031, R-063 hold for every order type.',
  affects: ['SVC.settlements', 'SVC.oms-transitions'],
});
leaf('FIN-0076', 'FIN-0075', '"Left the warehouse" transition for OMS and outbound', {
  classification: 'partial',
  why: 'Fulfillment fee becomes chargeable at that moment; today a status list with an updatedAt fallback.',
  expected: 'Waiting on Q-09: one recorded timestamp per order when it leaves.',
  affects: ['SVC.oms-transitions', 'SVC.settlements', 'DB.oms-order', 'DB.outbound'],
  facts: [
    req('Fee chargeable once the order leaves into delivery; stays chargeable when delivered or returned; never when cancelled at any stage.', 'TARGET.md R-030'),
    cap('OMS_DISPATCHED / OUTBOUND_DISPATCHED lists; doneAt = shippedAt ?? updatedAt.', M + 'billing/on-demand/billing-on-demand.service.ts:80-81'),
    q('Which exact status marks "left the warehouse"?', 'TARGET.md Q-09'),
  ],
  verify: DB + ' per transition.',
});
prob('FIN-0077', 'FIN-0075', 'Cancelled OMS orders: mandatory reason and exclusion from settlements', {
  classification: 'partial',
  why: 'Owner rule D-006: cancel stays allowed after dispatch, with a reason; a cancelled order is never eligible.',
  expected: 'Every staff cancel stores a reason that admins can see; no settlement, total or dashboard ever includes a cancelled order; incurred carrier cost stays recorded internally.',
  affects: ['SVC.oms-orders', 'SVC.oms-transitions', 'SVC.settlements', 'ADMIN.oms-order'],
  facts: [
    req('Staff cancel at any stage before delivery, even with a live carrier shipment; confirmation dialog and mandatory reason.', 'TARGET.md R-032 (P6)'),
    req('A cancelled OMS order is never eligible for settlement.', 'TARGET.md R-033, I-13'),
    req('Cancelled = invalid order treated as never created; Returned = genuine order that came back.', 'TARGET.md R-033a, I-14'),
    cap('Admin may cancel from shipped / out for delivery (Sila needs carrier confirmation).', M + 'oms/oms-order-transitions.ts:96-97; ' + M + 'oms/oms-orders.service.ts:1887-1916'),
  ],
  decisions: ['D-006', 'D-012'],
  historicalRefs: ['H-010', 'H-016', 'H-017'],
});
leaf('FIN-0181', 'FIN-0077', 'Mandatory reason on every staff cancel path', {
  classification: 'missing',
  dependsOn: ['FIN-0006'],
  why: 'No cancel path stores a reason today (1,829 cancelled, 11 with a reason).',
  expected: 'Single cancel, bulk cancel (one reason for the batch) and reject show an explicit confirmation dialog and refuse an empty reason; the reason is stored on the order and in its history event.',
  affects: ['SVC.oms-orders', 'API.oms', 'ADMIN.oms-order', 'DB.oms-order'],
  facts: [
    req('A cancellation reason is mandatory and stored in the order history.', 'TARGET.md R-032'),
    def('Cancel endpoint takes no reason; event stores previous statuses only.', M + 'oms/oms.controller.ts:437-442; ' + M + 'oms/oms-orders.service.ts:1985-1996'),
    def('Bulk cancel passes no reason; reject reason optional.', M + 'oms/oms-bulk.service.ts:287; ' + M + 'oms/oms-orders.service.ts:1157'),
  ],
  decisions: ['D-006'],
  historicalRefs: ['H-016'],
  verify: DB + ': each path without a reason is refused; with a reason it is stored and in the event.',
});
leaf('FIN-0182', 'FIN-0077', 'Outbound-cancel sync records a system reason', {
  classification: 'missing',
  dependsOn: ['FIN-0181'],
  why: 'Cancelling an outbound before dispatch cancels its OMS order without a person or a reason.',
  expected: 'The sync stores a system reason naming the outbound order and who cancelled it. Carrier-reported cancellations are not internal cancellations (FIN-0198).',
  affects: ['SVC.oms-orders', 'SVC.order-cancellation'],
  facts: [cap('Outbound cancel syncs the OMS order.', M + 'outbound/outbound.service.ts:2372-2402')],
  decisions: ['D-006'],
  verify: DB + '.',
});
leaf('FIN-0183', 'FIN-0077', 'Cancellation reason shown in the Admin OMS Orders page', {
  classification: 'missing',
  dependsOn: ['FIN-0181'],
  why: 'The team must review why an order was cancelled.',
  expected: 'The reason (or "reason not recorded" for history) appears next to each cancelled order in the list and on the detail page; the cancel dialogs require it.',
  affects: ['ADMIN.oms-order', 'API.oms'],
  facts: [req('Reason displayed next to the cancelled order in the Admin OMS Orders page.', 'TARGET.md R-032')],
  decisions: ['D-006'],
  verify: 'Page tests (gate frontend) + browser check.',
});
leaf('FIN-0184', 'FIN-0077', 'Cancelled orders are excluded by the single eligibility rule', {
  classification: 'missing',
  why: 'Exclusion must not depend on status lists that happen to omit cancelled.',
  expected: 'One eligibility function used by the draft builder, refresh, dashboard and every settlement total returns "not eligible" for a cancelled OMS order at any stage, ignoring its stored shipping fee, COD amount or carrier cost.',
  affects: ['SVC.settlements', 'ADMIN.finance-dashboard'],
  facts: [
    req('No COD, COD fee, fulfillment fee or anything else from a cancelled order.', 'TARGET.md R-033'),
    cap('Shipping fee stays stored on the cancelled order.', M + 'shipping/shipping-fee.service.ts:345-355'),
  ],
  decisions: ['D-006'],
  historicalRefs: ['H-010'],
  verify: UNIT + ' for every cancelled-from status + ' + DB + ' (cancelled order with fee, COD amount and carrier cost produces no line).',
});
leaf('FIN-0185', 'FIN-0077', 'Revert restores the whole transaction, checking every item first', {
  classification: 'partial',
  dependsOn: ['FIN-0196', 'FIN-0193', 'FIN-0204'],
  why: 'Revert must undo the cancellation across OMS, outbound, stock and COD, and never restore records changed independently (R-037).',
  expected: 'Per D-013: reason required; every item of the cancellation record is checked; if any check fails the revert is refused with the blockers listed; otherwise OMS and outbound status, reservations, stock (reversing the cancel-restore movements with new movements) and the COD invalidated by that cancel are restored in one transaction; preserved fee kept; a shipment changed by the carrier meanwhile is not revived; deleted orders cannot be reverted.',
  affects: ['SVC.order-cancellation', 'SVC.inventory-ledger', 'SVC.cod', 'SVC.oms-transitions'],
  facts: [
    req('Revert restores the state immediately before cancellation across related records; reason; audit; no blind restore.', 'TARGET.md R-037 (P6)'),
    cap('revertCancel restores OMS and outbound status and re-reserves stock; no reason.', M + 'oms/oms-orders.service.ts:2034-2160'),
  ],
  decisions: ['D-013'],
  verify: DB + ': revert from each cancelled-from status; blocked revert when stock or shipment changed; no duplicate ledger rows.',
});
leaf('FIN-0186', 'FIN-0077', 'No automatic charge or loss for a cancelled order; later costs only by explicit adjustment', {
  classification: 'partial',
  dependsOn: ['FIN-0184'],
  why: 'A cancelled order must not become billable again; a carrier cost found later needs an explicit, explained entry (R-034).',
  expected: 'Margin, dashboard and settlement code never attribute a fee, COD or carrier cost of a cancelled order automatically; carrier cost stays on the shipment for admins as "carrier cost on a cancelled order, needs review"; the only way it reaches a settlement is an explicit adjustment or correction line with description and reason (FIN-0096).',
  affects: ['SVC.carrier-cost', 'SVC.settlements', 'ADMIN.finance-dashboard'],
  facts: [
    req('Later carrier cost or consequence only through an explicitly recorded adjustment or correction with description and reason.', 'TARGET.md R-034 (P6)'),
    cap('Carrier cost stored on the shipment independent of order status.', 'backend/prisma/schema.prisma:2788-2826'),
  ],
  decisions: ['D-012'],
  historicalRefs: ['H-017'],
  verify: UNIT + ' of margin/dashboard queries + ' + DB + '.',
});
leaf('FIN-0187', 'FIN-0077', 'Client cancellation before approval, no reason required', {
  classification: 'working',
  why: 'Clients cancel freely until admin approval; staff afterwards (R-035).',
  expected: 'Per D-015: client tokens cancel (single and bulk) only from waiting_for_confirmation, confirmed_waiting_for_admin_approval and legacy pending_approval, with an optional reason field that never blocks; from processing onward cancel is refused server-side.',
  affects: ['API.client-oms', 'CLIENT.oms-create', 'SVC.oms-transitions'],
  facts: [
    req('Client cancels without a reason while Waiting for Confirmation or Waiting for Admin Approval; not after approval.', 'TARGET.md R-035'),
    cap('Client status list in cancel() and client entries in the transition table.', M + 'oms/oms-orders.service.ts:1871-1885; ' + M + 'oms/oms-order-transitions.ts:62-74'),
  ],
  decisions: ['D-015'],
  verify: 'Transition unit tests per status for the client actor (gate backend) + ' + DB + ' for the client route.',
});
leaf('FIN-0188', 'FIN-0077', 'Live carrier shipment on a cancelled order is recorded and listed, never a blocker', {
  classification: 'missing',
  dependsOn: ['FIN-0197'],
  why: 'D-012: cancel is allowed with a live shipment; the shipment state is tracked separately and staff must follow it up.',
  expected: 'Cancelling with a live shipment succeeds; the shipment stays recorded with its own state; the order appears in a "cancelled with live shipment" list until staff resolve the shipment.',
  affects: ['SVC.order-cancellation', 'SVC.shipping-tracking', 'ADMIN.oms-order'],
  facts: [
    req('Never block cancellation because of the carrier state; record the shipment state separately.', 'TARGET.md R-032 (P6)'),
  ],
  decisions: ['D-012'],
  historicalRefs: ['H-017'],
  verify: DB + ': cancel with a live shipment succeeds and is listed.',
});
leaf('FIN-0192', 'FIN-0077', 'Client confirmation asks "Are you sure?"; client undoes only its own cancels', {
  classification: 'missing',
  dependsOn: ['FIN-0187'],
  why: 'Accidental confirmations happen (R-035); a client can currently undo a staff cancel or rejection.',
  expected: 'Per D-015: single and bulk confirm show an explicit "Are you sure?" step; client undo-cancel allowed only when the cancellation was made by a user of the same client company, and only back to a pre-approval status; enforced server-side.',
  affects: ['CLIENT.oms-create', 'API.client-oms', 'SVC.oms-orders'],
  facts: [
    req('Confirmation requires an explicit "Are you sure?" step.', 'TARGET.md R-035'),
    def('Confirm mutates immediately (single and bulk).', 'client-frontend/src/pages/EcommerceOrderDetailPage.tsx:195-197; client-frontend/src/pages/EcommerceOrdersPage.tsx:775-791'),
    def('Client undo-cancel does not check who cancelled.', M + 'oms/oms-cancel-revert.ts:146-148'),
  ],
  decisions: ['D-015'],
  verify: 'Page tests (gate client-frontend) + ' + DB + ': client undo of a staff cancel refused.',
});
leaf('FIN-0193', 'FIN-0077', 'Cancel restores dispatched stock to its original locations by ledger movements', {
  classification: 'missing',
  dependsOn: ['FIN-0194', 'FIN-0196'],
  why: 'Cancelled means the transaction never happened, so its stock movement is reversed (R-038); 408 cancelled orders kept their stock taken.',
  expected: 'For each outbound_pick row of the order, one restore movement to the same location and lot with the same quantity, keyed to the cancellation (no duplicates), recorded in the cancellation record; revert reverses them with new movements. Timing and unavailable locations: Q-30, Q-32.',
  affects: ['SVC.inventory-ledger', 'SVC.order-cancellation', 'DB.inventory-ledger'],
  facts: [
    req('Restore stock to the original locations through movements and audit; revert without duplicates.', 'TARGET.md R-038'),
    cap('Dispatch ledger rows carry location, lot and quantity.', M + 'outbound/outbound.service.ts:2860-2890'),
    q('Restore at cancel time, or only when the goods are confirmed physically back?', 'TARGET.md Q-30'),
    q('What if the original location or lot can no longer receive the stock?', 'TARGET.md Q-32'),
  ],
  historicalRefs: ['H-017'],
  verify: DB + ': cancel after dispatch restores exact quantities; revert re-takes them; ledger and stock agree.',
});
leaf('FIN-0194', 'FIN-0077', 'Dispatch ledger key unique per dispatch, so stock and ledger never disagree', {
  classification: 'broken',
  why: 'Stock is decremented before appendIfAbsent; a repeated dispatch with the same key would take stock without a ledger row.',
  expected: 'The ledger row and the stock change are written together, keyed per dispatch attempt; a duplicate key never changes stock.',
  affects: ['SVC.inventory-ledger', 'DB.inventory-ledger'],
  facts: [def('Deterministic key per order/line/location/lot/qty; decrement happens before the idempotent append.', M + 'outbound/outbound.service.ts:2870-2888')],
  verify: DB + ': dispatch, cancel-restore, revert, dispatch again; stock equals ledger sum.',
});
leaf('FIN-0196', 'FIN-0077', 'Cancellation record: what each cancel changed', {
  classification: 'missing',
  dependsOn: ['FIN-0181'],
  why: 'Revert must undo exactly what the cancel did; today only the previous statuses are kept.',
  expected: 'One record per cancellation: actor, reason, OMS and outbound status before, reservations released, stock-restore movements, COD state before, shipment state seen; written in the same transaction as the cancel; read by the revert.',
  affects: ['DB.cancellation', 'SVC.order-cancellation'],
  facts: [cap('Only cancelledFromStatus / cancelledFromOutboundStatus are stored.', M + 'oms/oms-cancel-revert.ts:84-98')],
  decisions: ['D-012', 'D-013'],
  verify: DB + '.',
});
leaf('FIN-0197', 'FIN-0077', 'Internal cancel does not wait for the carrier', {
  classification: 'broken',
  why: 'Today a Sila cancel must be confirmed by the carrier before the order can be cancelled.',
  expected: 'Proposed (D-012 implementation choice 2): the internal cancel completes on its own; an optional "also ask the carrier to cancel" (Sila only) is sent separately and its result is recorded on the shipment.',
  affects: ['SVC.order-cancellation', 'SVC.shipping-tracking', 'ADMIN.oms-order'],
  facts: [
    def('Sila cancel requested first; pending, refused or retry blocks the cancel.', M + 'oms/oms-orders.service.ts:1887-1916'),
    q('Confirm: internal cancel never contacts the carrier automatically; optional separate carrier-cancel request.', 'DECISIONS.md D-012 implementation choice 2'),
  ],
  decisions: ['D-012'],
  verify: DB + ': Sila pending does not block the cancel.',
});
leaf('FIN-0216', 'FIN-0077', 'Cancel a Delivered order until it is settled', {
  classification: 'missing',
  dependsOn: ['FIN-0181', 'FIN-0204'],
  why: 'Delivered orders cannot be cancelled today; the owner allows it until the order is settled (P9).',
  expected: 'Staff may cancel a Delivered order after an "Are you sure?" confirmation and the mandatory reason; its COD is invalidated (FIN-0204); refused when the order is on a Settled settlement; while it is on a Draft or Issued settlement the cancel is refused until the admin removes its lines (same rule as D-011).',
  affects: ['SVC.oms-orders', 'SVC.order-cancellation', 'ADMIN.oms-order'],
  facts: [
    def('Delivered orders cannot be cancelled today.', M + 'oms/oms-orders.service.ts:1867-1869'),
    req('Cancel a Delivered order with "Are you sure?", as long as it is not settled.', 'TARGET.md Q-29 (answered, owner P9, 2026-12-02)'),
    cap('On a Draft or Issued settlement the cancel is refused until the lines are removed (D-094, delegated, by analogy with D-011).', 'finance-m7.cases.ts: FIN-0216 FIN-0204 an order on a Draft settlement cannot be cancelled until its line is removed', 'test'),
  ],
  decisions: ['D-012', 'D-011'],
  verify: DB + ': cancel Delivered (COD invalidated), refused on Settled, refused on Issued until removed.',
});

leaf('FIN-0204', 'FIN-0077', 'Cancel invalidates COD and revert restores it, consistently', {
  classification: 'missing',
  dependsOn: ['FIN-0196', 'FIN-0044'],
  why: 'Related financial records must be invalidated with the cancel and come back with the revert (R-034, R-037).',
  expected: 'A COD existing at cancel time is invalidated with reason "order cancelled" (distinct from delivery-revert invalidation); the revert of that cancel reactivates it; an order never gets a COD from a revert. Whether a Delivered order (with COD) can be cancelled at all: Q-29.',
  affects: ['SVC.cod', 'SVC.order-cancellation'],
  facts: [
    req('A COD valid because the order was delivered becomes valid again after revert; no COD for undelivered orders.', 'TARGET.md R-037'),
    def('Delivered orders cannot be cancelled today.', M + 'oms/oms-orders.service.ts:1867-1869'),
    q('May staff cancel a Delivered order?', 'TARGET.md Q-29'),
  ],
  decisions: ['D-013', 'D-002'],
  verify: DB + '.',
});
leaf('FIN-0078', 'FIN-0075', 'Inbound eligible when completed', {
  classification: 'partial',
  why: 'Inbound fee is charged once the inbound is complete.',
  expected: 'Eligible from completedAt; never before; cancelled never.',
  affects: ['SVC.settlements', 'DB.inbound'],
  facts: [cap('On-demand uses status completed + completedAt.', M + 'billing/on-demand/billing-on-demand.service.ts:308-335')],
  verify: DB + '.',
});
leaf('FIN-0079', 'FIN-0075', 'Outbound (not OMS) eligible when dispatched; never double with OMS', {
  classification: 'partial',
  dependsOn: ['FIN-0076'],
  why: 'Cycle invoices count OMS-linked outbound orders too, charging twice.',
  expected: 'Outbound linked to an OMS order is charged only as OMS (Q-21).',
  affects: ['SVC.settlements', 'SVC.billing-invoices'],
  facts: [
    def('Cycle invoice counts every outbound with status shipped.', M + 'billing/billing-invoice-calculation.service.ts:309-330'),
    cap('On-demand excludes outbound with an OMS order.', M + 'billing/on-demand/billing-on-demand.service.ts:363'),
    q('Outbound inside an OMS order charged once as OMS?', 'TARGET.md Q-21'),
  ],
  verify: DB + '.',
});
leaf('FIN-0080', 'FIN-0075', 'Delivered OMS eligible only when its COD is Available', {
  classification: 'missing',
  dependsOn: ['FIN-0043', 'FIN-0076'],
  why: 'Pending COD has not reached Emdad yet.',
  expected: 'A delivered COD order enters a settlement only with Available COD; non-COD delivered orders follow Q-10/Q-09.',
  affects: ['SVC.settlements'],
  facts: [
    req('A delivered OMS order is eligible only when its COD is Available.', 'TARGET.md R-063'),
    req('Staff may move COD back to Pending; it then stops being eligible (see FIN-0106 while in a settlement).', 'TARGET.md R-011'),
  ],
  verify: DB + '.',
});
leaf('FIN-0081', 'FIN-0075', 'Returned OMS: fees only, after the return is received', {
  classification: 'missing',
  dependsOn: ['FIN-0046', 'FIN-0076'],
  why: 'Returned orders are charged fulfillment and shipping, no COD, no COD fee.',
  expected: 'Eligible when the order is returned (received); never while return_pending_receipt.',
  affects: ['SVC.settlements'],
  facts: [
    req('Returned OMS order eligible for fees only after the return is received and complete.', 'TARGET.md R-063'),
    def('On-demand dispatched list includes returned but ignores COD.', M + 'billing/on-demand/billing-on-demand.service.ts:80'),
  ],
  verify: DB + '.',
});
leaf('FIN-0082', 'FIN-0075', 'Subscription cycles accumulate until settled, never twice', {
  classification: 'partial',
  dependsOn: ['FIN-0062'],
  why: 'Unpaid months 1-3 can enter one later settlement; a settled cycle never again.',
  expected: 'Each cycle is an eligible item linked to at most one non-removed settlement line.',
  affects: ['SVC.billing-plans', 'SVC.settlements', 'JOB.billing-cycle'],
  facts: [
    req('Unpaid cycles accumulate; once settled never included again.', 'TARGET.md R-063'),
    cap('Billing cycles created/renewed by cron.', M + 'billing/billing-cycle-processor.service.ts:30'),
  ],
  verify: DB + '.',
});
leaf('FIN-0083', 'FIN-0075', 'Subscription while the plan is inactive or the company suspended', {
  classification: 'unknown',
  dependsOn: ['FIN-0082'],
  why: 'Decides whether cycles keep accruing.',
  expected: 'Waiting on Q-18.',
  affects: ['SVC.billing-plans', 'JOB.billing-cycle'],
  facts: [q('Does the subscription accrue while inactive or suspended?', 'TARGET.md Q-18')],
  decisions: ['D-030'],
  verify: DB + '.',
});

// ---------------------------------------------------------------- G. Settlement engine
area('FIN-0090', 'Settlement engine: draft, issue, settle, correct', {
  classification: 'missing',
  dependsOn: ['FIN-0075', 'FIN-0020'],
  why: 'The settlement is the single statement of who owes whom (W-06, W-07).',
  expected: 'Settlements per client with traceable lines, correct net, immutable when settled.',
  affects: ['SVC.settlements', 'DB.settlement', 'API.settlements'],
});
prob('FIN-0091', 'FIN-0090', 'Settlement is the only system of record (retire invoices, ledger, payouts)', {
  classification: 'partial',
  why: 'Three overlapping systems can charge the same order and show conflicting balances.',
  expected: 'No code path creates or represents a new obligation outside settlements; retired data stays readable for audit (R-074, I-12).',
  affects: ['SVC.billing-invoices', 'SVC.billing-on-demand', 'SVC.financial-ledger', 'DB.invoice', 'DB.ledger'],
  facts: [
    req('Settlement is the only system of record; invoices, ledger balances and payouts retired; history read-only.', 'TARGET.md R-074 (D-001 approved)'),
    cap('Cycle invoices, on-demand invoices and ledger coexist.', M + 'billing/on-demand/billing-on-demand.service.ts:616'),
  ],
  decisions: ['D-001'],
  historicalRefs: ['H-013'],
  notes: 'Switch-off goes live in the same release as settlements, so there is never a period without a system of record.',
});
const retire = [
  ['FIN-0171', 'Cycle invoices stop generating obligations', 'Cycle processor finalizes invoices; recalculation triggers rebuild lines.',
    M + 'billing/billing-cycle-processor.service.ts:30; ' + M + 'billing/billing-invoice-calculation.service.ts:115', ['JOB.billing-cycle', 'SVC.billing-invoices'],
    'The cron and triggers no longer create or change invoices; billing cycles remain only as subscription periods (FIN-0082).', ['H-014']],
  ['FIN-0172', 'On-demand invoices and "settle from balance" retired', 'Admin can create on-demand invoices and debit the ledger.',
    M + 'billing/on-demand/billing-on-demand.service.ts:511, 616', ['SVC.billing-on-demand', 'API.billing'],
    'Create, edit and settle endpoints refuse; reusable parts (fee util, carrier cost reading) move to settlements.', []],
  ['FIN-0173', 'Ledger balances no longer written or used for new obligations', 'COD generation and revert move pending balance; carrier confirmation credits; invoices debit.',
    M + 'cod/cod-records.service.ts:422-433, 512-523; ' + M + 'financial/financial-cod.service.ts:151', ['SVC.financial-ledger', 'SVC.cod'],
    'No code path writes ClientFinancialAccount balances or FinancialTransaction rows; nothing reads them to decide an obligation.', ['H-013']],
  ['FIN-0174', 'Client payout requests retired', 'Clients can request payouts against ledger balance.',
    M + 'financial/financial-payouts.service.ts:46; ' + M + 'financial/client-financial.controller.ts:106', ['SVC.financial-ledger', 'API.client-finances'],
    'Payout request endpoints refuse; the client asks for a settlement instead (FIN-0110).', []],
  ['FIN-0175', 'Retired records hidden from the UI and kept untouched in the database', 'Old invoices, transactions and payouts are shown by active pages.',
    'frontend/src/router.tsx:259-281', ['DB.invoice', 'DB.ledger', 'ADMIN.finance-legacy'],
    'Old invoices, ledger transactions and payouts are hidden in both portals (D-124), stay untouched in the database for the later conversion (PLAN section 9), and are never counted in settlement or dashboard totals.', ['H-014']],
];
for (const [id, title, today, ref, affects, expected, hist] of retire) {
  leaf(id, 'FIN-0091', title, {
    classification: 'partial',
    why: 'Approved D-001: only settlements may create or represent obligations.',
    expected,
    affects,
    facts: [cap(`Today: ${today}`, ref)],
    decisions: ['D-001'],
    historicalRefs: hist,
    verify: DB + ': the retired action is refused / writes nothing; history still readable.',
  });
}
leaf('FIN-0212', 'FIN-0090', 'Go-live switch: settlements replace invoices, ledger and payouts in one release', {
  classification: 'missing',
  why: 'D-001 requires no period without a system of record; the settlement engine is built over several milestones.',
  expected: 'Settlement features sit behind a server-side switch that is on by default (D-125); while on, the retired flows (FIN-0171..FIN-0174) are off; setting it false is only an emergency kill switch.',
  affects: ['SVC.settlements', 'SVC.billing-invoices', 'SVC.financial-ledger'],
  facts: [req('Build settlements behind an off-by-default switch, turned on together with the retirement at a go-live the owner chooses.', 'PLAN.md R1 (approved P9)')],
  decisions: ['D-001', 'D-070', 'D-120', 'D-125'],
  verify: DB + ': switch off = old flows unchanged and no settlement routes; switch on = settlement routes on and retired writes refused.',
});

leaf('FIN-0092', 'FIN-0090', 'Settlement and line data model with source and rule snapshot', {
  classification: 'missing',
  dependsOn: ['FIN-0064'],
  why: 'Every amount must be traceable to its order, cycle, fee rule or correction (R-062).',
  expected: 'Settlement (client, period, status, payment reference, totals) and lines (type, source id, rule snapshot, amounts, carrier cost admin-only).',
  affects: ['DB.settlement'],
  facts: [req('Lines traceable to their source and billing rule.', 'TARGET.md R-062')],
  verify: DB + ' (migration applies; constraints hold).',
  decisions: ['D-070'],
});
leaf('FIN-0093', 'FIN-0090', 'Database guarantees an item is in at most one settlement', {
  classification: 'missing',
  dependsOn: ['FIN-0092'],
  why: 'Today an application flag only; concurrent drafts could include the same order.',
  expected: 'Unique constraint per (item type, item id) over non-removed lines.',
  affects: ['DB.settlement'],
  facts: [
    req('Nothing is charged or settled twice.', 'TARGET.md R-064, I-01'),
    def('InvoiceOrderItem has a non-unique index with an active flag.', 'backend/prisma/schema.prisma:974'),
  ],
  verify: DB + ': two concurrent drafts with the same order.',
  decisions: ['D-070'],
});
leaf('FIN-0094', 'FIN-0090', 'Draft builder per client with optional period', {
  classification: 'missing',
  dependsOn: ['FIN-0093', 'FIN-0078', 'FIN-0079', 'FIN-0080', 'FIN-0081', 'FIN-0082', 'FIN-0070', 'FIN-0063', 'FIN-0184'],
  why: 'Collects all eligible unsettled items (W-06).',
  expected: 'No period = all eligible unsettled items; with period = those in it.',
  affects: ['SVC.settlements', 'API.settlements'],
  facts: [req('Per client, optional date period.', 'TARGET.md R-060')],
  decisions: ['D-107', 'D-108', 'D-110', 'D-111'],
  verify: DB + '.',
});
leaf('FIN-0095', 'FIN-0090', 'Admin adds and removes eligible lines', {
  classification: 'missing',
  dependsOn: ['FIN-0094'],
  why: 'Admin review of the draft (R-061).',
  expected: 'Removing frees the item; adding only eligible unsettled items; refresh keeps removals (K D4).',
  affects: ['SVC.settlements', 'ADMIN.settlements'],
  facts: [
    req('The admin can add or remove eligible lines.', 'TARGET.md R-061'),
    req('Refresh draft keeps removed lines removed, keeps edits and custom lines.', 'FINANCE-KNOWLEDGE.md section 4, D4'),
  ],
  verify: DB + '.',
  decisions: ['D-070', 'D-107'],
});
leaf('FIN-0096', 'FIN-0090', 'Custom and correction lines with reason and audit', {
  classification: 'missing',
  dependsOn: ['FIN-0094', 'FIN-0006', 'FIN-0186'],
  why: 'Other charges and adjustments must be explained; a cost found later for a cancelled order is entered only this way.',
  expected: 'Custom line: description, amount, reason, who, when.',
  affects: ['SVC.settlements', 'ADMIN.settlements'],
  facts: [req('Custom lines and corrections with description, reason and audit.', 'TARGET.md R-111')],
  verify: DB + '.',
  decisions: ['D-070'],
});
leaf('FIN-0097', 'FIN-0090', 'Net calculation and sign convention', {
  classification: 'missing',
  dependsOn: ['FIN-0094', 'FIN-0005'],
  why: 'Net = COD - charges; client positive = Emdad owes; admin reversed.',
  expected: 'One calculation; presentation flips sign per audience; P2 examples reproduce exactly.',
  affects: ['SVC.settlements', 'API.settlements', 'API.client-settlements'],
  facts: [
    req('Net = COD - Emdad charges; may be positive, negative or zero.', 'TARGET.md section 5'),
    req('Client positive = Emdad owes the client; admin reversed.', 'TARGET.md R-080'),
  ],
  verify: UNIT + ' with the $40 and all-returned examples.',
  decisions: ['D-070', 'D-109'],
});
leaf('FIN-0098', 'FIN-0090', 'Lifecycle Draft -> Issued -> Settled, immutable when settled', {
  classification: 'missing',
  dependsOn: ['FIN-0097', 'FIN-0002'],
  why: 'Settled is final; transfers happen outside the app.',
  expected: 'Draft admin-only; Issued visible to client, editable by authorized admin; Settled requires payment reference and blocks every change.',
  affects: ['SVC.settlements', 'API.settlements', 'DB.settlement'],
  facts: [req('Draft / Issued / Settled rules.', 'TARGET.md R-070..R-072')],
  verify: DB + ': every mutation on a Settled settlement is refused.',
  decisions: ['D-070', 'D-109'],
});
leaf('FIN-0099', 'FIN-0090', 'Correcting a Settled settlement', {
  classification: 'missing',
  dependsOn: ['FIN-0098', 'FIN-0096'],
  why: 'Settled is immutable; mistakes still happen.',
  expected: 'Waiting on Q-14 / D-003.',
  affects: ['SVC.settlements'],
  facts: [q('Correction line in the next settlement or standalone correction settlement?', 'TARGET.md Q-14')],
  decisions: ['D-003', 'D-070'],
  verify: DB + '.',
});
leaf('FIN-0100', 'FIN-0090', 'Cancelling an Issued settlement', {
  classification: 'unknown',
  dependsOn: ['FIN-0098'],
  why: 'Decides whether lines are freed (K D5).',
  expected: 'Waiting on Q-15.',
  affects: ['SVC.settlements'],
  facts: [q('Can an Issued settlement be cancelled, and does that free its lines?', 'TARGET.md Q-15')],
  verify: DB + '.',
  decisions: ['D-070', 'D-109'],
});
leaf('FIN-0101', 'FIN-0090', 'Undoing a wrong "Settled"', {
  classification: 'unknown',
  dependsOn: ['FIN-0098'],
  why: 'Immutability vs human error (K D7).',
  expected: 'Waiting on Q-16.',
  affects: ['SVC.settlements'],
  facts: [q('Allow undo of Settled (with audit) or never?', 'TARGET.md Q-16')],
  verify: DB + '.',
  decisions: ['D-070', 'D-109'],
});
leaf('FIN-0102', 'FIN-0090', 'Editing an Issued settlement and "finalize"', {
  classification: 'unknown',
  dependsOn: ['FIN-0098'],
  why: 'Client sees Issued amounts; edits must be visible and audited.',
  expected: 'Waiting on Q-13.',
  affects: ['SVC.settlements', 'CLIENT.settlements'],
  facts: [q('Does the client see a change history; is there a finalize step besides Settled?', 'TARGET.md Q-13')],
  verify: DB + '.',
  decisions: ['D-070', 'D-109'],
});
leaf('FIN-0103', 'FIN-0090', 'Carried-forward amounts', {
  classification: 'unknown',
  dependsOn: ['FIN-0098'],
  why: 'Dashboard lists carried-forward amounts and adjustments (R-110).',
  expected: 'Waiting on Q-19.',
  affects: ['SVC.settlements', 'ADMIN.finance-dashboard'],
  facts: [q('Are negative or unpaid nets carried into the next settlement?', 'TARGET.md Q-19')],
  verify: DB + '.',
  decisions: ['D-070', 'D-109'],
});
leaf('FIN-0214', 'FIN-0090', 'Admin edits an order\'s shipping fee while processing a settlement', {
  classification: 'missing',
  dependsOn: ['FIN-0095', 'FIN-0038', 'FIN-0006'],
  why: 'Admins compensate a loss on shipping by changing the fee charged for the order (owner P9).',
  expected: 'On a Draft or Issued settlement an admin may change the shipping fee charged for an order, with a reason; the change is audited and recalculates the line, the totals and the margin; never on a Settled settlement.',
  affects: ['SVC.settlements', 'ADMIN.settlements', 'DB.settlement'],
  facts: [
    req('Edit the shipping fee charged for an order during settlement processing, reflected in the settlement calculations.', 'TARGET.md Q-11 (answered, owner P9, 2026-12-02)'),
    req('Once settled, no money or fee of the order can be edited; corrections only by a correction line.', 'TARGET.md Q-19 (answered, owner P9, 2026-12-02)'),
  ],
  decisions: ['D-007', 'D-070', 'D-109'],
  verify: DB + ': edit on Draft and Issued recalculates; edit on Settled refused; reason required.',
});

leaf('FIN-0104', 'FIN-0090', 'Source changes after an item is in a draft or issued settlement', {
  classification: 'missing',
  dependsOn: ['FIN-0095', 'FIN-0098'],
  why: 'A return, revert or fee edit after inclusion must not leave a wrong line.',
  expected: 'Draft lines refresh; issued lines are flagged for review; settled lines change only by correction.',
  affects: ['SVC.settlements', 'SVC.cod', 'SVC.oms-orders'],
  facts: [req('Refresh draft: add newly eligible, update changed lines.', 'FINANCE-KNOWLEDGE.md section 4')],
  verify: DB + ': return after inclusion in each state.',
  decisions: ['D-070', 'D-107'],
});

leaf('FIN-0105', 'FIN-0090', 'Settling a settlement settles its COD, which is then locked', {
  classification: 'missing',
  dependsOn: ['FIN-0098', 'FIN-0054', 'FIN-0043'],
  why: 'Paid out must follow the settlement, never a person (R-017); a settled COD must never move back (R-018).',
  expected: 'In the same transaction as Settled: every included COD is recognised as settled with its settlement link; afterwards no status or amount change on that COD is accepted from any path (COD page, bulk, scan, API, revert, return, adjustment); history and settlement audit preserved. Per D-010: system-written settled status + settlement link, database guard refusing changes on a settled COD.',
  affects: ['SVC.settlements', 'SVC.cod', 'DB.cod', 'DB.settlement'],
  facts: [
    req('COD becomes settled automatically when its settlement reaches Settled.', 'TARGET.md R-017, R-075'),
    req('A COD in a Settled settlement can never return to Pending or Available or change the settlement.', 'TARGET.md R-018, I-11'),
    cap('Delivery revert and manual adjustment already refuse a paid_out COD.', M + 'cod/cod-records.service.ts:504-508, 840-842'),
    def('setStatus allows paid_out -> pending/available.', M + 'cod/cod-records.service.ts:760-830'),
  ],
  decisions: ['D-010', 'D-070', 'D-107'],
  historicalRefs: ['H-012'],
  verify: DB + ': settle a settlement, then try every COD-changing path; all refused; settlement totals unchanged; history rows present.',
  notes: 'Later business events on a settled COD (return, revert, correction) are handled by FIN-0099 (D-003) and Q-04.',
});
leaf('FIN-0106', 'FIN-0090', 'Available -> Pending while the COD is in a Draft or Issued settlement', {
  classification: 'missing',
  dependsOn: ['FIN-0095', 'FIN-0043'],
  why: 'Staff may move Available back to Pending (R-011) but only Available COD is eligible (R-063).',
  expected: 'Per D-011: while the COD is on a non-removed line of a Draft or Issued settlement, Available -> Pending is refused with a message naming the settlement; after the admin removes the line (freeing the COD) the change is allowed.',
  affects: ['SVC.cod', 'SVC.settlements', 'ADMIN.cod'],
  facts: [
    req('Pending <-> Available in either direction by authorized staff.', 'TARGET.md R-011'),
    req('Refused until the admin removes the line from that settlement.', 'TARGET.md Q-22, DECISIONS.md D-011 (approved)'),
  ],
  decisions: ['D-011', 'D-070', 'D-109'],
  verify: DB + ': COD on a draft line and on an issued line, change to Pending.',
});

// ---------------------------------------------------------------- H. Settlement request
area('FIN-0110', 'Client settlement request', {
  classification: 'missing',
  dependsOn: ['FIN-0090'],
  why: 'Clients ask Emdad to prepare a settlement (W-09).',
  expected: 'R-090..R-093.',
  affects: ['SVC.settlement-requests', 'CLIENT.settlement-request', 'ADMIN.settlement-requests'],
});
leaf('FIN-0111', 'FIN-0110', 'Request with message; one active; only with eligible items', {
  classification: 'missing',
  dependsOn: ['FIN-0113'],
  why: 'Prevents duplicate and empty requests.',
  expected: 'Backend refuses a second active request and a request without eligible unsettled items.',
  affects: ['SVC.settlement-requests', 'API.client-settlements', 'CLIENT.settlement-request'],
  facts: [
    req('Optional message; one active request; only when new eligible items exist.', 'TARGET.md R-090..R-092'),
    cap('Payout requests exist (different concept, to be retired per D-001).', M + 'financial/financial-payouts.service.ts:46'),
  ],
  verify: DB + '.',
});
leaf('FIN-0112', 'FIN-0110', 'Actionable admin notification and queue entry', {
  classification: 'missing',
  dependsOn: ['FIN-0111'],
  why: 'Admins must see and act on requests.',
  expected: 'One notification linking to the request; queue lists open requests.',
  affects: ['SVC.notifications', 'ADMIN.settlement-requests'],
  facts: [cap('Admin notification helpers exist.', M + 'notifications/notifications.service.ts:250-318')],
  verify: DB + ' + page test.',
});
leaf('FIN-0113', 'FIN-0110', 'Request states and transitions', {
  classification: 'missing',
  why: 'pending, reviewed, rejected, completed need owners and triggers.',
  expected: 'Waiting on Q-17.',
  affects: ['SVC.settlement-requests'],
  facts: [q('Who moves requests between states; is completed automatic?', 'TARGET.md Q-17')],
  verify: UNIT + '.',
});

// ---------------------------------------------------------------- I. Admin pages
area('FIN-0120', 'Admin portal finance pages', {
  classification: 'partial',
  dependsOn: ['FIN-0090'],
  why: 'Admins operate the whole flow (W-11).',
  expected: 'R-110..R-113, R-130, R-131 in the admin portal.',
  affects: ['ADMIN.finance-dashboard', 'ADMIN.settlements', 'ADMIN.cod', 'ADMIN.billing-plans'],
});
leaf('FIN-0121', 'FIN-0120', 'Finance dashboard without double counting', {
  classification: 'missing',
  dependsOn: ['FIN-0103', 'FIN-0184', 'FIN-0186'],
  why: 'Owes/owed totals, available vs pending COD, unpaid subscriptions, drafts/issued table.',
  expected: 'Every figure drills down to the items that make it; pending never counted as available.',
  affects: ['ADMIN.finance-dashboard', 'API.settlements'],
  facts: [req('Dashboard contents.', 'TARGET.md R-110')],
  decisions: ['D-102'],
  verify: DB + ' for the aggregates + page test + browser check.',
});
prob('FIN-0122', 'FIN-0120', 'Admin settlement pages', {
  classification: 'missing',
  why: 'List, create and statement detail (R-111).',
  expected: 'Pages per R-111, R-130, R-131.',
  affects: ['ADMIN.settlements'],
});
leaf('FIN-0123', 'FIN-0122', 'Settlement list with client and status filters', {
  classification: 'missing',
  why: 'Find drafts, issued and settled per client.',
  expected: 'Filters by client and status; totals in admin sign convention.',
  affects: ['ADMIN.settlements'],
  facts: [req('List filtered by client and status.', 'TARGET.md R-111')],
  decisions: ['D-106'],
  verify: 'Page test (gate frontend).',
});
leaf('FIN-0124', 'FIN-0122', 'Create settlement (client, optional period) and review draft', {
  classification: 'missing',
  dependsOn: ['FIN-0123'],
  why: 'Entry to W-06.',
  expected: 'Create, add/remove lines, custom lines, issue, settle with payment reference.',
  affects: ['ADMIN.settlements'],
  facts: [req('Create; review; add/remove; issue; settle.', 'TARGET.md R-111, W-07')],
  decisions: ['D-100', 'D-106'],
  verify: 'Page test + browser check.',
});
leaf('FIN-0125', 'FIN-0122', 'Statement views: Overview, COD, Fees, Summary reconcile', {
  classification: 'missing',
  dependsOn: ['FIN-0124'],
  why: 'A settlement behaves like a financial statement (R-131).',
  expected: 'Every view totals to the same net; every amount links to its source.',
  affects: ['ADMIN.settlements'],
  facts: [
    req('Views reconcile to the same total; amounts traceable.', 'TARGET.md R-131'),
    q('Does a settlement need a printable PDF / Excel export (admin and client)?', 'TARGET.md Q-35'),
  ],
  decisions: ['D-100'],
  verify: 'Unit test of the view model (one dataset -> equal totals) + browser check.',
});
leaf('FIN-0218', 'FIN-0122', 'Settlement export (admin and client)', {
  classification: 'missing',
  dependsOn: ['FIN-0125', 'FIN-0141'],
  why: 'The owner wants settlements exportable (P9, Q-35).',
  expected: 'Admins export any settlement and clients export their Issued and Settled settlements; the export reconciles to the on-screen totals; a client export never contains carrier cost or margin.',
  affects: ['ADMIN.settlements', 'CLIENT.settlements', 'API.client-settlements'],
  facts: [
    req('Add settlement export.', 'TARGET.md Q-35 (answered, owner P9, 2026-12-02)'),
    req('Formats: Excel (CSV on request) and a printable view the browser prints or saves as PDF.', 'DECISIONS.md D-101 (approved)'),
  ],
  decisions: ['D-101', 'D-109'],
  verify: 'Unit test of the export content (gate backend) + browser download check in both portals.',
});

leaf('FIN-0126', 'FIN-0122', 'Separate Inbound, Outbound and OMS tables', {
  classification: 'missing',
  dependsOn: ['FIN-0124'],
  why: 'Different columns per type; COD and COD fee only for OMS.',
  expected: 'Three tables, each with its own columns.',
  affects: ['ADMIN.settlements'],
  facts: [req('Separate tables per type.', 'TARGET.md R-130')],
  decisions: ['D-100'],
  verify: 'Page test.',
});
leaf('FIN-0127', 'FIN-0122', 'Carrier cost, margin and missing-information flags (admin only)', {
  classification: 'missing',
  dependsOn: ['FIN-0124'],
  why: 'Admins need margin and must see what is missing before issuing.',
  expected: 'Carrier cost and margin columns; zero/missing values highlighted (K section 3).',
  affects: ['ADMIN.settlements'],
  facts: [
    req('Carrier cost and margin for admins; missing information flagged.', 'TARGET.md R-111'),
    req('A 0 fee is highlighted so the admin changes it by hand.', 'FINANCE-KNOWLEDGE.md section 3'),
  ],
  decisions: ['D-100', 'D-106'],
  verify: 'Page test.',
});
leaf('FIN-0128', 'FIN-0120', 'Admin COD page per target', {
  classification: 'partial',
  dependsOn: ['FIN-0043', 'FIN-0049', 'FIN-0054', 'FIN-0105'],
  why: 'List exists; missing confirmation, invalid-COD flag, original/current clarity; offers a manual Paid out.',
  expected: 'Filters (client, order, status, dates); original and current; Pending <-> Available only, with confirmation; no Paid out action; a settled COD shows its settlement (link) and offers no status change; invalid COD flagged and excluded from totals.',
  affects: ['ADMIN.cod', 'API.cod'],
  facts: [
    req('COD page contents.', 'TARGET.md R-112'),
    req('The COD page reflects the settlement relationship instead of a manual Paid out.', 'TARGET.md R-017'),
    cap('List with filters, export, adjustments, bulk status.', 'frontend/src/pages/OmsCodReturnsPages.tsx'),
  ],
  decisions: ['D-103', 'D-109'],
  verify: 'Page test + browser check.',
});
leaf('FIN-0129', 'FIN-0120', 'Admin billing page: plans list and edit', {
  classification: 'partial',
  dependsOn: ['FIN-0066'],
  why: 'Admins view and edit every client plan.',
  expected: 'List of clients with plan summary; edit with the redesigned form.',
  affects: ['ADMIN.billing-plans'],
  facts: [cap('Plans list/detail/edit pages exist.', 'frontend/src/router.tsx:271-274')],
  verify: 'Page test.',
});
leaf('FIN-0130', 'FIN-0120', 'Retire obsolete admin finance pages', {
  classification: 'partial',
  dependsOn: ['FIN-0091', 'FIN-0175'],
  why: 'Old invoices, on-demand, charge rules, ledger and payout pages would show conflicting numbers.',
  expected: 'Per D-001 and D-124: invoice, charge-rule, ledger and payout pages hidden. The Carrier Costs page (what Emdad owes carriers) is not a client obligation and stays (FIN-0186).',
  affects: ['ADMIN.billing-invoices', 'ADMIN.billing-charge-rules', 'ADMIN.finance-legacy'],
  facts: [cap('Routes /finance/* and /billing/invoices*, /billing/charge-rules.', 'frontend/src/router.tsx:259-281')],
  decisions: ['D-001'],
  verify: 'Route tests.',
});

// ---------------------------------------------------------------- J. Client pages
area('FIN-0140', 'Client portal finance pages', {
  classification: 'partial',
  dependsOn: ['FIN-0090', 'FIN-0003'],
  why: 'Clients see their own money, read only (W-12).',
  expected: 'R-120..R-122, R-130, R-131 in the client portal, client sign convention.',
  affects: ['CLIENT.settlements', 'CLIENT.cod', 'CLIENT.billing'],
});
leaf('FIN-0141', 'FIN-0140', 'Client settlements list and detail (Issued and Settled only)', {
  classification: 'missing',
  dependsOn: ['FIN-0098'],
  why: 'Clients must never see drafts.',
  expected: 'Totals, status, date, COD, fees, net, payment reference, breakdown; no actions.',
  affects: ['CLIENT.settlements', 'API.client-settlements'],
  facts: [
    req('Issued and Settled only, client sign convention, no actions.', 'TARGET.md R-121'),
    q('Is the client notified (in-app) when a settlement is Issued and when it is Settled?', 'TARGET.md Q-36'),
  ],
  decisions: ['D-100', 'D-104', 'D-105', 'D-109'],
  verify: DB + ': a draft is never returned to a client token + page test.',
});
leaf('FIN-0142', 'FIN-0140', 'Client statement views reconcile like the admin views', {
  classification: 'missing',
  dependsOn: ['FIN-0141'],
  why: 'Same numbers both sides (R-131).',
  expected: 'Same view model as FIN-0125 minus carrier cost and margin, client sign.',
  affects: ['CLIENT.settlements'],
  facts: [req('Separate tables and reconciling views.', 'TARGET.md R-130, R-131')],
  decisions: ['D-100', 'D-109'],
  verify: 'Unit test shared with FIN-0125.',
});
leaf('FIN-0143', 'FIN-0140', 'Client COD page read only', {
  classification: 'partial',
  dependsOn: ['FIN-0052'],
  why: 'Page exists; data rules fixed in FIN-0052.',
  expected: 'Original and current; Pending or Available; no actions.',
  affects: ['CLIENT.cod'],
  facts: [cap('Route /my-profits renders CodReportsPage.', 'client-frontend/src/App.tsx:291-297')],
  verify: 'Page test (gate client-frontend).',
});
leaf('FIN-0144', 'FIN-0140', 'Client billing page informational', {
  classification: 'partial',
  dependsOn: ['FIN-0062'],
  why: 'Rates, cycle, next billing date and usage; no carrier cost; no editing.',
  expected: 'Read-only plan summary from the new plan model.',
  affects: ['CLIENT.billing', 'API.client-billing'],
  facts: [
    req('Client billing page contents.', 'TARGET.md R-120'),
    cap('Client billing service returns plan, cycles, invoices, access.', M + 'client-portal/billing/client-billing.service.ts'),
  ],
  verify: 'Page test + serializer test (FIN-0003).',
});
leaf('FIN-0145', 'FIN-0140', 'Retire client invoices and finances (payout) pages', {
  classification: 'partial',
  dependsOn: ['FIN-0091', 'FIN-0174'],
  why: 'Old pages show numbers from retired systems.',
  expected: 'Follows D-001.',
  affects: ['CLIENT.billing', 'CLIENT.finances'],
  facts: [cap('Routes /finances, /invoices, /billing/invoices/:id.', 'client-frontend/src/App.tsx:303-351')],
  decisions: ['D-001'],
  verify: 'Route tests.',
});

// ---------------------------------------------------------------- K. Resource volume
area('FIN-0150', 'Resource volume: reserved and consumed', {
  classification: 'partial',
  dependsOn: ['FIN-0010'],
  why: 'Reserved volume plus current consumption from stock (W-10).',
  expected: 'R-100, R-101 without invented factors.',
  affects: ['SVC.billing-usage', 'DB.billing-plan', 'DB.product'],
});
leaf('FIN-0151', 'FIN-0150', 'Consumption from products and quantities in stock', {
  classification: 'partial',
  why: 'Missing dimensions count as 0 (108 of 122 products).',
  expected: 'Consumption computed from stock; products without volume carry the D-009 marker.',
  affects: ['SVC.billing-usage'],
  facts: [cap('Used CBM = sum(qty x volume_cbm), missing = 0.', M + 'billing/billing-usage.service.ts:15-45')],
  decisions: ['D-009', 'D-060'],
  historicalRefs: ['H-001'],
  verify: DB + '.',
});
leaf('FIN-0152', 'FIN-0150', 'Weight-based operational volume', {
  classification: 'missing',
  why: 'Dimensions may be impractical; no conversion is defined.',
  expected: 'Waiting on Q-20; no factor invented.',
  affects: ['SVC.billing-usage'],
  facts: [
    req('Do not invent a weight-to-volume factor.', 'TARGET.md R-101'),
    q('Which conversion from weight, if any?', 'TARGET.md Q-20'),
  ],
  verify: UNIT + '.',
});
leaf('FIN-0153', 'FIN-0150', 'How volume is charged', {
  classification: 'unknown',
  dependsOn: ['FIN-0151'],
  why: 'Plan has reserved volume and excess-per-day fees; target does not say how volume is billed.',
  expected: 'Waiting on Q-20.',
  affects: ['SVC.billing-usage', 'SVC.settlements'],
  facts: [
    cap('excessVolumeFeePerDay / reservedVolume on BillingPlan.', 'backend/prisma/schema.prisma:803-830'),
    q('Is volume part of the plan price, an over-reservation fee, or informational?', 'TARGET.md Q-20'),
  ],
  verify: DB + '.',
});

// ---------------------------------------------------------------- M. Permanent deletion
area('FIN-0195', 'Permanent deletion of cancelled orders', {
  classification: 'broken',
  dependsOn: ['FIN-0077', 'FIN-0092'],
  why: 'Deletion must leave no orphan financial record and must not destroy audit or inventory traceability (R-036, I-15).',
  expected: 'Per D-014.',
  affects: ['SVC.oms-orders', 'API.oms', 'DB.oms-order', 'DB.cod'],
});
leaf('FIN-0189', 'FIN-0195', 'Deletion allowed only when no reference makes it unsafe', {
  classification: 'missing',
  why: 'Today any cancelled order is deleted, even with returns, inventory traceability or COD.',
  expected: 'Per D-014: refused unless cancelled, never on any settlement line (incl. removed) and neither its COD, no return of any kind, no live carrier shipment, no stock movement on its outbound; the refusal names the blocking condition. Whether fully reversed stock counts as "no stock movement": Q-31.',
  affects: ['SVC.oms-orders', 'DB.settlement'],
  facts: [
    req('Delete only when appropriate; never compromise auditability or integrity.', 'TARGET.md R-036'),
    def('Only the status is checked before deleting.', M + 'oms/oms-order-delete.policy.ts; ' + M + 'oms/oms-orders.service.ts:1851-1859'),
    cap('Cascades: lines, events, COD and adjustments, OMS returns, batch memberships, inbound allocations.', 'backend/prisma/schema.prisma:2024-2218'),
    q('Allow deletion when every dispatch movement was exactly reversed by a cancel-restore movement?', 'TARGET.md Q-31'),
  ],
  decisions: ['D-014', 'D-040', 'D-041', 'D-070'],
  historicalRefs: ['H-018'],
  verify: DB + ': one refused case per condition; one allowed case.',
});
leaf('FIN-0190', 'FIN-0195', 'Deletion writes a permanent audit record and removes the COD with the order', {
  classification: 'missing',
  dependsOn: ['FIN-0189', 'FIN-0006'],
  why: 'Cascade deletes the order history (events) and no audit record is written today.',
  expected: 'Per D-014 technical approach: in one transaction re-check the conditions, write a row in a dedicated append-only archive (order number, client, statuses, cancellation reason and actor, deletion reason and actor, time, JSON snapshot of order, lines, COD and history, events, cancellation record) plus an audit_logs entry, then delete the order and dependants (and the outbound when it has no ledger rows or shipments). Archive is evidence only, never used to restore.',
  affects: ['SVC.oms-orders', 'DB.cod', 'DB.oms-order', 'DB.deleted-order-archive', 'SVC.audit-logs'],
  facts: [
    req('COD deleted with the order; no orphaned financial record.', 'TARGET.md R-036, I-15'),
    cap('audit_logs hides entries after 730 days (retention), so it cannot be the only record.', M + 'audit-logs/audit-logs.service.ts:452-454'),
    def('delete() writes no audit record; cancel() does.', M + 'oms/oms-orders.service.ts:1851-1859, 1998-2010'),
  ],
  decisions: ['D-014', 'D-002', 'D-041'],
  historicalRefs: ['H-018'],
  verify: DB + ': after delete, no row references the order id and one audit record exists.',
});
leaf('FIN-0191', 'FIN-0195', 'Who may delete; client-portal delete endpoint', {
  classification: 'broken',
  dependsOn: ['FIN-0002'],
  why: 'Any internal role except viewer can delete today; the client delete endpoint is unreachable (always fails).',
  expected: 'Per D-014: only super_admin and wh_manager delete, with a reason; the client-portal delete endpoint is removed (clients cancel).',
  affects: ['API.oms', 'API.client-oms', 'PERM.finance'],
  facts: [
    def('DELETE oms/orders/:id has no role guard.', M + 'oms/oms.controller.ts:380-386'),
    def('Client delete allows draft / waiting_for_confirmation but the shared delete requires cancelled.', M + 'client-portal/oms/client-oms-orders.service.ts:370-379'),
  ],
  decisions: ['D-014', 'D-041'],
  verify: 'Guard unit tests + ' + DB + '.',
});

// ---------------------------------------------------------------- N. Carrier events (Q-28 investigation)
area('FIN-0198', 'Carrier events never decide the OMS transaction', {
  classification: 'partial',
  dependsOn: ['FIN-0077'],
  why: 'A carrier cancellation is not an internal cancellation (R-039); ambiguous events must reach staff, not change orders.',
  expected: 'Per D-016 (proposed): every carrier event recorded and classified pre-handover / post-handover / ambiguous; only pre-handover problems unlink the shipment automatically; nothing cancels the order, restores stock or changes COD.',
  affects: ['SVC.shipping-tracking', 'SVC.auto-return', 'INT.carriers', 'DB.carrier-events'],
  notes: 'Open after Milestone 16 only because of FIN-0219 and FIN-0220, assigned to the follow-up shipment-movement work (docs/issues/REMAINING-WORK-AGREED.md, section 3.3).',
  facts: [req('Carrier cancellation never by itself cancels the order, restores stock or changes COD.', 'TARGET.md R-039, I-18')],
  decisions: ['D-016'],
});
leaf('FIN-0199', 'FIN-0198', 'Classify carrier events: pre-handover, post-handover, ambiguous', {
  classification: 'partial',
  why: 'The same word "cancelled" or "rejected" means different things before and after the carrier has the parcel.',
  expected: 'Waiting on D-016: handover evidence = Sila received_by_courier or later, Babel status code after Created, or our dispatch; case 1 (pre-handover cancel/rejection) unlinks the shipment; case 2 (post-handover) follows the return lifecycle; case 3 (Babel not found we did not cause, Disposed, ShipmentLost, Sila lost_compensated, Sila pending_confirmation, unknown statuses, Joud cancel text) is flagged for staff with no automatic change.',
  affects: ['SVC.shipping-tracking', 'INT.carriers'],
  facts: [
    cap('Pre-OFD carrier problems unlink the shipment without cancelling the order.', M + 'shipping/shipping-tracking.service.ts:744-830'),
    def('Sila rejected / failed / undelivered all map to delivery failed.', M + 'shipping/providers/sila-sy/sila-sy.adapter.ts:174-178'),
    cap('Sila docs: cancel only before courier receipt; after receipt only a return request.', 'https://sila-sy.com/docs/api', 'observed'),
    cap('Babel docs: status codes Created..ShipmentLost; no cancel webhook; deleteShipment; "Shipment not found" after deletion.', 'babel-express.com/api/v1/documents/webservice/openapi.yaml, webhooks.yaml', 'observed'),
    def('Babel portal cancellation only visible as tracking "not found".', M + 'shipping/providers/babel-express/babel-express.adapter.ts:640-735'),
  ],
  decisions: ['D-016', 'D-050', 'D-051'],
  historicalRefs: ['H-019'],
  verify: 'Unit tests per carrier and event (gate backend) using stored payload samples.',
});
leaf('FIN-0200', 'FIN-0198', 'Carrier events on an internally cancelled order are recorded only', {
  classification: 'broken',
  why: 'A carrier "delivered" or "returned" event can move a cancelled order to delivered (and create COD) or start a return.',
  expected: 'On a cancelled order every carrier event is stored and staff are notified; order status, COD and stock never change.',
  affects: ['SVC.shipping-tracking', 'SVC.auto-return', 'SVC.cod'],
  facts: [
    def('Cancelled, delivered and returned share rank 4, so the regression guard lets such events through.', M + 'shipping/shipping-tracking.service.ts:93-109, 306-317'),
    def('Delivered handler does not check for cancelled.', M + 'shipping/shipping-auto-return.service.ts:873-930'),
  ],
  decisions: ['D-016', 'D-051'],
  historicalRefs: ['H-019'],
  verify: DB + ': delivered / returned / cancelled events on a cancelled order change nothing but the event log.',
});
leaf('FIN-0201', 'FIN-0198', 'Carrier cancel after handover never cancels the order', {
  classification: 'broken',
  dependsOn: ['FIN-0199'],
  why: 'Today a Sila cancel after out for delivery cancels the OMS order with no reason.',
  expected: 'Waiting on D-016: a carrier never cancels after handover (Sila forbids it; Babel has no cancel event); any cancel-like signal after handover is treated as ambiguous (staff task: expect return, re-ship, or cancel internally with a reason); the Sila incoming-cancel path stops cancelling the OMS order; no stock or COD change.',
  affects: ['SVC.shipping-tracking', 'SVC.notifications'],
  facts: [def('Sila cancel -> OMS cancelled.', M + 'shipping/shipping-tracking.service.ts:1023-1061')],
  decisions: ['D-016', 'D-051'],
  verify: DB + '.',
});
leaf('FIN-0202', 'FIN-0198', 'Carrier rejection before handover unlinks and lets staff re-ship', {
  classification: 'working',
  why: 'The order stays valid when the carrier rejects or cancels a shipment request before pickup.',
  expected: 'Shipment superseded and unlinked, order back to shipping details, staff notified (notification to add); no stock or COD change.',
  affects: ['SVC.shipping-tracking'],
  facts: [cap('handlePreDispatchCarrierFailure supersedes, unlinks and flags the batch row.', M + 'shipping/shipping-tracking.service.ts:744-830')],
  verify: 'Regression ' + DB + '.',
  decisions: ['D-051'],
});
leaf('FIN-0203', 'FIN-0198', 'Carrier documentation read for all five carriers', {
  classification: 'working',
  why: 'The event model must hold for every carrier, not only Babel and Sila.',
  expected: 'Docs read: Sila, Babel (openapi + webhooks), Fatih v2, Sena merchant API and status codes, Joud Postman. Remaining unknowns (Joud statuses, Babel deleteShipment window, Sila processing, Sena cancel timing) are handled as ambiguous (case 3) until known.',
  affects: ['INT.carriers'],
  facts: [
    cap('Fatih v2: cancel only pending; return request after pickup; status may go backwards.', 'fatihcargo.com/store/api-documentation', 'observed'),
    cap('Sena: no merchant cancel API; 47 status codes incl. pickup and problem outcomes.', 'syria.sena-express.com/dashboard/merchant/api-settings, /dashboard/shipments', 'observed'),
    cap('Joud Postman docs list only create_order, create_multi_orders, order, get_areas, get_sub_areas.', 'documenter.getpostman.com/view/34576774/2sBXc8q4GM', 'observed'),
  ],
  verify: 'Each carrier status list in the carrier unit tests.',
  decisions: ['D-050'],
});
leaf('FIN-0207', 'FIN-0198', 'Fatih and Sena status mappings keep pickup and problem outcomes', {
  classification: 'broken',
  why: 'Both mappers turn "waiting for pickup" into in transit (losing the handover fact) and mishandle lost / damaged.',
  expected: 'Fatih: pending = pre-handover, lost / damaged flagged; Sena: every documented code mapped (pre-pickup, pickup, return stages, reverse_return, shipment_lost, shipment_damaged, delivered_with_issues, cod_mismatch), free-text statuses ambiguous.',
  affects: ['INT.carriers', 'SVC.shipping-tracking'],
  facts: [
    def('Fatih pending -> in_transit; lost / damaged -> unknown.', M + 'shipping/providers/fatih-cargo/fatih-cargo.mapper.ts:160-185'),
    def('Sena pending / awaiting_pickup -> in_transit; lost / damaged -> delivery failed; real codes shipment_lost, refused_receipt, failed_delivery unknown.', M + 'shipping/providers/sena-express/sena-express.mapper.ts:150-190'),
  ],
  decisions: ['D-016', 'D-050'],
  verify: 'Unit test per documented status (gate backend).',
});
leaf('FIN-0208', 'FIN-0198', 'Carrier corrections of Delivered are applied through the normal lifecycle', {
  classification: 'broken',
  dependsOn: ['FIN-0044'],
  why: 'Owner rule P7: the carrier manages the shipment and may correct a Delivered status; today such updates are blocked.',
  expected: 'Carrier updates that move an order out of Delivered (to in transit, out for delivery, failed delivery or a return) are applied; the COD follows D-002 (invalidated, reactivated on a new delivery). Behaviour when that COD is Available or on a settlement line: Q-33. Not applied when carrier updates are disabled for the shipment (FIN-0209).',
  affects: ['SVC.shipping-tracking', 'SVC.auto-return', 'SVC.cod'],
  facts: [
    req('Carrier updates, including corrections of Delivered, are applied normally; no automatic rule blocks them.', 'TARGET.md R-044 (P7)'),
    def('Regression guard blocks lower-rank events once the order is delivered or returned.', M + 'shipping/shipping-tracking.service.ts:306-317'),
    cap('Fatih documents delivered -> in_transit; Sila final statuses may be corrected.', 'fatihcargo.com/store/api-documentation; sila-sy.com/docs/api', 'observed'),
    q('Carrier corrects Delivered while its COD is Available or on a Draft / Issued / Settled settlement line: what happens to the COD?', 'TARGET.md Q-33'),
  ],
  decisions: ['D-016', 'D-002', 'D-023', 'D-053'],
  verify: DB + ': delivered then carrier in_transit / return events change the order and COD per the lifecycle.',
});
leaf('FIN-0219', 'FIN-0198', 'Carrier status polling removed; webhooks only', {
  classification: 'partial',
  why: 'Polling can set wrong statuses (owner P10).',
  expected: 'No scheduled carrier status sync; carriers update orders only through webhooks.',
  affects: ['JOB.shipping-sync', 'SVC.shipping-tracking'],
  facts: [cap('Shipping sync scheduler polls carriers.', M + 'shipping/shipping-sync.scheduler.ts'), req('Webhooks only, no polling.', 'TARGET.md Q-34 (answered, owner P10)')],
  decisions: ['D-023'],
  notes: 'Not built in Milestone 16; assigned to the follow-up shipment-movement work (docs/issues/REMAINING-WORK-AGREED.md, section 3.3). One of the only two blockers of FIN-0198 and ROOT.',
  verify: UNIT + ': scheduler not registered / no status writes from polling.',
});
leaf('FIN-0220', 'FIN-0198', 'Disable webhooks for a whole carrier from the Carriers page', {
  classification: 'missing',
  why: 'Owner P10: per-carrier switch besides the per-order one.',
  expected: 'An admin switch per carrier; while off, incoming webhooks are stored and shown but not applied; audited.',
  affects: ['SVC.shipping-tracking', 'ADMIN.carriers'],
  facts: [req('Disable the webhook of a certain carrier from the carriers page.', 'TARGET.md Q-34 (answered, owner P10)')],
  decisions: ['D-023'],
  notes: 'Not built in Milestone 16; assigned to the follow-up shipment-movement work (docs/issues/REMAINING-WORK-AGREED.md, section 3.3). One of the only two blockers of FIN-0198 and ROOT.',
  verify: DB + ' + browser check.',
});

leaf('FIN-0209', 'FIN-0198', 'Per-shipment switch to stop carrier updates', {
  classification: 'missing',
  dependsOn: ['FIN-0002'],
  why: 'Exceptional cases: a carrier keeps sending unreliable statuses for one shipment (R-045).',
  expected: 'On Order Details an authorized admin disables carrier updates for that shipment (actor, time, reason recorded); incoming events are still stored but marked not applied and never change the shipment or OMS order; other shipments and the integration are unaffected; staff manage the status manually. Scope (polling too), roles and re-enable: Q-34.',
  affects: ['DB.carrier-sync-switch', 'SVC.shipping-tracking', 'JOB.shipping-sync', 'ADMIN.oms-order'],
  facts: [
    req('Admin can disable webhook processing for one shipment; history kept; actor and time recorded.', 'TARGET.md R-045 (P7)'),
    cap('Carrier updates also arrive by polling every 10 minutes.', M + 'shipping/shipping-sync.scheduler.ts:24'),
    q('Does the switch also stop polling; who may use it; can it be re-enabled and are missed events applied?', 'TARGET.md Q-34'),
  ],
  decisions: ['D-016', 'D-023', 'D-052'],
  verify: DB + ': disabled shipment ignores webhook and poll events; other shipments still update; audit row written.',
});
leaf('FIN-0205', 'FIN-0198', 'Sila status vocabulary matches the official list', {
  classification: 'broken',
  why: 'Six official statuses are missing; unknown values default to in transit, so lost_compensated would look like a parcel still travelling.',
  expected: 'Every official Sila status mapped (received_by_courier, ready_for_pickup, with_distributor, awaiting_merchant, at_warehouse, lost_compensated ...); lost_compensated flagged for staff; undocumented values (rejected, undelivered) treated as ambiguous rather than delivery failed.',
  affects: ['INT.carriers', 'SVC.shipping-tracking'],
  facts: [
    def('Mapping lacks official statuses; default branch returns in_transit.', M + 'shipping/providers/sila-sy/sila-sy.adapter.ts:160-200'),
    cap('Official status list (19 values).', 'https://sila-sy.com/docs/api', 'observed'),
  ],
  decisions: ['D-016', 'D-050'],
  verify: 'Unit test per official status (gate backend).',
});
leaf('FIN-0206', 'FIN-0198', 'Babel deleteShipment available for the optional carrier cancel', {
  classification: 'missing',
  why: 'Our adapter says Babel cannot cancel by API, but the official API has deleteShipment.',
  expected: 'The optional "also ask the carrier to cancel" step (D-012) uses deleteShipment for Babel and records the result on the shipment; a later "Shipment not found" for that AWB is then expected, not ambiguous.',
  affects: ['INT.carriers', 'SVC.shipping-tracking'],
  facts: [
    def('cancelShipment returns cancel_unsupported for Babel.', M + 'shipping/providers/babel-express/babel-express.adapter.ts:774-783'),
    cap('POST /deleteShipment: "Cancels a shipment created by the authenticated reseller".', 'babel-express.com/api/v1/documents/webservice/openapi.yaml', 'observed'),
  ],
  decisions: ['D-016', 'D-012', 'D-054'],
  verify: 'Adapter unit test with the documented request/response.',
});

// ---------------------------------------------------------------- L. End-to-end scenarios
area('FIN-0160', 'End-to-end scenarios across entry points', {
  classification: 'missing',
  dependsOn: ['FIN-0090', 'FIN-0091'],
  why: 'The root is only met when realistic sequences produce correct settlements (R-141).',
  expected: 'Each scenario runs in the finance database suite from order creation to settlement.',
  affects: ['TEST.backend-db'],
});
// FIN-0169 is listed before FIN-0168 only for reading order; IDs are stable.
const sc = [
  ['FIN-0161', 'Return after delivery', 'Delivered + Available COD, then returned: COD cancelled, fees charged once, no COD fee.', ['FIN-0046', 'FIN-0081']],
  ['FIN-0162', 'Reverted return', 'Return rolled back to out for delivery then delivered: one active COD, history kept, no double fee.', ['FIN-0048']],
  ['FIN-0163', 'Reverted delivery', 'Delivered then reverted: COD invalidated and out of totals; re-delivered: one active COD.', ['FIN-0044']],
  ['FIN-0164', 'Late or repeated webhook', 'Same delivered/cost event twice or out of order: one COD, cost not regressed.', ['FIN-0041', 'FIN-0036']],
  ['FIN-0165', 'Cancel and revert across the transaction', 'Client cancel before approval (no reason); staff cancel after dispatch with a live shipment (confirmation, reason): stock restored, nothing in any settlement; carrier delivered event afterwards changes nothing; revert restores status, stock and reservations with no duplicate movements; delete when allowed leaves no orphan and one archive record.', ['FIN-0184', 'FIN-0185', 'FIN-0186', 'FIN-0187', 'FIN-0188', 'FIN-0190', 'FIN-0200']],
  ['FIN-0166', 'Order eligible after its period\'s subscription was settled', 'Late order enters the next settlement; subscription not charged again.', ['FIN-0082', 'FIN-0094']],
  ['FIN-0167', 'Positive example from the target', '10 x $10 COD; charges $60; net $40 (client) / -$40 (admin); margin $10.', ['FIN-0097', 'FIN-0038']],
  ['FIN-0169', 'COD settled through its settlement', 'Pending -> Available -> included -> settlement Settled: COD shows settled with the settlement link; every attempt to move it back is refused; totals unchanged.', ['FIN-0105']],
  ['FIN-0168', 'Negative example: everything returned', 'No COD, fees and subscription charged: client owes Emdad.', ['FIN-0097', 'FIN-0081']],
];
for (const [id, title, expected, deps] of sc) {
  leaf(id, 'FIN-0160', `Scenario: ${title}`, {
    classification: 'missing',
    dependsOn: deps,
    why: 'Required scenario (R-141 / TARGET.md section 5).',
    expected,
    affects: ['SVC.settlements', 'TEST.backend-db'],
    facts: [req(`Scenario: ${title}.`, 'TARGET.md R-141 / section 5')],
    verify: DB + ' end-to-end test.',
  });
}

const out = process.argv[2];
writeFileSync(out, JSON.stringify({ schemaVersion: 1, title: 'Finance, Billing and COD: problem tree', nodes }, null, 2) + '\n');
console.log(`${nodes.length} nodes -> ${out}`);
