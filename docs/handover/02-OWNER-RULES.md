# 2. Owner rules (all in force; break none)

## Data and environments
1. **Never connect to production or staging.** Work only against the local demo stack, or a throwaway database you create and drop yourself.
2. **Never print personal data** (names, phones, addresses). Report counts only.
3. **The historical database is read-only evidence.** Never run seeds, migrations, repair scripts or fixtures against it.
4. **Never run** `docker system prune -a`, `docker volume prune` or `docker compose down -v` on the `emdad-demo` project. Its volumes must be kept.
5. Don't modify `D:\Emdadsy-finance-knowledge\FINANCE-KNOWLEDGE.md`, if it exists on the machine.

## Tests and CI
6. **CI gates and tests are only ever ADDED to.** Never delete, skip, loosen or weaken an existing test or CI job. That includes the finance tests (names starting `FIN-`), the Playwright flows and other people's tests.
   - If your issue **deliberately** changes a behaviour, update that test's expectation to the new rule.
   - Mark the change in the test with the issue and decision (for example `M1-06 (D-132)`) and list it in the PR.
7. **Local first.** Run every suite locally and get it green **before** pushing, including the **full** Playwright flow suite (`bash .github/scripts/e2e-flows.sh`). Don't push and wait for GitHub CI to tell you; CI is only the final gate.
8. **Test what the user actually clicks.** Trace every button to the service it calls, and test that path, not only helper functions.
9. **Write tests first and see them fail**, then implement.
10. **Browser-check every fix.** After each issue, click through the checklist yourself in the browser on the demo (page → steps → expected result) before saying it works.

## Git and PRs
11. Branch from the latest `origin/develop`, one branch per issue. **PRs target `develop`, never `main`.** Don't merge your own PR unless the owner tells you to; merge only when **every** CI job is green and the branch is up to date with `develop`.
12. Commit messages end with: `Co-Authored-By: Claude <noreply@anthropic.com>` (or your model's line).
13. PR descriptions end with: `🤖 Generated with [Claude Code](https://claude.com/claude-code)`.
14. Database changes go through a Prisma migration in `backend/prisma/migrations/` (see `docs/CI-CD.md`; the CI "Migration guard" checks them). Never drop enum values or columns that hold old data.

## Decisions and questions
15. **Ask the owner very few questions:** 0 to 5 per issue, as simple choices. For everything else, take the **safer** option given in the docs.
    - Record each decision you take in `docs/finance/DECISIONS.md` (next free D-number after D-132; check `develop` and open PRs to avoid clashes).
    - Anything destructive or irreversible on real data: don't do it; ask.
16. **Finance is future-first.** The settlement system is built for future data; old data is converted later, never the reverse.
    - Never bring back the hidden old money pages.
    - Never build read-only "legacy" views or compatibility paths for them.
17. **Reply in English**, even if the owner writes Arabic.

## How to finish each issue (owner's format)
At the end of each issue, give the owner:
1. A **test checklist**: page → steps → expected result.
2. **What's left**: for this issue, and for the whole remaining list.

Also rebuild the demo containers (`docker compose up -d --build` for the changed services) so the owner can test the new version.

## Machine notes (shared Windows machine)
- **Docker:** about 8 GB RAM. Run **one heavy Docker job at a time**: backend jest, a second stack, Playwright, image builds.
- **Queue script:** if `D:\Emdadsy-work\queue.sh` exists, wrap heavy steps with it:
  - `bash D:/Emdadsy-work/queue.sh run docker <your-name> -- <command>`
  - `queue.sh status` shows the slots.
  - A killed job leaves a stale lock: `queue.sh release docker <name>`.
- **Docker errors:** if `docker ps` returns HTTP 500, Docker Desktop crashed. Stop and tell the owner.
- **Git Bash path rewriting:** it rewrites paths like `/w` into Windows paths. Use `MSYS_NO_PATHCONV=1` for `docker run -w /…` (the e2e script already does).
