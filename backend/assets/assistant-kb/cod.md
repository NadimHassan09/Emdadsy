# COD (cash on delivery)

Keywords: COD, cash on delivery, pending, available, settled, invalid, collect, switch, valid total.

## What it is
Sidebar, OMS group, COD. A COD record is created when an order is Delivered. COD counts delivered orders only. A COD is in the currency of its order: US dollars, or new Syrian lira (SYP). The two are never added together: every total shows one amount per currency.

## Statuses
Pending (cash still with the carrier), Available (cash received, ready for a settlement), Settled (closed by a settlement, locked). A record whose delivery was reverted is marked Invalid and is not counted.

## Switch Pending and Available
Staff (including Workers) can switch a COD between Pending and Available only. A confirmation window asks you to press OK only after the cash is really received. Moving Available back to Pending is refused while the record sits on a Draft or Issued settlement: remove it from the settlement first. A Settled record stays locked.

## Page cards and totals
The cards show the real counts per status. The totals strip separates Valid total from Invalid and Settled. Each Settled record links to its settlement. Export Excel, Export CSV and Export PDF follow the filters.

## Revert a delivery
Revert delivery on the order page is for Super admin, Admin and Accountant. While the COD is Available it is refused: move the COD back to Pending first. A Settled COD cannot be reverted; mistakes are corrected inside a settlement. Give a reason, then press Revert to shipped and the order goes back to Out for Delivery.

## Roles
OMS read-only, WMS read-only and Inventory controller never see COD.
