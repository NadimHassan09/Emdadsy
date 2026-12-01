# Simpler Excel template with AI correction

| | |
|---|---|
| Owner | Member 2 |
| Priority (from the PDF) | 3 |
| PDF source | Row 14 |
| Why this owner | Contained in the import module and two upload windows; mostly integration engineering. |

## Client's wording (Arabic)

> تطوير شيت الإكسل بالذكاء الاصطناعي: تبسيط قالب Excel وتفادي أخطاء التاريخ والكلمات باستخدام الذكاء الاصطناعي لمعالجتها وتحويلها تلقائياً، مع إتاحة مراجعة وتعديل العناوين قبل التأكيد النهائي.

## Requirement

Simplify the Excel template, use AI to fix date and wording errors automatically, and let the user review and edit addresses before final confirmation.

## What the code does today

- Template and columns: `backend/src/modules/client-portal/order-import/import-template-xlsx.ts`, `oms-client-import.schema.ts`.
- Pipeline: `spreadsheet.parse.ts` → `order-import.grouping.ts` → `oms-client-import.validation.ts` → `oms-client-import.service.ts`.
- Upload windows: `client-frontend/src/components/ClientOrderImportModal.tsx`, `frontend/src/components/oms/OmsOrdersImportModal.tsx`.
- No AI provider is integrated yet.

## What to do

- Build one reusable AI service in its own folder (`backend/src/modules/ai/`); Member 1 reuses it.
- AI only proposes corrections; the existing validation still decides what is accepted.
- Add a review step with editable addresses before saving.
- Keep the key in environment variables (add the name to `.env.example`); work without AI if it is missing.

## Files

- `backend/src/modules/client-portal/order-import/`, new `backend/src/modules/ai/`, `backend/src/app.module.ts` (register the module)
- The two upload windows

## Done when

- Files with bad dates and misspellings are corrected and shown for review; nothing saves before confirmation; works with AI switched off.

## Merge order and conflicts

- Start after issue 08 merges (it changes the address rule in `oms-client-import.service.ts`).
- You own dependency and lockfile changes; Member 1 tells you before adding a package.

## Questions to settle before coding

- Which AI provider and key, and may customer names, phones and addresses be sent to it? Ask the owner before sending real data.

## Status

Finished without AI (decided with the owner for v1):

- Part 1: online orders import only from the EMDAD Excel template, with drop-down lists for governorate, city, neighborhood and payment, and a 3-column ship date.
- Part 2: a preview before anything is saved. Each order is ready, needs a choice, or has errors; every problem is listed. Address names that got around the drop-downs are corrected or offered as choices (only under their parent; names of 4 letters or fewer are never guessed). Payment words are mapped. Possible duplicates are flagged. Only ready orders are created on confirm.
- AI correction is left for later; the owner's chatbot-to-Excel idea is tracked separately.
