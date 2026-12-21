import type { InboundOrderStatus } from '../api/inbound';
import type { InboundExecutionPlan, OrderExecutionMode } from './execution-plan';

/**
 * P-008 (client 2026-12-19): the products and quantities of an inbound order change only before
 * approval (same rule as the backend). After approval the edit page locks them.
 */
export function inboundLinesEditable(status: InboundOrderStatus | null | undefined): boolean {
  return status === 'draft' || status === 'pending_approval';
}

export type InboundPlanUpdateBody = {
  executionMode: OrderExecutionMode;
  executionPlan?: InboundExecutionPlan;
  expectedArrivalDate: string;
  notes?: string;
  lines?: Array<{ productId: string; expectedQuantity: number }>;
};

/** The edit page's "Save plan" body: the lines are sent only while they can change. */
export function inboundPlanUpdateBody(args: {
  linesEditable: boolean;
  executionMode: OrderExecutionMode;
  executionPlan?: InboundExecutionPlan;
  expectedArrivalDate: string;
  notes?: string;
  lines: Array<{ productId: string; expectedQuantity: number }>;
}): InboundPlanUpdateBody {
  const { linesEditable, lines, ...rest } = args;
  return linesEditable ? { ...rest, lines } : rest;
}
