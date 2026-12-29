import { api } from './client';

export type FinancialOverviewData = {
  totalClientBalances: string;
  totalAvailableBalances: string;
  totalPendingCod: string;
  totalPayoutLocked: string;
  totalCredits: string;
  totalDebits: string;
  payoutsPendingCount: number;
  totalPayoutsPending: string;
  payoutsCompletedCount: number;
  totalPayoutsCompleted: string;
  shippingChargesCount: number;
  totalShippingCharges: string;
};

export type ClientFinancialAccountRow = {
  id: string;
  companyId: string;
  currentBalance: string;
  availableBalance: string;
  pendingBalance: string;
  payoutLocked: string;
  totalCredits: string;
  totalDebits: string;
  currency: string;
  status: 'active' | 'restricted' | 'frozen';
  lastTransactionAt: string | null;
  updatedAt: string;
  company?: {
    id: string;
    name: string;
    tradeName?: string | null;
    status: string;
  };
};

export type FinancialTransactionRow = {
  id: string;
  companyId: string;
  transactionNumber: string;
  type: 'credit' | 'debit';
  category: string;
  amount: string;
  currency: string;
  description: string;
  referenceType: string | null;
  referenceId: string | null;
  status: 'posted' | 'reversed';
  createdAt: string;
  company?: {
    id: string;
    name: string;
    tradeName?: string | null;
  };
};

export type CodFinancialRow = {
  id: string;
  companyId: string;
  omsOrderId: string;
  originalAmount: string;
  currentAmount: string;
  currency: string;
  status: 'pending' | 'available' | 'paid_out' | 'returned' | 'invalidated' | 'settled';
  carrierCollectedAt: string | null;
  carrierRemittedAt: string | null;
  remittanceReference: string | null;
  creditedToAccountAt: string | null;
  createdAt: string;
  company?: {
    id: string;
    name: string;
  };
  omsOrder?: {
    id: string;
    orderNumber: string;
    status: string;
    recipientName: string | null;
    trackingNumber: string | null;
    shippingMethod: string | null;
    shippingProviderCode: string | null;
  };
};

export type ClientPayoutRow = {
  id: string;
  payoutNumber: string;
  companyId: string;
  amount: string;
  currency: string;
  status: 'requested' | 'approved' | 'rejected' | 'paid' | 'failed';
  bankName: string | null;
  accountHolder: string | null;
  accountNumber: string | null;
  iban: string | null;
  notes: string | null;
  rejectionReason: string | null;
  payoutReference: string | null;
  paidAt: string | null;
  createdAt: string;
  company?: {
    id: string;
    name: string;
    tradeName?: string | null;
  };
};

export type FinancialPolicyRow = {
  id: string;
  key: string;
  value: string;
  description: string | null;
  updatedAt: string;
};

export type CarrierCostRow = {
  id: string;
  outboundOrderId: string;
  outboundOrderNumber?: string;
  /** Owner 2026-12-16: the OMS order the shipment belongs to (null for a direct outbound order). */
  omsOrderId?: string | null;
  omsOrderNumber?: string | null;
  /** D-182: there is a cost, of a SYP order: only a super admin gets it. */
  shippingCostHidden?: boolean;
  clientName?: string;
  providerCode: string;
  providerName: string;
  externalAwb: string | null;
  trackingNumber: string | null;
  status: string;
  shippingCost: string | null;
  currency: string;
  shippingCostSource: string | null;
  shippingCostEventAt: string | null;
  costPaidAt: string | null;
  costPaidReference: string | null;
  recentCostChanges: Array<{
    id: string;
    amount: string;
    currency: string | null;
    source: string;
    skipReason: string | null;
    applied: boolean;
    eventAt: string | null;
    createdAt: string;
  }>;
  createdAt: string;
};

export const FinanceApi = {
  getOverview: async () => {
    const res = await api.get<FinancialOverviewData>('/finance/overview');
    return res.data;
  },

  listAccounts: async (params?: { search?: string; status?: string; page?: number; limit?: number }) => {
    const res = await api.get<{
      items: ClientFinancialAccountRow[];
      total: number;
      page: number;
      limit: number;
      totalPages: number;
    }>('/finance/accounts', { params });
    return res.data;
  },

  getAccount: async (companyId: string) => {
    const res = await api.get<ClientFinancialAccountRow>(`/finance/accounts/${companyId}`);
    return res.data;
  },

  listTransactions: async (params?: Record<string, any>) => {
    const res = await api.get<{
      items: FinancialTransactionRow[];
      total: number;
      page: number;
      limit: number;
      totalPages: number;
    }>('/finance/transactions', { params });
    return res.data;
  },

  exportTransactions: async (
    params: Record<string, unknown> & { format?: 'xlsx' | 'csv' } = {},
  ): Promise<Blob> => {
    const res = await api.get('/finance/transactions/export', {
      params: { format: 'xlsx', ...params },
      responseType: 'blob',
    });
    return res.data;
  },

  createAdjustment: async (payload: {
    companyId: string;
    type: 'credit' | 'debit';
    amount: number;
    description: string;
    category?: string;
    referenceType?: string;
    referenceId?: string;
  }) => {
    const res = await api.post('/finance/transactions/adjustment', payload);
    return res.data;
  },

  listCod: async (params?: Record<string, any>) => {
    const res = await api.get<{
      items: CodFinancialRow[];
      total: number;
      page: number;
      limit: number;
      totalPages: number;
    }>('/finance/cod', { params });
    return res.data;
  },

  confirmCodCollection: async (id: string, payload?: { notes?: string }) => {
    const res = await api.post(`/finance/cod/${id}/confirm-collection`, payload ?? {});
    return res.data;
  },

  confirmCodRemittance: async (id: string, payload?: { remittanceReference?: string; notes?: string }) => {
    const res = await api.post(`/finance/cod/${id}/confirm-remittance`, payload ?? {});
    return res.data;
  },

  listPayouts: async (params?: Record<string, any>) => {
    const res = await api.get<{
      items: ClientPayoutRow[];
      total: number;
      page: number;
      limit: number;
      totalPages: number;
    }>('/finance/payouts', { params });
    return res.data;
  },

  reviewPayout: async (id: string, payload: { status: 'approved' | 'rejected'; rejectionReason?: string }) => {
    const res = await api.patch(`/finance/payouts/${id}/review`, payload);
    return res.data;
  },

  recordPayoutPaid: async (id: string, payload: { payoutReference?: string; notes?: string }) => {
    const res = await api.post(`/finance/payouts/${id}/record-paid`, payload);
    return res.data;
  },

  getPolicies: async () => {
    const res = await api.get<FinancialPolicyRow[]>('/finance/policies');
    return res.data;
  },

  updatePolicy: async (key: string, payload: { value: string; description?: string }) => {
    const res = await api.put(`/finance/policies/${key}`, payload);
    return res.data;
  },

  listCarrierCosts: async (params?: Record<string, any>) => {
    const res = await api.get<{
      items: CarrierCostRow[];
      total: number;
      page: number;
      limit: number;
      totalPages: number;
      /** Every carrier that has shipments, with its count (the provider filter's options). */
      providers?: Array<{ code: string; name: string; count: number }>;
      /** Paid / unpaid counts under the other filters. */
      counts?: { paid: number; unpaid: number };
    }>('/finance/carrier-costs', { params });
    return res.data;
  },

  markCarrierCostPaid: async (id: string, payload: { reference?: string; notes?: string }) => {
    const res = await api.post(`/finance/carrier-costs/${id}/mark-paid`, payload);
    return res.data;
  },

  getInTransitFloat: async (params?: { providerCode?: string; alertLimitUsd?: number }) => {
    const res = await api.get<{
      enabled: boolean;
      message?: string;
      totalsByCurrency: Array<{ currency: string; amount: string; shipmentCount: number }>;
      alert: { level: string; message: string } | null;
      itemCount?: number;
      items: Array<{
        id: string;
        providerCode: string;
        providerName: string;
        externalAwb: string | null;
        trackingNumber: string | null;
        lastTrackingStatus: string | null;
        outboundOrderNumber: string | null;
        clientName: string | null;
        shippingCost: string | null;
        currency: string;
        createdAt: string;
      }>;
    }>('/finance/float/in-transit', { params });
    return res.data;
  },

  reconcileCarrierStatement: async (payload: {
    providerCode?: string;
    rows: Array<{ awb: string; amount: number; currency?: string }>;
  }) => {
    const res = await api.post<{
      enabled: boolean;
      summary: {
        statementRows: number;
        match: number;
        amountMismatch: number;
        missingInEmdad: number;
        duplicateInEmdad: number;
        dbDuplicateAwbs: number;
      };
      dbDuplicateAwbs: Array<{ awb: string; count: number }>;
      matches: Array<{
        awb: string;
        statementAmount: number;
        statementCurrency: string;
        emdadAmount: string | null;
        emdadCurrency: string | null;
        outboundOrderNumber: string | null;
        status: 'match' | 'amount_mismatch' | 'missing_in_emdad' | 'duplicate_in_emdad';
      }>;
    }>('/finance/float/reconcile', payload);
    return res.data;
  },
};

/** FIN-0009: a financial value that was missing and replaced by a safe default. */
export type MissingValueRow = {
  id: string;
  companyId: string;
  company?: { id: string; name: string } | null;
  entityType: string;
  entityId: string;
  entityLabel: string | null;
  field: string;
  /** FIN-0031: why it is missing (for example a shipping fee skip reason). */
  reason?: string | null;
  defaultValue: string | null;
  correctedValue: string | null;
  status: 'open' | 'resolved';
  createdAt: string;
  resolvedAt: string | null;
  /** False until the field's milestone registers how a correction is written. */
  correctable: boolean;
  /** D-182: a dollar price of a SYP order: only a super admin reads and corrects it. */
  dollarsHidden?: boolean;
};

export type MissingValuesPage = {
  items: MissingValueRow[];
  total: number;
  limit: number;
  offset: number;
  counts: { all: number; open: number; resolved: number };
};

export type MissingValuesQuery = {
  status?: 'open' | 'resolved' | 'all';
  companyId?: string;
  field?: string;
  limit?: number;
  offset?: number;
};

export const MissingValuesApi = {
  missingValues(params: MissingValuesQuery) {
    const clean = Object.fromEntries(Object.entries(params).filter(([, v]) => v !== '' && v !== undefined));
    return api.get<MissingValuesPage>('/finance/missing-values', { params: clean }).then((r) => r.data);
  },
  missingValueFields() {
    return api
      .get<{ key: string; label: { en: string; ar: string } }[]>('/finance/missing-values/fields')
      .then((r) => r.data);
  },
  bulkCorrect(body: { ids: string[]; value: string; reason: string }) {
    return api.post<{ updated: number }>('/finance/missing-values/bulk-correct', body).then((r) => r.data);
  },
};

// ---- Milestone 9: eligibility preview ---------------------------------------------------------

export type EligibleItemRow = {
  kind: 'inbound' | 'outbound' | 'oms';
  sourceId: string;
  orderNumber: string;
  basis: import('../lib/eligibility').EligibilityBasis;
  eligibleAt: string | null;
  leftWarehouseAt: string | null;
  outboundOrderId: string | null;
  status: string;
  paymentMethod: string | null;
  shippingFee: string | null;
  shippingFeeLira?: string | null;
  shippingFeeState?: 'estimate' | 'final' | 'at_settlement' | null;
  /** D-171: the currency of the order. Its shipping and fulfillment fees are in dollars. */
  currency: 'USD' | 'SYP_NEW';
  cod: { codRecordId: string; currentAmount: string; currency: string; availableAt: string | null } | null;
  price: {
    snapshotId: string;
    /** Null: in dollars, and not for this person (D-182). */
    fulfillmentFee: string | null;
    codFeePercent: string;
    weightKg: string;
    units: string;
    fixedAt: string;
  } | null;
  flags: import('../lib/eligibility').EligibleItemFlag[];
};

export type ExcludedItemRow = {
  kind: 'inbound' | 'outbound' | 'oms';
  sourceId: string;
  orderNumber: string;
  status: string;
  reason: string;
  reasonText: { en: string; ar: string };
  updatedAt: string;
};

export type EligibilityPreview = {
  companyId: string;
  items: EligibleItemRow[];
  totals: {
    count: number;
    byKind: { inbound: number; outbound: number; oms: number };
    fulfillmentFees: string;
    shippingFees: string;
    /** In dollars alone; null when there is lira. `codByCurrency` has every currency. */
    cod: string | null;
    codByCurrency: Array<{ currency: string; amount: string }>;
    withoutPrice: number;
  };
  excluded: ExcludedItemRow[];
};

export const EligibilityApi = {
  preview(params: { companyId: string; from?: string; to?: string }) {
    return api.get<EligibilityPreview>('/finance/eligibility', { params }).then((r) => r.data);
  },
};
