# Settlements (the only place for client money)

Keywords: settlement, statement, payout, net, invoice, balance, issue to the client, mark settled, draft, custom line, export, finance dashboard, needs attention, carrier costs, eligible items.

## Where Settlements are
Settlements, settlements list, settlements page.
Sidebar, Settlements (Finance roles). All money questions about clients go here. The old billing, invoice and balance pages are hidden and are not used.

## Settlements: one statement
A settlement is the client's COD minus EMDAD fees (fulfillment, shipping, COD fee, subscription) plus or minus custom lines. It gives one net amount in USD with no carried balance. In the admin view + means the client owes EMDAD and - means EMDAD owes the client; the client portal shows the opposite sign.

## Settlements statuses
Draft (internal, the client cannot see it), Issued (the client sees it and is notified), Settled (final), Cancelled.

## Build one
Choose a client and a period (the last day is included), then press New draft or Build from eligible items. In a draft use Items ready to settle with Add selected, or add a custom line with a description and a reason. An item whose fee is not fixed is left out by the builder. Press Issue to the client. When payment is made enter the Payment reference and press Mark settled (final): this cannot be undone; a later difference goes as a line in the next settlement.

## Views and files
The statement has tabs Overview, COD, Fees, By type and Summary, all with the same total. Export Excel and Printable view are on the page. Finance dashboard shows seven clickable cards of open money counted once. Eligible items lists what can be added.

## Needs attention
Sidebar, Needs attention lists records where a safe default was used (for example a shipping fee of 0) or products missing weight or size. Filter by status, client and field, select rows, enter the value and the reason and press Correct selected.

## Carrier Costs
Staff only: carrier cost and margin per order. Clients never see them.

## Roles
OMS read-only, WMS read-only and Inventory controller never see settlements.
