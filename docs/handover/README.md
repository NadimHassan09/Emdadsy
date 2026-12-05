# Handover: start here

These files carry the full working context of the previous Claude session (the "leader") to a new agent
that starts with no memory. Read them **in this order** before touching code:

| # | File | What it gives you |
|---|---|---|
| 1 | [01-PROJECT-CONTEXT.md](01-PROJECT-CONTEXT.md) | What the product is, the stack, the repo, the people, and what has been done so far |
| 2 | [02-OWNER-RULES.md](02-OWNER-RULES.md) | Every rule the owner set. These are **hard rules**; break none of them |
| 3 | [03-FINANCE-SAFETY.md](03-FINANCE-SAFETY.md) | What the finance system depends on, and what your changes must never touch |
| 4 | [04-YOUR-TASKS.md](04-YOUR-TASKS.md) | Your three issues (M1-03, M1-05, M1-06): the approved safe form, code facts, tests, order |
| 5 | [05-HOW-TO-RUN-AND-TEST.md](05-HOW-TO-RUN-AND-TEST.md) | Local stack, logins, every test suite, the browser flows, CI, PR flow |
| — | [INIT-PROMPT.md](INIT-PROMPT.md) | The prompt the owner pastes into the new session (kept here for reference) |

Then read the source documents these files point to. They are the source of truth, and they win over this
summary if the two ever disagree:
- `docs/issues/REMAINING-WORK-AGREED.md`: the approved safe forms of the remaining issues.
- `docs/finance/DECISIONS.md`: every decision, D-001 to D-132. Yours are **D-128, D-129, D-132**.
- The issue files `docs/issues/member-one/03-…`, `05-…`, `06-…`.

Written 2026-12-05, when `develop` was at `83c202d`. Before starting, run `git log origin/develop` and read
anything newer: other work may have merged since.
