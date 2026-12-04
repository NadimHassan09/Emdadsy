import { apiClient } from './apiClient';
import type { ClientInvoice } from './clientBillingService';

export type ClientDashboardRecentInvoice = Pick<
  ClientInvoice,
  'id' | 'invoiceNumber' | 'status' | 'totalAmount' | 'issuedAt' | 'createdAt'
>;

export type ClientDashboardOverview = {
  productsCount: number;
  openInboundOrders: number;
  openOutboundOrders: number;
  activeOrders: number;
  expiringProductsCount: number;
  storage: {
    usedVolumeCbm: string;
    usedWeightKg: string;
    reservedVolumeCbm: string | null;
    reservedWeightKg: string | null;
    remainingVolumeCbm?: string | null;
    utilizationPercent: number | null;
    /** FIN-0151: products in stock without dimensions; their volume is not counted. */
    missingDimensionProducts?: Array<{ sku: string; name: string; quantity: number }>;
  };
  billing: {
    daysUntilExpiration: number | null;
    currentInvoiceAmount: string | null;
    accountStatus: 'active' | 'expiring' | 'restricted';
  } | null;
  recentInvoices: ClientDashboardRecentInvoice[];
};

export async function fetchClientDashboardOverview(): Promise<ClientDashboardOverview> {
  const { data } = await apiClient.get<ClientDashboardOverview>('/dashboard/overview');
  return data;
}
