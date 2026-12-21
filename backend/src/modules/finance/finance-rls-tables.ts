/**
 * FIN-0211: every new finance tenant table. Each one must carry the standard row-level security
 * policies (apply_rls_policies + ENABLE + FORCE) and is reached through withTenantRls.
 * A unit test fails when a `finance_*` table is added to the schema without being listed here,
 * and the finance database suite proves a client principal sees only its own company's rows.
 */
export const FINANCE_RLS_TABLES = ['finance_missing_values'] as const;

/**
 * Milestone 8 (D-030): the company-scoped billing tables carry the same row-level security.
 * The unit guard fails when the Milestone 8 migration creates a table with `company_id` that is
 * not listed here; the client allow-list (FIN-0003) still applies on top.
 */
export const BILLING_RLS_TABLES = ['billing_plan_fee_rules', 'billing_plan_changes', 'order_fee_snapshots'] as const;

/**
 * Milestone 10 part A (D-070): settlements, their lines and their history carry the same finance
 * row-level security. The unit guard fails when the Milestone 10 migration creates a table with
 * `company_id` that is not listed here.
 */
export const SETTLEMENT_RLS_TABLES = ['settlements', 'settlement_lines', 'settlement_events'] as const;

/** D-151: differences of orders edited after they were settled; same finance row-level security. */
export const ORDER_EDIT_RLS_TABLES = ['order_edit_corrections'] as const;

/** D-030: tables whose policies use fn_finance_is_internal_role() (the app's full internal role list). */
export const FINANCE_POLICY_TABLES = [...FINANCE_RLS_TABLES, ...BILLING_RLS_TABLES, ...SETTLEMENT_RLS_TABLES, ...ORDER_EDIT_RLS_TABLES] as const;
