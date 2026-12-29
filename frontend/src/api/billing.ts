import type { PlanOrderType, PlanPayload, RuleKey } from '../lib/billing-plan-form';
import { api, type PageResult } from './client';

export type BillingCycleStatus = 'active' | 'expired' | 'renewed';

export type BillingPlanType = 'custom' | 'template';

export type BillingApplyMode = 'immediate' | 'next_cycle';

export type BillingPlanRow = {
  id: string;
  companyId: string;
  active: boolean;
  /** When true, expired cycles automatically start the next billing cycle. */
  autoRenew?: boolean;
  cycleLengthDays: number;
  /** Null (like every price of the plan): in dollars, and not for this person (D-182). */
  fixedSubscriptionFee: string | null;
  inboundOrderFee: string;
  outboundOrderFee: string;
  outboundBaseFee: string;
  outboundIncludedItems: number;
  outboundAdditionalItemFee: string;
  packagingFee: string;
  qualityCheckFee: string;
  excessVolumeFeePerDay: string;
  excessWeightFeePerDay: string;
  reservedVolume: string;
  reservedWeight: string;
  /** Present when template/custom billing modes are enabled on the API. */
  planType?: BillingPlanType;
  templateId?: string | null;
  templateName?: string | null;
  pendingChanges?: Record<string, unknown> | null;
  /** Milestone 8: COD fee % and one fulfillment rule per order type. */
  codFeePercent?: string;
  rules?: Record<PlanOrderType, Record<RuleKey, string>>;
  /** False for a plan created before Milestone 8 that has no rules yet. */
  hasRules?: boolean;
  /** Returned by a plan edit that changed prices (FIN-0068). */
  planChange?: { id: string; warning: string } | null;
  createdAt: string;
  updatedAt: string;
};

export type BillingPlanTemplateRow = {
  id: string;
  name: string;
  reservedVolume: string;
  fixedSubscriptionFee: string;
  cycleLengthDays: number;
  active?: boolean;
};

export type CreateBillingPlanTemplatePayload = {
  name: string;
  reservedVolume: number;
  fixedSubscriptionFee: number;
  cycleLengthDays: number;
  active?: boolean;
};

export type UpdateBillingPlanTemplatePayload = Partial<CreateBillingPlanTemplatePayload>;

export type BillingCycleRow = {
  id: string;
  companyId: string;
  billingPlanId: string;
  startsAt: string;
  endsAt: string;
  status: BillingCycleStatus;
  createdAt: string;
  updatedAt: string;
};

export type BillingCapacitySummary = {
  usedStorageCbm: string;
  reservedStorageCbm: string;
  remainingStorageCbm: string;
  storageUsagePercent: number;
  /** Legacy aliases mapped to inventory-based storage */
  totalWarehouseVolumeCbm: string;
  allocatableCapacityCbm: string;
  allocatedVolumeCbm: string;
  remainingAllocatableCbm: string;
  totalWarehouseWeightKg: string;
  allocatableCapacityKg: string;
  allocatedWeightKg: string;
  remainingAllocatableKg: string;
  allocationRatio: number;
  sparePoolRatio: number;
  basis?: 'inventory_product_cbm';
};

export type CompanyStorageSummary = {
  companyId: string;
  usedStorageCbm: string;
  reservedStorageCbm: string;
  remainingStorageCbm: string;
  storageUsagePercent: number;
  basis: 'inventory_product_cbm';
  /** FIN-0151: informational only, never charged. */
  informational?: true;
  /** Products in stock without dimensions: counted as 0 m3 (FIN-0151). */
  missingDimensionProducts?: Array<{ productId: string; sku: string; name: string; quantity: number }>;
};

export type BillingDashboardSummary = {
  outstandingAmount: string;
  currentMonthRevenue: string;
  openInvoiceCount: number;
  overdueInvoiceCount: number;
  suspendedAccountCount: number;
};

export type BillingExpiringBuckets = {
  expiring30: Array<{ companyId: string; companyName: string; cycleId: string; daysRemaining: number; endsAt: string }>;
  expiring14: Array<{ companyId: string; companyName: string; cycleId: string; daysRemaining: number; endsAt: string }>;
  expiring7: Array<{ companyId: string; companyName: string; cycleId: string; daysRemaining: number; endsAt: string }>;
  expiring3: Array<{ companyId: string; companyName: string; cycleId: string; daysRemaining: number; endsAt: string }>;
  expired: Array<{ companyId: string; companyName: string; cycleId: string; daysRemaining: number; endsAt: string }>;
  suspended: Array<{ companyId: string; companyName: string; cycleId: string; daysRemaining: number; endsAt: string }>;
};

export type BillingCyclePreview = {
  companyId: string;
  plan: {
    id: string;
    cycleLengthDays: number;
    reservedVolume: string;
    reservedWeight: string;
    fixedSubscriptionFee: string;
    outboundBaseFee: string;
    outboundIncludedItems: number;
    outboundAdditionalItemFee: string;
  };
  cycle: { id: string; startsAt: string; endsAt: string; status: string; daysRemaining: number; rateSnapshot: unknown };
  usage: { usedVolumeCbm: string; usedWeightKg: string; allocatedVolumeCbm: string; allocatedWeightKg: string };
  preview: {
    invoiceId: string;
    invoiceNumber: string;
    status: string;
    subtotal: string;
    tax: string;
    discount: string;
    grandTotal: string;
    vatPercentage: string;
    discountType: 'fixed' | 'percentage' | null;
    discountValue: string | null;
    lines: BillingInvoiceLineRow[];
  } | null;
};

export type CreateBillingPlanPayload = {
  companyId: string;
  active?: boolean;
  autoRenew?: boolean;
  cycleLengthDays: number;
  fixedSubscriptionFee?: number;
  inboundOrderFee?: number;
  outboundOrderFee?: number;
  outboundBaseFee?: number;
  outboundIncludedItems?: number;
  outboundAdditionalItemFee?: number;
  packagingFee?: number;
  qualityCheckFee?: number;
  excessVolumeFeePerDay?: number;
  excessWeightFeePerDay?: number;
  reservedVolume?: number;
  reservedWeight?: number;
  cycleStartsAt?: string;
  planType?: BillingPlanType;
  templateId?: string | null;
  codFeePercent?: number;
  rules?: PlanPayload['rules'];
};

export type UpdateBillingPlanPayload = Partial<
  Omit<CreateBillingPlanPayload, 'companyId' | 'cycleStartsAt'>
> & {
  planType?: BillingPlanType;
  templateId?: string | null;
  applyMode?: BillingApplyMode;
};

export type BillingInvoiceStatus = 'draft' | 'unpaid' | 'paid' | 'cancelled' | 'open' | 'overdue';

export type BillingInvoiceSource = 'cycle' | 'ad_hoc';

export type BillingInvoiceLineSource = 'system' | 'manual' | 'order';

export type BillingInvoiceLineType =
  | 'subscription'
  | 'inbound'
  | 'outbound'
  | 'packaging'
  | 'quality_check'
  | 'excess_volume'
  | 'excess_weight'
  | 'manual'
  | 'order_charge'
  | 'fulfillment_inbound'
  | 'fulfillment_outbound'
  | 'fulfillment_oms'
  | 'emdad_shipping'
  | 'storage_fee';

export type BillingInvoiceLineRow = {
  id: string;
  type: BillingInvoiceLineType;
  lineSource: BillingInvoiceLineSource;
  description: string | null;
  quantity: string;
  unitPrice: string;
  totalPrice: string;
  orderChargeId?: string | null;
  createdAt?: string;
};

export type BillingInvoiceCycleSummary = {
  id: string;
  startsAt: string;
  endsAt: string;
  status: BillingCycleStatus;
  rateSnapshot: unknown;
  billingPlanId: string;
};

export type BillingRateSnapshot = {
  billingPlanId: string;
  fixedSubscriptionFee: string;
  inboundOrderFee: string;
  outboundOrderFee: string;
  outboundBaseFee: string;
  outboundIncludedItems: number;
  outboundAdditionalItemFee: string;
  packagingFee: string;
  qualityCheckFee: string;
  excessVolumeFeePerDay: string;
  excessWeightFeePerDay: string;
  reservedVolume: string;
  reservedWeight: string;
  snapshottedAt: string;
};

export type BillingInvoiceRow = {
  id: string;
  companyId: string;
  company?: { id: string; name: string } | null;
  billingCycleId: string | null;
  invoiceSource: BillingInvoiceSource;
  invoiceNumber: string;
  status: BillingInvoiceStatus;
  subtotalAmount: string;
  discountType: 'fixed' | 'percentage' | null;
  discountValue: string | null;
  discountAmount: string;
  vatPercentage: string;
  vatAmount: string;
  grandTotal: string;
  totalAmount: string;
  issuedAt: string | null;
  dueDate: string | null;
  periodStart?: string | null;
  periodEnd?: string | null;
  createdAt: string;
  updatedAt: string;
  notes?: string | null;
  billingCycle?: BillingInvoiceCycleSummary | null;
  lines?: BillingInvoiceLineRow[];
};

export type BillingPlanDetailResponse = {
  company: { id: string; name: string; status: string };
  plan: BillingPlanRow | null;
  currentCycle: BillingCycleRow | null;
  cycles: BillingCycleRow[];
  invoices: BillingInvoiceRow[];
};

export type OrderManualChargeRow = {
  id: string;
  companyId: string;
  referenceType: string;
  referenceId: string;
  description: string;
  quantity: string;
  unitPrice: string;
  totalPrice: string;
  createdBy: string | null;
  createdAt: string;
};

export type CreateManualInvoiceLinePayload = {
  description: string;
  quantity: number;
  unitPrice: number;
  /** Optional: storage calculator uses storage_fee; incentive / misc stay manual. */
  type?: 'manual' | 'storage_fee' | 'order_charge';
};

export type CreateAdHocInvoicePayload = {
  companyId: string;
  invoiceDate: string;
  dueDate: string;
  lines: CreateManualInvoiceLinePayload[];
};

export type UpdateInvoicePayload = {
  invoiceDate?: string;
  dueDate?: string;
  discountType?: 'fixed' | 'percentage' | null;
  discountValue?: number | null;
  vatPercentage?: number;
  notes?: string | null;
};

export type BillingPlanOverviewItem = {
  plan: BillingPlanRow;
  companyId: string;
  companyName: string;
  companyStatus: string;
  companyLogoUrl?: string | null;
  currentCycle: BillingCycleRow | null;
  cycleStart: string | null;
  cycleEnd: string | null;
  daysRemaining: number | null;
  nextRenewalDate?: string | null;
  cycleStatus: 'active' | 'renewed' | 'expired' | 'none';
  billingStatus: 'operational' | 'restricted' | 'inactive';
};

export type ListBillingPlansParams = {
  companyId?: string;
  search?: string;
  cycleStatus?: '' | 'active' | 'renewed' | 'expired' | 'none';
  daysRemaining?: '' | 'critical' | 'warning' | 'healthy' | 'expired' | 'none';
  billingStatus?: '' | 'operational' | 'restricted' | 'inactive';
  planStatus?: '' | 'active' | 'inactive';
  planType?: '' | 'custom' | 'template';
  cycleStartFrom?: string;
  cycleStartTo?: string;
  expiryFrom?: string;
  expiryTo?: string;
  sort_by?:
    | 'companyName'
    | 'cycleStart'
    | 'cycleEnd'
    | 'daysRemaining'
    | 'cycleLengthDays'
    | 'fixedSubscriptionFee'
    | 'createdAt';
  sort_dir?: 'asc' | 'desc';
  limit?: number;
  offset?: number;
};

export type ListBillingInvoicesParams = {
  companyId?: string;
  search?: string;
  status?: BillingInvoiceStatus | '';
  cycleStatus?: BillingCycleStatus | '';
  createdFrom?: string;
  createdTo?: string;
  expiryFrom?: string;
  expiryTo?: string;
  sort_by?: 'createdAt' | 'invoiceNumber' | 'totalAmount' | 'status' | 'issuedAt';
  sort_dir?: 'asc' | 'desc';
  limit?: number;
  offset?: number;
};

export type BillingOverdueClientRow = {
  companyId: string;
  companyName: string;
  status: string;
  lastCycleEndedAt: string | null;
  restrictedSince: string;
  billingPlanId?: string | null;
};

export type BillingRecentInvoiceRow = {
  id: string;
  companyId: string;
  companyName: string;
  invoiceNumber: string;
  status: BillingInvoiceStatus;
  totalAmount: string;
  createdAt: string;
};

export type BillingSuspendedAccountRow = {
  companyId: string;
  companyName: string;
  status: string;
  suspendedSince: string;
  billingPlanId?: string | null;
};

export type BillingExpiringCycleRow = {
  id: string;
  companyId: string;
  billingPlanId: string;
  startsAt: string;
  endsAt: string;
  status: BillingCycleStatus;
  rateSnapshot: unknown;
  createdAt: string;
  updatedAt: string;
  daysRemaining: number;
  company: { id: string; name: string };
};

export type BillingChargeKind = 'inbound_order' | 'outbound_order' | 'oms_order' | 'storage' | 'shipping_fee';

export type BillingChargeRule = {
  kind: BillingChargeKind;
  enabled: boolean;
  baseFee: number;
  includedLines: number;
  extraLineFee: number;
  includedWeightKg: number;
  extraKgFee: number;
};

export type OnDemandInclude = {
  inbound: boolean;
  outbound: boolean;
  oms: boolean;
  storage: boolean;
  shipping: boolean;
};

export type OnDemandInvoiceInput = {
  companyId: string;
  from: string;
  to: string;
  include: OnDemandInclude;
};

export type OnDemandPreviewItem = {
  orderKind: 'inbound' | 'outbound' | 'oms';
  orderId: string;
  orderNumber: string;
  orderStatus: string;
  linesCount: number;
  weightKg: string;
  charged: boolean;
  fulfillmentFee: string;
  shippingFee: string;
  shippingFeeAlreadySettled: boolean;
  carrierCostUsd: string | null;
};

export type OnDemandPreview = {
  company: { id: string; name: string };
  period: { from: string; to: string; days: number };
  items: OnDemandPreviewItem[];
  statusCounts: Record<'inbound' | 'outbound' | 'oms', Record<string, number>>;
  totals: {
    inboundFulfillment: string;
    outboundFulfillment: string;
    omsFulfillment: string;
    emdadShipping: string;
    storage: string;
    total: string;
  };
  warnings: string[];
};

export type InvoiceBreakdownSection = {
  kind: 'inbound' | 'outbound' | 'oms';
  orderCount: number;
  statusCounts: Record<string, number>;
  billed: boolean;
  fulfillmentTotal: string | null;
  shippingTotal: string | null;
  orders: Array<{
    orderItemId?: string;
    orderId?: string;
    orderNumber: string;
    status: string;
    linesCount: number;
    weightKg: string;
    charged: boolean;
    fulfillmentFee: string | null;
    shippingFee: string | null;
    shippingFeeAlreadySettled: boolean;
    carrierCostUsd?: string | null;
    marginUsd?: string | null;
  }>;
};

export type StorageUsagePreview = {
  clientId: string;
  clientName: string;
  totalCbm: number;
  /** FIN-0151: volume is informational; the preview carries no rate, amount or invoice line type. */
  informational: true;
  missingDimensionCount: number;
  lines: Array<{
    productId: string;
    sku: string;
    name: string;
    qty: number;
    l: number | null;
    w: number | null;
    h: number | null;
    cbm: number;
    missingDimensions: boolean;
    warning: string | null;
  }>;
};

export type IncentiveCheckResult = {
  clientId: string;
  clientName: string;
  from: string;
  to: string;
  deliveredCount: number;
  threshold: number;
  qualifies: boolean;
  discountPct: number;
  fulfillmentTotal: number;
  discountAmount: number;
  needMore: number;
  chargeLineType: string;
  chargeLineLabel: string;
};

export type InvoiceOrdersResult = {
  clientId: string;
  from: string;
  to: string;
  inbound: Array<Record<string, unknown>>;
  outbound: Array<Record<string, unknown>>;
  oms: Array<Record<string, unknown>>;
  totals: Record<string, string>;
};

export type InvoiceBreakdown = {
  invoiceId: string;
  invoiceNumber: string;
  status: string;
  period: { from: string | null; to: string | null };
  total: string;
  sections: InvoiceBreakdownSection[];
  statement: { balanceBefore: string; deducted: string; balanceAfter: string | null; remainingDue: string } | null;
};

export type SettleResult = {
  invoiceId: string;
  balanceBefore: string;
  owed: string;
  deducted: string;
  balanceAfter: string;
  remainingDue: string;
  status: 'paid' | 'unpaid';
};

export const BillingApi = {
  async getChargeRules(companyId: string): Promise<BillingChargeRule[]> {
    const { data } = await api.get<BillingChargeRule[]>(`/billing/charge-rules/${companyId}`);
    return data;
  },
  async saveChargeRules(companyId: string, rules: BillingChargeRule[]): Promise<BillingChargeRule[]> {
    const { data } = await api.put<BillingChargeRule[]>(`/billing/charge-rules/${companyId}`, { rules });
    return data;
  },
  async previewOnDemand(input: OnDemandInvoiceInput): Promise<OnDemandPreview> {
    const { data } = await api.post<OnDemandPreview>('/billing/invoices/on-demand/preview', input);
    return data;
  },
  async createOnDemand(input: OnDemandInvoiceInput): Promise<{ invoice: { id: string } }> {
    const { data } = await api.post<{ invoice: { id: string } }>('/billing/invoices/on-demand', input);
    return data;
  },
  async getInvoiceBreakdown(id: string): Promise<InvoiceBreakdown> {
    const { data } = await api.get<InvoiceBreakdown>(`/billing/invoices/${id}/breakdown`);
    return data;
  },

  async updateInvoiceOrderItem(
    invoiceId: string,
    orderItemId: string,
    payload: {
      fulfillmentFee?: number;
      shippingFee?: number;
      carrierCostUsd?: number | null;
      reason?: string;
    },
  ) {
    const { data } = await api.patch(`/billing/invoices/${invoiceId}/order-items/${orderItemId}`, payload);
    return data;
  },

  async getStorageUsage(clientId: string, date?: string): Promise<StorageUsagePreview> {
    const { data } = await api.get<StorageUsagePreview>('/billing/storage-usage', {
      params: { clientId, date },
    });
    return data;
  },

  async getIncentiveCheck(clientId: string, from: string, to: string): Promise<IncentiveCheckResult> {
    const { data } = await api.get<IncentiveCheckResult>('/billing/incentive-check', {
      params: { clientId, from, to },
    });
    return data;
  },

  async getInvoiceOrders(clientId: string, from: string, to: string): Promise<InvoiceOrdersResult> {
    const { data } = await api.get<InvoiceOrdersResult>('/billing/invoice-orders', {
      params: { clientId, from, to },
    });
    return data;
  },
  async settleInvoice(id: string): Promise<SettleResult> {
    const { data } = await api.post<SettleResult>(`/billing/invoices/${id}/settle`, {});
    return data;
  },
  async listPlansPage(
    params: ListBillingPlansParams = {},
  ): Promise<PageResult<BillingPlanOverviewItem>> {
    const { data } = await api.get<PageResult<BillingPlanOverviewItem>>('/billing/plans', {
      params,
    });
    return data;
  },

  async listPlans(companyId?: string): Promise<BillingPlanRow[]> {
    const { data } = await api.get<PageResult<BillingPlanOverviewItem>>('/billing/plans', {
      params: { companyId, limit: 100, offset: 0 },
    });
    return data.items.map((row) => row.plan);
  },

  async getPlan(id: string): Promise<BillingPlanRow> {
    const { data } = await api.get<BillingPlanRow>(`/billing/plans/${id}`);
    return data;
  },

  async createPlan(payload: CreateBillingPlanPayload): Promise<BillingPlanRow> {
    const { data } = await api.post<BillingPlanRow>('/billing/plans', payload);
    return data;
  },

  async updatePlan(id: string, payload: UpdateBillingPlanPayload): Promise<BillingPlanRow> {
    const { data } = await api.patch<BillingPlanRow>(`/billing/plans/${id}`, payload);
    return data;
  },

  async suspendPlan(id: string): Promise<BillingPlanRow> {
    return BillingApi.updatePlan(id, { active: false });
  },

  async resumePlan(id: string): Promise<BillingPlanRow> {
    return BillingApi.updatePlan(id, { active: true });
  },

  async renewPlan(id: string): Promise<{
    mode: 'deferred' | 'reactivated';
    plan: BillingPlanRow;
    cycle: BillingCycleRow;
  }> {
    const { data } = await api.post<{
      mode: 'deferred' | 'reactivated';
      plan: BillingPlanRow;
      cycle: BillingCycleRow;
    }>(`/billing/plans/${id}/renew`);
    return data;
  },

  /**
   * Client billing workspace payload (plan + cycles + invoices).
   * Composed from existing list/detail endpoints until a dedicated API exists.
   */
  async getPlanDetailByClient(companyId: string): Promise<BillingPlanDetailResponse> {
    const [plansPage, cycles, invoicesPage, companyRes] = await Promise.all([
      BillingApi.listPlansPage({ companyId, limit: 20, offset: 0 }),
      BillingApi.listCycles(companyId),
      BillingApi.listInvoicesPage({
        companyId,
        limit: 50,
        offset: 0,
        sort_by: 'createdAt',
        sort_dir: 'desc',
      }),
      api.get<{ id: string; name: string; status: string }>(`/companies/${companyId}`),
    ]);

    const overview =
      plansPage.items.find((row) => row.plan.active) ?? plansPage.items[0] ?? null;
    const company = companyRes.data;

    return {
      company: overview
        ? {
            id: overview.companyId,
            name: overview.companyName,
            status: overview.companyStatus,
          }
        : { id: company.id, name: company.name, status: company.status },
      plan: overview?.plan ?? null,
      currentCycle: overview?.currentCycle ?? null,
      cycles,
      invoices: invoicesPage.items,
    };
  },

  /** Templates API is not available on this backend build yet. */
  async listTemplates(_params?: { activeOnly?: boolean; search?: string }): Promise<BillingPlanTemplateRow[]> {
    return [];
  },

  async createTemplate(
    _payload: CreateBillingPlanTemplatePayload,
  ): Promise<BillingPlanTemplateRow> {
    throw new Error('Billing plan templates are not available yet.');
  },

  async updateTemplate(
    _id: string,
    _payload: UpdateBillingPlanTemplatePayload,
  ): Promise<BillingPlanTemplateRow> {
    throw new Error('Billing plan templates are not available yet.');
  },

  async deleteTemplate(_id: string): Promise<void> {
    throw new Error('Billing plan templates are not available yet.');
  },

  async listCompaniesWithoutPlan(
    _search?: string,
  ): Promise<Array<{ id: string; name: string; status?: string }>> {
    const { data } = await api.get<Array<{ id: string; name: string; status?: string }>>(
      '/companies',
      { params: { includeAll: true } },
    );
    const plans = await BillingApi.listPlansPage({ limit: 500, offset: 0 });
    const withPlan = new Set(plans.items.map((row) => row.companyId));
    return data
      .filter((c) => !withPlan.has(c.id))
      .map((c) => ({ id: c.id, name: c.name, status: c.status }));
  },

  async listCycles(companyId?: string): Promise<BillingCycleRow[]> {
    const params = companyId ? { companyId } : {};
    const { data } = await api.get<BillingCycleRow[]>('/billing/cycles', { params });
    return data;
  },

  async renewCycle(cycleId: string): Promise<BillingCycleRow> {
    const { data } = await api.post<BillingCycleRow>(`/billing/cycles/${cycleId}/renew`);
    return data;
  },

  async getCapacitySummary(): Promise<BillingCapacitySummary> {
    const { data } = await api.get<BillingCapacitySummary>('/billing/capacity');
    return data;
  },

  async getCompanyStorage(companyId: string): Promise<CompanyStorageSummary> {
    const { data } = await api.get<CompanyStorageSummary>(
      `/billing/companies/${companyId}/storage`,
    );
    return data;
  },

  async listInvoicesPage(
    params: ListBillingInvoicesParams = {},
  ): Promise<PageResult<BillingInvoiceRow>> {
    const { data } = await api.get<PageResult<BillingInvoiceRow>>('/billing/invoices', { params });
    return data;
  },

  async exportInvoices(
    params: ListBillingInvoicesParams & { format?: 'xlsx' | 'csv' } = {},
  ): Promise<Blob> {
    const res = await api.get('/billing/invoices/export', {
      params: { format: 'xlsx', ...params },
      responseType: 'blob',
    });
    return res.data;
  },

  async listInvoices(companyId?: string): Promise<BillingInvoiceRow[]> {
    const { data } = await api.get<PageResult<BillingInvoiceRow>>('/billing/invoices', {
      params: { companyId, limit: 200, offset: 0 },
    });
    return data.items;
  },

  async getInvoice(id: string): Promise<BillingInvoiceRow> {
    const { data } = await api.get<BillingInvoiceRow>(`/billing/invoices/${id}`);
    return data;
  },

  async createAdHocInvoice(payload: CreateAdHocInvoicePayload): Promise<BillingInvoiceRow> {
    const { data } = await api.post<BillingInvoiceRow>('/billing/invoices/ad-hoc', payload);
    return data;
  },

  async updateInvoice(id: string, payload: UpdateInvoicePayload): Promise<BillingInvoiceRow> {
    const { data } = await api.patch<BillingInvoiceRow>(`/billing/invoices/${id}`, payload);
    return data;
  },

  async issueInvoice(id: string): Promise<BillingInvoiceRow> {
    const { data } = await api.post<BillingInvoiceRow>(`/billing/invoices/${id}/issue`);
    return data;
  },

  async addManualLine(
    invoiceId: string,
    payload: CreateManualInvoiceLinePayload,
  ): Promise<BillingInvoiceLineRow> {
    const { data } = await api.post(`/billing/invoices/${invoiceId}/lines`, payload);
    return data;
  },

  async updateManualLine(
    invoiceId: string,
    lineId: string,
    payload: Partial<CreateManualInvoiceLinePayload>,
  ): Promise<BillingInvoiceLineRow> {
    const { data } = await api.patch(`/billing/invoices/${invoiceId}/lines/${lineId}`, payload);
    return data;
  },

  async removeManualLine(invoiceId: string, lineId: string): Promise<void> {
    await api.delete(`/billing/invoices/${invoiceId}/lines/${lineId}`);
  },

  async downloadInvoicePdf(id: string): Promise<Blob> {
    const { data } = await api.get<Blob>(`/billing/invoices/${id}/pdf`, {
      responseType: 'blob',
    });
    return data;
  },

  async listOrderCharges(
    referenceType: string,
    referenceId: string,
  ): Promise<OrderManualChargeRow[]> {
    const { data } = await api.get<OrderManualChargeRow[]>('/billing/order-charges', {
      params: { referenceType, referenceId },
    });
    return data;
  },

  async createOrderCharge(payload: {
    referenceType: string;
    referenceId: string;
    description: string;
    quantity: number;
    unitPrice: number;
  }): Promise<OrderManualChargeRow> {
    const { data } = await api.post<OrderManualChargeRow>('/billing/order-charges', payload);
    return data;
  },

  async deleteOrderCharge(id: string): Promise<void> {
    await api.delete(`/billing/order-charges/${id}`);
  },

  async listExpiringSoon(limit = 5): Promise<BillingExpiringCycleRow[]> {
    const { data } = await api.get<BillingExpiringCycleRow[]>('/billing/cycles/expiring-soon', {
      params: { limit },
    });
    return data;
  },

  async listOverdueClients(limit = 5): Promise<BillingOverdueClientRow[]> {
    const { data } = await api.get<BillingOverdueClientRow[]>(
      '/billing/dashboard/overdue-clients',
      { params: { limit } },
    );
    return data;
  },

  async listRecentInvoices(limit = 5): Promise<BillingRecentInvoiceRow[]> {
    const { data } = await api.get<BillingRecentInvoiceRow[]>(
      '/billing/dashboard/recent-invoices',
      { params: { limit } },
    );
    return data;
  },

  async listSuspendedAccounts(limit = 5): Promise<BillingSuspendedAccountRow[]> {
    const { data } = await api.get<BillingSuspendedAccountRow[]>(
      '/billing/dashboard/suspended-accounts',
      { params: { limit } },
    );
    return data;
  },

  async getDashboardSummary(): Promise<BillingDashboardSummary> {
    const { data } = await api.get<BillingDashboardSummary>('/billing/dashboard/summary');
    return data;
  },

  async getExpiringBuckets(): Promise<BillingExpiringBuckets> {
    const { data } = await api.get<BillingExpiringBuckets>('/billing/dashboard/expiring-buckets');
    return data;
  },

  async getCyclePreview(companyId: string): Promise<BillingCyclePreview> {
    const { data } = await api.get<BillingCyclePreview>('/billing/preview', {
      params: { companyId },
    });
    return data;
  },

  async updateInvoiceStatus(
    id: string,
    status: 'paid' | 'cancelled' | 'unpaid',
  ): Promise<BillingInvoiceRow> {
    const { data } = await api.patch<BillingInvoiceRow>(`/billing/invoices/${id}/status`, {
      status,
    });
    return data;
  },
};
