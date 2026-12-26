import { Prisma, type OmsPaymentMethod } from '@prisma/client';
import type { WaybillEligibility } from './oms-label-ready';

export interface OmsOrderLineExtras {
  unitPrice?: number;
  lineTotal?: number;
  discountAmount?: number;
}

export interface OmsOrderCreateExtras {
  recipientName?: string;
  recipientPhone?: string;
  city?: string;
  district?: string;
  addressLine1?: string;
  addressLine2?: string;
  deliveryInstructions?: string;
  paymentMethod?: OmsPaymentMethod;
  subtotal?: number;
  shippingFee?: number;
  codAmount?: number;
  currency?: string;
  lineExtras?: OmsOrderLineExtras[];
  warehouseId?: string;
  allocateAfterCreate?: boolean;
  recordOmsEvent?: boolean;
}

export function omsOrderDataFromExtras(
  extras: OmsOrderCreateExtras | undefined,
): Pick<
  Prisma.OutboundOrderUncheckedCreateInput,
  | 'recipientName'
  | 'recipientPhone'
  | 'city'
  | 'district'
  | 'addressLine1'
  | 'addressLine2'
  | 'deliveryInstructions'
  | 'paymentMethod'
  | 'subtotal'
  | 'shippingFee'
  | 'codAmount'
  | 'currency'
  | 'codStatus'
> {
  if (!extras) return {};
  const codPending =
    extras.paymentMethod === 'COD' &&
    extras.codAmount != null &&
    extras.codAmount > 0
      ? ('pending' as const)
      : undefined;
  return {
    recipientName: extras.recipientName,
    recipientPhone: extras.recipientPhone,
    city: extras.city,
    district: extras.district,
    addressLine1: extras.addressLine1,
    addressLine2: extras.addressLine2,
    deliveryInstructions: extras.deliveryInstructions,
    paymentMethod: extras.paymentMethod,
    subtotal:
      extras.subtotal != null ? new Prisma.Decimal(extras.subtotal) : undefined,
    shippingFee:
      extras.shippingFee != null ? new Prisma.Decimal(extras.shippingFee) : undefined,
    codAmount:
      extras.codAmount != null ? new Prisma.Decimal(extras.codAmount) : undefined,
    currency: extras.currency ?? 'USD',
    codStatus: codPending,
  };
}

export interface OmsWaybillItem {
  id: string;
  name: string;
  sku: string;
  quantity: number;
  price: number;
}

export interface OmsWaybillPartInfo {
  partIndex: number;
  partTotal: number;
  partBarcode: string;
  mainAwb: string;
}

export interface OmsWaybillData {
  orderId: string;
  orderNumber: string;
  internalWaybillNumber: string;
  carrierTrackingNumber?: string;
  carrier: string;
  carrierLogoUrl?: string;
  isCarrierAwbFromApi: boolean;
  shippingMethod: 'carrier' | 'manual';
  /** M2-07: whether this waybill may be printed now, and why not. */
  waybill: WaybillEligibility;
  shippingProviderCode?: string | null;
  createdAt: string;
  qrCodeData: string;
  company: {
    id: string;
    name: string;
    tradeName?: string;
    logoUrl?: string;
  };
  recipient: {
    name: string;
    phone: string;
    city: string;
    district?: string;
    address: string;
    instructions?: string;
  };
  sender: {
    name: string;
    phone?: string;
    hub: string;
  };
  financials: {
    /** The order COD only (the product amount); never any shipping fee. Null: prepaid, no COD (D-159). */
    codAmount: number | null;
    currency: string;
    shippingFee: number;
    paymentMethod: string;
    total: number;
    /**
     * Owner 2026-12-16: the shipping fee is printed only when the buyer pays it (shipping payer =
     * receiver). Then it is the carrier's fee in the carrier's currency (null when not known yet).
     * When EMDAD pays (sender / reseller / not set) the waybill shows no shipping fee.
     */
    recipientShippingFee?: { show: boolean; amount: number | null; currency: string | null };
  };
  items: OmsWaybillItem[];
  totalQuantity: number;
  labelUrl?: string;
  // Multi-part package fields (e.g. Babel Express)
  partIndex?: number;
  partTotal?: number;
  partBarcode?: string;
  mainAwb?: string;
  partBarcodes?: string[];
  parts?: OmsWaybillPartInfo[];
}

