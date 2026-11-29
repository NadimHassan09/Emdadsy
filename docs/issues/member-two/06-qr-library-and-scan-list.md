# New QR library and list of consecutive scans

| | |
|---|---|
| Owner | Member 2 |
| Priority (from the PDF) | 2 |
| PDF source | Row 13, scanning part |
| Why this owner | Library replacement and UI state inside three components. |

## Client's wording (Arabic)

> المسح المتتالي عبر QR وتحديث المكتبة: استبدال مكتبة الـ QR بمكتبة أسهل، وعند مسح عدة طلبيات متتالية يتم تجميعها وعرضها تحت بعضها في قائمة واحدة بدلاً من إبقاء آخر طلبية فقط.

## Requirement

Replace the QR library with an easier one. When several orders are scanned in a row, list them all one under another instead of keeping only the last.

## What the code does today

- `html5-qrcode` is used in exactly three files: `frontend/src/components/BarcodeScanModal.tsx`, `frontend/src/components/oms/OmsOrderScanSearchModal.tsx`, `frontend/src/components/ConfirmReturnByScanModal.tsx`.
- The scanners read QR and several 1D barcode formats, and are used on many warehouse pages.

## What to do

- Replace the library keeping every barcode format and each component's props unchanged.
- Show an accumulated list of scans and their results inside the modal, without duplicates.
- Test camera and hardware (keyboard) scanners on desktop and phone.

## Files

- The three component files, `frontend/package.json` and lockfile

## Done when

- All pages that scan still work; ten consecutive scans show ten rows.

## Merge order and conflicts

- Do not edit the pages that use the modals; their scan handlers are changed in issue 09, after this one.
