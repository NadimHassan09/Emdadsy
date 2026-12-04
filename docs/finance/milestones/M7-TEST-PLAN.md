# Milestone 7 test plan: cancellation and revert

Leaves: FIN-0181, FIN-0182, FIN-0183, FIN-0184 (rule in Milestone 9), FIN-0185, FIN-0186, FIN-0187,
FIN-0188, FIN-0192, FIN-0193, FIN-0194, FIN-0196, FIN-0197, FIN-0204, FIN-0216.
Decisions: D-006, D-011, D-012, D-013, D-015 (owner); D-090 to D-098 (delegated, D-024).

## Entry points (button -> API -> service)

| UI | API | Service |
| --- | --- | --- |
| Admin order page / list row: **Cancel order** (reason, "Are you sure?", optional "Also ask the carrier to cancel") | `POST /oms/orders/:id/cancel` `{ reason, alsoCancelAtCarrier? }` | `OmsOrdersService.cancel` -> `OmsCancellationService.cancelInTx` |
| Admin OMS Orders: bulk **Cancel** (one reason) | `POST /oms/orders/cancel-bulk` `{ ids, reason }` | `OmsBulkService.cancelBulk` -> `OmsOrdersService.cancel` |
| Admin order page: **Reject** (reason required) | `POST /oms/orders/:id/reject` `{ reason }` | `OmsOrdersService.reject` -> `cancelInTx` |
| Admin outbound page: **Cancel** | `POST /outbound-orders/:id/cancel` | `OutboundService.cancel` -> `OmsOutboundSyncService.syncFromOutbound` -> `cancelInTx` (system reason) |
| Admin order page: **Revert cancellation** (preview, reason) | `GET /oms/orders/:id/cancel-revert/preview`, `POST /oms/orders/:id/cancel-revert` `{ reason }` | `OmsOrdersService.revertCancelPreview` / `revertCancel` -> `OmsCancellationService` |
| Admin order page: **Goods are back** (location per row when needed) | `POST /oms/orders/:id/cancellation/restore-stock` `{ locations? }` | `OmsCancellationService.restoreStock` |
| Admin OMS Orders filter "Cancelled with a live carrier shipment"; **Mark shipment handled** | `GET /oms/orders/cancelled-live-shipments`, `POST /oms/orders/:id/cancellation/shipment-handled` | `OmsCancellationService.listLiveShipments` / `markShipmentHandled` |
| Client portal: **Cancel** (optional reason), bulk **Cancel**, **Undo cancel**, **Confirm** ("Are you sure?") | `/client/oms/orders/...` | `ClientOmsOrdersService` -> `OmsOrdersService` |

## Tests

- Backend unit (`backend/src/modules/oms/m7-cancellation.unit.spec.ts`): reason rules, revert blockers,
  client rules, live shipment rule, dispatch key, transitions (Delivered may be cancelled by staff).
- Finance database cases (`backend/src/integration-tests/finance/finance-m7.cases.ts`), through the
  services the buttons call: each cancel path without and with a reason; outbound cancel system reason;
  cancel after dispatch restores the exact stock and the revert takes it again (stock equals the ledger);
  a live shipment keeps the stock waiting and is listed; "Goods are back" with an unusable location
  asks for another; COD invalidated by the cancel and restored by its revert; Delivered cancel; locked
  COD refuses; revert blockers; client cancel and undo rules; dispatch twice with the same key.
- Admin unit (`frontend/src/components/oms/m7-cancellation.unit.spec.tsx`): dialogs need the reason and
  "Are you sure?", carrier option, Delivered warning, reason column, revert preview lists blockers,
  "Goods are back" asks for a usable location (Q-32), managers-only actions.
- Client unit (`client-frontend/src/lib/m7-client-cancel.unit.spec.ts`): reason optional and trimmed;
  cancel and confirm ask "Are you sure?"; bulk cancel covers the three pre-approval stages.
- Backend controller unit (`backend/src/modules/shipping/carrier-events.controller.unit.spec.ts`):
  carrier events readable by every staff group (D-098, the M6 row 10 fix).
- Browser flows (`frontend/e2e/flows/m7-cancellation.spec.ts`): the owner checklist below.

## Owner checklist (page -> steps -> expected)

| # | Page | Steps | Expected |
| --- | --- | --- | --- |
| 1 | Admin, order in Processing | **Cancel order** -> leave the reason empty | **Continue** stays disabled |
| 2 | same | Type a reason -> **Continue** -> "Are you sure?" -> **Yes, cancel** | Cancelled; the reason shows on the page and in the OMS Orders list |
| 3 | Admin, dispatched order (no carrier shipment) | Cancel with a reason | Stock is back at its original location (product stock page) |
| 4 | same | **Revert cancellation** | Preview lists what comes back; with a reason, the order is Shipped again and the stock is taken again |
| 5 | Admin, delivered COD order | Cancel -> warning naming the COD -> reason -> "Are you sure? ... The COD will be invalidated." -> confirm | Cancelled; COD Invalidated "Order cancelled"; stock "The goods are with the customer." |
| 6 | same | **Goods are back** -> **Continue** -> "Are you sure?" -> confirm | Stock put back; no **Revert cancellation** for a cancelled Delivered order (D-094) |
| 7 | Admin, dispatched order with a live carrier shipment | Cancel | Listed under "Cancelled with a live carrier shipment"; stock "waiting for the goods" |
| 7b | Admin, OMS Orders, open the live-shipment banner | Read the row | Carrier cost shown as "needs review" (or "unknown"), never charged automatically (FIN-0186) |
| 8 | same | **Goods are back** | Stock restored; **Mark shipment handled** removes it from the list |
| 9 | Admin, OMS Orders | Select two orders -> **Cancel** with one reason | Both cancelled with that reason |
| 10 | Admin, Outbound orders list | Row action **Cancel order** on the outbound of an approved OMS order | OMS order cancelled; reason names the outbound order and the user |
| 11 | Client portal, waiting order | **Confirm** | "Are you sure?" first; **Yes** confirms |
| 12 | Client portal | Cancel a waiting order ("Are you sure?", reason optional) -> **Undo cancel** | Back to Waiting; a staff-cancelled order offers no undo |
| 13 | Admin, order page as a finance user (M6 row 10 again) | Open a dispatched order's carrier events | The events list loads (D-098); the switch and **Mark as reviewed** are not shown |
