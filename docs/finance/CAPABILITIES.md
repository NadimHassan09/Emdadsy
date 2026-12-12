# Capability register

Phase 2 of the [methodology](METHODOLOGY.md). What the latest `develop` actually does, measured
against the [target](TARGET.md). One row per capability; one capability per entry point when entry
points behave differently.

> Status: **first pass complete, under review** (2026-12-01; CAP-43..CAP-54 added after the owner's P3..P6 rules).
> Baseline: `develop` at commit `76081237d6e97a2d2245c38548c5abb16f6c01e7`.
> Paths below are relative to `backend/src/modules/` unless they start with `frontend/`,
> `client-frontend/` or `backend/`. Historical counts are in
> [HISTORICAL-ANOMALIES.md](HISTORICAL-ANOMALIES.md).

Classification: `working` · `partial` · `broken` · `configuration` · `missing` · `unknown`
(definitions in the methodology). Evidence: `code` · `test` · `observed` · `uncertain`.

## Summary

`develop` has **three overlapping money systems** and no settlement:

1. **Cycle invoices** (`billing/billing-invoice-calculation.service.ts`): per billing cycle,
   subscription + flat inbound fee x completed inbound + flat outbound fee x outbound in status
   `shipped`. Old model; drafts/unpaid/paid invoices.
2. **On-demand invoices** (`billing/on-demand/billing-on-demand.service.ts`): per client and period,
   per-order fulfillment fees from `BillingChargeRule` (base + extra lines + extra kg), Emdad
   shipping fee, carrier cost and margin (admin), storage; one active invoice per order
   (application check); "settle from balance" debits the client ledger.
3. **Financial ledger** (`financial/*`): client account balances (pending / available), COD credit on
   carrier collection or remittance, transactions, client payout requests, policies
   (`cutover_active`, `cod_eligibility`, `shipping_fee_timing`).

COD records (`cod/cod-records.service.ts`) are a fourth, partly connected status system. None of
these implements the target's settlement (COD minus Emdad charges, Draft -> Issued -> Settled,
client view, request). The target needs one model (decision D-001).

## Entry points inventory

Every way financially relevant data can be created or changed.

| ID | Entry point | Portal / channel | Creates or changes | Code | Evidence |
| --- | --- | --- | --- | --- | --- |
| EP-01 | OMS order create page | Admin | OMS order, shipping fee (preview or lock) | `oms/oms-orders.service.ts:565`, fee `:911` | code |
| EP-02 | OMS order create page | Client | OMS order via EP-01 service | `client-portal/oms/client-oms-orders.service.ts:258` (-> `:27` `omsOrders.create`) | code |
| EP-03 | Excel import (EMDAD template) | Client | OMS orders via EP-01 service | `client-portal/order-import/oms-client-import.service.ts:329` | code |
| EP-04 | CSV import | Admin | OMS orders via EP-01 service | `oms/oms-orders-csv.service.ts:310` | code |
| EP-05 | External API `POST v1/oms` | API key | OMS order via `createFromApi` -> EP-01 | `client-portal/external-api/external-oms.service.ts:158`, `client-portal/oms/client-oms-orders.service.ts:289` | code |
| EP-06 | Outbound create | Admin | Outbound order (no OMS twin: `mirrorFromOutbound` is not reachable, no caller passes `opts.oms`) | `outbound/outbound.controller.ts:56`, `outbound/outbound.service.ts:485` | code |
| EP-07 | Outbound create | Client | Outbound order | `client-portal/outbound/client-outbound-orders.service.ts:128` | code |
| EP-08 | Outbound import | Client | Outbound orders | `client-portal/order-import/outbound-client-import.service.ts:203` | code |
| EP-09 | Outbound CSV import | Admin | Outbound orders | `outbound/outbound-orders-csv.service.ts:282` | code |
| EP-10 | External API `POST v1/outbound` | API key | Outbound order | `client-portal/external-api/external-outbound.service.ts:51` | code |
| EP-11 | Quick directed outbound | Admin | Outbound order + stock movement | `outbound/outbound.service.ts:2989` | code |
| EP-12 | Inbound create / complete (admin, client, import, API) | Both / API | Inbound order; completion date | `inbound/inbound.service.ts:130`, `:729`, `:772` | code |
| EP-13 | OMS approve | Admin | Locks shipping fee (`lock: true`) | `oms/oms-orders.service.ts:1019`, `:1083` | code |
| EP-14 | OMS destination / shipping edit | Admin | Recomputes shipping fee | `oms/oms-orders.service.ts:1758` | code |
| EP-15 | Mark delivered (single, bulk) | Admin | Status delivered, COD generated | `oms/oms-orders.service.ts:2389`, `oms/oms-bulk.service.ts:320` | code |
| EP-16 | Carrier webhook / polling "delivered" | Carrier | Status delivered, COD generated (best effort) | `shipping/shipping-tracking.service.ts:413` -> `shipping/shipping-auto-return.service.ts:873-1010` | code |
| EP-17 | Delivery revert | Admin | Status back to shipped; COD **deleted** | `oms/oms-orders.service.ts:2455-2470`, `cod/cod-records.service.ts:482-555` | code |
| EP-18 | Mark returned / return pipeline (manual, express, import, scan, carrier auto-return) | Admin / carrier | Return; COD adjustment; COD `returned` | `oms/oms-orders.service.ts:2497`, `oms-returns/oms-returns.service.ts:1797-1898`, `shipping/shipping-auto-return.service.ts:639` | code |
| EP-19 | Return rollback | Admin / warehouse | Order back to out for delivery / ready to ship; COD adjustment **deleted** | `oms-returns/oms-returns.service.ts:2544`, `:3099-3124` | code |
| EP-20 | Cancel (single) and cancel revert | Admin / client | Cancelled (admin also from shipped / out for delivery; client only before approval); no reason accepted; Sila cargo cancel requested first | `oms/oms.controller.ts:437-442`, `oms/oms-orders.service.ts:1861-2000`, revert `:2034`, `oms/oms-cancel-revert.ts`; client `client-portal/oms/client-oms-orders.service.ts:480-487` | code |
| EP-34 | Bulk cancel | Admin | Cancels many orders, no reason | `oms/oms-bulk.service.ts:287` | code |
| EP-35 | Reject (pre-approval) | Admin | Sets status cancelled; reason optional (`rejectionReason`) | `oms/oms-orders.service.ts:1140-1160` | code |
| EP-36 | Carrier-initiated cancel (Sila cargo cancelled) | Carrier | Sets status cancelled, no reason | `shipping/shipping-tracking.service.ts:1030-1061` | code |
| EP-38 | Permanent delete of a cancelled order | Admin | Hard delete with cascades; no guard beyond internal non-viewer, no reason, no audit | `oms/oms.controller.ts:380-386`, `oms/oms-orders.service.ts:1851-1859`, `oms/oms-order-delete.policy.ts` | code |
| EP-39 | "Delete unconfirmed" order | Client | Allowed statuses draft / waiting_for_confirmation, but the shared delete requires cancelled, so it always fails | `client-portal/oms/client-oms-orders.service.ts:370-379`, `client-portal/oms/client-oms-order-lock.ts:8` | code |
| EP-40 | Confirm order (single, bulk) | Client | Waiting for confirmation -> waiting for admin approval; no "Are you sure?" | `client-portal/oms/client-oms-orders.controller.ts:173-176`; `client-frontend/src/pages/EcommerceOrderDetailPage.tsx:195-197`, `client-frontend/src/pages/EcommerceOrdersPage.tsx:775-791` | code |
| EP-37 | Outbound cancel synced to its OMS order | Admin / client | Outbound cancelled before dispatch; OMS synced | `outbound/outbound.service.ts:2372-2402` | code |
| EP-21 | COD status change (single, bulk, scan) | Admin | Any COD status to any other | `cod/cod.controller.ts:34`, `:102`; `cod/cod-records.service.ts:709`, `:760` | code |
| EP-22 | COD manual adjustment | Admin | Signed adjustment, optional reason | `cod/cod.controller.ts:111`, `cod/cod-records.service.ts:832` | code |
| EP-23 | Carrier collection / remittance confirmation | Admin (finance) | COD carrier dates, ledger credit | `financial/financial.controller.ts:133`, `:142`; `financial/financial-cod.service.ts:67-150` | code |
| EP-24 | Adjust shipping fee / carrier cost on an order | Admin | `shippingFee`; `rawResultMeta.carrierCostUsd` | `oms/oms-orders.service.ts:2849`, `:2985` | code |
| EP-25 | Carrier cost from webhook / polling | Carrier | `CarrierShipment.shippingCost`, `CarrierCostChange` | `shipping/carrier-cost.update.ts`, `shipping/shipping-tracking.service.ts` | code |
| EP-26 | Company create | Admin | Company (**no plan**) | `companies/companies.service.ts:99`, `companies/dto/create-company.dto.ts` | code |
| EP-27 | Billing plan create / edit / renew; templates | Admin | `BillingPlan`, `BillingCycle` | `billing/billing-plans.service.ts:114`, `:187`, `:286`; `frontend/src/pages/billing/BillingPlanTemplatesPage.tsx` | code |
| EP-28 | Charge rules | Admin | `BillingChargeRule` per client and kind | `billing/billing.controller.ts:213` | code |
| EP-29 | On-demand invoice preview / create / edit row / settle / cancel | Admin | Invoice, `InvoiceOrderItem`, ledger debit | `billing/on-demand/billing-on-demand.service.ts:214`, `:511`, `:616`, `:685`, `:918` | code |
| EP-30 | Billing cron jobs | System | Cycle expiry/renewal (every 15 min), reminders, overdue, usage | `billing/billing-cycle-processor.service.ts:30`, `billing/billing-expiry-reminder.service.ts:26`, `billing/billing-invoice-overdue-processor.service.ts:24`, `billing/billing-usage-processor.service.ts:19` | code |
| EP-31 | Client payout request | Client | `ClientPayoutRequest` | `financial/client-financial.controller.ts:106`, `financial/financial-payouts.service.ts:46` | code |
| EP-32 | Shipping Fee Rates settings and groups | Admin | Global weight settings, pricing groups | `shipping/shipping-fee.service.ts:76`, `:100`, `:131`; `frontend/src/pages/shipping/ShippingFeeRatePage.tsx` | code |
| EP-33 | Product create / edit | Both | Product weight / dimensions (weight optional) | `products/dto/create-product.dto.ts:95-106` | code |

Sales channels (`oms/sales-channels`) have no order-creation path to `omsOrder.create`; the only
raw inserts are `oms/oms-orders.service.ts:815` (EP-01..05) and `:2627` (`mirrorFromOutbound`,
unreachable). Evidence: code (search for `omsOrder.create(`).

## Capabilities

| ID | Capability | Target | Classification | Entry points | Evidence | Notes |
| --- | --- | --- | --- | --- | --- | --- |
| CAP-01 | Internal and client tokens are separated | R-001 | working | all | code | Internal JWT strategy rejects client tokens and company users |
| CAP-02 | Finance actions limited to authorized roles | R-001, Q-01 | partial | EP-21, EP-22 | code | `cod` controller has no role guard; billing GETs unguarded for internal roles |
| CAP-03 | Carrier cost / margin hidden from clients | R-041, I-03 | partial | client APIs | code, test | Deny-list scrub, unit tested; not an allow-list |
| CAP-04 | Shipping fee computed for every new OMS order | R-043 | partial | EP-01..05, EP-13, EP-14 | code | One shared service; silent skip without marker |
| CAP-05 | Shipping Fee Rates page truthful | R-040 | broken | EP-32 | code | Invented defaults; custom group policy never saved |
| CAP-06 | Fee approval with incomplete settings | R-043 | broken | EP-13 | code | Throws and blocks approval |
| CAP-07 | Order currency vs fee currency | Q-11 | broken | EP-01..05 | code | Mismatch refuses fee |
| CAP-08 | Carrier cost stored separately, idempotent updates | R-041 | partial | EP-24, EP-25 | code, test | Two storage places; most shipments have none |
| CAP-09 | Margin computed (admin) | R-042 | partial | EP-29 | code | Only inside on-demand invoice breakdown |
| CAP-10 | COD generated on delivered | R-010 | partial | EP-15, EP-16 | code | Webhook path swallows failures; zero amount not flagged |
| CAP-11 | COD Pending <-> Available with confirmation | R-011 | broken | EP-21 | code | Any transition allowed; no dialog; no balance move |
| CAP-44 | Staff cancellation carries a mandatory reason, stored and shown | R-032 | missing | EP-20, EP-34, EP-35, EP-36 | code | No cancel reason field; only reject has an optional reason |
| CAP-45 | Cancelled orders excluded from every financial calculation | R-033, I-13 | partial | | code | Settlement checks do not exist yet; client COD report lists cancelled COD orders |
| CAP-46 | Internal cancel independent of carrier state, with confirmation dialog | R-032, D-012 | broken | EP-20, EP-34 | code | Sila cancel must be confirmed by the carrier first (blocks); no confirmation dialog requirement in backend; cancel record not kept |
| CAP-47 | Client cancel boundary (before approval, no reason) | R-035 | working | EP-20 (client) | code | Status list + transition table + client token; but client can undo staff cancels |
| CAP-48 | Client confirmation asks "Are you sure?" | R-035 | missing | EP-40 | code | Single and bulk confirm mutate immediately |
| CAP-49 | Safe permanent deletion with audit | R-036, I-15 | broken | EP-38, EP-39 | code | Deletes history (events) without an audit record; no reference checks |
| CAP-50 | Cancellation revert | R-037 | partial | EP-20 | code | Restores status and stock; no reason; client may undo staff cancels |
| CAP-51 | Carrier cancellation distinguished from internal cancellation | R-039, D-016 | partial | EP-16, EP-25, EP-36 | code, observed | Pre-handover handled as unlink; Sila cancel after handover cancels the OMS order |
| CAP-52 | Carrier events never change a cancelled order | I-18 | broken | EP-16 | code | Delivered / returned events can move a cancelled order |
| CAP-53 | Stock restored by ledger movements on cancel; no duplicates on revert | R-038, I-17 | missing | EP-20 | code | Exact pick rows exist; no restore movement; deterministic dispatch key would skip the ledger on re-dispatch |
| CAP-54 | Permanent archive of deleted orders | R-036, I-15 | missing | EP-38 | code | audit_logs hides entries after 730 days |
| CAP-55 | Carrier corrections of Delivered applied normally | R-044 | broken | EP-16, EP-25 | code | Regression guard blocks lower-rank events once delivered or returned |
| CAP-56 | Per-shipment switch to stop carrier updates | R-045 | missing | | code | No such field or control; polling every 10 minutes also applies events |
| CAP-43 | No manual Paid Out; settled only through a Settled settlement; settled COD locked | R-017, R-018, I-11 | broken | EP-21 | code | Paid out settable by select, bulk and API (not by scan); can be set back to Pending/Available |
| CAP-12 | Delivery revert invalidates COD keeping history | R-012, I-07 | broken | EP-17 | code | Record deleted; available balance not reversed |
| CAP-13 | Return cancels COD, excluded from totals | R-013 | partial | EP-18 | code | Works when it runs; errors swallowed |
| CAP-14 | Return revert restores COD per current state | R-013 | broken | EP-19 | code | Adjustment deleted; status forced to pending |
| CAP-15 | Original and current COD amount, correction with reason | R-014 | partial | EP-22 | code | Reason optional; no rule for settled |
| CAP-16 | Partial return reduces COD to delivered portion | R-015 | partial | EP-18 | code | Supported by return lines; needs Q-05 |
| CAP-17 | One source of truth for COD state | I-05 | partial | EP-21, EP-23 | code | `CodRecord.status`, `OmsOrder.codStatus`, ledger dates |
| CAP-18 | Client COD page shows real COD only | R-122 | broken | client | code | Includes COD orders without a record |
| CAP-19 | Plan required at company creation | R-020 | missing | EP-26 | code | |
| CAP-20 | Plan structure (subscription, per-type weight+units fees, COD %) | R-022 | partial | EP-27, EP-28 | code | Split over `BillingPlan` and `BillingChargeRule`; units and COD % missing |
| CAP-21 | Price preserved per order | R-023, I-08 | missing | EP-29 | code | Fees computed from today's rules at invoice time (shipping fee is locked per order) |
| CAP-22 | Fulfillment fee formula | section 5 | partial | EP-29 | code, test | Lines not units; linear kg, no steps |
| CAP-23 | COD percentage fee | R-050 | missing | | code | `prep_fee_percent` policy is a different concept |
| CAP-24 | "Left the warehouse" chargeable moment | R-030 | partial | EP-29 | code | Status list + `updatedAt` fallback; cancel after dispatch allowed |
| CAP-25 | Inbound / outbound eligibility | R-031 | partial | EP-29, EP-30 | code | Cycle invoices count OMS-linked outbound and only `shipped` |
| CAP-26 | Delivered OMS eligible only with COD Available | R-063 | missing | | code | |
| CAP-27 | Returned OMS: fees only after return received | R-063 | missing | | code | On-demand charges `returned` but not COD-aware |
| CAP-28 | Unpaid subscriptions accumulate, never twice | R-063 | partial | EP-30 | code | Per-cycle invoices; no settlement link |
| CAP-29 | Settlement with lines, net, lifecycle | W-06, W-07 | missing | | code | Nearest: on-demand invoice |
| CAP-30 | No double charge | I-01 | partial | EP-29 | code | App-level `active` flag; no DB constraint; three systems can charge the same order |
| CAP-31 | Sign convention per portal | R-080 | missing | | code | |
| CAP-32 | Client settlement request | W-09 | missing | EP-31 | code | Payout request is a different concept |
| CAP-33 | Admin notifications infrastructure | R-090 | working | | code | `notifications/notifications.service.ts` (admin and client notifications) |
| CAP-34 | Finance dashboard per target | R-110 | missing | | code | Existing finance overview is ledger-based |
| CAP-35 | Settlement statement views (both portals) | R-130, R-131 | missing | | code | |
| CAP-36 | Resource volume consumption | R-100 | partial | | code | qty x `volume_cbm`; missing dims count as 0 |
| CAP-37 | Weight-based operational volume | R-101 | missing | | code | Not defined (Q-20) |
| CAP-38 | Product weight required on new products | K | missing | EP-33 | code | Optional in DTO |
| CAP-39 | Payment method required on new orders | R-016 | unknown | EP-01..05 | uncertain | DTO field optional; defaults not traced yet |
| CAP-40 | Finance integration tests in CI | methodology | missing | | code | No finance suite in `backend/package.json` / `ci.yml` |
| CAP-41 | Financial audit trail | I-07 | partial | | code | `OmsOrderEvent` for COD; billing audit service; deletes break it |
| CAP-42 | Admin outbound has no OMS twin | K bug 4 | working | EP-06 | code | Fixed on `develop` (unreachable mirror) |

## Evidence log

### CAP-02 Finance authorization
- **Claim:** COD mutations are open to every internal role except `viewer`.
- **Evidence:** `cod/cod.controller.ts:18-118` has no `@UseGuards`; global guards are only
  `JwtAuthGuard` and `ReadOnlyRoleGuard` (`backend/src/app.module.ts:106-108`). `wh_operator` and
  `inventory_controller` can therefore change COD status and add adjustments. Billing mutations use
  `InternalAdminGuard` (super_admin, wh_manager); billing GET routes (`billing/billing.controller.ts`
  plans, cycles, invoices, breakdown, dashboard) have no guard. `FinanceAccessGuard`
  (`backend/src/common/auth/finance-access.guard.ts`) lets `finance` read but not write.
- **Environment:** code only.
- **Uncertainty left:** which roles the owner wants (Q-01).

### CAP-03 Client never sees carrier cost
- **Claim:** client responses remove carrier fields by name.
- **Evidence:** `client-portal/shared/client-payload-scrub.ts:7` (regex deny-list) with
  `client-payload-scrub.unit.spec.ts`; `client-portal/oms/client-oms-orders.service.ts:56-58`;
  on-demand breakdown hides carrier cost for `audience: 'client'`
  (`billing/on-demand/billing-on-demand.service.ts:837-890`).
- **Uncertainty left:** a new field name not matching the pattern would leak; settlement responses
  do not exist yet.

### CAP-04 Shipping fee on every new OMS order
- **Claim:** EP-01..05 all reach `OmsOrdersService.create`, which calls
  `syncClientRate(tx, id, { lock: provisionOutbound })` (`oms/oms-orders.service.ts:911`).
- **Evidence:** without lock the service returns `{applied:false}` for `no_configuration`,
  `weight_settings_incomplete`, `no_rate`, `missing_weight`, `currency_mismatch`
  (`shipping/shipping-fee.service.ts:259-311`) and stores nothing: no marker, no notification.
  Approval locks and throws on the same reasons (`:270`, `:283`, `:296`, `:306`) (CAP-06, CAP-07).
- **Historical:** 8,805 of 9,856 orders have no fee (H-005).

### CAP-05 Shipping Fee Rates page
- **Claim:** the page shows values that are not saved, and drops the custom group policy.
- **Evidence:** `frontend/src/pages/shipping/ShippingFeeRatePage.tsx:118-119` and `:129-130` default
  to 10 kg / 5 kg when the backend has null; `:232-235` custom policy state is only displayed
  (`:1764-1895`) and never sent; the DTO `UpsertShippingFeeGroupDto`
  (`shipping/dto/shipping-fee.dto.ts:70-96`) has no policy fields.
- **Historical:** settings incomplete, 2 active groups (H-006).

### CAP-08 Carrier cost
- **Claim:** carrier cost has two homes and is mostly empty.
- **Evidence:** `CarrierShipment.shippingCost` + `CarrierCostChange` history
  (`backend/prisma/schema.prisma:2860-2880`, `shipping/carrier-cost.update.ts`, tested by
  `shipping/carrier-cost.update.unit.spec.ts`); manual override in
  `rawResultMeta.carrierCostUsd` (`oms/oms-orders.service.ts:2985`), preferred when present
  (`billing/on-demand/billing-on-demand.service.ts:473-490`).
- **Historical:** 1,751 of 1,790 active shipments have no cost (H-007).

### CAP-10 COD generation on delivered
- **Evidence:** admin path catches and sets `codGenerationStatus: failed`
  (`oms/oms-orders.service.ts:2440-2449`); the webhook path logs only
  (`shipping/shipping-auto-return.service.ts:996-1000`); zero amount and missing FX throw before the
  `try` (`cod/cod-records.service.ts:390-403`), so generation status stays `pending` on that path.
  Idempotent on `omsOrderId` (unique) (`:380-388`, `:452-464`).

### CAP-11 COD status change
- **Evidence:** `cod/cod-records.service.ts:760-830` accepts any target status (`pending`,
  `available`, `paid_out`, `returned`), does not check the order state, and does not move
  `pendingBalance` to `availableBalance`. Admin UI changes status from a `<select>` with no
  confirmation (`frontend/src/pages/OmsCodDetailPage.tsx:154-163`) and in bulk
  (`frontend/src/pages/OmsCodReturnsPages.tsx:195-221`).

### CAP-43 Manual Paid Out and the settled lock
- **Claim:** `paid_out` is an ordinary editable status, and it can be undone.
- **Evidence:** `UpdateCodStatusDto` accepts any `CodRecordStatus` (`cod/dto/cod.dto.ts:79-82`);
  the detail page select offers Pending, Available, Paid out, Returned
  (`frontend/src/pages/OmsCodDetailPage.tsx:12-17`); the list's bulk "Set selected" uses the same
  options (`frontend/src/pages/OmsCodReturnsPages.tsx:596-601`, `:210-221`); `setStatus` writes any
  target, including from `paid_out` back to `pending`/`available` (clearing `paidOutAt`)
  (`cod/cod-records.service.ts:760-830`). Only scan refuses Paid out (`:723-728`). A legacy
  OMS message still tells users to set `paid_out` on the COD record
  (`oms/oms-orders.service.ts:2570`). Existing protections that fit the new rule: delivery revert
  and manual adjustment refuse a `paid_out` COD (`:504-508`, `:840-842`).
- **Uncertainty left:** representation of "settled" (D-010); behaviour while in a Draft/Issued
  settlement (D-011).

### CAP-44 Cancellation reason
- **Claim:** no staff cancel path asks for or stores a reason.
- **Evidence:** `POST oms/orders/:id/cancel` takes no body (`oms/oms.controller.ts:437-442`);
  `cancel()` writes `cancelledAt`, `cancelledBy`, `cancelledFromStatus`,
  `cancelledFromOutboundStatus` and an `oms.cancelled` event with the previous statuses only
  (`oms/oms-orders.service.ts:1970-1996`); `OmsOrder` has no cancel-reason column
  (`backend/prisma/schema.prisma:1891-2000`); reject stores an optional `rejectionReason`
  (`oms/oms-orders.service.ts:1157`); bulk cancel and carrier-initiated cancel store nothing.
  Admin may cancel from shipped / out for delivery (`oms/oms-order-transitions.ts:96-97`); for Sila
  the carrier must confirm first (`oms/oms-orders.service.ts:1887-1916`); delivered cannot be
  cancelled (`:1867-1869`). `cancel-shipment` cancels only the carrier shipment, with an optional
  reason (`oms/oms-orders.service.ts:2165`).
- **Historical:** 1,829 cancelled orders; 11 have a (reject) reason (H-016).

### CAP-45 Calculations that must exclude cancelled orders
- **Claim:** today cancelled orders are mostly excluded by accident of status lists; the new
  settlement code has to make it a single explicit rule.
- **Evidence (every place that decides or shows an amount):**
  - COD generation requires delivered (`cod/cod-records.service.ts:368-370`); delivered cannot be
    cancelled, so new COD on cancelled orders cannot arise; 1 historical exception (H-009).
  - Client COD report adds COD orders without a record of **any** status, so cancelled COD orders
    are listed (`client-portal/oms/client-oms-orders.service.ts:628-650`).
  - Shipping fee stays stored and locked on the cancelled order (`shipping/shipping-fee.service.ts:345-355`);
    nothing clears it, so a settlement must not read it for cancelled orders.
  - Retiring systems (D-001): on-demand lists cancelled orders as "information only"
    (`billing/on-demand/billing-on-demand.service.ts:80-81`, `:581-595`); cycle invoices count
    outbound `shipped` only (a cancelled OMS's outbound becomes `cancelled`,
    `oms/oms-orders.service.ts:1965-1969`); ledger shipping-fee posting is unused
    (`financial/financial-transactions.service.ts:354`).
  - Future: settlement eligibility (FIN-0184, used by FIN-0094), finance dashboard (FIN-0121), client
    and admin settlement views, COD page totals.
  - Carrier cost stays on the carrier shipment whatever the order status
    (`backend/prisma/schema.prisma:2788-2826`); the only margin reader skips shipments not
    `created`/`pending` (`billing/on-demand/billing-on-demand.service.ts:433`). See D-012.

### CAP-46 Cancel vs a genuine carrier shipment
- **Evidence:** `cancel()` asks Sila to cancel the cargo and waits for confirmation
  (`oms/oms-orders.service.ts:1887-1916`); for every other carrier it cancels the order without
  touching the live shipment. The separate carrier-shipment cancel is allowed only up to shipment
  preparation (`shipping/shipping-lifecycle.util.ts:109-114`), so a dispatched shipment stays live
  on a cancelled order. Stock: dispatch decrements on-hand (`outbound/outbound.service.ts:2375`);
  cancel only releases reservations and marks the outbound cancelled
  (`oms/oms-orders.service.ts:1954-1970`), so stock of an order cancelled after dispatch is not
  restored (Q-27).
- **Historical:** 30 cancelled orders with a live carrier shipment; 396 cancelled after the outbound
  was dispatched (H-017).

### CAP-47 Client cancellation boundary
- **Exact rule today:** a client token (`typ: client`, roles `client_admin` / `client_staff`,
  `resolveOmsActorRole`, `oms/oms-order-transitions.ts:182-185`) may cancel only from
  `waiting_for_confirmation`, `confirmed_waiting_for_admin_approval` and legacy `pending_approval`.
  It is enforced twice: by the status list in `cancel()` (`oms/oms-orders.service.ts:1871-1885`)
  and by the client entries of the transition table (`oms/oms-order-transitions.ts:62-74`). Admin
  approval moves the order to `processing` (`:78-82`), after which a client cancel is refused.
  Client routes: single `POST client/oms/orders/:id/cancel`
  (`client-portal/oms/client-oms-orders.controller.ts:178-181`) and bulk
  (`client-portal/oms/client-oms-orders.service.ts:448`). No reason is taken (matches R-035). The UI
  shows Cancel only in those statuses (`client-frontend/src/pages/EcommerceOrderDetailPage.tsx:123-130`).
- **Gap:** client undo-cancel checks only that the restored status is pre-approval
  (`oms/oms-cancel-revert.ts:146-148`), not who cancelled, so a client can undo a staff cancel or an
  admin rejection made before approval.

### CAP-49 Permanent deletion
- **Evidence:** cascades delete order lines, events (the order history), the COD record and its
  adjustments, OMS returns, batch memberships and inbound source allocations
  (`backend/prisma/schema.prisma:2024, 2044, 2069, 2121, 2158, 2218`). The outbound order,
  inventory ledger, carrier shipments, warehouse returns and id-only references (old invoice items,
  transactions, notifications, webhook states, `audit_logs`) remain. `delete()` writes no audit
  record, while `cancel()` does (`oms/oms-orders.service.ts:1998-2010`). The history copy has no
  audit record of any OMS order deletion (H-018).

### CAP-50 Cancellation revert
- **Evidence:** `revertCancel` (`oms/oms-orders.service.ts:2034-2160`) restores the pre-cancel OMS
  status, restores the outbound status (falling back to `audit_logs` when the snapshot is missing),
  re-reserves stock and records `oms.cancel_reverted`; no reason; a superseded carrier shipment is
  not revived. 97 reverts in history.

### CAP-51 Carrier cancellation (Q-28 investigation)
- **Sources (2026-12-01):** official docs supplied by the owner and read in full: Sila
  `https://sila-sy.com/docs/api`; Babel Express `.../api/v1/documents/webservice/` with its
  `openapi.yaml` and `webhooks.yaml`; Deliveroo Joud Postman documentation; Sena Express merchant API
  settings page and its shipments status filter, and the Fatih Cargo v2 integration guide (both read in
  the owner's logged-in Chrome, read-only: no API key created, nothing changed). Plus our integration
  code and stored events.
- **Sila (official):**
  - Order `status`: draft, new, awaiting_merchant, pending ("created, not yet received by the
    courier"), ready_for_pickup, received_by_courier, processing, picked_up ("received from the
    merchant"), at_warehouse, in_transit_intercity, with_distributor, shipped ("with the courier"),
    out_for_delivery, postponed, failed ("delivery failed"), delivered, returned, cancelled,
    lost_compensated (final: lost, compensated to the merchant wallet). Unknown values are to be
    treated as intermediate; a final status may be corrected later.
  - Webhooks: cargo.created, cargo.courier_barcode_assigned, cargo.status_changed (every change,
    with old_status / new_status), cargo.delivered, cargo.returned, cargo.cancelled; delivered /
    returned / cancelled send both the specific event and status_changed (process once); unique
    `X-Sila-Delivery` for de-duplication; retries for up to about 15 hours.
  - **Cancel** (`PUT /cargos/{barcode}/cancel`): only before the courier receives the parcel
    (`pending`); after receipt "no cancel" (409 `cancel_window_closed`, or `courier_refused_cancel`:
    "perhaps it received the parcel"). `courier_cancel`: confirmed, pending_confirmation (cancelled in
    Sila, Sila follows up with the courier), already, not_needed (courier never received it).
    Cancelled cargo is archived.
  - **Return** (`POST /cargos/{barcode}/return-request`): only after the courier received the parcel
    and before delivery; the status does not change until `returned` arrives; a return fee applies.
  - Therefore a Sila `cancelled` always means "cancelled before courier receipt" (or pending
    confirmation of that); after receipt the documented path is a return. `rejected`, `undelivered`,
    `rejected_at`, `deleted_at`, `dispatched_at`, `forwarded_to_courier_at`, `return_stage` are not
    documented.
  - Possession: not before `received_by_courier`; `picked_up`, `at_warehouse`,
    `in_transit_intercity`, `with_distributor`, `shipped`, `out_for_delivery` are with the carrier;
    `processing` is not defined in terms of possession (ambiguous).
- **Babel Express (official):**
  - Tracking `shipmentStatus.code`: Created, ArrivedToHub, EnRoute, DeliveryContact, DeliveryFailed,
    CreatedFollowupShipment, OutForDelivery, Delivered, ReturnedToSender, Disposed, ShipmentLost;
    plus `step` and Arabic `text`. Webhook `type` has the same events (plus ChangedReceiver, without
    Created), signed `sha256(awb|type|key)`; may arrive late when the operator has no internet.
  - **`POST /deleteShipment` exists: "Cancels a shipment created by the authenticated reseller"**;
    when it is allowed is not documented. After deletion, tracking answers "Shipment not found".
    There is no cancel webhook.
  - `CreatedFollowupShipment` details: `newAwb`, `followupType` = return or receiverChange.
    `createReturnShipment` is only for a shipment already delivered (customer return).
  - Possession: `Created` = not yet in Babel's network (our stored texts split it into "waiting for
    pickup from the merchant" and "received - with the pickup employee"); ArrivedToHub and every later
    code = with Babel.
- **Deliveroo Joud (official Postman):** only create_order, create_multi_orders, order (get),
  get_areas, get_sub_areas; no status list, webhook or cancel endpoint documented.
- **Sena Express (merchant portal, read-only):** endpoints: create shipment, list shipments, get one
  shipment, label, `GET /shipment-statuses` (needs an API key, not read); no cancel endpoint is
  listed, **but `POST /shipments/{number}/cancel` works (live sandbox 2026-12-12: status `cancelled`;
  a second call answers success again; an unknown number answers 404 `shipment_not_found`)**. Create
  is idempotent by reference and returns a cancelled shipment too, so EMDAD re-sends as `<ref>-R2`.
  Webhook events: shipment created, any status update, out for delivery, delivered,
  delivery failed, in return, returned to sender, shipment cancelled. Status codes (shipments filter,
  47): before pickup `pending`, `awaiting_pickup`, `awaiting_address_confirmation`, `on_hold`,
  `customer_confirmed`; pickup `merchant_pickup_scanned` ("picked up from the merchant"), `picked_up`,
  `warehouse_pickup_received`, `logistic_partner_assigned`, then transit, delivery-attempt and return
  stages (`in_return`, `warehouse_return_received`, `return_handed_to_courier`, `returned_to_sender`,
  `reverse_return` "refused at the door"); problem outcomes `cancelled`, `shipment_lost`,
  `shipment_damaged`, `delivered_with_issues`, `cod_mismatch`, `under_investigation`,
  `out_of_delivery_area`; plus several free-text Arabic statuses with no code. When `cancelled` can
  happen relative to pickup is not documented.
- **Fatih Cargo (v2 guide, the only API; v1 answers 410):** statuses `pending` (waiting for our
  courier to pick it up; **the only status that can be cancelled**), `in_transit` (picked up from the
  merchant, moving between branches and to the recipient), `delivered`, `returning`, `returned`,
  `canceled`, `lost`, `damaged`. `POST /shipments/{id}/cancel` with an optional reason (`{id}` is
  Fatih's internal id, not the tracking number: live 2026-12-12; EMDAD finds it through
  `GET /shipments?tracking_number=`); after pickup
  409 `shipment_not_cancellable`. `POST /shipments/{id}/return-request` after pickup and before
  delivery; the status changes only when `returning` / `returned` arrive. Webhook
  `shipment.status_changed` with `previous_status`, `cancellation_reason`, `return_reason`; delivered
  at least once, possibly out of order; **a status can move backwards** (for example `delivered` ->
  `in_transit` when a shipment is reactivated, `returning` -> `in_transit`). Our adapter already uses
  v2 (`shipping/providers/fatih-cargo/fatih-cargo.constants.ts:4`).
- **Our code versus the docs:**
  - Babel adapter says "Babel Express API does not support automated cancellation"
    (`shipping/providers/babel-express/babel-express.adapter.ts:774-783`), but `deleteShipment`
    exists.
  - Sila mapping lacks received_by_courier, ready_for_pickup, with_distributor, awaiting_merchant,
    at_warehouse, lost_compensated; unknown values default to in transit, so `lost_compensated`
    would show as in transit (`shipping/providers/sila-sy/sila-sy.adapter.ts:160-200`); it maps the
    undocumented `rejected` / `undelivered` to delivery failed.
  - Joud maps any status text containing "cancel" (Arabic or English) to cancelled
    (`shipping/providers/delivery-joud/delivery-joud.mapper.ts:150`).
  - Fatih maps `pending` (not yet picked up) to in transit and leaves `lost` / `damaged` as unknown
    (`shipping/providers/fatih-cargo/fatih-cargo.mapper.ts:160-185`).
  - Sena maps `pending` / `awaiting_pickup` to in transit, maps `lost` / `damaged` /
    `shipment_problem` to delivery failed, and does not know Sena's real codes `shipment_lost`,
    `shipment_damaged`, `refused_receipt`, `failed_delivery`, `merchant_pickup_scanned`, `picked_up`,
    `reverse_return` (`shipping/providers/sena-express/sena-express.mapper.ts:150-190`).
  - Cross-carrier: Sila says a final status may be corrected later and Fatih documents
    `delivered` -> `in_transit`; today a carrier status going back from delivered is blocked by the
    regression guard only for lower ranks (`shipping/shipping-tracking.service.ts:306-317`).
  - History: only Babel and Sila have carrier shipments (Babel 1,122, Sila 668).
- **Babel Express:** webhook types mapped in `shipping/providers/babel-express/babel-express.adapter.ts:430-500`:
  `ArrivedToHub`, `EnRoute`, `InTransit`, `ChangedReceiver` -> in transit; `OutForDelivery`;
  `Delivered`; `DeliveryFailed`; `DeliveryContact` -> no change; `CreatedFollowupShipment` with
  `followupType: return` -> return created; `ReturnedToSender`; `Disposed`, `ShipmentLost` -> unknown.
  There is **no cancel event** and **no cancel API** ("cancel in the Babel merchant portal",
  `:774-783`). A shipment cancelled in Babel's portal is only seen as a tracking lookup "not found",
  stored as unconfirmed (`cancellationUnconfirmed`, `:640-735`).
- **Sila:** webhook events `cargo.created`, `cargo.courier_barcode_assigned`, `cargo.delivered`,
  `cargo.returned`, `cargo.cancelled` (`shipping/providers/sila-sy/sila-webhook.util.ts:140-155`);
  statuses mapped in `sila-sy.adapter.ts:160-200`: `cancelled` -> cancelled; `rejected`, `failed`,
  `undelivered` -> delivery failed (the same label whether the request was rejected before pickup or a
  delivery failed); free-text `remote_status_raw` containing CANCEL -> cancelled (`:480-500`). Cancel
  API: PUT with answer `courier_cancel` = confirmed / already / not_needed / pending_confirmation
  (`:1491-1580`).
- **Our behaviour:** a carrier problem before out for delivery supersedes and unlinks the shipment
  and returns the order to shipping details, without cancelling it
  (`shipping/shipping-tracking.service.ts:744-830`). After that point a Sila cancel **cancels the OMS
  order** with no reason (`:1023-1061`); other carriers' cancel -> failed delivery (`:1064-1071`).
  "Pre-OFD" is judged from our own OMS/outbound statuses, not from carrier possession.
- **Observed (history):** 0 carrier events normalised as cancelled; Babel: 57 "lookup not found",
  51 `OutForDelivery` and 12 `ArrivedToHub` events stored as unknown, 8 `DeliveryFailed`; Sila: 4
  returned to sender (H-019).

- **What the carriers actually send (stored events, field names and status words only):**
  - Babel: every stored event comes from **polling** (no webhook events stored): `tracking` with
    `step`, `shipmentStatus` (Arabic text), `updates` (event list), `isDelivered`, `deliverDate`,
    `lastLocation`. Status texts seen include "waiting for pickup from the merchant" (33),
    "received - with the pickup employee" (15), "received - waiting to reach the origin hub" (4),
    "at origin hub" (25), "in transport" (26), hub / out for delivery / delivered states, "return
    shipment created" (394), "returned to sender" (167), "lost shipment" (1), "continued under a new
    waybill" (3). So Babel **does tell us possession** ("waiting for pickup" = not yet with Babel;
    "received" or any hub state = with Babel), even though it never sends "cancelled".
  - Sila: 73 stored payloads; status words `new`, `processing`, `shipped`, `delivered`, `returned`;
    `dispatch_state` always `sent`. The payload has lifecycle fields we do not read today:
    `forwarded_to_courier_at`, `dispatched_at` (filled on all 73, even `new`, so they mean "request
    passed to the courier partner", not "parcel picked up"), `rejected_at`, `rejection_reason`,
    `deleted_at`, `return_stage`, `return_reason`, `return_picked_up_at`, `return_arrived_at_branch_at`,
    `pod_delivered_at`, `dispatch_error` (never filled in our data). Sila is an aggregator that
    forwards cargo to courier partners; its cancel needs the courier's confirmation (`courier_cancel`).
  - Carrier shipments in history: Babel 1,112 created + 10 failed; Sila 658 created + 10 failed; none
    superseded.

### CAP-52 Carrier events on a cancelled order
- **Evidence:** the regression guard blocks only events of lower rank, and Cancelled, Delivered and
  Returned all have rank 4 (`shipping/shipping-tracking.service.ts:93-109`, `:306-317`); the delivered
  handler checks only "already delivered" and "return completed"
  (`shipping/shipping-auto-return.service.ts:873-930`), so a carrier "delivered" event can mark a
  cancelled order delivered and generate COD; return events can start a return. No such event was
  received after a cancellation in the history (H-019).

### CAP-53 Stock on cancel and revert
- **Evidence:** dispatch takes stock per location and lot and writes one `outbound_pick` ledger row
  each (`from_location_id`, `lot_id`, quantity, reference = outbound order), with key
  `bm:outbound:{order}:{product}:line:{line}:loc:{loc}:lot:{lot}:{qty}`
  (`outbound/outbound.service.ts:2860-2890`). Stock is decremented **before** `appendIfAbsent`, so a
  second dispatch of the same order with the same quantities would decrement stock again but skip the
  ledger row (duplicate key): the ledger and stock would disagree. Movement types have no
  cancel-restore type (`backend/prisma/schema.prisma:254-268`); cancel releases reservations only
  (`oms/oms-orders.service.ts:1954-1970`); revert re-reserves (`:2034-2160`).
- **Observed:** 408 cancelled orders have 427 `outbound_pick` rows across 5 locations, all with a
  location, none restored (H-017).

### CAP-54 Audit retention
- **Evidence:** `audit_logs` is append-only, partitioned by quarter; retention default 730 days
  (`audit-logs/audit-log-policy.config.ts:30`); queries clamp to the retention window and old
  partitions are detach/archive candidates (`audit-logs/audit-logs.service.ts:340`, `:452-454`). An
  audit entry alone is therefore not a permanent deletion record.

### CAP-12 Delivery revert
- **Evidence:** `cod/cod-records.service.ts:511` `tx.codRecord.delete`; only a `pending` COD is
  removed from `pendingBalance` (`:512-523`), an `available` one is not removed from any balance;
  `paid_out` blocks the revert (`:504-508`). An event `cod.voided_on_delivery_revert` keeps the old
  amount (`:534-545`), but adjustments cascade-delete with the record.

### CAP-13 / CAP-14 Returns and return revert
- **Evidence:** full return -> `markReturnedForOrder` in a `try { } catch {}`
  (`oms-returns/oms-returns.service.ts:1846-1850`); adjustment from return lines, errors ignored
  (`:1883-1897`). Rollback deletes the return's `CodAdjustment` and sets the COD to `pending`
  whatever it was before (`:3099-3124`).

### CAP-18 Client COD page
- **Evidence:** `client-portal/oms/client-oms-orders.service.ts:628-650` adds every COD order
  without a record (any status) to the report; the client also sees `paid_out` and `returned`.

### CAP-20 / CAP-22 Plan and fee formula
- **Evidence:** `BillingPlan` (`backend/prisma/schema.prisma:803-830`): subscription, cycle days,
  flat inbound/outbound fees, outbound base fee + included items, packaging, QC, excess volume /
  weight per day, reserved volume / weight. `BillingChargeRule` (`:930-948`): per kind base fee,
  included lines, extra line fee, included kg, extra kg fee. Formula
  `billing/on-demand/billing-fulfillment-pricing.util.ts:31-41`: lines = distinct SKUs, extra kg
  is linear (no steps), rounding half-up to 2 decimals, tested by
  `billing-fulfillment-pricing.unit.spec.ts`. No COD percentage anywhere.

### CAP-21 Price preservation
- **Evidence:** on-demand fees are computed from the client's rules at preview time
  (`billing/on-demand/billing-on-demand.service.ts:335-344`, `:494-500`); the shipping fee is
  locked per order (`clientShippingRateAppliedAt`, `shipping/shipping-fee.service.ts:345-355`).
  Cycle invoices store a `rateSnapshot` per cycle (`billing/billing-rate-snapshot.util.ts`).

### CAP-24 / CAP-25 Chargeable moment and eligibility
- **Evidence:** `OMS_DISPATCHED` / `OUTBOUND_DISPATCHED`
  (`billing/on-demand/billing-on-demand.service.ts:80-81`) include `shipped`, `out_for_delivery`,
  `failed_delivery`, `returned` but not `return_pending_receipt`; dispatch time falls back to
  `updatedAt` (`:380`, `:465`). Cycle invoices count only outbound `status = 'shipped'`, including
  outbound orders created for OMS orders (`billing/billing-invoice-calculation.service.ts:309-330`).
  Admin may cancel from `shipped` / `out_for_delivery` (`oms/oms-order-transitions.ts:96-97`).

### CAP-30 Double charge protection
- **Evidence:** `InvoiceOrderItem.active` + `billedSet` (`billing/on-demand/billing-on-demand.service.ts:288-296`)
  is an application check; `@@index([orderKind, orderId, active])` is not unique
  (`backend/prisma/schema.prisma:974`). Cycle invoices and the ledger do not consult it.

### CAP-36 Volume
- **Evidence:** `billing/billing-usage.service.ts:15-45` used CBM = sum(on-hand qty x
  `product.volume_cbm`), missing dims count as 0; reserved volume/weight on the plan, with warehouse
  capacity checks (`billing/billing-access.service.ts:32-115`).
- **Historical:** 108 of 122 products have no volume, 82 no weight (H-001).

### CAP-40 Tests
- **Evidence:** finance-related unit tests exist (`billing/*.unit.spec.ts` x4,
  `billing/on-demand/billing-fulfillment-pricing.unit.spec.ts`, `cod/*.unit.spec.ts` x5,
  `financial/account-currency.unit.spec.ts`, `shipping/shipping-fee.*.unit.spec.ts`,
  `shipping/carrier-cost.update.unit.spec.ts`). Database suites in CI: sprint2, barcode, audit,
  inventory-warehouses (`backend/package.json:19-22`); none covers finance.
