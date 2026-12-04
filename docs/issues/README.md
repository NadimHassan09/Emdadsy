# Client change requests: work split

Source: the client's two-page plan (OMS and WMS), analysed against `develop` at `a0eb394`. Line numbers are approximate. This is code reading only: nothing was run or reproduced.

**Rule for the split:** if an issue needs knowledge of how the application works, it belongs to Member 1. If it can be solved with software engineering and the file given here, it belongs to Member 2, however large it is.

## Member 1

| File                                                                                                       | Issue                                                      | Priority |
| ---------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------- | -------- |
| [01-status-mapping-and-manual-entry](member-one/01-status-mapping-and-manual-entry.md)                     | Shipment statuses, carrier mapping and manual entry        | 1        |
| [02-status-workflow-guard](member-one/02-status-workflow-guard.md)                                         | Logical status order and locking after delivery or payment | 1        |
| [03-auto-failed-delivery](member-one/03-auto-failed-delivery.md)                                           | Automatic switch to Failed Delivery                        | 1        |
| [04-cycle-count-and-returns-bugs](member-one/04-cycle-count-and-returns-bugs.md)                           | Fix errors on Cycle Count and Returns screens              | 1        |
| [05-one-click-return-and-partial-receipt](member-one/05-one-click-return-and-partial-receipt.md)           | One-click return and partial receipt                       | 1        |
| [06-roles-and-permissions](member-one/06-roles-and-permissions.md)                                         | Roles and permissions                                      | 1        |
| [07-order-edit-permissions-and-carrier-change](member-one/07-order-edit-permissions-and-carrier-change.md) | Order editing rights and carrier change                    | 2        |
| [08-dashboards](member-one/08-dashboards.md)                                                               | Main dashboard and OMS dashboard accuracy                  | 3        |
| [09-ai-reports](member-one/09-ai-reports.md)                                                               | AI-powered reports                                         | 3        |
| [10-admin-notifications](member-one/10-admin-notifications.md)                                             | Admin notifications                                        | 3        |
| [11-billing-net-credit-debit](member-one/11-billing-net-credit-debit.md)                                   | Net credit and debit in Billing totals                     | 3        |

## Member 2

| File | Issue | Priority |
|---|---|---|
| [07-bulk-waybill-download](member-two/07-bulk-waybill-download.md) | Bulk waybill download for any selection | 2 |
| [08-optional-detailed-address](member-two/08-optional-detailed-address.md) | Make the detailed address optional | 2 |
| [09-qr-paid-out-and-confirmations](member-two/09-qr-paid-out-and-confirmations.md) | Remove "Paid out by QR" and add confirmations | 2 |
| [01-warehouse-filter-in-inventory](member-two/01-warehouse-filter-in-inventory.md) | Warehouse filter on the Inventory page | 1 |
| [02-client-portal-ui](member-two/02-client-portal-ui.md) | Client portal design and richer orders table | 2 |
| [03-admin-whatsapp-button](member-two/03-admin-whatsapp-button.md) | WhatsApp button for admins | 2 |
| [04-ai-excel-import](member-two/04-ai-excel-import.md) | Simpler Excel template with AI correction | 3 |
| [05-full-address-on-waybill](member-two/05-full-address-on-waybill.md) | Print the full detailed address on the waybill | 2 |
| [06-qr-library-and-scan-list](member-two/06-qr-library-and-scan-list.md) | New QR library and list of consecutive scans | 2 |

## PDF coverage

| PDF row | Files |
|---|---|
| 1 Status tracking and mapping (+ section 2) | M1-01 |
| 2 Status workflow | M1-02 |
| 3 Auto failed delivery | M1-03 |
| 4 Warehouse filter | M2-01 |
| 5 Cycle count and returns fixes | M1-04 |
| 6 Return button and partial receipt | M1-05 |
| 7 Roles | M1-06 |
| 8 Client UI | M2-02 |
| 9 Bulk waybills | M2-07 |
| 10 Edit rights and carrier change | M1-07 |
| 11 Detailed address and waybill | M2-08, M2-05 |
| 12 WhatsApp | M2-03 |
| 13 QR | M2-06, M2-09, M1-02 |
| 14 AI Excel | M2-04 |
| 15 Dashboards | M1-08 |
| 16 AI reports, notifications, billing | M1-09, M1-10, M1-11 |

## Avoiding merge conflicts

Both members must touch some of the same files. One branch per issue (two for M2-02), rebase on `develop` before opening each pull request, and follow this order. Conflicts are unlikely if you do, but not impossible.

**A folder listed in a Member 1 issue does not include a file named in the table below until the "first" pull request has merged.**

| Shared file or area | Merges first | Then |
|---|---|---|
| `oms/oms-orders.service.ts`, `oms/dto/oms-order.dto.ts`, `shipping/shipping.service.ts` | M2-08 | M1-01, 02, 03, 07, 10 |
| `OmsOrderCreatePage.tsx`, `OmsOrderFormModal.tsx`, `OmsSingleShippingModal.tsx` | M2-08 | M1-07 |
| `OmsOrdersListPage.tsx` | M2-07, M2-09 | M1-02 |
| `cod/`, `OmsCodReturnsPages.tsx` | M2-09 | M1-02, M1-05 |
| `OmsOrderDetailPage.tsx` | M2-03 | M1-01, M1-02 |
| `oms/oms-waybill.service.ts`, `oms/oms-label-ready.ts` | M2-05, M2-07 | Member 1 does not edit them |
| `client-oms-orders.service.ts`, client orders page | M2-02 PR 2a | M1-01, M1-07 |
| `CreateEcommerceOrderPage.tsx` | M2-08, then M1-07 | M2-02 PR 2b |
| `EcommerceOrderDetailPage.tsx` | M1-07 | M2-02 PR 2b |
| Client movement and tracking panels | M1-01 | M2-02 PR 2b |
| Client `BillingPage.tsx` | M1-11 | M2-02 PR 2b |
| `InventoryPage.tsx` | M2-01 | M1-06 |
| `backend/src/modules/ai/` | M2-04 | M1-09 |

Suggested order for Member 2: 08, 05, 07, 06, 09, 03, 02 (PR 2a), 01, 04, then 02 (PR 2b). Member 1 can start with 04 and 06 analysis, then 01 once M2-08 is merged.

General rules:
- Package files and lockfiles: Member 2 changes them; Member 1 asks first.
- Database schema and migrations: Member 1 changes them; Member 2 asks first. Follow `docs/CI-CD.md`.
- Translations and `app.module.ts`: add your own lines only, never reorder or reformat the file.
- Put new logic in new files where possible. No repository-wide formatting.

## Working safely

- Develop and test locally (`docs/DOCKER.md`). Never test on production.
- Use `QA-` test data.
- Never create, cancel or sync shipments on live carriers (Babel, Sila, Delivery Joud, Fatih). Use the mock carrier, Sena sandbox or recorded test fixtures.

## Order status primer (for Member 2)

An online order goes: waiting for confirmation → waiting for admin approval → processing (warehouse) → ready to ship → shipped / out for delivery → delivered, or failed delivery → return. The admin panel is `frontend/`, the merchant (client) panel is `client-frontend/`, the API is `backend/`.
