import { api } from './client';

/** Milestone 10 part A: settlements (behind the server switch FINANCE_SETTLEMENTS_ENABLED). */
export type SettlementStatus = 'draft' | 'issued' | 'settled' | 'cancelled';
export type WhoOwes = 'emdad_owes_client' | 'client_owes_emdad' | 'even';

export type SettlementLine = {
  id: string;
  lineType: 'oms_order' | 'inbound_order' | 'outbound_order' | 'subscription_cycle' | 'custom' | 'correction';
  sourceType: string | null;
  sourceId: string | null;
  description: string;
  occurredAt: string | null;
  codAmount: string;
  fulfillmentFee: string;
  shippingFee: string;
  codFee: string;
  subscriptionFee: string;
  adjustment: string;
  carrierCost: string | null;
  margin: string | null;
  net: string;
  reason: string | null;
  correctsLineId: string | null;
  shippingFeeEdited: boolean;
  sourceChangedAt: string | null;
  sourceChange: string | null;
  removedAt: string | null;
  removeReason: string | null;
};

export type SettlementEvent = {
  id: string;
  action: string;
  reason: string | null;
  lineId: string | null;
  details: Record<string, unknown> | null;
  actorId: string | null;
  createdAt: string;
};

export type Settlement = {
  id: string;
  companyId: string;
  number: string;
  status: SettlementStatus;
  periodFrom: string | null;
  periodTo: string | null;
  notes: string | null;
  codTotal: string;
  chargesTotal: string;
  adjustmentsTotal: string;
  /** Client view: + = Emdad owes the client. */
  net: string;
  /** Admin view: + = the client owes Emdad. */
  adminAmount: string;
  whoOwes: WhoOwes;
  paymentReference: string | null;
  createdAt: string;
  issuedAt: string | null;
  settledAt: string | null;
  cancelledAt: string | null;
  cancelReason: string | null;
  company?: { id: string; name: string };
  lineCount?: number;
};

export type SettlementDetail = Settlement & { lines: SettlementLine[]; events: SettlementEvent[] };

export type SettlementsPage = { items: Settlement[]; total: number; page: number; limit: number };

export const SettlementsApi = {
  features() {
    return api.get<{ settlementsEnabled: boolean }>('/finance/features').then((r) => r.data);
  },
  list(params: { companyId?: string; status?: SettlementStatus; page?: number; limit?: number }) {
    const clean = Object.fromEntries(Object.entries(params).filter(([, v]) => v !== '' && v !== undefined));
    return api.get<SettlementsPage>('/finance/settlements', { params: clean }).then((r) => r.data);
  },
  get(id: string) {
    return api.get<SettlementDetail>(`/finance/settlements/${id}`).then((r) => r.data);
  },
  create(body: { companyId: string; periodFrom?: string; periodTo?: string; notes?: string }) {
    return api.post<SettlementDetail>('/finance/settlements', body).then((r) => r.data);
  },
  addCustomLine(id: string, body: { description: string; amount: string; reason: string }) {
    return api.post<SettlementDetail>(`/finance/settlements/${id}/custom-lines`, body).then((r) => r.data);
  },
  addCorrectionLine(id: string, body: { correctsLineId: string; amount: string; reason: string; description?: string }) {
    return api.post<SettlementDetail>(`/finance/settlements/${id}/correction-lines`, body).then((r) => r.data);
  },
  removeLine(id: string, lineId: string, reason?: string) {
    return api.post<SettlementDetail>(`/finance/settlements/${id}/lines/${lineId}/remove`, { reason }).then((r) => r.data);
  },
  editShippingFee(id: string, lineId: string, body: { shippingFee: string; reason: string }) {
    return api.patch<SettlementDetail>(`/finance/settlements/${id}/lines/${lineId}/shipping-fee`, body).then((r) => r.data);
  },
  applySourceChange(id: string, lineId: string, reason: string) {
    return api
      .post<SettlementDetail>(`/finance/settlements/${id}/lines/${lineId}/apply-source-change`, { reason })
      .then((r) => r.data);
  },
  refresh(id: string) {
    return api.post<SettlementDetail>(`/finance/settlements/${id}/refresh`).then((r) => r.data);
  },
  issue(id: string) {
    return api.post<SettlementDetail>(`/finance/settlements/${id}/issue`).then((r) => r.data);
  },
  settle(id: string, paymentReference: string) {
    return api.post<SettlementDetail>(`/finance/settlements/${id}/settle`, { paymentReference }).then((r) => r.data);
  },
  cancel(id: string, reason: string) {
    return api.post<SettlementDetail>(`/finance/settlements/${id}/cancel`, { reason }).then((r) => r.data);
  },
};
