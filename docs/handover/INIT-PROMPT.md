# Initialization prompt for the new agent

Open a new Claude Code session at the root of the Emdadsy repository (`D:\Emdadsy` or a fresh clone) and
paste everything inside the box.

```text
You are joining the EMDAD 3PL WMS/OMS project (GitHub NadimHassan09/Emdadsy) with no prior context.
A previous Claude session led this work and wrote its full context into the repo for you. Your job is
to build three client issues, M1-05, M1-03 and M1-06, in the SAFE form the owner already approved,
without damaging the finance (settlements) system that was just rebuilt.

STEP 1: load the context. Do not write any code yet.
1. git fetch origin. Work from the latest origin/develop.
   Run `git log --oneline -15 origin/develop` and note anything newer than commit 83c202d.
2. Read, in order:
   docs/handover/README.md
   01-PROJECT-CONTEXT.md
   02-OWNER-RULES.md
   03-FINANCE-SAFETY.md
   04-YOUR-TASKS.md
   05-HOW-TO-RUN-AND-TEST.md
3. Read the sources they point to:
   - docs/issues/REMAINING-WORK-AGREED.md (all of it, especially sections 1, 2, 5, 6, 7);
   - docs/finance/DECISIONS.md: at least D-004, D-007, D-010, D-011, D-016, D-019, D-023, D-041,
     D-051, D-052, D-094, D-124, D-126, D-127, D-128, D-129, D-131, D-132;
   - docs/issues/member-one/03-auto-failed-delivery.md, 05-one-click-return-and-partial-receipt.md,
     06-roles-and-permissions.md;
   - docs/issues/TESTING-RULE.md.
4. Save the owner rules from 02-OWNER-RULES.md into your own persistent memory, so they survive
   context compaction.
5. Verify in the code every "code fact" listed in 04-YOUR-TASKS.md, for all three issues: the files,
   functions, guards, DTOs and the M1-01b movement labels. Note anything that changed or is wrong.

STEP 2: report back to me before coding:
- Your understanding of each issue's approved safe form, in your own words, and what is NOT being
  built and why.
- What finance depends on, and why your plan for each issue can't change settlement results.
- The files you expect to touch per issue, and any overlap with GUEST72's open work (M1-07, M2-02 PR 2b).
- Anything in the handover that no longer matches the code.
- Your test list per issue (unit, DB integration, vitest, Playwright).
- At most 5 questions, as simple choices, only if truly blocking. For everything else take the safer
  option the docs give, and record it as a new decision after D-132.

STEP 3: after I confirm, build in this order: M1-05, then M1-03, then M1-06 (last). One branch and one
PR per issue, into develop.
For each issue:
- tests first, seen failing;
- implementation;
- every local suite green, including the full `bash .github/scripts/e2e-flows.sh`;
- rebuild the demo and walk the checklist yourself in the browser;
- then push and open the PR;
- then give me the checklist (page -> steps -> expected) and what is left.

Hard rules (details in 02-OWNER-RULES.md):
- PRs target develop, never main.
- Never delete, skip or weaken an existing test or CI job; only add.
- Never connect to production or staging. Never print personal data.
- Never `docker compose down -v` or prune the emdad-demo project.
- A movement entry never changes the order status, and nothing switches status automatically.
- Never bring back the hidden old billing pages.
- Money fields are filtered in the API, not only hidden in the UI.
- Reply in English.
```
