# Roles and what each can see

Keywords: roles, permissions, who can see, who can edit, read only, money hidden, access, cannot see COD, menu missing.

## The fixed roles
The Users page offers these internal roles: Super admin, Admin, Worker, Accountant (finance), Inventory controller, Viewer (read only), OMS read-only and WMS read-only. Client users are Client admin and Client staff and use the client portal, not the admin site.

## Menu follows the role
The sidebar shows only the pages a role may open. A missing menu entry means the role has no access, not that something is broken. Open the Users page to check which role a person has.

## Who sees what
- Super admin and Admin: everything operational, Clients, Forms, Users, Backups, Shipping Companies. Only Super admin opens Shipping Fee Rates and the API keys tab of Reports.
- Worker: the warehouse floor and OMS pages. A Worker can switch a COD between Pending and Available and nothing else in finance. A Worker cannot revert a delivery.
- Accountant (finance) and Viewer: read the finance pages (Settlements, Carrier Costs, Audit logs). Writing in finance (Needs attention, issuing a settlement, reverting a delivery) is for Super admin, Admin and Accountant. Viewer never writes.
- Inventory controller: warehouse and OMS pages, and never sees money values.
- OMS read-only: sees only the OMS area (OMS Dashboard, OMS Orders, Batches, OMS Returns), plus Dashboard and Notifications. Never writes, never sees money, cannot export.
- WMS read-only: sees only the warehouse area (Inbound, Outbound, Inventory, Tasks, Cycle count, Outbound Order Returns, Products, Locations, Warehouses). Never writes, never sees money, cannot export.

## Money is hidden by design
OMS read-only, WMS read-only and Inventory controller never receive COD amounts, fees, order totals, unit prices, carrier costs or settlements. The server removes these values, so they are not just hidden on screen. Money questions for everyone else go to Settlements.
