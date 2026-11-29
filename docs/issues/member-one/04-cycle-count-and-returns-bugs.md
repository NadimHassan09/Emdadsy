# Fix errors on Cycle Count and Returns screens

| | |
|---|---|
| Owner | Member 1 |
| Priority (from the PDF) | 1 |
| PDF source | Row 5 |
| Why this owner | The errors are not listed; finding them requires knowing how these screens should behave. |

## Client's wording (Arabic)

> إصلاح نوافذ الجرد والمرتجعات: معالجة الأخطاء البرمجية في شاشة الجرد الدوري (Cycle Count) وشاشة المرتجعات العادية (Returns).

## Requirement

Fix the programming errors on the Cycle Count screens and the normal Returns screens.

## What the code does today

- Cycle count pages: `frontend/src/pages/cycle-count/` (list, detail, execute, my tasks); API in `backend/src/modules/cycle-count/`.
- Normal returns pages: `frontend/src/pages/returns/` (routes `/returns...`); API in `backend/src/modules/returns/`. Online (OMS) returns are separate.
- **The PDF names no specific error, and none was reproduced during this analysis.**

## What to do

- Ask the client for the failing steps or screenshots.
- Reproduce on staging with `QA-` data, fix, add a test for each bug.

## Files

- `frontend/src/pages/cycle-count/`, `frontend/src/pages/returns/`, `backend/src/modules/cycle-count/`, `backend/src/modules/returns/`

## Done when

- Each reported error is reproduced, fixed and covered by a test.

## Merge order and conflicts

- Do before or together with issue 05, which uses the same returns service.

## Questions to settle before coding

- What exactly fails, on which screen, with which user?
