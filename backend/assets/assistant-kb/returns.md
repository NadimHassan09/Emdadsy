# Returns

Keywords: return, receive return, confirm return receipt, undo return, rollback, arrange return, express return, partial receipt, damaged, quarantine, scrap.

## Two kinds of returns
OMS Returns (OMS group) handle e-commerce orders. Outbound Order Returns (WMS group) handle returns of warehouse outbound orders and are separate from OMS returns.

## Arrange a return
On a Delivered order press Arrange return. One click creates a return for every unit still with the customer and the order becomes Return Pending Receipt. Stock does not move yet. It is not offered when the COD is already settled. Create return and Express Return on the OMS Returns page do the same for chosen lines.

## Receive and confirm
When the parcel is back, press Confirm return receipt (order page, list row menu or batch row menu). A form starts at the full quantity: enter the good quantity per line, and the remainder is damaged and goes to quarantine (preselected) or scrap. Good units go to the Returns location. The order becomes Return Received. Money does not change because of the damaged split. Confirm by Scan (QR) confirms many.

## Undo
On a Return Received order Super admin can press Undo confirmed return. Rollback to Out for Delivery (reship with the original carrier) and Rollback to Ready to Ship restore the earlier stage. The damaged stock moves are reversed too.

## Failed delivery
Record failed attempt only adds a movement entry. Return pending receipt is a deliberate action by staff; no status switches by itself.

## What clients see
The client portal shows Good and Damaged quantities per line, never the quarantine or scrap choice.
