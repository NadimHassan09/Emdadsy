import { apiClient } from './apiClient';

export type ClientSettlementStatus = 'issued' | 'settled' | 'cancelled';

export type ClientSettlementSummary = {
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
};

export type ClientSettlementListItem = {
  id: string;
  number: string;
  status: ClientSettlementStatus;
  currency: 'USD';
  reference: string | null;
  issuedAt: string | null;
  settledAt: string | null;
  cancelledAt: string | null;
  summary: ClientSettlementSummary;
};

export type ClientSettlementLine = {
  id: string;
  kind: 'oms' | 'inbound' | 'outbound' | 'subscription' | 'custom' | 'correction' | 'carry_forward';
  orderNumber?: string | null;
  title?: string | null;
  description?: string | null;
  cod?: string | null;
  codFee?: string | null;
  codFeePercent?: string | null;
  fulfillmentFee?: string | null;
  shippingFee?: string | null;
  amount?: string | null;
  net: string;
  reason?: string;
  referenceSettlementNumber?: string | null;
  shippingFeeAdjustment?: { from: string | null; to: string; reason: string };
};

export type ClientSettlementDetail = ClientSettlementListItem & { lines: ClientSettlementLine[] };

export type ClientPlanRates = {
  active: boolean;
  currency: 'USD';
  cycleLengthDays: number;
  fixedSubscriptionFee: string;
  omsOrderFee: string;
  codFeePercent: string;
  inboundOrderFee: string;
  outboundOrderFee: string;
  updatedAt: string;
} | null;

export type ShippingFeeChange = { from: string | null; to: string; reason: string; at: string };

export const ClientSettlementsService = {
  async list(): Promise<ClientSettlementListItem[]> {
    const { data } = await apiClient.get<ClientSettlementListItem[]>('/settlements');
    return data;
  },
  async get(id: string): Promise<ClientSettlementDetail> {
    const { data } = await apiClient.get<ClientSettlementDetail>(`/settlements/${id}`);
    return data;
  },
  async myPlan(): Promise<ClientPlanRates> {
    const { data } = await apiClient.get<ClientPlanRates>('/billing/plan');
    return data;
  },
  async shippingFeeHistory(omsOrderId: string): Promise<ShippingFeeChange[]> {
    const { data } = await apiClient.get<ShippingFeeChange[]>(`/oms/orders/${omsOrderId}/shipping-fee-history`);
    return data;
  },
};

export function usd(value: string | number | null | undefined): string {
  if (value == null || value === '') return '—';
  const n = Number(value);
  if (!Number.isFinite(n)) return '—';
  return `${n < 0 ? '−' : ''}$${Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export const SETTLEMENT_STATUS_TEXT: Record<ClientSettlementStatus, { en: string; ar: string; tone: 'info' | 'success' | 'danger' }> = {
  issued: { en: 'Issued — awaiting payment', ar: 'صادرة — بانتظار الدفع', tone: 'info' },
  settled: { en: 'Settled', ar: 'مسوّاة', tone: 'success' },
  cancelled: { en: 'Cancelled', ar: 'ملغاة', tone: 'danger' },
};
