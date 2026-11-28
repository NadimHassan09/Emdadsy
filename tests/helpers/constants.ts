import { createHash } from 'node:crypto';

const basePassword = process.env.QA_PASSWORD ?? process.env.QA_SUPERADMIN_PASSWORD ?? '';
/** Deterministic across Playwright workers; derived, never a literal. */
const derivedNewUserPassword = `Qa-${createHash('sha256').update(`qa-new-user:${basePassword}`).digest('hex').slice(0, 12)}-A1`;

/** Staging-only QA constants — never use production URLs. */
export const STAGING = {
  adminUrl: process.env.ADMIN_BASE_URL ?? 'https://staging-admin.emdadsy.com',
  clientUrl: process.env.CLIENT_BASE_URL ?? 'https://staging-client.emdadsy.com',
  apiDirect: process.env.STAGING_API_DIRECT ?? 'http://127.0.0.1:3001',
  companyId: '00000000-0000-4000-8000-000000000001',
  companyIdAlt: '00000000-0000-4000-8000-000000000002',
  warehouseId: '', // resolved at runtime from API
  /** From env only — never commit a credential literal. */
  password: basePassword,
  /** Min 8 chars required for user creation API */
  newUserPassword: process.env.QA_NEW_USER_PASSWORD ?? derivedNewUserPassword,
} as const;

export const USERS = {
  superAdmin: { email: 'superadmin@emdad.example', role: 'super_admin' },
  manager: { email: 'manager@emdad.example', role: 'wh_manager' },
  clientAdmin: { email: 'client@acme.example', role: 'client_admin' },
  /** Created at runtime by role-coverage tests if missing */
  operator: { email: 'qa-operator@emdad.example', role: 'wh_operator' },
} as const;
