# Questions for the project owner (Member 2)

Only Member 2's issues, and only what neither the client's wording, the code nor the production
data can answer. Every other point was decided in [member-two/PLAN.md](member-two/PLAN.md).
Member 1 raises their own questions.

Both questions are about **M2-04, the AI correction of the Excel import**. The other Member 2
issues need no answer to start.

## Answered (owner, 2026-11-29)

**Q1. Which AI provider, on whose account, and what monthly budget?**
**Google Gemini.** The client has a Gemini subscription and will paste their own API key into the
system, so the account and the spending are the client's. The import keeps working without AI
when no key is set.
Still open for later: where exactly the key is entered (admin settings or client portal) and who
may change it.

**Q2. May customer names, phone numbers and addresses be sent to that provider?**
**No.** Names, phone numbers, emails, addresses and anything that identifies the client must not
be sent to Gemini. Our server removes them **before** the request; we do not rely on the provider
to drop them. The AI may see dates, quantities, product names, values and city names.
For the import this means the AI sees only dates, column names, product names and city /
neighbourhood names; the existing validation still decides what is accepted.
