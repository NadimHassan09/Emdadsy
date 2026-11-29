# Questions for the project owner

Only questions about business rules or client intent are here: things that are not in the code
or the data. Everything we could check or decide ourselves is already settled in each member's
plan. Answer by number (for example "Q3: once per list").

## Warehouses (M2-01)

**Q1.** Production has two warehouses: `WH-001` "Emdad Logistics Warehouse", which holds all the
stock, and `new` "M YOUSSEF Samarli", which is empty. Which one is Aleppo and which is Damascus?
Does the Damascus warehouse still need to be created? Is "M YOUSSEF Samarli" a real warehouse?

**Q2.** Today every warehouse screen (receiving, picking, transfers, counts…) works on one
warehouse only. Does the client need only to **see** stock per warehouse on the Inventory page,
or also to **receive and ship from Damascus**? The second is a much larger project that is not in
the issue list.

## Scanning and COD (M2-09, M1-02)

**Q3.** When staff scan several orders to change their status: should they confirm **once for
the whole scanned list** ("Apply Delivered to 12 orders?"), or **after every scan**?

**Q4.** After an order is delivered or its COD is paid out, may anyone undo it? If yes, who
(super admin only?), and must they write a reason? Today anyone can, and paid-out records have
been reverted 12 times in production.

## Waybills (M2-07)

**Q5.** The client wants waybills for any selected order, "not only when ready". For an order
that is **not confirmed yet** (no carrier, no tracking number), should we print an EMDAD label
marked "not confirmed"? And for a **cancelled** order: print a label marked "cancelled", or
never print one?

**Q6.** Should clients also be able to download waybills from the client portal, or admins only?

## AI (M2-04, M1-09)

**Q7.** Which AI provider should we use, on whose account, and is there a monthly budget?

**Q8.** May customer names, phone numbers and addresses be sent to that provider? If not, the
AI will only see dates, column headers, product names and city names.

**Q9.** For the simpler Excel template: which columns does the client want removed or merged?
Should the headers be Arabic, English or both?

## Shipment statuses (M1-01, M1-03)

**Q10.** Babel's "arrived at transfer point" maps to either "arrived at departure centre" or
"arrived in delivery city". How does the client tell the two apart: by Babel's hub, by the
destination city, or by the order of events?

**Q11.** When an admin adds a manual status (for example "customer phone off"), does it change
the order's main status, or only add a line to the movement log?

**Q12.** How many failed contact attempts move an order to Failed Delivery automatically, within
what period, and must they be in a row?

**Q13.** Does "delivery postponed by agreement" count as a failure, reset the count, or neither?

## Bugs and returns (M1-04, M1-05)

**Q14.** Which errors does the client see on the Cycle Count and Returns screens? Please send,
for each: which screen, what they clicked, which user, and a screenshot of the message.

**Q15.** When a return arrives with damaged items, where do the damaged items go: a scrap
location, written off, or only recorded on the return?

## Roles and editing (M1-06, M1-07)

**Q16.** Which data counts as "collection data" to hide from some roles: COD amounts, shipping
fees, invoices, order totals?

**Q17.** The client may edit an order "before approval". Does that include orders the client has
already confirmed that are waiting for admin approval?

**Q18.** When an admin changes the carrier but the old carrier refuses to cancel its shipment,
what should happen: stop the change, or change anyway and leave the old shipment for manual
follow-up?

**Q19.** May order lines (products, quantities) still be edited after picking has started?

## Dashboards, reports, notifications, billing (M1-08 to M1-11)

**Q20.** Which date "closes" an order for the dashboard filter: the delivered, returned or
cancelled date (each order's own final date), or something else?

**Q21.** Should the old reports be removed when the AI reports arrive, or kept beside them?

**Q22.** "Notify on new inbound order": does that mean goods arriving at the warehouse, or new
customer orders coming in?

**Q23.** Net credit and debit in Billing: on the admin screen, the client screen, or both? What
is netted: invoices, payments, COD?
