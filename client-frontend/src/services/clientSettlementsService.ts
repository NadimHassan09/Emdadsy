import { apiClient } from './apiClient';

/** Milestone 11 (FIN-0141, FIN-0142): the client's settlements. Client sign: + = Emdad owes you. */
export type ClientSettlementStatus = 'issued' | 'settled' | 'cancelled';
export type WhoOwes = 'emdad_owes_client' | 'client_owes_emdad' | 'even';
export type TableKey = 'oms' | 'inbound' | 'outbound' | 'subscription' | 'other';

export type ClientSettlement = {
  id: string;
  number: string;
  status: ClientSettlementStatus;
  periodFrom: string | null;
  periodTo: string | null;
  issuedAt: string | null;
  settledAt: string | null;
  cancelledAt: string | null;
  cancelReason: string | null;
  paymentReference: string | null;
  codTotal: string;
  chargesTotal: string;
  adjustmentsTotal: string;
  net: string;
  whoOwes: WhoOwes;
};

export type ClientStatementRow = {
  id: string;
  lineType: string;
  table: TableKey;
  description: string;
  codAmount: string;
  fulfillmentFee: string;
  shippingFee: string;
  codFee: string;
  subscriptionFee: string;
  adjustment: string;
  net: string;
  reason: string | null;
  /** Owner 2026-12-07: shown in the per-type tables (recipient on OMS orders only). */
  recipient?: string | null;
  products?: string | null;
  orderStatus?: string | null;
};

export type ClientStatement = {
  audience: 'client';
  summary: { codCollected: string; charges: string; adjustments: string; net: string; whoOwes: WhoOwes };
  overview: { lineCount: number; byTable: Array<{ key: TableKey; count: number; net: string }>; net: string };
  cod: { rows: Array<{ id: string; description: string; codAmount: string; codFee: string }>; total: string; codFeeTotal: string };
  fees: { fulfillment: string; shipping: string; codFee: string; subscription: string; total: string };
  tables: Array<{ key: TableKey; columns: string[]; rows: ClientStatementRow[]; net: string }>;
  reconciles: boolean;
};

export type ClientSettlementDetail = ClientSettlement & {
  statement: ClientStatement;
  events: Array<{ action: string; reason: string | null; lineId: string | null; createdAt: string }>;
};

export async function fetchClientFinanceFeatures(): Promise<{ settlementsEnabled: boolean }> {
  try {
    const r = await apiClient.get<{ settlementsEnabled: boolean }>('/finance-features');
    return r.data;
  } catch {
    return { settlementsEnabled: false };
  }
}

export async function fetchClientSettlements(): Promise<ClientSettlement[]> {
  const r = await apiClient.get<{ items: ClientSettlement[] }>('/settlements');
  return r.data.items;
}

export async function fetchClientSettlement(id: string): Promise<ClientSettlementDetail> {
  const r = await apiClient.get<ClientSettlementDetail>(`/settlements/${id}`);
  return r.data;
}

/** FIN-0218: the client's Excel (or CSV) of one settlement. */
export async function downloadClientSettlement(id: string, number: string, format: 'xlsx' | 'csv' = 'xlsx'): Promise<void> {
  const res = await apiClient.get(`/settlements/${id}/export`, { params: { format }, responseType: 'blob' });
  const blob = new Blob([res.data], {
    type: format === 'csv' ? 'text/csv;charset=utf-8' : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  const url = window.URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `settlement-${number}.${format}`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.URL.revokeObjectURL(url);
}

/** P-007: the client's settlement as an A4 PDF, the same file staff send. */
export async function fetchClientSettlementPdf(id: string, lang: 'ar' | 'en'): Promise<{ blob: Blob; fileName: string }> {
  const res = await apiClient.get<Blob>(`/settlements/${id}/pdf`, { params: { lang }, responseType: 'blob' });
  // The UTF-8 name: the plain one has no Arabic letters.
  const name = /filename\*=UTF-8''([^;]+)/i.exec(String(res.headers['content-disposition'] ?? ''))?.[1];
  return { blob: res.data, fileName: name ? decodeURIComponent(name) : 'settlement.pdf' };
}

/** What the client reads: + = Emdad owes you. */
export function clientOwesText(net: string, whoOwes: WhoOwes, isArabic: boolean): string {
  const abs = net.replace(/^-/, '');
  if (whoOwes === 'even') return isArabic ? 'لا مستحقات' : 'Nothing owed';
  if (whoOwes === 'emdad_owes_client') return isArabic ? `إمداد تدين لك بـ $${abs}` : `Emdad owes you $${abs}`;
  return isArabic ? `أنت تدين لإمداد بـ $${abs}` : `You owe Emdad $${abs}`;
}

export const CLIENT_SETTLEMENT_STATUS_LABEL: Record<ClientSettlementStatus, { en: string; ar: string }> = {
  issued: { en: 'Issued', ar: 'صادرة' },
  settled: { en: 'Settled', ar: 'مسددة' },
  cancelled: { en: 'Cancelled', ar: 'ملغاة' },
};
