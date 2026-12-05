# EMDAD Client Guide (Arabic) — Delivery Report

## Deliverables
- **PDF:** `guide-output/EMDAD-guide-ar.pdf` (38 pages, A4 RTL, embedded IBM Plex Sans Arabic & Inter fonts, selectable Arabic text, clickable/accurate Table of Contents).
- **HTML & Assets:** `guide-output/guide.html`, `guide-output/guide.css`, `guide-output/shots/` (raw + annotated screenshots), `guide-output/data-log.md`.

## Pages per Section
| Section | Pages |
|---|---|
| Cover | 1 |
| How to read this guide & TOC | 2 |
| **Part 1: Operations** | |
| A. Order statuses & shipment movement log | 3–5 |
| B. Logical status order & locks | 6 |
| C. Order editing & carrier change | 7–8 |
| D. Cycle count & Outbound Order Returns | 9 |
| E. Warehouse filter in Inventory | 10 |
| F. Trader portal design & richer orders table | 11–12 |
| G. WhatsApp button | 13 |
| H. Smarter Excel import with review | 14 |
| I · J. Full address on waybill & optional detailed address | 15 |
| K · L. Faster QR scanning with scan list & review | 16–17 |
| M. Bulk waybill download | 18 |
| N. Dashboards that count correctly | 19–20 |
| O. AI reports | 21 |
| P. Admin notifications | 22 |
| **Part 2: Finance module** | |
| F1. The idea in one page (diagram) | 23 |
| F2. COD page (admin) | 24 |
| F3. Billing plan per trader | 25–26 |
| F4. Shipping fees & carrier cost | 27–28 |
| F5. Needs attention | 29 |
| F6. Building a settlement (admin) | 30–31 |
| F7. Trader's view (client portal) | 32–33 |
| F8. Cancelling & reverting orders safely | 34 |
| F9. Permanent deletion of cancelled orders | 35 |
| F10. Finance dashboard | 36 |
| **Part 3 & Reference** | |
| Z. Still in progress | 37 |
| Quick reference ("أين أجد ...؟ / المسار") | 38 |

## Screen Differences vs. Prompt
1. **Admin order detail page & dialogs (Sections B, C, F8, F9):** Several admin order detail UI elements (`Revert delivery`, `Edit`, `Edit OMS Order`, `Cancel order`, `Delete permanently`, `Carrier Costs`) render in English even when the portal language is set to Arabic. The guide cites those exact on-screen labels.
2. **Exact Arabic labels on screen:**
   - Out-for-delivery sub-filters read **الكل قيد التوصيل** and **مع محاولة فاشلة** (prompt noted «كل الخارج للتسليم»).
   - COD statuses read **معلق** (pending), **متاح** (available), **مسوّى** (settled), and **ملغى (أُلغي التسليم)** (invalidated).
   - Settlement statuses read **مسودة** (draft), **صادرة** (issued), **مسددة** (settled), and **ملغاة** (cancelled).
   - Admin Needs Attention is **بحاجة لمراجعة**; Shipping Fee Rates is **تسعيرات الشحن**.
3. **Excel import preview (Section H):** Row-level validation messages (e.g. `Recipient phone is required.`) render in English inside the Arabic modal; auto-fix labels (`كاش ← COD`, `الشام ← دمشق`, `ادلب ← إدلب`) render in Arabic.
4. **Client settlement notifications (Section F7):** In-app notification titles/bodies on issue/settle (`Settlement STL-2026-00019 issued`) are generated in English by the backend.
5. **Finance math verification:** Admin and Client portals reconciled identically for `STL-2026-00019`: COD `$45.00` − fulfillment `$2.00` − COD fee `$0.90` + custom lines `$2.00` (`+$5.00` / `-$3.00`) = **`$44.10`** (`إمداد تدين للعميل بـ $44.10` / `إمداد تدين لك بـ $44.10`).

## Setup E2E Flows Run
- Command: `E2E_PROJECT_NAME=emdad-guide E2E_KEEP_STACK=1 bash .github/scripts/e2e-flows.sh`
- Result: **66 passed, 1 failed** (8.4 min).
- Failed flow: `e2e/flows/m1-cod-staff-rules.spec.ts:32` (`FIN-0210 the COD cards show counts and All statuses is their sum` — `expect(locator).toHaveValue(expected) failed`). Stack remained up as expected.

## Items Partially Shown / Notes
- **Section C (Change carrier):** Because no live carrier shipment is created per Hard Rule #2, carrier-change eligibility rules are explained plainly in text and the order detail / edit screens are shown.
- **Section F2 (Pending → Available confirmation dialog):** The modal did not open on the first automated attempt on `/oms/cod` because of table pagination/filter state, so the confirmation rule is explained in steps while the COD cards, totals strip, Settled link (`STL-2026-00018`), and Invalid flag are shown directly in Figure 33.
- **Section G (WhatsApp):** Captured the WhatsApp icon in the Recipient & shipping card and rendered the exact decoded Arabic `wa.me` message text (without opening WhatsApp Web login or sending any message).

## Cleanup & Git Confirmation
- Throwaway stack `emdad-guide` (4 containers, network, and all 3 volumes) was completely removed with `docker compose down -v --remove-orphans`.
- `guide-output/` was added to `.git/info/exclude`; no application code was modified and nothing was committed to git.
