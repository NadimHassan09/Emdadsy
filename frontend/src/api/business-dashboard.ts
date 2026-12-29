import { api } from './client';
import type { CountedFigure as Figure } from './settlements';

export type StatusCounts = { total: number; byStatus: Record<string, number> };
export type DeliveryRates = {
  delivered: number;
  returned: number;
  successRate: number | null;
  returnRate: number | null;
};

export type BusinessDashboardMoney = {
  carrierUnpaid: { totals: Array<{ currency: string; amount: string; count: number }>; withoutCost: number };
  exchangeRate: { usdToSyp: number; updatedAt: string | null } | null;
} & (
  | { settlementsEnabled: false }
  | {
      settlementsEnabled: true;
      owedToClients: Figure;
      owedByClients: Figure;
      pendingCod: Figure;
      availableCod: Figure;
      codOnOpenSettlements: Figure;
      profit: {
        subscription: string;
        fulfillment: string;
        shipping: string;
        codFee: string;
        fees: string;
        carrierCost: string;
        profit: string;
        linesMissingCarrierCost: number;
      };
      notBilled: { fees: string; drafts: number };
    }
);

export type CarrierPerformanceRow = {
  /** The OMS list carrier filter value (`provider:CODE` or `sila:<courierId>`). */
  key: string;
  name: string;
  delivered: number;
  returned: number;
  inProgress: number;
  successRate: number | null;
  returnRate: number | null;
  /** Both absent without finance read access. */
  carrierCost?: { averages: Array<{ currency: string; average: string; count: number }>; withoutCost: number };
  shippingFee?: { average: string | null; count: number };
};

export type CarrierInsightKind = 'best_success' | 'worst_success' | 'most_expensive' | 'best_value';

export type CarrierPerformance = {
  rows: CarrierPerformanceRow[];
  insights: Array<{ kind: CarrierInsightKind; key: string }>;
  minFinished: number;
};

export type BusinessDashboard = {
  carriers?: CarrierPerformance;
  orders: StatusCounts;
  delivery: DeliveryRates;
  clients: Array<{ companyId: string; name: string; total: number } & DeliveryRates>;
  inbound: StatusCounts;
  outbound: StatusCounts;
  omsReturns: StatusCounts;
  warehouseReturns: StatusCounts;
  /** Absent for users without finance read access. */
  money?: BusinessDashboardMoney;
};

export const BusinessDashboardApi = {
  get(params: { from?: string; to?: string; companyId?: string }): Promise<BusinessDashboard> {
    return api.get<BusinessDashboard>('/dashboard/business', { params }).then((r) => r.data);
  },
};
