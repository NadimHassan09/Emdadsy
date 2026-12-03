-- D-030 (leader review): finance_missing_values used the shared fn_is_internal_role(), which leaves out
-- viewer and inventory_controller; with FORCE row-level security a marker written while such an
-- action runs was refused. Its three policies are recreated with fn_finance_is_internal_role()
-- (Milestone 8 migration), whose role list is exactly the app's INTERNAL_ROLES. No data changes.
CALL apply_finance_rls_policies('finance_missing_values');
