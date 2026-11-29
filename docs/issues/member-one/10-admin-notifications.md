# Admin notifications

| | |
|---|---|
| Owner | Member 1 |
| Priority (from the PDF) | 3 |
| PDF source | Row 16, part 2 |
| Why this owner | Requires knowing every place where these events happen. |

## Client's wording (Arabic)

> ربط إشعارات الأدمن بحالات (تم التسليم، تم الإرجاع، طلب وارد جديد، طلبات بحاجة الموافقة).

## Requirement

Notify admins on: delivered, returned, new inbound order, orders needing approval.

## What the code does today

- `backend/src/modules/notifications/notifications.service.ts` has pending-approval notices called from inbound and outbound services.
- No notification call was found in `oms/`, `oms-returns/`, `shipping/` or the client OMS module.
- `OmsOrderEventsService` only writes event rows; it does not publish events.

## What to do

- Add the missing triggers once per event, covering manual, scan and carrier paths.
- Add links in `notification-links.ts`.

## Files

- `backend/src/modules/notifications/`, `backend/src/modules/oms/`, `backend/src/modules/oms-returns/`, `backend/src/modules/shipping/`, `backend/src/modules/inbound/`, `frontend/src/modules/notifications/`

## Done when

- Each of the four events produces exactly one notification.

## Merge order and conflicts

- Do after issues 01-03, which move the status code.

## Questions to settle before coding

- Does "new inbound order" mean inbound goods orders, or new incoming customer orders?
