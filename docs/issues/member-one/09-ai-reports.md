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

## Status

Implemented on branch `feat/m1-09-ai-reports` (pending user browser verification & PR to `develop`).

### Decisions & Scope Agreed With Owner
1. **No AI File Importing Dependency:** Member 2's AI file importing was explicitly dropped. Issue 09 implements its own independent, reusable AI provider abstraction (`backend/src/modules/ai-providers/`) strictly scoped to AI Reports.
2. **Replaced Old Reports UI Completely:** Removed the legacy 19-report UI and replaced `/reports` with a clean 2-destination internal navigation bar: **Reports** (`/reports`) and **API Keys** (`/reports/api-keys`, strictly `super_admin`-only).
3. **API Keys & Priority Ordering (`SuperAdminGuard`):**
   - Extensible provider catalog supporting **Google Gemini**, **Groq**, **Anthropic**, **OpenAI**, and **Custom (OpenAI-compatible)** endpoints.
   - Encrypted at rest with **AES-256-GCM** (`AiProviderSecretService` backed by `EncryptionService`), masked previews only (`AIza••••1234`), edit preserves existing secret when key field is left blank, real `Test Connection` with optional model discovery, drag-and-drop + keyboard priority reordering persisted to PostgreSQL (`POST /api/reports/providers/reorder`), and bounded priority fallback on failure.
4. **Secure Read-Only Reporting API (`ReportingQueryService`):**
   - Strict Zod allowlist of 14 safe business entities (`oms_orders`, `oms_order_lines`, `outbound_orders`, `inbound_orders`, `current_stock`, `inventory_ledger`, `return_orders`, `oms_returns`, `cod_records`, `invoices`, `carrier_shipments`, `warehouse_tasks`, `cycle_counts`, `settlements`, `products`) with zero customer PII / auth / credential fields.
   - Executes inside `withTenantRls` + `SET LOCAL TRANSACTION READ ONLY` + `SET LOCAL statement_timeout = '10000'`, enforces tenant isolation via `CompanyAccessService`, aggregates/minimizes data in-backend before sending to any LLM, and defends against prompt injection.
5. **Built-in Reports, Custom AI Chat, Templates & File Exports:**
   - 9 real-schema built-in reports (*Best-Selling Products*, *Outbound Orders Performance*, *Inbound Orders Summary*, *Returns Analysis*, *COD Summary*, *Revenue by Client*, *Inventory Movement Analysis*, *Warehouse Productivity*, *Shipping Performance*) + custom reusable templates (**Built-in Reports** vs **My Custom Reports**).
   - Multi-turn Custom AI Chat (`AiReportChatService`) refines a validated `draftSpecJson` without ever running DB queries or generating files during chat turns; requires an explicit **Generate** click and supports **Save This Report Type**.
   - Real downloadable **PDF** (`PdfService.renderHtml` + embedded Arabic/Latin `Cairo.ttf` + conditional data-backed SVG charts), **Excel (XLSX)** (`ExcelJS` multi-sheet Summary + Report Data + embedded PNG chart + formula-injection neutralization), and **CSV** (UTF-8 BOM + formula neutralization), stored under `storage/ai-reports` with 30-day retention & history table.
6. **Lightweight Hybrid Speech-to-Text (`SttService`, <500 MB RAM):**
   - Option A hybrid mode: external lightweight `AI_STT_ENDPOINT` → local quantized `whisper-tiny` (`ggml-tiny-q5_1.bin`, ~150–250 MB RAM) if installed → audio-capable configured provider fallback (Groq Whisper / OpenAI Whisper / Gemini audio), with graceful error handling and editable transcript in the chat box.

### Schema, CI & Conflict-Free Boundaries
- **Additive migration:** `backend/prisma/migrations/20270128120000_m1_09_ai_reports/migration.sql` (`ai_provider_configs`, `ai_report_templates`, `ai_report_runs`, `ai_report_chat_sessions`).
- **Member 2 compatibility preserved:** `m2-01-warehouse-filter.unit.spec.ts` passes untouched (23/23). `csv-export.ts` preserved for `receiving-utils.ts`.
- **CI gates (additive-only, Playwright kept local-only):**
  - Backend unit & security: `backend/src/modules/ai-providers/m1-09-ai-providers.unit.spec.ts`, `backend/src/modules/ai-reports/m1-09-ai-reports-security.unit.spec.ts`.
  - Backend PostgreSQL DB integration (`backend-db` CI job): `npm run test:integration:m1-09` (`backend/src/integration-tests/m1-09-ai-reports.integration.ts`).
  - Frontend unit (`frontend` CI job): `frontend/src/lib/m1-09-ai-reports-helpers.unit.spec.ts`.
  - Local-only Playwright UX (excluded from CI): `frontend/e2e/local/m1-09-ai-reports.spec.ts`.
