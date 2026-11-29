# WhatsApp button for admins

| | |
|---|---|
| Owner | Member 2 |
| Priority (from the PDF) | 2 |
| PDF source | Row 12 |
| Why this owner | A small UI component with a fixed message. |

## Client's wording (Arabic)

> زر واتساب السريع للأدمن: إضافة أيقونة واتساب على معلومات الزبون تفتح رسالة ثابتة جاهزة للأدمن تتضمن: (لديك طلب خارج من مستودعات إمداد + الاسم + العنوان + تفاصيل المنتج).

## Requirement

A WhatsApp icon on the customer information that opens a prepared message: "لديك طلب خارج من مستودعات إمداد" + name + address + product details.

## What the code does today

- Customer details are in `frontend/src/pages/OmsOrderDetailPage.tsx` (address text about lines 589-614). No WhatsApp button exists in the admin panel.
- Phone helpers: `shared/lib/recipient-contact.ts`.

## What to do

- Create a new component that builds a `https://wa.me/<number>?text=...` link (international number, digits only, URL-encoded text).
- Handle a missing phone.

## Files

- New file `frontend/src/components/oms/WhatsAppButton.tsx`
- `frontend/src/pages/OmsOrderDetailPage.tsx`: one import and one line of JSX only

## Done when

- The link opens with correct Arabic text and number.

## Merge order and conflicts

- Member 1 also edits `OmsOrderDetailPage.tsx`. Keep your change to those two lines.
