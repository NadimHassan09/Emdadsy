import type { SettlementPdfLayout } from '../lib/pdf-layout';
import { api } from './client';
import { filenameFromDisposition, saveBlob } from '../lib/download-export';

/** Milestone 10 part A: settlements (behind the server switch FINANCE_SETTLEMENTS_ENABLED). */
export type SettlementStatus = 'draft' | 'issued' | 'settled' | 'cancelled';
export type WhoOwes = 'emdad_owes_client' | 'client_owes_emdad' | 'even';

export type SettlementLine = {
  id: string;
  lineType: 'oms_order' | 'inbound_order' | 'outbound_order' | 'subscription_cycle' | 'custom' | 'correction';
  sourceType: string | null;
  sourceId: string | null;
  currency?: SettlementCurrency;
  /** D-172: on a lira line, for super admins only. */
  feesUsd?: FeesUsd;
  /** The COD this line settles (OMS orders with an Available COD only). */
  codRecordId?: string | null;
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
  /** D-143: amounts an admin edited on the settlement (kept by a refresh). */
  amountOverrides?: Record<string, string> | null;
  sourceChangedAt: string | null;
  sourceChange: string | null;
  removedAt: string | null;
  removeReason: string | null;
};

/** D-143: the money amounts of a line an admin can edit. */
export type LineAmountField = 'codAmount' | 'codFee' | 'fulfillmentFee' | 'shippingFee' | 'carrierCost' | 'subscriptionFee' | 'adjustment';
/** D-176: the typed amounts of a SYP line that can go back to the calculated price. */
export type CalculatedField = Exclude<LineAmountField, 'codAmount' | 'adjustment'>;
export type LineAmountsBody = Partial<Record<LineAmountField, string>> & { calculated?: CalculatedField[]; reason: string };

export type SettlementEvent = {
  id: string;
  action: string;
  reason: string | null;
  lineId: string | null;
  details: Record<string, unknown> | null;
  actorId: string | null;
  /** Only on a special rate (D-174). */
  actorName?: string;
  createdAt: string;
};

/** The totals of one currency. */
export type SettlementMoney = {
  currency: SettlementCurrency;
  codTotal: string;
  chargesTotal: string;
  adjustmentsTotal: string;
  /** Client view: + = Emdad owes the client. */
  net: string;
  /** Admin view: + = the client owes Emdad. */
  adminAmount: string;
  whoOwes: WhoOwes;
};
export type SettlementCurrency = 'USD' | 'SYP_NEW';
/** D-172: the fees of lira orders in dollars. */
export type FeesUsd = { codFee: string; shipping: string; packing: string; subscription: string };
/** D-172: the rate the lira amounts are at (`newSypPerUsd`) and the one in use today (`now`, null when there is none). */
export type SettlementRate = { newSypPerUsd: string; from: 'global' | 'settlement'; fixedAt: string | null; moved: boolean; now: string | null };
export type SettlementPart = SettlementMoney & { lines: number; payment: { reference: string; paidAt: string } | null };

/** The single totals are for a settlement in dollars alone. With lira on it they are null: read `parts`. */
type SingleTotals = Omit<SettlementMoney, 'currency'>;
type NoSingleTotals = { [K in keyof SingleTotals]: null };

type SettlementRow = (SingleTotals | NoSingleTotals) & {
  id: string;
  companyId: string;
  number: string;
  status: SettlementStatus;
  periodFrom: string | null;
  periodTo: string | null;
  notes: string | null;
  paymentReference: string | null;
  createdAt: string;
  issuedAt: string | null;
  settledAt: string | null;
  cancelledAt: string | null;
  cancelReason: string | null;
  company?: { id: string; name: string };
  lineCount?: number;
  /** D-174: the special exchange rate of this settlement, null when it follows the global one. */
  ownSypPerUsd?: string | null;
};

/** D-171: `parts` has the totals of each currency, lira first. */
export type Settlement = SettlementRow & { parts: SettlementPart[] };

/** FIN-0127: what an admin should look at on a line. */
export type LineFlag = 'zero_fee' | 'missing_carrier_cost' | 'negative_margin' | 'source_changed';
export type TableKey = 'oms' | 'inbound' | 'outbound' | 'subscription' | 'other';

export type StatementRow = {
  id: string;
  lineType: string;
  table: TableKey;
  description: string;
  occurredAt: string | null;
  codAmount: string;
  fulfillmentFee: string;
  shippingFee: string;
  codFee: string;
  subscriptionFee: string;
  adjustment: string;
  /** In the statement's audience sign. */
  net: string;
  reason: string | null;
  /** Owner request (2026-12-07): display only, from the source order. */
  recipient?: string | null;
  products?: string | null;
  orderStatus?: string | null;
  carrierCost?: string | null;
  margin?: string | null;
  flags?: LineFlag[];
};

/** Milestone 11 (D-100): one statement; every view reconciles to the same net. */
export type Statement = {
  audience: 'admin' | 'client';
  summary: { codCollected: string; charges: string; adjustments: string; net: string; whoOwes: WhoOwes };
  overview: { lineCount: number; byTable: Array<{ key: TableKey; count: number; net: string }>; net: string };
  cod: { rows: Array<{ id: string; description: string; codAmount: string; codFee: string }>; total: string; codFeeTotal: string };
  fees: { fulfillment: string; shipping: string; codFee: string; subscription: string; total: string };
  tables: Array<{ key: TableKey; columns: string[]; rows: StatementRow[]; net: string }>;
  reconciles: boolean;
};

export type SettlementDetail = SettlementRow & {
  lines: SettlementLine[];
  events: SettlementEvent[];
  /** Null when there is lira on the settlement: every part has its own. */
  statement: Statement | null;
  parts: Array<SettlementPart & { statement: Statement; feesUsd?: FeesUsd; chargesUsd?: string }>;
  /** Null without lira orders. */
  rate?: SettlementRate | null;
  /** D-174: what a draft can use. Null when it has no SYP orders and no special rate. */
  rateChoice?: { special: string | null; global: string | null } | null;
  /** Only for a super admin, and only with SYP orders. */
  profit?: SettlementProfit | null;
};

/** D-183: what shipping earned, in dollars, for both currencies together. */
export type SettlementProfit = { feeUsd: string; costUsd: string; profitUsd: string; ordersWithoutCost: number };

/** Why an order is left out: no plan rule (D-111), no exchange rate (D-172), or saved with the old code SYP (D-171). */
export type LeftOutItem = {
  sourceType: string;
  sourceId: string;
  code: 'fee_rule_missing' | 'no_rate' | 'old_currency';
  description: string;
  reason: { en: string; ar: string };
};

type TotalAmounts = { codTotal: string; chargesTotal: string; adjustmentsTotal: string; net: string };
/** Admin sign. As on a settlement, the single amounts are null when there is lira: read `parts` (lira first). */
export type SettlementTotals = { count: number; parts: Array<TotalAmounts & { currency: SettlementCurrency; chargesUsd?: string }> } & (TotalAmounts | { [K in keyof TotalAmounts]: null });

export type SettlementsPage = { items: Settlement[]; total: number; page: number; limit: number; totals?: SettlementTotals };

export type EligibleItem = {
  sourceType: string;
  sourceId: string;
  lineType: string;
  currency?: SettlementCurrency;
  description: string;
  occurredAt?: string;
  codAmount?: string | number;
  fulfillmentFee?: string | number;
  shippingFee?: string | number;
  codFee?: string | number;
  subscriptionFee?: string | number;
  /** Milestone 9 flags, e.g. `fee_not_fixed` (D-108: the builder leaves those out). */
  ruleSnapshot?: { flags?: string[] } & Record<string, unknown>;
  /** D-170: only the COD and COD fee of an order whose other fees were settled when it came back. */
  lateCod?: { settlementNumber: string };
};

/** D-179: one amount per currency, lira first, never added together. The code `SYP` is a row saved before the change. */
export type CurrencyFigure = { byCurrency: Array<{ currency: SettlementCurrency | 'SYP'; amount: string }> };
/** `count` counts a settlement with both currencies once. */
export type CountedFigure = CurrencyFigure & { count: number };
export type FinanceDashboard = {
  emdadOwesClients: CountedFigure;
  clientsOweEmdad: CountedFigure;
  availableUnsettledCod: CountedFigure;
  codOnOpenSettlements: CountedFigure;
  pendingCod: CountedFigure;
  unsettledSubscriptions: CurrencyFigure;
  openAdjustments: CurrencyFigure;
  carriedForward: null;
  drafts: number;
  issued: number;
  open: Array<{
    id: string;
    number: string;
    status: SettlementStatus;
    company: { id: string; name: string };
    parts: Array<Pick<SettlementMoney, 'currency' | 'codTotal' | 'chargesTotal' | 'adjustmentsTotal' | 'adminAmount'> & { paid: boolean; chargesUsd?: string }>;
  }>;
};

export type SettlementPdfDefault = { company: { id: string; name: string }; layout: SettlementPdfLayout };

export const SettlementsApi = {
  features() {
    return api.get<{ settlementsEnabled: boolean }>('/finance/features').then((r) => r.data);
  },
  list(params: { companyId?: string; status?: SettlementStatus; currency?: 'SYP' | 'USD'; page?: number; limit?: number }) {
    const clean = Object.fromEntries(Object.entries(params).filter(([, v]) => v !== '' && v !== undefined));
    return api.get<SettlementsPage>('/finance/settlements', { params: clean }).then((r) => r.data);
  },
  get(id: string) {
    return api.get<SettlementDetail>(`/finance/settlements/${id}`).then((r) => r.data);
  },
  /** The A4 PDF staff send to the client: client sign, no carrier cost or margin (server-built). */
  async clientCopyPdf(id: string, lang: 'ar' | 'en', layout?: SettlementPdfLayout) {
    const r = await api.get<Blob>(`/finance/settlements/${id}/client-copy.pdf`, { params: { lang, ...layout }, responseType: 'blob' });
    return { blob: r.data, fileName: filenameFromDisposition(r.headers['content-disposition'], 'settlement.pdf') };
  },
  /** P-007: the client's saved choice for sorting and grouping that PDF. */
  pdfLayout(id: string) {
    return api.get<SettlementPdfDefault>(`/finance/settlements/${id}/pdf-layout`).then((r) => r.data);
  },
  /** D-174: a special exchange rate for this draft, or null for the global one. */
  setRate(id: string, body: { newSypPerUsd: string | null; confirmBigChange?: boolean }) {
    return api.put<SettlementDetail>(`/finance/settlements/${id}/rate`, body).then((r) => r.data);
  },
  savePdfLayout(id: string, layout: SettlementPdfLayout) {
    return api.put<SettlementPdfDefault>(`/finance/settlements/${id}/pdf-layout`, layout).then((r) => r.data);
  },
  dashboard(companyId?: string) {
    return api
      .get<FinanceDashboard>('/finance/settlements/dashboard', { params: companyId ? { companyId } : {} })
      .then((r) => r.data);
  },
  eligible(id: string) {
    return api.get<{ items: EligibleItem[] } | EligibleItem[]>(`/finance/settlements/${id}/eligible`).then((r) =>
      Array.isArray(r.data) ? r.data : r.data.items ?? [],
    );
  },
  /** Orders that no settlement takes by itself, with the reason. */
  leftOut(id: string) {
    return api
      .get<LeftOutItem[]>(`/finance/settlements/${id}/left-out`)
      .then((r) => r.data);
  },
  addItems(id: string, items: Array<{ sourceType: string; sourceId: string }>, reason?: string) {
    return api.post<SettlementDetail>(`/finance/settlements/${id}/items`, { items, reason }).then((r) => r.data);
  },
  /** FIN-0218: Excel (or CSV) of one settlement. */
  async exportFile(id: string, number: string, format: 'xlsx' | 'csv' = 'xlsx') {
    const r = await api.get<Blob>(`/finance/settlements/${id}/export`, { params: { format }, responseType: 'blob' });
    saveBlob(r.data, `settlement-${number}.${format}`);
  },
  create(body: { companyId: string; periodFrom?: string; periodTo?: string; notes?: string; build?: boolean }) {
    return api
      .post<
        SettlementDetail & {
          built?: { added: number; skippedWithoutPrice: number; skippedNoRule?: number; skippedCorrected?: number; skippedNoRate?: number; skippedOldCurrency?: number };
        }
      >('/finance/settlements', body)
      .then((r) => r.data);
  },
  /** D-176: `currency` when the settlement has SYP on it. */
  addCustomLine(id: string, body: { description: string; amount: string; reason: string; currency?: 'SYP' | 'USD' }) {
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
  /** D-143: edit any money amount of a line (only the changed ones), with a reason. */
  editAmounts(id: string, lineId: string, body: LineAmountsBody) {
    return api.patch<SettlementDetail>(`/finance/settlements/${id}/lines/${lineId}/amounts`, body).then((r) => r.data);
  },
  applySourceChange(id: string, lineId: string, reason: string) {
    return api
      .post<SettlementDetail>(`/finance/settlements/${id}/lines/${lineId}/apply-source-change`, { reason })
      .then((r) => r.data);
  },
  refresh(id: string) {
    return api.post<SettlementDetail>(`/finance/settlements/${id}/refresh`).then((r) => r.data);
  },
  /** D-173: with SYP orders on it, `seen` is the amount and the rate the person read. */
  issue(id: string, seen?: { expectedNetSyp: string; expectedRate: string }) {
    return api.post<SettlementDetail>(`/finance/settlements/${id}/issue`, seen).then((r) => r.data);
  },
  /** D-175: `currency` when the settlement has two of them; each is paid on its own. */
  settle(id: string, paymentReference: string, currency?: 'SYP' | 'USD') {
    return api.post<SettlementDetail>(`/finance/settlements/${id}/settle`, { paymentReference, currency }).then((r) => r.data);
  },
  cancel(id: string, reason: string) {
    return api.post<SettlementDetail>(`/finance/settlements/${id}/cancel`, { reason }).then((r) => r.data);
  },
};
