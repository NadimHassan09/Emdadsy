# Questions for the project owner

Only questions that neither the code nor the production data can answer are here. Everything else
was checked and decided; see [DATA-FINDINGS.md](DATA-FINDINGS.md). Answer by number (for example
"Q2: yes").

## Warehouses (M2-01)

**Q1.** The system has one working warehouse, `WH-001`, in Aleppo (Sheikh Najjar), which holds all
the stock. There is no Damascus warehouse. A second record (code `new`) has no locations
and has never been used.
- Does EMDAD have a physical Damascus warehouse with stock today?
- If yes, does the client only need to **see** Damascus stock on the Inventory page, or also to
  **receive and ship from Damascus**? Every warehouse screen works on one warehouse today, so the
  second is a much larger project that is not in the issue list.
- May the unused `new` warehouse record be deactivated?

## Locking statuses (M1-02, M2-09)

**Q2.** Staff often correct a wrong "delivered" status: 96 times so far, almost always a super
admin with a written reason. We propose: after delivery or COD payout the status is locked, and
only a super admin can undo it, with a reason. Do you agree?

Also, client admins have undone their own cancellations 9 times. Should clients keep that right?

## Waybills (M2-07)

**Q3.** The client wants waybills for any selected order. For an order that is **not confirmed
yet** (no carrier, no tracking number), should we print an EMDAD label marked "not confirmed"? And
for a **cancelled** order: print a label marked "cancelled", or never print one?

**Q4.** Should clients also be able to download waybills from the client portal, or admins only?

## AI (M2-04, M1-09)

**Q5.** Which AI provider should we use, on whose account, and is there a monthly budget?

**Q6.** May customer names, phone numbers and addresses be sent to that provider? If not, the AI
will only see dates, column headers, product names and city names.

**Q7.** For the simpler Excel template: which columns does the client want removed or merged?
Should the headers be Arabic, English or both?

**Q8.** Of the current reports, only two are really used: Inventory (41 runs since May) and
Warehouse analysis (31). Every other report was opened once or twice. When the AI reports arrive,
may we remove all the others and keep these two?

## Shipment statuses (M1-01, M1-03)

**Q9.** When an admin adds a manual status (for example "customer phone off"), does it change the
order's main status, or only add a line to the movement log?

**Q10.** Babel almost never reports failed contact attempts: only 28 "no answer" updates in more
than 1,100 shipments. Automatic Failed Delivery will therefore mostly count the entries EMDAD staff
add by hand. How many failed attempts should trigger it, within what period, and must they be in a
row? Does "postponed by agreement" count as a failure, reset the count, or neither?

**Q11.** Babel's tracking marked 166 orders that were really **returned** as "delivered" in their
carrier history (a bug, fixed in M1-01). After the fix, may we correct those 166 orders' carrier
history in production? Their order status is already correct ("returned"); only the movement
history the client sees is wrong.

## Bugs and returns (M1-04, M1-05)

**Q12.** In the production logs we found these Returns errors. Are these the ones the client
means, or are there others?
- 46 times, last on 8 November: a return cannot be created for a product tracked by lot ("requires
  a lotId").
- 10 duplicate return numbers on 11 August.
- A database error on the returns list on 24–25 September.

For **Cycle Count**, the logs show nobody has ever created a count in production; the list was only
opened. What happens when they try: which button, what message? A screenshot, please.

**Q13.** Today every returned item goes back to sellable stock: all 5,617 returned items so far,
none marked damaged. The Aleppo warehouse has no damaged or scrap location. For one-click returns,
where should damaged items go?
- (a) A new "damaged" location: still the client's stock, but not sellable.
- (b) Written off: removed from the client's stock.
- (c) Only recorded on the return.

## Roles and editing (M1-06, M1-07)

**Q14.** Which data counts as "collection data" to hide from some roles: COD amounts, shipping fees,
invoices, order totals?

**Q15.** When an admin changes the carrier but the old carrier refuses to cancel its shipment, what
should happen: stop the change, or change anyway and leave the old shipment for manual follow-up?
(This has never happened yet; no shipment has been replaced so far.)

**Q16.** May order lines (products, quantities) still be edited after picking has started?

## Billing (M1-11)

**Q17.** The finance ledger has never been used (0 transactions). What a client and EMDAD owe each
other today is in two places: COD collected but not yet paid to the client (EMDAD owes the client),
and unpaid invoices (the client owes EMDAD: 36 unpaid today). Is "net credit and debit" this:
**COD owed to the client minus unpaid invoices**, shown per client? On the admin screen, the client
screen, or both?

## For the code owner (whoever deploys production)

**Q18.** Production's database has two migrations whose files are not in the repository:
`20260704140000_final_contracts` and `20260818150000_shipping_method_unset_until_stage`. Who
applied them, and where are the files? Until they are added, a database built from the repository
is not the same as production.
