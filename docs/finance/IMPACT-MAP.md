# Impact map

Phase 3 of the [methodology](METHODOLOGY.md). Everything that may need to change to reach the
[target](TARGET.md). Area IDs defined here are used in the problem tree's `affects` field.

> Status: **first pass complete, under review** (2026-12-01). Baseline `develop` `76081237`.
> Backend paths are relative to `backend/src/modules/`.

## Areas

### Admin portal (`frontend/src/pages/...`, routes in `frontend/src/router.tsx`)
| Area ID | Location | What it does today | Used by (shared?) |
| --- | --- | --- | --- |
| ADMIN.company-create | `ClientsPage.tsx`, `CompanyDetailPage.tsx` | Creates/edits a company, no plan | Admins |
| ADMIN.billing-plans | `billing/BillingPlans*.tsx`, `components/billing/BillingPlanFormModal.tsx` | Plan list, create, edit, detail | Admins |
| ADMIN.billing-templates | `billing/BillingPlanTemplatesPage.tsx` (`/billing/templates`) | Plan templates | Candidate for removal (Q-07) |
| ADMIN.billing-charge-rules | `billing/BillingChargeRulesPage.tsx` | Per-client fulfillment rules | Merges into plan (D-001) |
| ADMIN.billing-invoices | `billing/BillingInvoices*.tsx`, `BillingOnDemandInvoicePage.tsx` | Cycle and on-demand invoices | Replaced by settlements (D-001) |
| ADMIN.billing-dashboard | `billing/BillingDashboardPage.tsx`, `components/dashboard/Billing*.tsx` | Expiring, overdue, suspended clients | Dashboard home |
| ADMIN.finance-legacy | `finance/*.tsx` (overview, accounts, transactions, cod, payouts, carrier-costs, float, policies) | Ledger-based finance | Replaced or reduced (D-001) |
| ADMIN.finance-dashboard | new | Target dashboard (R-110) | New |
| ADMIN.settlements | new | List, create, detail statement (R-111, R-130, R-131) | New |
| ADMIN.settlement-requests | new | Queue of client requests (R-090) | New |
| ADMIN.cod | `OmsCodReturnsPages.tsx` (`/oms/cod`), `OmsCodDetailPage.tsx` | COD list, filters, status select, bulk status, adjustments, scan | Shared with returns tabs |
| ADMIN.oms-order | `OmsOrderCreatePage.tsx`, `OmsOrderDetailPage.tsx`, `OmsOrdersListPage.tsx` | Create, deliver, revert, return, cancel, adjust fee / carrier cost | Operations |
| ADMIN.oms-returns | `OmsReturnDetailPage.tsx`, `oms/OmsReturnPlanEditPage.tsx` | Return approve, confirm, rollback | Operations |
| ADMIN.shipping-fee-rates | `shipping/ShippingFeeRatePage.tsx` | Global weight settings, pricing groups, calculator | Fee for all OMS orders |
| ADMIN.products | `ProductsPage.tsx`, `ProductDetailPage.tsx` | Product weight/dimensions | Fee, volume |

### Client portal (`client-frontend/src/pages/...`, routes in `client-frontend/src/App.tsx`)
| Area ID | Location | What it does today | Used by (shared?) |
| --- | --- | --- | --- |
| CLIENT.cod | `CodReportsPage.tsx` (`/my-profits`) | COD report incl. orders without a COD record | Client |
| CLIENT.billing | `BillingPage.tsx`, `BillingInvoiceDetailPage.tsx`, `InvoicesPage.tsx` | Plan, cycles, invoices | Replaced/reduced (D-001) |
| CLIENT.finances | `ClientFinancesPage.tsx` (`/finances`) | Ledger balance, transactions, payout requests | Replaced (D-001) |
| CLIENT.settlements | new | Issued/settled statements (R-121) | New |
| CLIENT.settlement-request | new | Request button + message (R-090) | New |
| CLIENT.oms-create | `CreateEcommerceOrderPage.tsx`, `SheetsPage.tsx` (import) | Order create / import | EP-02, EP-03 |
| CLIENT.products | `CreateProductPage.tsx`, `EditProductPage.tsx` | Product weight | Fee, volume |

### Backend API (controllers)
| Area ID | Location | What it does today | Used by (shared?) |
| --- | --- | --- | --- |
| API.cod | `cod/cod.controller.ts` | COD list, status, adjustments, scan, export | Admin (no role guard) |
| API.client-cod | `client-portal/oms/client-oms-orders.controller.ts:207-225` | Client COD report and export | Client |
| API.billing | `billing/billing.controller.ts` | Plans, cycles, invoices, charge rules, on-demand, dashboard | Admin |
| API.client-billing | `client-portal/billing/client-billing.controller.ts` | Plan, cycles, invoices, access | Client |
| API.finance | `financial/financial.controller.ts` | Ledger, carrier confirmations, payouts, policies | Admin |
| API.client-finances | `financial/client-financial.controller.ts` | Account, transactions, payouts | Client |
| API.companies | `companies/companies.controller.ts` | Company create/edit/lifecycle | Admin |
| API.oms | `oms/oms.controller.ts` | Orders, transitions, fee/carrier adjust | Admin |
| API.client-oms | `client-portal/oms/client-oms-orders.controller.ts` | Client orders | Client |
| API.external | `client-portal/external-api/*.controller.ts` (`v1/oms`, `v1/outbound`, `v1/inbound`) | Public API | API clients |
| API.oms-returns | `oms-returns/oms-returns.controller.ts` | Returns, rollback | Admin |
| API.shipping-fee | `shipping/shipping.controller.ts` (`/shipping/fee-rates*`) | Fee settings, groups, preview | Admin |
| API.shipping-webhook | `shipping/shipping-webhook.controller.ts` | Carrier webhooks | Carriers |
| API.settlements | new | Admin settlement API | New |
| API.client-settlements | new | Client settlement read + request | New |

### Backend services
| Area ID | Location | What it does today | Used by (shared?) |
| --- | --- | --- | --- |
| SVC.cod | `cod/cod-records.service.ts` | Generate, void (delete), status, adjustments, returns | OMS, returns, auto-return, webhook |
| SVC.oms-orders | `oms/oms-orders.service.ts` | Create (all OMS entry points), approve, deliver, revert, return, cancel, adjust fee | Every OMS path |
| SVC.oms-transitions | `oms/oms-order-transitions.ts`, `oms/oms-cancel-revert.ts` | Allowed status changes | All OMS status changes |
| SVC.oms-returns | `oms-returns/oms-returns.service.ts` | Return pipeline, COD adjustment, rollback | Admin, scan, import, auto-return |
| SVC.auto-return | `shipping/shipping-auto-return.service.ts` | Carrier delivered/returned events | Webhooks, polling |
| SVC.shipping-tracking | `shipping/shipping-tracking.service.ts` | Webhook normalisation, carrier cost | Carriers |
| SVC.shipping-fee | `shipping/shipping-fee.service.ts`, `shipping/shipping-rate.util.ts` | Client shipping rate | All OMS creation, approve, edit |
| SVC.carrier-cost | `shipping/carrier-cost.update.ts`, `financial/financial-carrier-costs.service.ts` | Carrier cost extraction and list | Webhooks, finance |
| SVC.billing-plans | `billing/billing-plans.service.ts`, `billing/billing-cycles.service.ts` | Plans, cycles, renew | Admin, cron |
| SVC.billing-invoices | `billing/billing-invoice-calculation.service.ts`, `billing/billing-invoices.service.ts` | Cycle invoices | Cron, admin |
| SVC.billing-on-demand | `billing/on-demand/*` | Per-order fees, on-demand invoice, settle from balance | Admin |
| SVC.billing-access | `billing/billing-access.service.ts` | Operational gate (plan/cycle/account) | Every order and product create |
| SVC.billing-usage | `billing/billing-usage.service.ts`, `billing/billing-automation.service.ts` | Volume/weight consumption | Billing, dashboard |
| SVC.financial-ledger | `financial/*.service.ts` | Accounts, transactions, COD credit, payouts, policies | Billing on-demand, finance pages |
| SVC.notifications | `notifications/notifications.service.ts`, `client-portal/notifications/*` | Admin and client notifications | Many |
| SVC.companies | `companies/companies.service.ts` | Company create | Admin |
| SVC.products | `products/*` | Product create/edit | Both portals, imports |
| SVC.inventory-ledger | `inventory/*` ledger and stock services, `outbound/outbound.service.ts` dispatch | Stock movements and idempotency keys | Dispatch, returns, adjustments, cancel/revert (new) |
| SVC.order-cancellation | `oms/oms-orders.service.ts` cancel / revertCancel / delete, `oms/oms-cancel-revert.ts` | Cancel, revert, hard delete | Admin, client, bulk, carrier events |
| SVC.audit-logs | `backend/src/common/audit/*`, `audit-logs/*` | Append-only audit with 730-day retention | All modules |
| SVC.settlements | new | Eligibility, draft builder, lifecycle, net, corrections | New |
| SVC.settlement-requests | new | Client request workflow | New |
| SVC.client-scrub | `client-portal/shared/client-payload-scrub.ts` | Removes internal fields from client payloads | All client APIs |

### Database entities (`backend/prisma/schema.prisma`)
| Area ID | Model(s) | Today | Shared? |
| --- | --- | --- | --- |
| DB.company | `Company` | No plan link required | All |
| DB.billing-plan | `BillingPlan`, `BillingCycle`, `BillingChargeRule` | Plan split in two; cycles | Billing |
| DB.invoice | `Invoice`, `InvoiceLine`, `InvoiceOrderItem`, `OrderManualCharge` | Cycle + on-demand invoices | Billing, ledger |
| DB.cod | `CodRecord`, `CodAdjustment` | Statuses pending/available/paid_out/returned | COD, returns |
| DB.oms-order | `OmsOrder`, `OmsOrderLine`, `OmsOrderEvent` | Payment method, COD fields, fee lock fields | All OMS |
| DB.outbound | `OutboundOrder`, `OutboundOrderLine` | Shipping fee mirrored from OMS | Outbound, OMS |
| DB.inbound | `InboundOrder` | `completedAt` | Inbound |
| DB.returns | `OmsReturn`, `OmsReturnLine`, `ReturnOrder` | Return state, lines | Returns |
| DB.shipping-fee | `ShippingFeeSettings`, `ShippingFeeGroup`, `ShippingFeeGroupLocation` | Fee configuration | Fee |
| DB.carrier | `CarrierShipment`, `CarrierCostChange` | Carrier cost | Fee, margin |
| DB.ledger | `ClientFinancialAccount`, `FinancialTransaction`, `ClientPayoutRequest`, `FinancialPolicy` | Ledger | Finance |
| DB.product | `Product` | Weight/volume optional | Fee, volume |
| DB.notification | `Notification` | Generic | Many |
| DB.inventory-ledger | `InventoryLedger`, `LedgerIdempotency`, `CurrentStock` | Movements per location/lot | Inventory |
| DB.cancellation | new | One record per cancellation (what it changed), used by revert | New |
| DB.deleted-order-archive | new | Permanent record of permanently deleted orders | New |
| DB.carrier-events | `CarrierShipmentEvent` | Every carrier event stored | Carriers |
| DB.carrier-sync-switch | new (on `CarrierShipment` or its own table) | Per-shipment "carrier updates disabled" with actor, time, reason | New |
| DB.settlement | new | Settlement, lines, corrections, requests | New |

### Jobs, integrations, permissions, tests
| Area ID | Location | Today |
| --- | --- | --- |
| JOB.billing-cycle | `billing/billing-cycle-processor.service.ts` (`*/15 * * * *`) | Expire/renew cycles, finalize invoices |
| JOB.billing-reminders | `billing/billing-expiry-reminder.service.ts`, `billing/billing-invoice-overdue-processor.service.ts` | Reminders, overdue |
| JOB.billing-usage | `billing/billing-usage-processor.service.ts` (`0 4 * * *`) | Usage snapshot |
| JOB.shipping-sync | `shipping/shipping-sync.scheduler.ts` | Carrier status/cost polling |
| INT.carriers | `shipping/providers/*` (Babel Express, Sila, others) | Status, COD, cost |
| PERM.finance | `backend/src/common/auth/*` (`rbac-policy.ts`, guards) | Roles: super_admin, wh_manager, finance, viewer, wh_operator, inventory_controller, client_admin, client_staff |
| TEST.backend-unit | `backend/src/modules/**/*.unit.spec.ts` (gate `backend`) | Finance-related unit tests listed in CAPABILITIES CAP-40 |
| TEST.backend-db | `backend/src/integration-tests/*` (gate `backend-db`) | No finance suite |
| TEST.frontend | `frontend/src/**/*.unit.spec.{ts,tsx}` | Page unit tests |
| TEST.client-frontend | `client-frontend/src/**/*.unit.spec.ts(x)` | Page unit tests |
| DOC.finance-tree | `docs/finance/tools/*` | Validator, not in CI yet |

## Dependencies between areas
| From | Depends on | Why |
| --- | --- | --- |
| SVC.settlements | SVC.cod, SVC.billing-plans, SVC.shipping-fee, SVC.carrier-cost, SVC.oms-transitions | A settlement only adds up what these produce |
| SVC.settlements | DB.settlement | New storage with uniqueness per item |
| SVC.cod | SVC.oms-transitions, SVC.oms-returns, SVC.auto-return | COD follows order state |
| SVC.shipping-fee | DB.shipping-fee, DB.product, DB.oms-order | Weight and destination inputs |
| SVC.billing-plans | DB.company, SVC.companies | Plan required at company creation |
| SVC.billing-access | SVC.billing-plans, SVC.financial-ledger | Gate reads plan, cycle and ledger account |
| ADMIN.* / CLIENT.* settlement pages | API.settlements / API.client-settlements | Presentation only (sign convention) |
| API.client-* | SVC.client-scrub | No carrier cost or margin to clients |
| ADMIN.finance-dashboard | SVC.settlements, SVC.cod | Aggregates without double counting |
| SVC.settlement-requests | SVC.settlements (eligibility), SVC.notifications | Allowed only with eligible items; notifies admins |
| SVC.order-cancellation | SVC.inventory-ledger, SVC.cod, DB.cancellation | Cancel restores stock and invalidates COD; revert undoes both |
| SVC.order-cancellation (delete) | DB.settlement, DB.deleted-order-archive, SVC.audit-logs | Deletion checks settlement lines and archives first |
| SVC.shipping-tracking | SVC.order-cancellation, SVC.notifications | Carrier events classified; never cancel an order by themselves |
| SVC.shipping-tracking, JOB.shipping-sync | DB.carrier-sync-switch | Webhooks and polling skip applying events for a disabled shipment |
| ADMIN.oms-order | DB.carrier-sync-switch | Order Details control to disable / re-enable carrier updates |

## Shared capabilities
| Shared capability | Used by |
| --- | --- |
| `OmsOrdersService.create` | EP-01 admin create, EP-02 client create, EP-03 client import, EP-04 admin CSV, EP-05 external API |
| `ShippingFeeService.syncClientRate` | EP-01..05 (create), EP-13 approve, EP-14 destination edit |
| `CodRecordsService.generateForDeliveredOrder` | EP-15 admin deliver (single, bulk), EP-16 carrier webhook / polling |
| `CodRecordsService.markReturnedForOrder` / `createReturnAdjustment` | All return paths (manual, express, import, scan, carrier auto-return) |
| `assertOmsTransition` | Every OMS status change (admin, client, system) |
| `BillingAccessService.assertOperationalBilling` | Product, inbound, outbound, OMS create (blocks clients without plan/cycle) |
| `NotificationsService` | Admin notifications (pending approval, SLA), client notifications |
| `client-payload-scrub` | Client OMS, outbound and other client payloads |
| `computeFulfillmentFee` | On-demand invoice preview and creation |
| `InventoryLedgerService.appendIfAbsent` + `stock.decrementWithMeta` | Dispatch (admin, worker tasks, quick outbound), returns, adjustments; cancel-restore and revert (new) |
| `OmsOrdersService.cancel` / `revertCancel` | Admin single and bulk, client single and bulk, reject, carrier-driven paths |
