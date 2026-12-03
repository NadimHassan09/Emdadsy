# Milestone 6: Carrier events (D-016, D-023)

Leaves: **FIN-0199** (classification), **FIN-0200** (cancelled order: record only), **FIN-0201** (a carrier
cancel never cancels the order), **FIN-0202** (regression: pre-handover rejection unlinks), **FIN-0203**
(carrier documentation covered), **FIN-0205** (Sila vocabulary), **FIN-0206** (Babel `deleteShipment`),
**FIN-0207** (Fatih and Sena mappings), **FIN-0208** (carrier corrections of Delivered), **FIN-0209**
(switch to stop carrier updates).

Status: implemented 2026-12-03 under the working rule D-024; decisions D-016, D-023 (owner) and
D-050 to D-054 (delegated). The owner's D-023 answers Q-33 and Q-34 and is followed over the plan's
recommendations: the switch is per order, an Available COD turns it off, no polling once it is off.
Removing polling (FIN-0219) and the per-carrier switch (FIN-0220) are later leaves.

Schema (additive, migration `20270121120000_finance_m6_carrier_events`): `carrier_shipment_events`
gets `oms_order_id`, `classification`, `classification_reason`, `needs_review`, `reviewed_at`,
`reviewed_by`; `oms_orders` gets `carrier_updates_disabled_at / _by / _reason / _auto` (filled for
orders whose COD was already Available or later).

## Entry points traced (every way a carrier event or the switch reaches the code)

| Where | Call | Service |
| --- | --- | --- |
| Carrier webhook | `POST /shipping/webhooks/:providerCode` (signed) | `ShippingTrackingService.processTrackingEvent` |
| Polling job (every 10 min, not Sila) | `ShippingSyncScheduler` -> `syncShipmentByAwb` | skips stopped orders, then `processTrackingEvent` |
| Admin "Sync tracking" | `POST /shipping/shipments/:outboundOrderId/sync-tracking` -> `syncShipmentByAwb` | same |
| Sila backup recovery (twice a day) | `SilaEventSyncService` | `processTrackingEvent` (stopped orders: recorded only) |
| Admin cancel shipment (Babel; order page, bulk and batch) | `OmsOrdersService` / `OmsBatchService` -> `cancelCarrierShipmentForOrder` | `BabelExpressAdapter.cancelShipment` -> `POST /deleteShipment` |
| Admin order page, Carrier events | `GET /oms/orders/:id/carrier-events` | `CarrierEventsService.list` |
| "Stop / Restart carrier updates" | `POST /oms/orders/:id/carrier-updates {enabled, reason}` | `CarrierEventsService.setUpdates` |
| "Mark as reviewed" | `POST /oms/orders/:id/carrier-events/:eventId/review` | `CarrierEventsService.review` |
| COD status buttons (Pending -> Available) | `PATCH /cod/records/:id/status` | `CodRecordsService.setStatus` -> `disableCarrierUpdatesInTx` |
| COD credited to the client account | `FinancialCodService` credit | same helper |

The database suite (`finance-m6.cases.ts`) calls exactly `processTrackingEvent`, `CarrierEventsService`
and `CodRecordsService.setStatus`.

---

## FIN-0199 Classification (D-050)
**Change.** Pure `classifyCarrierEvent` with each carrier's documented vocabulary; class and reason
stored on the event and shown on the order page.
**Tests.** Unit `m6-carrier-event-classification.unit.spec.ts` (every documented status; after dispatch;
possession reported earlier; Joud, Sila pending, undocumented); unit `m6-carrier-events.unit.spec.ts`
(lost parcel flagged and notified); DB "a carrier webhook event is stored on the order with its
classification"; admin unit; browser flow (in transit shown "With the carrier").

## FIN-0200 Cancelled order: recorded only (D-051)
**Change.** Every event on a cancelled order is stored (`recorded_order_cancelled`), flagged and
notified; order, outbound, COD, returns and shipment do not change.
**Tests.** Unit (delivered and in transit); DB "a carrier event on a cancelled order is recorded only";
admin unit; browser flow.

## FIN-0201 A carrier cancel never cancels the order (D-051)
**Change.** After handover a cancel is ambiguous (flag, notify, no change). Removed on purpose: the
Sila unsolicited cancel that cancelled the OMS order, and the other carriers' cancel after dispatch that
set failed delivery (two old tests changed with it).
**Tests.** Unit (Fatih, Sena, Sila after dispatch); the two changed tests; DB "a carrier cancel after
dispatch never cancels the order; it is flagged and staff are notified" (also review); browser flow.

## FIN-0202 Pre-handover rejection unlinks (regression)
**Tests.** Unit and DB "a carrier cancel before handover still unlinks the shipment and never cancels
the order"; the existing `pre-dispatch-cancel-flow` tests stay.

## FIN-0203 Carrier documentation covered
**Tests.** Unit "every documented status of Sila, Babel, Fatih and Sena is covered by the vocabulary and
has an expected class" (19 + 12 + 8 + 23 statuses). Joud documents no statuses: its cancel text is
ambiguous.

## FIN-0205 Sila vocabulary / FIN-0207 Fatih and Sena mappings (D-050)
**Change.** Sila: every official status mapped with an Arabic label; `rejected`, `undelivered` and any
undocumented value become `unknown` (ambiguous) instead of delivery failed / in transit. Sena: pickup
and return-stage codes mapped; lost / damaged / problem outcomes become `unknown` (ambiguous) instead
of delivery failed (old test changed). Fatih: `pending` stays pre-handover through the vocabulary;
`lost` / `damaged` ambiguous.
**Tests.** Unit (classification spec; `sena-express.mapper.unit.spec.ts`).

## FIN-0206 Babel deleteShipment (D-054)
**Change.** `cancelShipment` calls `POST /deleteShipment {awb}`; success releases the shipment and marks
it deleted by us; a refusal is shown and the manual release stays available.
**Tests.** Unit (request, success, refusal; "Shipment not found" pre-handover only after our delete).

## FIN-0208 Carrier corrections of Delivered (D-053)
**Change.** A later-dated post-handover in transit / out for delivery / failed event moves a Delivered
order back in one transaction, invalidating its COD through the COD lifecycle; refused and flagged when
the COD is not Pending; older or undated events stay blocked regressions.
**Tests.** Unit (applied; blocked; older); DB "a later carrier event corrects Delivered: the order
leaves Delivered and its COD is invalidated", "... whose COD is paid out is refused and flagged";
browser flow (correction via webhook; COD shown Invalidated).

## FIN-0209 Stop carrier updates (D-052)
**Change.** Per-order switch (super_admin, wh_manager; reason; "Are you sure?"; audited); while off,
events are recorded and shown as missed, never applied, and polling skips the order; re-enable allowed
except while the COD is Available or later; missed events not replayed; a COD set to Available turns it
off automatically.
**Tests.** Unit (recorded not applied; polling skipped); DB (roles and reason; recorded not applied;
re-enable without replay; audit rows; COD Available turns it off and blocks re-enable); admin unit;
browser flows.

---

## Owner checklist (page -> steps -> expected)

| # | Page | Steps | Expected |
| --- | --- | --- | --- |
| 1 | Admin, dispatched order page | Carrier sends "canceled" (webhook) | Order not cancelled; Carrier events shows the event "Unclear" with "Needs a decision" and the banner "1 carrier event(s) need a decision"; staff get a notification |
| 2 | same page | **Mark as reviewed** | Banner gone; the event shows "Reviewed" |
| 3 | Admin, dispatched order page | Carrier sends "in_transit" | Event shows "With the carrier", "Applied." |
| 4 | Admin, dispatched order page | **Stop carrier updates** -> 2 characters, then a reason -> **Continue** -> "Are you sure?" -> **Yes, stop updates** | "Carrier updates: stopped" with the reason |
| 5 | same page | Carrier sends "delivered" | Order not delivered; the event says "Received while carrier updates were stopped. Not applied." |
| 6 | same page | **Restart carrier updates** with a reason | "Carrier updates: on"; the missed Delivered is not applied |
| 7 | Admin, cancelled order page | Carrier sends "delivered" | Order stays cancelled; event says "The order is cancelled. Recorded only." |
| 8 | Admin, delivered COD order | Carrier sends "in_transit" dated after the delivery | Order back to Shipped; COD Invalidated |
| 9 | Admin, COD page then order page | Set the COD to Available; open the order | "Carrier updates: stopped" automatically; restart disabled: "The COD is available ..." |
| 10 | Admin as finance / operator | Open an order | Carrier events visible; no switch, no Mark as reviewed |

Playwright: `frontend/e2e/flows/m6-carrier-events.spec.ts` covers rows 1-9 (webhooks signed with the
e2e test secret); row 10 is covered by the admin unit test and the DB role test. The hands-on browser
walkthrough is pending until Docker is back.
