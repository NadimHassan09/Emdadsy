# 3. Finance safety: what you must not break

The full version is `docs/issues/REMAINING-WORK-AGREED.md` section 1. Read it. This is the short form.

## Finance reads only these signals
| Signal | Code | Used for |
|---|---|---|
| The **outbound** (warehouse) order "left the warehouse": outbound status `shipped`, `out_for_delivery`, `delivered`, `returned`; `shipped_at` | `backend/src/modules/finance/eligibility/eligibility-rules.ts` (`OUTBOUND_LEFT_STATUSES`) | Fees are fixed at this moment (D-004) |
| OMS **delivered** / **returned** | same file | Which orders enter a settlement |
| **COD record** status: Pending → Available → Paid out / Settled | `backend/src/modules/cod/` (`cod-lifecycle.ts`, `cod-records.service.ts`) | Paid out and Settled are locked (D-010) |
| Settlement lines | `backend/src/modules/settlements/` | An order on a line can't be cancelled or deleted (D-041, D-094) |

**Order values used by the money:**
- The COD record is created **at delivery**, from the order's `codAmount`.
- The returned-order fee is charged **at return receipt** (FIN-0081), even when 0 good units come back.

## Rules that must keep holding
- **D-004:** fees are fixed when the order leaves the warehouse. Mistakes are corrected inside the settlement, never by editing the order afterwards.
- **D-007, D-019:** who may do money actions (source of truth: `backend/src/common/auth/finance-level.guard.ts`):
  - **write**: `super_admin`, `wh_manager`, `finance`;
  - **read**: the writers plus `viewer`;
  - **COD read and the Pending/Available switch**: also `wh_operator`;
  - `inventory_controller` and client roles: **no finance access**.
- **D-010, D-094, D-095:** a Paid out or Settled COD is locked; cancel and revert are refused.
- **D-011:** Available → Pending is blocked while the COD is on a settlement line.
- **D-016, D-050 to D-053:**
  - carrier events are classified;
  - unclear events are flagged for staff and never acted on automatically;
  - a per-order switch stops carrier updates.
- **D-023, D-127:** carriers change orders only by enabled webhook; polling only stores events.
- **D-124:** the old money pages stay hidden.
- **FIN-0035:** one carrier cost per order.

## Before opening any PR, prove finance is unchanged
- Run `npm run test:integration:finance` (backend, against a throwaway DB; see file 05). It must be all green, with no test changed unless your decision says so.
- Run the full Playwright flow suite. It includes M4-M16 money flows, such as `m16-scenarios.spec.ts`.
- If your change touches returns, roles or notifications that a money flow uses, add a finance DB case for it in `backend/src/integration-tests/finance/` (pattern: `finance-m16.cases.ts`, test names start with the FIN id or the issue id).
