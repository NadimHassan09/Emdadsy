import { api } from './client';

export type SettlementStatus = 'draft' | 'issued' | 'settled' | 'cancelled';
export type LineKind = 'oms' | 'inbound' | 'outbound' | 'subscription' | 'custom' | 'correction' | 'carry_forward';

export type SettlementSummary = {
  totalCod: string;
  totalCodFees: string;
  omsFees: string;
  inboundFees: string;
  outboundFees: string;
  shippingFees: string;
  subscriptionFees: string;
  customAmounts: string;
  carriedForward: string;
  totalFees: string;
  net: string;
  lineCount: number;
  carrierCostsUsd?: string;
  shippingMarginUsd?: string;
  carrierCostMissing?: number;
};

export type SettlementLine = {
  id: string;
  kind: LineKind;
  orderId: string | null;
  omsOrderId: string | null;
  invoiceId: string | null;
  referenceSettlementId: string | null;
  referenceSettlementNumber: string | null;
  orderNumber: string | null;
  title: string | null;
  description: string | null;
  basis: 'cod' | 'returned' | 'prepaid' | null;
  preCutover: boolean;
  cod: string | null;
  codFee: string | null;
  codFeePercent: string | null;
  fulfillmentFee: string | null;
  shippingFee: string | null;
  amount: string | null;
  net: string;
  reason: string | null;
  flags: string[];
  notes: string[];
  shippingFeeAdjustment: { from: string | null; to: string; reason: string } | null;
  carrierName?: string | null;
  carrierCostUsd?: string | null;
  carrierCostOriginal?: string | null;
  carrierCostCurrency?: string | null;
  shippingMargin?: string | null;
  marginStatus?: 'ok' | 'loss' | 'missing';
};

export type AttentionItem = { orderId: string; orderNumber: string | null; reason: string };

export type SettlementDetail = {
  id: string;
  number: string;
  status: SettlementStatus;
  currency: 'USD';
  companyId: string;
  companyName: string;
  summary: SettlementSummary;
  lines: SettlementLine[];
  needsAttention: AttentionItem[];
  blockers?: string[];
  negativeHandling: 'collected' | 'carry_forward' | null;
  reference: string | null;
  settleReason: string | null;
  cancelReason: string | null;
  createdAt: string;
  issuedAt: string | null;
  settledAt: string | null;
  cancelledAt: string | null;
};

export type SettlementListItem = {
  id: string;
  number: string;
  status: SettlementStatus;
  companyId: string;
  companyName: string;
  summary: SettlementSummary;
  net: string;
  reference: string | null;
  createdAt: string;
  issuedAt: string | null;
  settledAt: string | null;
  cancelledAt: string | null;
};

export type FinanceDashboard = {
  currency: 'USD';
  codPending: string;
  codAvailableUnsettled: string;
  owedToClients: string;
  owedByClients: string;
  carriedForwardOpen: string;
  unpaidSubscriptions: string;
  draftCount: number;
  issuedCount: number;
};

export type SettlementEvent = {
  id: string;
  action: string;
  reason: string | null;
  actorId: string | null;
  payload: Record<string, unknown>;
  at: string;
};

export const SettlementsApi = {
  async dashboard(companyId?: string): Promise<FinanceDashboard> {
    const { data } = await api.get<FinanceDashboard>('/settlements/dashboard', { params: companyId ? { companyId } : {} });
    return data;
  },
  async list(params: { companyId?: string; status?: SettlementStatus; limit?: number; offset?: number } = {}) {
    const { data } = await api.get<{ items: SettlementListItem[]; total: number; limit: number; offset: number }>(
      '/settlements',
      { params },
    );
    return data;
  },
  async get(id: string): Promise<SettlementDetail> {
    const { data } = await api.get<SettlementDetail>(`/settlements/${id}`);
    return data;
  },
  async history(id: string): Promise<SettlementEvent[]> {
    const { data } = await api.get<SettlementEvent[]>(`/settlements/${id}/history`);
    return data;
  },
  async create(companyId: string, idempotencyKey: string): Promise<SettlementDetail> {
    const { data } = await api.post<SettlementDetail>('/settlements', { companyId, idempotencyKey });
    return data;
  },
  async addCustomLine(id: string, body: { title: string; description?: string; amount: number; reason: string }) {
    const { data } = await api.post<SettlementDetail>(`/settlements/${id}/lines`, body);
    return data;
  },
  async editLine(id: string, lineId: string, body: { field: 'codFee' | 'fulfillmentFee' | 'shippingFee'; amount: number; reason: string }) {
    const { data } = await api.post<SettlementDetail>(`/settlements/${id}/lines/${lineId}/edit`, body);
    return data;
  },
  async refreshLine(id: string, lineId: string) {
    const { data } = await api.post<SettlementDetail>(`/settlements/${id}/lines/${lineId}/refresh`);
    return data;
  },
  async removeLine(id: string, lineId: string) {
    const { data } = await api.delete<SettlementDetail>(`/settlements/${id}/lines/${lineId}`);
    return data;
  },
  async issue(id: string) {
    const { data } = await api.post<SettlementDetail>(`/settlements/${id}/issue`);
    return data;
  },
  async settle(id: string, body: { reference: string; reason: string; negativeHandling?: 'collected' | 'carry_forward'; idempotencyKey: string }) {
    const { data } = await api.post<SettlementDetail>(`/settlements/${id}/settle`, body);
    return data;
  },
  async reverse(id: string, reason: string) {
    const { data } = await api.post<SettlementDetail>(`/settlements/${id}/reverse`, { reason });
    return data;
  },
  async cancel(id: string, reason: string) {
    const { data } = await api.post<SettlementDetail>(`/settlements/${id}/cancel`, { reason });
    return data;
  },
  async deleteDraft(id: string) {
    await api.delete(`/settlements/${id}`);
  },
  async waiveSubscription(invoiceId: string, reason: string) {
    const { data } = await api.post(`/settlements/subscription-invoices/${invoiceId}/waive`, { reason });
    return data;
  },
};
