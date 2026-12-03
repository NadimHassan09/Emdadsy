import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

import { INTERNAL_ROLES } from '../../common/prisma/tenant-rls';
import { BILLING_RLS_TABLES, FINANCE_POLICY_TABLES, FINANCE_RLS_TABLES, SETTLEMENT_RLS_TABLES } from './finance-rls-tables';

const prismaDir = join(__dirname, '..', '..', '..', 'prisma');

function allMigrationsSql(): string {
  const dir = join(prismaDir, 'migrations');
  return readdirSync(dir, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => {
      try {
        return readFileSync(join(dir, d.name, 'migration.sql'), 'utf8');
      } catch {
        return '';
      }
    })
    .join('\n');
}

describe('FIN-0211 finance tables keep tenant isolation', () => {
  it('FIN-0211 every finance_* table in the schema is listed for row-level security', () => {
    const schema = readFileSync(join(prismaDir, 'schema.prisma'), 'utf8');
    const mapped = [...schema.matchAll(/@@map\("(finance_[a-z_]+)"\)/g)].map((m) => m[1]).sort();
    expect(mapped).toEqual([...FINANCE_RLS_TABLES].sort());
  });
  it('FIN-0211 every listed table gets the standard policies, ENABLE and FORCE in a migration', () => {
    const sql = allMigrationsSql();
    for (const t of FINANCE_RLS_TABLES) {
      expect(sql).toContain(`CALL apply_rls_policies('${t}')`);
      expect(sql).toContain(`ALTER TABLE ${t} ENABLE ROW LEVEL SECURITY`);
      expect(sql).toContain(`ALTER TABLE ${t} FORCE ROW LEVEL SECURITY`);
    }
  });
});

describe('FIN-0211 Milestone 8 billing tables keep tenant isolation', () => {
  it('FIN-0211 every company-scoped table created by Milestone 8 is listed for row-level security', () => {
    const dir = join(prismaDir, 'migrations');
    const m8 = readdirSync(dir).find((d) => d.endsWith('_finance_m8_billing_plan'));
    expect(m8).toBeDefined();
    const sql = readFileSync(join(dir, m8!, 'migration.sql'), 'utf8');
    const scoped = [...sql.matchAll(/CREATE TABLE ([a-z_]+) \(([\s\S]*?)\n\);/g)]
      .filter((m) => /\bcompany_id\s+UUID\s+NOT NULL/.test(m[2]))
      .map((m) => m[1])
      .sort();
    expect(scoped).toEqual([...BILLING_RLS_TABLES].sort());
  });
  it('FIN-0211 every listed billing table gets the standard policies, ENABLE and FORCE in a migration', () => {
    const sql = allMigrationsSql();
    for (const t of BILLING_RLS_TABLES) {
      expect(sql).toContain(`CALL apply_finance_rls_policies('${t}')`);
      expect(sql).toContain(`ALTER TABLE ${t} ENABLE ROW LEVEL SECURITY`);
      expect(sql).toContain(`ALTER TABLE ${t} FORCE ROW LEVEL SECURITY`);
    }
  });
});

describe('FIN-0092 Milestone 10 settlement tables keep tenant isolation', () => {
  it('FIN-0092 every company-scoped table created by Milestone 10 part A is listed for row-level security', () => {
    const dir = join(prismaDir, 'migrations');
    const m10 = readdirSync(dir).find((d) => d.endsWith('_finance_m10a_settlements'));
    expect(m10).toBeDefined();
    const sql = readFileSync(join(dir, m10!, 'migration.sql'), 'utf8');
    const scoped = [...sql.matchAll(/CREATE TABLE ([a-z_]+) \(([\s\S]*?)\n\);/g)]
      .filter((m) => /\bcompany_id\s+UUID\s+NOT NULL/.test(m[2]))
      .map((m) => m[1])
      .sort();
    expect(scoped).toEqual([...SETTLEMENT_RLS_TABLES].sort());
  });
  it('FIN-0092 every settlement table gets the finance policies, ENABLE and FORCE in a migration', () => {
    const sql = allMigrationsSql();
    for (const t of SETTLEMENT_RLS_TABLES) {
      expect(sql).toContain(`CALL apply_finance_rls_policies('${t}')`);
      expect(sql).toContain(`ALTER TABLE ${t} ENABLE ROW LEVEL SECURITY`);
      expect(sql).toContain(`ALTER TABLE ${t} FORCE ROW LEVEL SECURITY`);
    }
  });
});

describe('FIN-0211 finance policies know every internal role of the app', () => {
  it('FIN-0211 the finance policy role list is exactly the app internal roles', () => {
    const sql = allMigrationsSql();
    const defs = [...sql.matchAll(/FUNCTION fn_finance_is_internal_role\(\)[\s\S]*?IN\s*\(([^)]*)\)/g)];
    expect(defs.length).toBeGreaterThan(0);
    const latest = defs[defs.length - 1][1];
    const roles = [...latest.matchAll(/'([a-z_]+)'/g)].map((m) => m[1]).sort();
    expect(roles).toEqual([...INTERNAL_ROLES].sort());
  });
  it('FIN-0211 every finance and billing table uses the finance policies', () => {
    const sql = allMigrationsSql();
    for (const t of FINANCE_POLICY_TABLES) expect(sql).toContain(`CALL apply_finance_rls_policies('${t}')`);
  });
});
