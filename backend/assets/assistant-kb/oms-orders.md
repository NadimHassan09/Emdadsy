# OMS orders (e-commerce orders)

Keywords: OMS, order, batch, group of orders, create order, approve, reject, cancel, revert cancellation, undo cancellation, bulk, group by, export, import, waybill, edit order, delete permanently.

## Where to find them
Sidebar, OMS group: OMS Dashboard, OMS Orders, COD, OMS Returns. OMS Orders is the list; open a row to see the order page. New orders come from the client portal or the New order button (Import brings many at once).

## Batches (groups of orders)
There is no Batches page. A batch is a label on a set of orders in the OMS Orders list. Its orders can be at any status, and an order can be in several batches.
- Create: select orders, press Create batch, type a name if you want one (optional). The batch gets an ID automatically, such as BATCH-1012.
- Add to existing batch adds the selected orders. They stay in their other batches too.
- Remove from batch takes the selected orders out of one batch. If they are in several, it asks which one. The orders themselves do not change.
- Set Group by to Batch to see each batch as a group, newest first. An order in two batches shows under both. With any other Group by, or None, its batches show as a small label under the order number.
- The Batch filter finds a batch by ID or name and shows only its orders. The status cards then count only that batch. Select all selects the whole batch, and each bulk button acts only on the orders ready for that step.
- When all the selected orders are in the same batch, Batch picking list and Batch packing list download one PDF for the whole batch.

## Statuses
Waiting for Confirmation, Confirmed — Waiting for Admin Approval, Processing, Ready for Shipping, Out for Delivery, Delivered, Return Pending Receipt, Return Received, Cancelled. Inside Processing the warehouse stages are Waiting for picking and Waiting for packing. Inside Ready for Shipping they are Shipping details and Waiting for shipping confirmation.

## Approve or reject
On the order page the buttons Confirm order, Approve and Reject appear by status. Approve moves the order to Processing and starts the warehouse work. An order marked Incomplete Order cannot be approved until the missing data is filled.

## Edit an order
The Edit button on the order page changes with the stage. Before the order leaves the warehouse the full edit is open (products, quantities, address, shipping). Before picking starts, a product or quantity change recalculates the COD from the new lines. After picking starts the products and quantities lock. After the order leaves the warehouse price, product and quantity can never be changed. Only a shipping fee correction (with a reason) and, once the order is delivered, an audited COD correction remain. Address, phone and recipient stay as sent to the carrier: add new details as a note in Shipment movement.

## Cancel an order
Cancel order asks for a mandatory reason and then a second confirmation. It is refused if the order is already on a settlement (the message names the settlement). A Delivered order can be cancelled one at a time only, and its COD becomes invalid. The Cancelled list shows a Cancellation reason column.

## Revert a cancellation (undo a cancellation)
On a cancelled order press Revert cancellation. It first shows what will be restored (status, stock reservations, COD) and needs a reason of at least 3 characters. It is refused, with the blockers listed and nothing changed, if the outbound or COD changed since, the stock is no longer available, the carrier cancelled the shipment, or the order was deleted permanently. A client can undo only its own cancellation made before approval.

## Delete permanently
Only Super admin and Admin see Delete permanently, only on a cancelled order, with a mandatory reason. It is refused when the order was on a settlement, its COD is settled, a return exists, a carrier shipment is active or its stock is not restored.

## Bulk actions
Tick rows to get the action bar: Confirm, Cancel, Approve, Process, Mark Picking Complete, Mark Packing Complete, Complete Shipping Details, Ship, Download waybills, Print waybills, Clear selection. Each action works on the eligible rows only and shows a results window listing what was skipped and why. Bulk cancel never includes Delivered orders. Scan buttons (for example Mark delivered by QR) collect scanned orders in a list and change nothing until you press Done, review and Apply.

## Group by
Group by offers City, Client, Product, Carrier and Status. Choose one level, then a second dropdown appears for the next level; None removes a level. Each key is used once.

## Export with ticked rows
Export CSV opens a window to choose the fields, the file type (Excel or CSV) and the header language. If rows are ticked, only those rows are exported; if none are ticked the current filters are exported. The file follows the Group by levels. OMS read-only cannot export.

## Import
Import takes a client, gives the official Excel template, then shows a preview: ready rows, rows needing a choice, rows with errors, auto-fixes and possible duplicates. Only ready rows are imported after you confirm.
