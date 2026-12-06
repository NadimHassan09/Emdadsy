-- M1-06 (D-132, D-136): fixed read-only roles and the user/company check.
-- Additive and safe to run twice.

-- (a) Two fixed roles. Not mapped onto viewer, so they never inherit viewer's finance read.
ALTER TYPE user_role ADD VALUE IF NOT EXISTS 'oms_readonly';
ALTER TYPE user_role ADD VALUE IF NOT EXISTS 'wms_readonly';

-- (h) The old check allowed only four internal roles, so viewer and inventory_controller users could
-- not be created. Every internal role has no client company; client roles must have one.
-- The roles are compared as text: a value added above cannot be used as an enum literal in the same
-- transaction.
ALTER TABLE users DROP CONSTRAINT IF EXISTS chk_user_company_role;
ALTER TABLE users ADD CONSTRAINT chk_user_company_role CHECK (
  (role::text IN ('super_admin', 'wh_manager', 'wh_operator', 'finance', 'viewer', 'inventory_controller', 'oms_readonly', 'wms_readonly')
    AND company_id IS NULL)
  OR
  (role::text IN ('client_admin', 'client_staff') AND company_id IS NOT NULL)
);

-- (k) Row-level security: the internal role lists follow the app's INTERNAL_ROLES
-- (backend/src/common/prisma/tenant-rls.ts), so the read-only roles see every client's rows.
-- Finance tables (D-030): the two new roles are added to fn_finance_is_internal_role().
CREATE OR REPLACE FUNCTION fn_finance_is_internal_role()
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public AS $$
    SELECT current_setting('app.user_role', TRUE) IN
        ('super_admin','wh_manager','wh_operator','finance','viewer','inventory_controller','oms_readonly','wms_readonly');
$$;
-- Older tenant tables (products, stock, ledger, inbound, outbound, ...): fn_is_internal_role() listed
-- only four roles, so viewer and inventory_controller (now creatable) and the new roles would see no
-- rows when row-level security applies. Same list as above. Reads only; the API still refuses writes.
CREATE OR REPLACE FUNCTION fn_is_internal_role()
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public AS $$
    SELECT current_setting('app.user_role', TRUE) IN
        ('super_admin','wh_manager','wh_operator','finance','viewer','inventory_controller','oms_readonly','wms_readonly');
$$;
