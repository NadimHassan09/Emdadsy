# Assistant knowledge base

Folder read by the AI assistant (`backend/src/modules/ai-assistant`). It is read-only reference text, never code.

- `index.md` lists the manual files. PR 3 fills the manual; PR 1 ships only a small starter set.
- Any other `*.md` file in this folder is searched by the "search the manual" tool. Answers show the source file name.
- `system-map.md` is NOT part of the manual search. Only the developer investigation report (super admin) reads it.

Rules for writing manual files:

- Plain Markdown, one topic per file, short sections with a `##` heading each.
- No customer names, phone numbers, emails, passwords, keys or real order data. Use made-up examples.
- Money questions point to Settlements. Never point to the hidden old billing pages.
- After an order leaves the warehouse, price, product and quantity cannot be edited.
