-- P-007 (client 2026-12-22): the client's default for sorting and grouping the orders of its settlement PDF,
-- { "sort", "dir", "group" }. NULL = the standard order. Additive only.
ALTER TABLE companies ADD COLUMN settlement_pdf_layout JSONB;
