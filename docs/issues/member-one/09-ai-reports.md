# AI-powered reports

| | |
|---|---|
| Owner | Member 1 |
| Priority (from the PDF) | 3 |
| PDF source | Row 16, part 1 |
| Why this owner | Needs knowledge of the existing reports, the data behind them and who may see it. |

## Client's wording (Arabic)

> استبدال قسم التقارير بنظام تقارير مدعوم بالذكاء الاصطناعي.

## Requirement

Replace the reports section with an AI-powered report system.

## What the code does today

- Reports: `frontend/src/pages/reports/`, `backend/src/modules/reports/`. No AI provider is integrated in the backend.

## What to do

- Agree the scope and which questions it must answer.
- Reuse the AI service Member 2 creates (member-two/04).
- Enforce company scoping and role permissions on all data sent or returned.

## Files

- `backend/src/modules/reports/`, `frontend/src/pages/reports/`, `frontend/src/router.tsx`

## Done when

- Answers match the existing reports on test data; no cross-company data.

## Merge order and conflicts

- Start after member-two/04 merges.

## Questions to settle before coding

- Which provider, who pays, and may customer names, phones and addresses be sent to it?
- Remove the old reports or keep them beside the new ones?
