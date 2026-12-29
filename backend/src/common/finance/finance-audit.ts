import { Prisma } from '@prisma/client';

import { redactSecretsForStorage } from '../audit/audit-log-redaction.util';
import { AuthPrincipal } from '../auth/current-user.types';

/**
 * FIN-0006: one audit pattern for every financial change.
 * The audit row is written inside the same transaction as the change, so a change without its
 * audit row cannot be saved (unlike the best-effort operational audit).
 * Each row keeps who (actor), when (created_at), why (reason), and the state before and after.
 */
export const FINANCE_AUDIT_ACTIONS = {
  COD_STATUS_CHANGED: 'finance.cod.status_changed',
  COD_ADJUSTED: 'finance.cod.adjusted',
  MISSING_VALUE_CORRECTED: 'finance.missing_value.corrected',
  // Milestone 8: a plan created with its company (FIN-0061) and a plan price change (FIN-0068).
  PLAN_CREATED: 'finance.plan.created',
  PLAN_CHANGED: 'finance.plan.changed',
  SHIPPING_FEE_ADJUSTED: 'finance.shipping_fee.adjusted',
  CARRIER_COST_ADJUSTED: 'finance.carrier_cost.adjusted',
  // D-111: a fee fixed without a plan rule, fixed once the rule was added.
  FEE_FIXED_AFTER_RULE: 'finance.fee.fixed_after_rule',
  // Milestone 7: stock of a cancelled order put back after the goods came back (FIN-0193).
  OMS_CANCEL_STOCK_RESTORED: 'finance.oms.cancel_stock_restored',
  // Milestone 10 part A: settlements (FIN-0092, FIN-0098).
  SETTLEMENT_CREATED: 'finance.settlement.created',
  SETTLEMENT_STATUS_CHANGED: 'finance.settlement.status_changed',
  // D-143: the money amounts of a settlement line edited by an admin (always with a reason).
  SETTLEMENT_LINE_AMOUNTS_EDITED: 'finance.settlement.line_amounts_edited',
  // D-174: a special exchange rate for one settlement, or back to the global one.
  SETTLEMENT_SPECIAL_RATE_CHANGED: 'finance.settlement.special_rate_changed',
  // D-175: one currency of a settlement was paid.
  SETTLEMENT_CURRENCY_PAID: 'finance.settlement.currency_paid',
  // P-007: the client's default for sorting and grouping its settlement PDF.
  SETTLEMENT_PDF_LAYOUT_SAVED: 'finance.settlement.pdf_layout_saved',
} as const;

export type FinanceAuditAction = (typeof FINANCE_AUDIT_ACTIONS)[keyof typeof FINANCE_AUDIT_ACTIONS];

/** Manual corrections must say why. */
const REASON_REQUIRED = new Set<string>([
  FINANCE_AUDIT_ACTIONS.COD_ADJUSTED,
  FINANCE_AUDIT_ACTIONS.MISSING_VALUE_CORRECTED,
  FINANCE_AUDIT_ACTIONS.SHIPPING_FEE_ADJUSTED,
  FINANCE_AUDIT_ACTIONS.CARRIER_COST_ADJUSTED,
  FINANCE_AUDIT_ACTIONS.SETTLEMENT_LINE_AMOUNTS_EDITED,
]);

export type FinanceAuditActor =
  | Pick<AuthPrincipal, 'id' | 'email' | 'role'>
  | { system: string };

export type FinanceAuditInput = {
  action: FinanceAuditAction;
  resourceType: string;
  resourceId: string;
  companyId: string | null;
  reason?: string | null;
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
};

export type FinanceAuditRow = {
  actorId: string | null;
  actorEmail: string;
  actorName: string;
  actorRole: string;
  companyId: string | null;
  action: string;
  resourceType: string;
  resourceId: string;
  previousState: Record<string, unknown> | null;
  newState: Record<string, unknown>;
};

/** Builds and checks the row; throws when a required part is missing. */
export function buildFinanceAuditRow(actor: FinanceAuditActor, input: FinanceAuditInput): FinanceAuditRow {
  if (!input.action.startsWith('finance.')) throw new Error('Finance audit action must start with "finance.".');
  if (!input.resourceType?.trim() || !input.resourceId?.trim()) {
    throw new Error('Finance audit needs the changed record (type and id).');
  }
  if (!input.before && !input.after) throw new Error('Finance audit needs the state before or after.');
  const reason = input.reason?.trim() || null;
  if (REASON_REQUIRED.has(input.action) && !reason) {
    throw new Error(`Finance audit ${input.action} needs a reason.`);
  }
  const isSystem = 'system' in actor;
  const email = isSystem ? `${actor.system}@system.local` : actor.email ?? `user-${actor.id}@unknown.local`;
  return {
    actorId: isSystem ? null : actor.id,
    actorEmail: email,
    actorName: isSystem ? actor.system : email,
    actorRole: isSystem ? 'system' : actor.role,
    companyId: input.companyId,
    action: input.action,
    resourceType: input.resourceType,
    resourceId: input.resourceId,
    previousState: input.before,
    newState: { ...(input.after ?? {}), reason },
  };
}

/** Writes the audit row in the caller's transaction. */
export async function recordFinanceAudit(
  tx: Prisma.TransactionClient,
  actor: FinanceAuditActor,
  input: FinanceAuditInput,
): Promise<void> {
  const row = buildFinanceAuditRow(actor, input);
  const json = (v: unknown) => (v ? JSON.stringify(redactSecretsForStorage(v)) : null);
  await tx.$executeRaw(Prisma.sql`
    INSERT INTO audit_logs (
      actor_id, actor_email, actor_name, actor_role, company_id,
      action, resource_type, resource_id, previous_state, new_state
    ) VALUES (
      ${row.actorId}::uuid, ${row.actorEmail}, ${row.actorName}, ${row.actorRole}, ${row.companyId}::uuid,
      ${row.action}, ${row.resourceType}, ${row.resourceId}::uuid,
      ${json(row.previousState)}::jsonb, ${json(row.newState)}::jsonb
    )`);
}
