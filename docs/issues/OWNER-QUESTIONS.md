# Questions for the project owner (Member 2)

Only Member 2's issues, and only what neither the client's wording, the code nor the production
data can answer. Every other point was decided in [member-two/PLAN.md](member-two/PLAN.md).
Member 1 raises their own questions.

Both questions are about **M2-04, the AI correction of the Excel import**. The other Member 2
issues need no answer to start.

**Q1. Which AI provider, on whose account, and what monthly budget?**
We need an account and an API key that we can keep in the server settings. The import works
without AI until then.

**Q2. May customer names, phone numbers and addresses be sent to that provider?**
- **Yes:** the AI can also correct names and addresses. We will choose a plan where the provider
  does not keep the data or train on it.
- **No:** the AI will only see dates, column names, product names and city names. Names, phones
  and addresses stay on our server.
