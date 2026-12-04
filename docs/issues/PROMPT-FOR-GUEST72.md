# Prompt for GUEST72's Claude session

Copy everything inside the box into a new Claude Code session opened at the root of the Emdadsy repository.

```text
You are taking over the last open client issues in the EMDAD 3PL WMS/OMS repo (NadimHassan09/Emdadsy).
The owner already decided HOW each one must be built, in a safer form that protects the finance
system that was just rebuilt (Finance milestones M1-M16, docs/finance/).

Step 1: gather context. Do not write code yet.
- git fetch, then read docs/issues/REMAINING-WORK-AGREED.md on the latest origin/develop. It is the
  source of truth and wins over the older issue files.
- Then read the issue files it links (docs/issues/member-one/01, 02, 03, 05, 06, 07, 11 and
  docs/issues/member-two/02), docs/issues/README.md and docs/issues/TESTING-RULE.md.
- Read docs/finance/DECISIONS.md: at least every D-number the document cites. Then read
  docs/finance/TARGET.md and the latest entries of docs/finance/PROGRESS-LOG.md.
- Verify in the code the facts the document relies on, especially:
  - oms-outbound-sync.service.ts: dispatch sets OMS "shipped";
  - shipping-tracking.service.ts: STATUS_PROGRESS_RANK and every place that sets failed_delivery;
  - finance/eligibility/eligibility-rules.ts: what finance reads;
  - cod/cod-records.service.ts voidForDeliveryRevert;
  - FIN-0219 / FIN-0220 status in docs/finance/tree/problem-tree.json.

Step 2: report back to me, before any coding.
- Your understanding of each section.
- The 5 shipment-movement conditions in your own words.
- Every file that reads or writes OMS 'shipped' or 'failed_delivery', with your plan for each.
- What finance depends on, and why your plan does not change it.
- Anything in the document that no longer matches the code.
- Your proposed PR order (the document suggests one).
Ask me only real blocking questions. For everything else, take the safer option the document gives.

Step 3: after I confirm, build one issue per branch and per PR into develop. Hard rules:
- Never main.
- Never delete, skip or weaken an existing test or CI job, including FIN-… tests and the
  Playwright flows. Only add. If a behaviour changes on purpose, update that test to the new rule
  and say so in the PR.
- Run all suites locally first, including bash .github/scripts/e2e-flows.sh and
  npm run test:integration:finance. CI is only the final gate.
- Never connect to production. Never print personal data.
- Never bring back the hidden old billing pages.
- Movement entries never change the main order status.
- Nothing switches to failed automatically.
```
