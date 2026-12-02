/**
 * FIN-0211: every new finance tenant table. Each one must carry the standard row-level security
 * policies (apply_rls_policies + ENABLE + FORCE) and is reached through withTenantRls.
 * A unit test fails when a `finance_*` table is added to the schema without being listed here,
 * and the finance database suite proves a client principal sees only its own company's rows.
 */
export const FINANCE_RLS_TABLES = ['finance_missing_values'] as const;
