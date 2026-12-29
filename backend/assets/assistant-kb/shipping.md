# Shipping: carriers, fees, waybills and shipment movement

Keywords: carrier, shipping company, manual shipping, shipping fee, price calculator, fee group, waybill, webhook, stop carrier updates, shipment movement, add movement entry, failed attempt, change carrier.

## Carriers
Sidebar, Shipping Companies (Super admin and Admin). It lists the carriers (for example Babel Express and Sila). Each carrier has a Webhook updates switch. Switching it off (a reason is required) means the carrier's updates are stored in the movement log but never change an order.

## Manual shipping
In Shipping details choose Manual Shipping when no carrier is used. The order shows the Manual Shipping tag. A carrier can only be changed before handover to the carrier, and only when the old carrier has confirmed the shipment is cancelled.

## Shipping Fee Rates and the price calculator
Sidebar, Shipping Fee Rates (Super admin only). Press Add rate group and follow four steps: Rate details, Choose destinations, Weight policy, Review. A neighborhood rate overrides a city rate, a city rate overrides a governorate rate, and a client rate beats a global rate at the same level. Global Weight and Currency Settings holds the shared weight policy. Test a delivery price checks which group applies to a destination and weight (preview only). Where no rate is set, the fee is 0 and the order appears in Needs attention. A started weight or unit step is charged in full.

## Currencies
An order is in USD or in SYP. Shipping fee rates are kept in dollars; for a SYP order the client sees the fee in SYP, as an estimate until the settlement. Carrier costs can be in either currency too, whatever the order is in. Amounts in two currencies are never added together. Clients never see carrier costs; on SYP orders only a super admin sees them.

## Waybills
Open an order and press the waybill button, or tick orders and press Download waybills or Print waybills. Orders not yet Ready for Shipping, or cancelled, are skipped with the reason. After a carrier change the waybill shows the new carrier and tracking number.

## Shipment movement
The order page has a Shipment Movement box with the carrier updates in EMDAD labels. Add movement entry lets staff pick a movement and add a private comment (staff only). Adding an entry never changes the order status. Nothing changes the main status by itself: a failed delivery attempt is only a movement entry and the order stays Out for Delivery. The OMS Orders list has an Out for Delivery filter with All in delivery and With failed attempt. At the set number of contact failures staff are notified and the order is flagged for follow-up (Mark followed up clears it).

## Stop carrier updates for one order
Use the Stop carrier updates switch on the carrier events card of the order page.

## Clients and carriers
Clients never see the carrier name, code or staff comments.
