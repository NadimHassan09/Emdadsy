import { BadRequestException } from '@nestjs/common';
import { z } from 'zod';

import type { CurrencyKind } from './reporting-currency';

export type ReportingFieldType = 'string' | 'number' | 'date' | 'boolean' | 'uuid';

export interface ReportingFieldDef {
  key: string;
  label: string;
  type: ReportingFieldType;
  /** Optional nested Prisma path, e.g. ['company', 'name'] or ['product', 'sku']. */
  relationPath?: string[];
  filterable?: boolean;
  groupable?: boolean;
  aggregatable?: boolean;
  /** A currency column: stored codes are shown, and asked for, as people know them. */
  currency?: CurrencyKind;
  /** The same value on every row; there is no column behind it. */
  constant?: string;
  /** D-187: the amounts of these rows (relation, field) are added to the column, as the corrections of a COD are. */
  plusRows?: [string, string];
}

export interface ReportingEntityDef {
  entity: string;
  label: string;
  description: string;
  prismaModel: string;
  /** How tenant companyId scoping is applied for this entity. */
  companyScope: 'direct' | 'via_oms_order' | 'via_outbound_order' | 'via_workflow' | 'via_relation_path' | 'global';
  /** For `via_relation_path`: the relation chain from the row to the record that owns `companyId`. */
  companyPath?: string[];
  /** Column holding the currency of the money fields below. */
  currencyField?: string;
  /** Number fields that must never be added across currencies; sums are split per currency. */
  perCurrencyFields?: string[];
  /**
   * D-184: fields in dollars although the order is in SYP (its fee until the settlement, what the carrier asks). On such
   * an order only a super admin reads them. `orderCurrency`: the path to the currency of the order.
   */
  dollarsBehindLira?: { fields: string[]; orderCurrency: string[] };
  /** The exact dollar prices behind SYP lines: these fields do not exist for anybody but a super admin. */
  superAdminFields?: string[];
  /** Prices in dollars that belong to no order: hidden from the others while new orders are in SYP (D-182). */
  priceListFields?: string[];
  /** D-187: the assistant never adds the amounts of two values of this field, unless the question names it. */
  liveSplitField?: string;
  /** Rows that never count, whatever is asked. */
  baseWhere?: Record<string, unknown>;
  /** Optional default date field for dateRange filtering. */
  defaultDateField?: string;
  /** Optional direct warehouseId field. */
  warehouseField?: string;
  /** Prisma `select` tree (explicit allowlist — never `select: *`). */
  prismaSelect: Record<string, unknown>;
  fields: Record<string, ReportingFieldDef>;
}

/**
 * Sensitive field names explicitly blocked across ALL reporting specs
 * (defense in depth on top of the positive entity/field allowlist).
 */
export const BLOCKED_SENSITIVE_FIELDS = new Set([
  'password',
  'passwordhash',
  'password_hash',
  'email',
  'contactemail',
  'contact_email',
  'googleemail',
  'google_email',
  'googlesub',
  'google_sub',
  'phone',
  'contactphone',
  'contact_phone',
  'recipientphone',
  'recipient_phone',
  'recipientname',
  'recipient_name',
  'destinationaddress',
  'destination_address',
  'address',
  'addressline1',
  'address_line1',
  'addressline2',
  'address_line2',
  'deliveryinstructions',
  'delivery_instructions',
  'token',
  'accesstoken',
  'access_token',
  'refreshtoken',
  'refresh_token',
  'tokenversion',
  'token_version',
  'apikey',
  'api_key',
  'encryptedapikey',
  'encrypted_api_key',
  'encryptedpassword',
  'encrypted_password',
  'encryptedusername',
  'encrypted_username',
  'encryptedclientsecret',
  'encrypted_client_secret',
  'webhooksecret',
  'webhook_secret',
  'secret',
  'rawresultmeta',
  'raw_result_meta',
  'payload',
  'executionplan',
  'execution_plan',
  'executionstate',
  'execution_state',
  // Free text that can hold a customer's name or phone (return reasons, order notes, comments).
  'reason',
  'returnreason',
  'cancelreason',
  'notes',
  'note',
  'internalnotes',
  'remarks',
  'comment',
  'comments',
  'customername',
  'customerphone',
  'customeremail',
  'manualcostreason',
  'skipreason',
  'lasterrorsafe',
  'originalcarrierdescription',
]);

/**
 * Explicit allowlist of business reporting entities and safe non-PII fields.
 * Auth, credential, secret, and customer-PII tables/columns are intentionally omitted.
 */
export const REPORTING_ENTITIES: Record<string, ReportingEntityDef> = {
  oms_orders: {
    entity: 'oms_orders',
    label: 'OMS Orders',
    description: 'E-commerce / OMS orders with status, city, payment method, COD and shipping fees (no recipient PII).',
    prismaModel: 'omsOrder',
    companyScope: 'direct',
    currencyField: 'currency',
    perCurrencyFields: ['subtotal', 'codAmount'],
    dollarsBehindLira: { fields: ['shippingFee'], orderCurrency: ['currency'] },
    defaultDateField: 'createdAt',
    prismaSelect: {
      id: true,
      companyId: true,
      orderNumber: true,
      status: true,
      city: true,
      district: true,
      carrier: true,
      paymentMethod: true,
      subtotal: true,
      shippingFee: true,
      codAmount: true,
      currency: true,
      requiredShipDate: true,
      createdAt: true,
      updatedAt: true,
      company: { select: { name: true } },
    },
    fields: {
      id: { key: 'id', label: 'Order ID', type: 'uuid', filterable: true },
      orderNumber: { key: 'orderNumber', label: 'Order Number', type: 'string', filterable: true, groupable: true },
      companyId: { key: 'companyId', label: 'Client ID', type: 'uuid', filterable: true, groupable: true },
      companyName: { key: 'companyName', label: 'Client', type: 'string', relationPath: ['company', 'name'], groupable: true },
      status: { key: 'status', label: 'Status', type: 'string', filterable: true, groupable: true },
      city: { key: 'city', label: 'City', type: 'string', filterable: true, groupable: true },
      district: { key: 'district', label: 'District', type: 'string', filterable: true, groupable: true },
      carrier: { key: 'carrier', label: 'Carrier', type: 'string', filterable: true, groupable: true },
      paymentMethod: { key: 'paymentMethod', label: 'Payment Method', type: 'string', filterable: true, groupable: true },
      subtotal: { key: 'subtotal', label: 'Subtotal', type: 'number', filterable: true, aggregatable: true },
      shippingFee: { key: 'shippingFee', label: 'Shipping Fee (USD)', type: 'number', filterable: true, aggregatable: true },
      codAmount: { key: 'codAmount', label: 'COD Amount', type: 'number', filterable: true, aggregatable: true },
      currency: { key: 'currency', label: 'Currency', type: 'string', filterable: true, groupable: true, currency: 'order' },
      requiredShipDate: { key: 'requiredShipDate', label: 'Required Ship Date', type: 'date', filterable: true, groupable: true },
      createdAt: { key: 'createdAt', label: 'Created At', type: 'date', filterable: true, groupable: true },
    },
  },

  oms_order_lines: {
    entity: 'oms_order_lines',
    label: 'OMS Order Lines (Product Sales)',
    description: 'Line items sold in OMS orders — ideal for Best-Selling Products and product revenue analysis.',
    prismaModel: 'omsOrderLine',
    companyScope: 'via_oms_order',
    currencyField: 'currency',
    perCurrencyFields: ['unitPrice', 'lineTotal', 'discountAmount'],
    defaultDateField: 'orderCreatedAt',
    prismaSelect: {
      id: true,
      productId: true,
      requestedQuantity: true,
      unitPrice: true,
      lineTotal: true,
      discountAmount: true,
      product: { select: { sku: true, name: true } },
      order: {
        select: {
          companyId: true,
          status: true,
          city: true,
          currency: true,
          createdAt: true,
          company: { select: { name: true } },
        },
      },
    },
    fields: {
      id: { key: 'id', label: 'Line ID', type: 'uuid' },
      productId: { key: 'productId', label: 'Product ID', type: 'uuid', filterable: true, groupable: true },
      productSku: { key: 'productSku', label: 'SKU', type: 'string', relationPath: ['product', 'sku'], groupable: true },
      productName: { key: 'productName', label: 'Product', type: 'string', relationPath: ['product', 'name'], groupable: true },
      companyId: { key: 'companyId', label: 'Client ID', type: 'uuid', relationPath: ['order', 'companyId'], filterable: true, groupable: true },
      companyName: { key: 'companyName', label: 'Client', type: 'string', relationPath: ['order', 'company', 'name'], groupable: true },
      orderStatus: { key: 'orderStatus', label: 'Order Status', type: 'string', relationPath: ['order', 'status'], filterable: true, groupable: true },
      city: { key: 'city', label: 'City', type: 'string', relationPath: ['order', 'city'], filterable: true, groupable: true },
      requestedQuantity: { key: 'requestedQuantity', label: 'Quantity Sold', type: 'number', filterable: true, aggregatable: true },
      unitPrice: { key: 'unitPrice', label: 'Unit Price', type: 'number', aggregatable: true },
      lineTotal: { key: 'lineTotal', label: 'Line Revenue', type: 'number', aggregatable: true },
      discountAmount: { key: 'discountAmount', label: 'Discount', type: 'number', aggregatable: true },
      currency: { key: 'currency', label: 'Currency', type: 'string', relationPath: ['order', 'currency'], filterable: true, groupable: true, currency: 'order' },
      orderCreatedAt: { key: 'orderCreatedAt', label: 'Order Date', type: 'date', relationPath: ['order', 'createdAt'], filterable: true, groupable: true },
    },
  },

  outbound_orders: {
    entity: 'outbound_orders',
    label: 'Outbound Orders',
    description: 'Warehouse outbound fulfillment orders by client, status, city, and carrier (no recipient PII).',
    prismaModel: 'outboundOrder',
    companyScope: 'direct',
    currencyField: 'currency',
    perCurrencyFields: ['subtotal', 'codAmount'],
    dollarsBehindLira: { fields: ['shippingFee'], orderCurrency: ['currency'] },
    defaultDateField: 'createdAt',
    prismaSelect: {
      id: true,
      companyId: true,
      orderNumber: true,
      status: true,
      city: true,
      district: true,
      carrier: true,
      paymentMethod: true,
      subtotal: true,
      shippingFee: true,
      codAmount: true,
      currency: true,
      requiredShipDate: true,
      createdAt: true,
      updatedAt: true,
      company: { select: { name: true } },
    },
    fields: {
      id: { key: 'id', label: 'Outbound ID', type: 'uuid', filterable: true },
      orderNumber: { key: 'orderNumber', label: 'Order Number', type: 'string', filterable: true, groupable: true },
      companyId: { key: 'companyId', label: 'Client ID', type: 'uuid', filterable: true, groupable: true },
      companyName: { key: 'companyName', label: 'Client', type: 'string', relationPath: ['company', 'name'], groupable: true },
      status: { key: 'status', label: 'Status', type: 'string', filterable: true, groupable: true },
      city: { key: 'city', label: 'City', type: 'string', filterable: true, groupable: true },
      district: { key: 'district', label: 'District', type: 'string', filterable: true, groupable: true },
      carrier: { key: 'carrier', label: 'Carrier', type: 'string', filterable: true, groupable: true },
      subtotal: { key: 'subtotal', label: 'Subtotal', type: 'number', aggregatable: true },
      shippingFee: { key: 'shippingFee', label: 'Shipping Fee (USD)', type: 'number', aggregatable: true },
      codAmount: { key: 'codAmount', label: 'COD Amount', type: 'number', aggregatable: true },
      currency: { key: 'currency', label: 'Currency', type: 'string', filterable: true, groupable: true, currency: 'order' },
      requiredShipDate: { key: 'requiredShipDate', label: 'Required Ship Date', type: 'date', filterable: true, groupable: true },
      createdAt: { key: 'createdAt', label: 'Created At', type: 'date', filterable: true, groupable: true },
    },
  },

  inbound_orders: {
    entity: 'inbound_orders',
    label: 'Inbound Orders',
    description: 'Warehouse inbound receiving orders by client, status, source, and completion timestamps.',
    prismaModel: 'inboundOrder',
    companyScope: 'direct',
    defaultDateField: 'createdAt',
    prismaSelect: {
      id: true,
      companyId: true,
      orderNumber: true,
      status: true,
      sourceType: true,
      expectedArrivalDate: true,
      confirmedAt: true,
      completedAt: true,
      createdAt: true,
      company: { select: { name: true } },
    },
    fields: {
      id: { key: 'id', label: 'Inbound ID', type: 'uuid' },
      orderNumber: { key: 'orderNumber', label: 'Order Number', type: 'string', filterable: true, groupable: true },
      companyId: { key: 'companyId', label: 'Client ID', type: 'uuid', filterable: true, groupable: true },
      companyName: { key: 'companyName', label: 'Client', type: 'string', relationPath: ['company', 'name'], groupable: true },
      status: { key: 'status', label: 'Status', type: 'string', filterable: true, groupable: true },
      sourceType: { key: 'sourceType', label: 'Source', type: 'string', filterable: true, groupable: true },
      expectedArrivalDate: { key: 'expectedArrivalDate', label: 'Expected Arrival', type: 'date', filterable: true, groupable: true },
      completedAt: { key: 'completedAt', label: 'Completed At', type: 'date', filterable: true },
      createdAt: { key: 'createdAt', label: 'Created At', type: 'date', filterable: true, groupable: true },
    },
  },

  current_stock: {
    entity: 'current_stock',
    label: 'Current Stock',
    description: 'On-hand, reserved, and available inventory quantities per product, client, warehouse, and location.',
    prismaModel: 'currentStock',
    companyScope: 'direct',
    warehouseField: 'warehouseId',
    defaultDateField: 'lastMovementAt',
    prismaSelect: {
      id: true,
      companyId: true,
      warehouseId: true,
      productId: true,
      status: true,
      quantityOnHand: true,
      quantityReserved: true,
      quantityAvailable: true,
      lastMovementAt: true,
      company: { select: { name: true } },
      warehouse: { select: { code: true, name: true } },
      product: { select: { sku: true, name: true } },
      location: { select: { fullPath: true } },
    },
    fields: {
      id: { key: 'id', label: 'Stock Row ID', type: 'uuid' },
      companyId: { key: 'companyId', label: 'Client ID', type: 'uuid', filterable: true, groupable: true },
      companyName: { key: 'companyName', label: 'Client', type: 'string', relationPath: ['company', 'name'], groupable: true },
      warehouseId: { key: 'warehouseId', label: 'Warehouse ID', type: 'uuid', filterable: true, groupable: true },
      warehouseCode: { key: 'warehouseCode', label: 'Warehouse', type: 'string', relationPath: ['warehouse', 'code'], groupable: true },
      productId: { key: 'productId', label: 'Product ID', type: 'uuid', filterable: true, groupable: true },
      productSku: { key: 'productSku', label: 'SKU', type: 'string', relationPath: ['product', 'sku'], groupable: true },
      productName: { key: 'productName', label: 'Product', type: 'string', relationPath: ['product', 'name'], groupable: true },
      locationPath: { key: 'locationPath', label: 'Location', type: 'string', relationPath: ['location', 'fullPath'], groupable: true },
      status: { key: 'status', label: 'Stock Status', type: 'string', filterable: true, groupable: true },
      quantityOnHand: { key: 'quantityOnHand', label: 'On Hand', type: 'number', aggregatable: true },
      quantityReserved: { key: 'quantityReserved', label: 'Reserved', type: 'number', aggregatable: true },
      quantityAvailable: { key: 'quantityAvailable', label: 'Available', type: 'number', aggregatable: true },
      lastMovementAt: { key: 'lastMovementAt', label: 'Last Movement', type: 'date', filterable: true },
    },
  },

  inventory_ledger: {
    entity: 'inventory_ledger',
    label: 'Inventory Movements (Ledger)',
    description: 'Inventory movement history (inbound, outbound, returns, adjustments, transfers).',
    prismaModel: 'inventoryLedger',
    companyScope: 'direct',
    defaultDateField: 'createdAt',
    prismaSelect: {
      id: true,
      companyId: true,
      productId: true,
      movementType: true,
      referenceType: true,
      quantity: true,
      createdAt: true,
      company: { select: { name: true } },
      product: { select: { sku: true, name: true } },
    },
    fields: {
      id: { key: 'id', label: 'Entry ID', type: 'uuid' },
      companyId: { key: 'companyId', label: 'Client ID', type: 'uuid', filterable: true, groupable: true },
      companyName: { key: 'companyName', label: 'Client', type: 'string', relationPath: ['company', 'name'], groupable: true },
      productId: { key: 'productId', label: 'Product ID', type: 'uuid', filterable: true, groupable: true },
      productSku: { key: 'productSku', label: 'SKU', type: 'string', relationPath: ['product', 'sku'], groupable: true },
      productName: { key: 'productName', label: 'Product', type: 'string', relationPath: ['product', 'name'], groupable: true },
      movementType: { key: 'movementType', label: 'Movement Type', type: 'string', filterable: true, groupable: true },
      referenceType: { key: 'referenceType', label: 'Reference Type', type: 'string', filterable: true, groupable: true },
      quantity: { key: 'quantity', label: 'Quantity', type: 'number', aggregatable: true },
      createdAt: { key: 'createdAt', label: 'Date', type: 'date', filterable: true, groupable: true },
    },
  },

  return_orders: {
    entity: 'return_orders',
    label: 'Outbound Return Orders',
    description: 'Warehouse outbound return orders by client, warehouse, and status.',
    prismaModel: 'returnOrder',
    companyScope: 'direct',
    warehouseField: 'warehouseId',
    defaultDateField: 'createdAt',
    prismaSelect: {
      id: true,
      companyId: true,
      warehouseId: true,
      orderNumber: true,
      status: true,
      createdAt: true,
      completedAt: true,
      company: { select: { name: true } },
      warehouse: { select: { code: true } },
    },
    fields: {
      id: { key: 'id', label: 'Return ID', type: 'uuid' },
      orderNumber: { key: 'orderNumber', label: 'Return Number', type: 'string', filterable: true, groupable: true },
      companyId: { key: 'companyId', label: 'Client ID', type: 'uuid', filterable: true, groupable: true },
      companyName: { key: 'companyName', label: 'Client', type: 'string', relationPath: ['company', 'name'], groupable: true },
      warehouseId: { key: 'warehouseId', label: 'Warehouse ID', type: 'uuid', filterable: true, groupable: true },
      warehouseCode: { key: 'warehouseCode', label: 'Warehouse', type: 'string', relationPath: ['warehouse', 'code'], groupable: true },
      status: { key: 'status', label: 'Status', type: 'string', filterable: true, groupable: true },
      createdAt: { key: 'createdAt', label: 'Created At', type: 'date', filterable: true, groupable: true },
      completedAt: { key: 'completedAt', label: 'Completed At', type: 'date', filterable: true },
    },
  },

  oms_returns: {
    entity: 'oms_returns',
    label: 'OMS Returns',
    description: 'E-commerce OMS returns by client, status and carrier return stage (free-text reasons are not available).',
    prismaModel: 'omsReturn',
    companyScope: 'direct',
    defaultDateField: 'createdAt',
    prismaSelect: {
      id: true,
      companyId: true,
      status: true,
      carrierReturnStage: true,
      createdAt: true,
      warehouseConfirmedAt: true,
      company: { select: { name: true } },
    },
    fields: {
      id: { key: 'id', label: 'OMS Return ID', type: 'uuid' },
      companyId: { key: 'companyId', label: 'Client ID', type: 'uuid', filterable: true, groupable: true },
      companyName: { key: 'companyName', label: 'Client', type: 'string', relationPath: ['company', 'name'], groupable: true },
      status: { key: 'status', label: 'Status', type: 'string', filterable: true, groupable: true },
      carrierReturnStage: { key: 'carrierReturnStage', label: 'Carrier Stage', type: 'string', filterable: true, groupable: true },
      createdAt: { key: 'createdAt', label: 'Created At', type: 'date', filterable: true, groupable: true },
    },
  },

  cod_records: {
    entity: 'cod_records',
    label: 'COD Records',
    description: 'Cash-on-Delivery collection lifecycle, the amount in the currency of the order (USD or SYP, never added together), and settlement status. codAmount is the amount with its corrections, as on the COD page: use it for every COD figure. originalAmount is the amount before the corrections. accountAmount is in USD and empty for COD in SYP.',
    prismaModel: 'codRecord',
    companyScope: 'direct',
    currencyField: 'currency',
    perCurrencyFields: ['codAmount', 'originalAmount'],
    liveSplitField: 'status',
    defaultDateField: 'createdAt',
    prismaSelect: {
      id: true,
      companyId: true,
      originalAmount: true,
      adjustments: { select: { amount: true } },
      accountAmount: true,
      currency: true,
      status: true,
      carrierCollectedAt: true,
      carrierRemittedAt: true,
      settledAt: true,
      createdAt: true,
      company: { select: { name: true } },
      omsOrder: { select: { city: true, carrier: true } },
    },
    fields: {
      id: { key: 'id', label: 'COD ID', type: 'uuid' },
      companyId: { key: 'companyId', label: 'Client ID', type: 'uuid', filterable: true, groupable: true },
      companyName: { key: 'companyName', label: 'Client', type: 'string', relationPath: ['company', 'name'], groupable: true },
      city: { key: 'city', label: 'City', type: 'string', relationPath: ['omsOrder', 'city'], filterable: true, groupable: true },
      carrier: { key: 'carrier', label: 'Carrier', type: 'string', relationPath: ['omsOrder', 'carrier'], filterable: true, groupable: true },
      status: { key: 'status', label: 'COD Status', type: 'string', filterable: true, groupable: true },
      currency: { key: 'currency', label: 'Currency', type: 'string', filterable: true, groupable: true, currency: 'order' },
      codAmount: { key: 'codAmount', label: 'COD Amount', type: 'number', relationPath: ['originalAmount'], plusRows: ['adjustments', 'amount'], aggregatable: true },
      originalAmount: { key: 'originalAmount', label: 'Original Amount', type: 'number', aggregatable: true },
      accountAmount: { key: 'accountAmount', label: 'Account Amount (USD)', type: 'number', aggregatable: true },
      createdAt: { key: 'createdAt', label: 'Created At', type: 'date', filterable: true, groupable: true },
    },
  },

  invoices: {
    entity: 'invoices',
    label: 'Billing Invoices',
    description: 'Client billing invoices with subtotal, discounts, VAT, grand total, settled amount, and status. Always in USD.',
    prismaModel: 'invoice',
    companyScope: 'direct',
    currencyField: 'currency',
    perCurrencyFields: ['subtotalAmount', 'discountAmount', 'vatAmount', 'grandTotal', 'settledAmount'],
    defaultDateField: 'issuedAt',
    prismaSelect: {
      id: true,
      companyId: true,
      invoiceNumber: true,
      status: true,
      subtotalAmount: true,
      discountAmount: true,
      vatAmount: true,
      grandTotal: true,
      settledAmount: true,
      issuedAt: true,
      dueDate: true,
      createdAt: true,
      company: { select: { name: true } },
    },
    fields: {
      id: { key: 'id', label: 'Invoice ID', type: 'uuid' },
      invoiceNumber: { key: 'invoiceNumber', label: 'Invoice Number', type: 'string', filterable: true, groupable: true },
      companyId: { key: 'companyId', label: 'Client ID', type: 'uuid', filterable: true, groupable: true },
      companyName: { key: 'companyName', label: 'Client', type: 'string', relationPath: ['company', 'name'], groupable: true },
      status: { key: 'status', label: 'Status', type: 'string', filterable: true, groupable: true },
      currency: { key: 'currency', label: 'Currency', type: 'string', groupable: true, constant: 'USD' },
      subtotalAmount: { key: 'subtotalAmount', label: 'Subtotal', type: 'number', aggregatable: true },
      discountAmount: { key: 'discountAmount', label: 'Discount', type: 'number', aggregatable: true },
      vatAmount: { key: 'vatAmount', label: 'VAT', type: 'number', aggregatable: true },
      grandTotal: { key: 'grandTotal', label: 'Grand Total', type: 'number', aggregatable: true },
      settledAmount: { key: 'settledAmount', label: 'Settled Amount', type: 'number', aggregatable: true },
      issuedAt: { key: 'issuedAt', label: 'Issued At', type: 'date', filterable: true, groupable: true },
      dueDate: { key: 'dueDate', label: 'Due Date', type: 'date', filterable: true },
      createdAt: { key: 'createdAt', label: 'Created At', type: 'date', filterable: true, groupable: true },
    },
  },

  carrier_shipments: {
    entity: 'carrier_shipments',
    label: 'Carrier Shipments',
    description: 'Shipping carrier performance, status, tracking outcomes, and shipping costs (no raw carrier metadata).',
    prismaModel: 'carrierShipment',
    companyScope: 'via_outbound_order',
    currencyField: 'currency',
    perCurrencyFields: ['shippingCost'],
    dollarsBehindLira: { fields: ['shippingCost'], orderCurrency: ['outboundOrder', 'currency'] },
    defaultDateField: 'createdAt',
    prismaSelect: {
      id: true,
      providerCode: true,
      status: true,
      shippingCost: true,
      currency: true,
      lastTrackingStatus: true,
      createdAt: true,
      outboundOrder: {
        select: {
          companyId: true,
          currency: true,
          city: true,
          company: { select: { name: true } },
        },
      },
    },
    fields: {
      id: { key: 'id', label: 'Shipment ID', type: 'uuid' },
      providerCode: { key: 'providerCode', label: 'Carrier', type: 'string', filterable: true, groupable: true },
      status: { key: 'status', label: 'Shipment Status', type: 'string', filterable: true, groupable: true },
      lastTrackingStatus: { key: 'lastTrackingStatus', label: 'Tracking Status', type: 'string', filterable: true, groupable: true },
      companyId: { key: 'companyId', label: 'Client ID', type: 'uuid', relationPath: ['outboundOrder', 'companyId'], filterable: true, groupable: true },
      companyName: { key: 'companyName', label: 'Client', type: 'string', relationPath: ['outboundOrder', 'company', 'name'], groupable: true },
      city: { key: 'city', label: 'City', type: 'string', relationPath: ['outboundOrder', 'city'], filterable: true, groupable: true },
      shippingCost: { key: 'shippingCost', label: 'Shipping Cost', type: 'number', aggregatable: true },
      currency: { key: 'currency', label: 'Currency', type: 'string', filterable: true, groupable: true, currency: 'carrier' },
      createdAt: { key: 'createdAt', label: 'Created At', type: 'date', filterable: true, groupable: true },
    },
  },

  warehouse_tasks: {
    entity: 'warehouse_tasks',
    label: 'Warehouse Tasks',
    description: 'Warehouse operational task productivity by type, status, priority, and completion.',
    prismaModel: 'warehouseTask',
    companyScope: 'via_workflow',
    defaultDateField: 'createdAt',
    prismaSelect: {
      id: true,
      taskType: true,
      status: true,
      priority: true,
      slaMinutes: true,
      createdAt: true,
      startedAt: true,
      completedAt: true,
      workflowInstance: {
        select: {
          companyId: true,
          warehouseId: true,
          company: { select: { name: true } },
          warehouse: { select: { code: true } },
        },
      },
    },
    fields: {
      id: { key: 'id', label: 'Task ID', type: 'uuid' },
      taskType: { key: 'taskType', label: 'Task Type', type: 'string', filterable: true, groupable: true },
      status: { key: 'status', label: 'Status', type: 'string', filterable: true, groupable: true },
      priority: { key: 'priority', label: 'Priority', type: 'number', filterable: true, aggregatable: true },
      slaMinutes: { key: 'slaMinutes', label: 'SLA (min)', type: 'number', aggregatable: true },
      companyId: { key: 'companyId', label: 'Client ID', type: 'uuid', relationPath: ['workflowInstance', 'companyId'], filterable: true, groupable: true },
      companyName: { key: 'companyName', label: 'Client', type: 'string', relationPath: ['workflowInstance', 'company', 'name'], groupable: true },
      warehouseId: { key: 'warehouseId', label: 'Warehouse ID', type: 'uuid', relationPath: ['workflowInstance', 'warehouseId'], filterable: true, groupable: true },
      warehouseCode: { key: 'warehouseCode', label: 'Warehouse', type: 'string', relationPath: ['workflowInstance', 'warehouse', 'code'], groupable: true },
      createdAt: { key: 'createdAt', label: 'Created At', type: 'date', filterable: true, groupable: true },
      completedAt: { key: 'completedAt', label: 'Completed At', type: 'date', filterable: true },
    },
  },

  cycle_counts: {
    entity: 'cycle_counts',
    label: 'Cycle Counts',
    description: 'Cycle count sessions by client, warehouse, status, and source.',
    prismaModel: 'cycleCount',
    companyScope: 'direct',
    warehouseField: 'warehouseId',
    defaultDateField: 'createdAt',
    prismaSelect: {
      id: true,
      companyId: true,
      warehouseId: true,
      status: true,
      source: true,
      createdAt: true,
      completedAt: true,
      company: { select: { name: true } },
      warehouse: { select: { code: true } },
    },
    fields: {
      id: { key: 'id', label: 'Cycle Count ID', type: 'uuid' },
      companyId: { key: 'companyId', label: 'Client ID', type: 'uuid', filterable: true, groupable: true },
      companyName: { key: 'companyName', label: 'Client', type: 'string', relationPath: ['company', 'name'], groupable: true },
      warehouseId: { key: 'warehouseId', label: 'Warehouse ID', type: 'uuid', filterable: true, groupable: true },
      warehouseCode: { key: 'warehouseCode', label: 'Warehouse', type: 'string', relationPath: ['warehouse', 'code'], groupable: true },
      status: { key: 'status', label: 'Status', type: 'string', filterable: true, groupable: true },
      source: { key: 'source', label: 'Source', type: 'string', filterable: true, groupable: true },
      createdAt: { key: 'createdAt', label: 'Created At', type: 'date', filterable: true, groupable: true },
      completedAt: { key: 'completedAt', label: 'Completed At', type: 'date', filterable: true },
    },
  },

  settlements: {
    entity: 'settlements',
    label: 'Finance Settlements',
    description: 'Client settlements. One settlement can hold a USD part and a SYP part that are paid apart and never added together: codTotal, chargesTotal, adjustmentsTotal and net are the USD part only; the fields ending in Syp are the SYP part; newSypPerUsd is its exchange rate.',
    prismaModel: 'settlement',
    companyScope: 'direct',
    defaultDateField: 'createdAt',
    prismaSelect: {
      id: true,
      companyId: true,
      number: true,
      status: true,
      periodFrom: true,
      periodTo: true,
      codTotal: true,
      chargesTotal: true,
      adjustmentsTotal: true,
      net: true,
      codTotalSyp: true,
      chargesTotalSyp: true,
      adjustmentsTotalSyp: true,
      netSyp: true,
      newSypPerUsd: true,
      settledAt: true,
      createdAt: true,
      company: { select: { name: true } },
    },
    fields: {
      id: { key: 'id', label: 'Settlement ID', type: 'uuid' },
      number: { key: 'number', label: 'Settlement #', type: 'string', filterable: true, groupable: true },
      companyId: { key: 'companyId', label: 'Client ID', type: 'uuid', filterable: true, groupable: true },
      companyName: { key: 'companyName', label: 'Client', type: 'string', relationPath: ['company', 'name'], groupable: true },
      status: { key: 'status', label: 'Status', type: 'string', filterable: true, groupable: true },
      codTotal: { key: 'codTotal', label: 'COD Total (USD)', type: 'number', aggregatable: true },
      chargesTotal: { key: 'chargesTotal', label: 'Charges Total (USD)', type: 'number', aggregatable: true },
      adjustmentsTotal: { key: 'adjustmentsTotal', label: 'Adjustments (USD)', type: 'number', aggregatable: true },
      net: { key: 'net', label: 'Net Settlement (USD)', type: 'number', aggregatable: true },
      codTotalSyp: { key: 'codTotalSyp', label: 'COD Total (SYP)', type: 'number', aggregatable: true },
      chargesTotalSyp: { key: 'chargesTotalSyp', label: 'Charges Total (SYP)', type: 'number', aggregatable: true },
      adjustmentsTotalSyp: { key: 'adjustmentsTotalSyp', label: 'Adjustments (SYP)', type: 'number', aggregatable: true },
      netSyp: { key: 'netSyp', label: 'Net Settlement (SYP)', type: 'number', aggregatable: true },
      newSypPerUsd: { key: 'newSypPerUsd', label: 'Exchange Rate (SYP per USD)', type: 'number' },
      settledAt: { key: 'settledAt', label: 'Settled At', type: 'date', filterable: true },
      createdAt: { key: 'createdAt', label: 'Created At', type: 'date', filterable: true, groupable: true },
    },
  },

  settlement_lines: {
    entity: 'settlement_lines',
    label: 'Settlement Lines',
    description:
      'The orders and charges inside settlements, each line in its own currency (USD or SYP, never added together): COD, COD fee, shipping, packing and subscription fees, adjustment and net. carrierCost is in USD. Money: hidden from money-hidden roles.',
    prismaModel: 'settlementLine',
    companyScope: 'direct',
    baseWhere: { removedAt: null },
    currencyField: 'currency',
    perCurrencyFields: ['codAmount', 'codFee', 'shippingFee', 'fulfillmentFee', 'subscriptionFee', 'adjustment', 'net'],
    dollarsBehindLira: { fields: ['carrierCost'], orderCurrency: ['currency'] },
    superAdminFields: ['shippingFeeUsd', 'fulfillmentFeeUsd', 'subscriptionFeeUsd'],
    defaultDateField: 'createdAt',
    prismaSelect: {
      id: true,
      companyId: true,
      lineType: true,
      currency: true,
      codAmount: true,
      codFee: true,
      shippingFee: true,
      fulfillmentFee: true,
      subscriptionFee: true,
      adjustment: true,
      net: true,
      carrierCost: true,
      shippingFeeUsd: true,
      fulfillmentFeeUsd: true,
      subscriptionFeeUsd: true,
      createdAt: true,
      company: { select: { name: true } },
      settlement: { select: { number: true, status: true, newSypPerUsd: true, issuedAt: true } },
    },
    fields: {
      id: { key: 'id', label: 'Line ID', type: 'uuid' },
      settlementNumber: { key: 'settlementNumber', label: 'Settlement #', type: 'string', relationPath: ['settlement', 'number'], filterable: true, groupable: true },
      settlementStatus: { key: 'settlementStatus', label: 'Settlement Status', type: 'string', relationPath: ['settlement', 'status'], filterable: true, groupable: true },
      companyId: { key: 'companyId', label: 'Client ID', type: 'uuid', filterable: true, groupable: true },
      companyName: { key: 'companyName', label: 'Client', type: 'string', relationPath: ['company', 'name'], groupable: true },
      lineType: { key: 'lineType', label: 'Line Type', type: 'string', filterable: true, groupable: true },
      currency: { key: 'currency', label: 'Currency', type: 'string', filterable: true, groupable: true, currency: 'order' },
      codAmount: { key: 'codAmount', label: 'COD', type: 'number', aggregatable: true },
      codFee: { key: 'codFee', label: 'COD Fee', type: 'number', aggregatable: true },
      shippingFee: { key: 'shippingFee', label: 'Shipping Fee', type: 'number', aggregatable: true },
      fulfillmentFee: { key: 'fulfillmentFee', label: 'Packing Fee', type: 'number', aggregatable: true },
      subscriptionFee: { key: 'subscriptionFee', label: 'Subscription Fee', type: 'number', aggregatable: true },
      adjustment: { key: 'adjustment', label: 'Adjustment', type: 'number', aggregatable: true },
      net: { key: 'net', label: 'Net', type: 'number', aggregatable: true },
      carrierCost: { key: 'carrierCost', label: 'Carrier Cost (USD)', type: 'number', aggregatable: true },
      shippingFeeUsd: { key: 'shippingFeeUsd', label: 'Shipping Price behind SYP (USD)', type: 'number', aggregatable: true },
      fulfillmentFeeUsd: { key: 'fulfillmentFeeUsd', label: 'Packing Price behind SYP (USD)', type: 'number', aggregatable: true },
      subscriptionFeeUsd: { key: 'subscriptionFeeUsd', label: 'Subscription Price behind SYP (USD)', type: 'number', aggregatable: true },
      issuedAt: { key: 'issuedAt', label: 'Issued At', type: 'date', relationPath: ['settlement', 'issuedAt'], filterable: true, groupable: true },
      createdAt: { key: 'createdAt', label: 'Added At', type: 'date', filterable: true, groupable: true },
    },
  },

  products: {
    entity: 'products',
    label: 'Products Catalog',
    description: 'Client product SKUs, names, categories, UOMs, and active status.',
    prismaModel: 'product',
    companyScope: 'direct',
    defaultDateField: 'createdAt',
    prismaSelect: {
      id: true,
      companyId: true,
      sku: true,
      name: true,
      uom: true,
      status: true,
      createdAt: true,
      company: { select: { name: true } },
    },
    fields: {
      id: { key: 'id', label: 'Product ID', type: 'uuid' },
      companyId: { key: 'companyId', label: 'Client ID', type: 'uuid', filterable: true, groupable: true },
      companyName: { key: 'companyName', label: 'Client', type: 'string', relationPath: ['company', 'name'], groupable: true },
      sku: { key: 'sku', label: 'SKU', type: 'string', filterable: true, groupable: true },
      name: { key: 'name', label: 'Product Name', type: 'string', filterable: true, groupable: true },
      uom: { key: 'uom', label: 'UOM', type: 'string', filterable: true, groupable: true },
      status: { key: 'status', label: 'Status', type: 'string', filterable: true, groupable: true },
      createdAt: { key: 'createdAt', label: 'Created At', type: 'date', filterable: true },
    },
  },

  warehouses: {
    entity: 'warehouses',
    label: 'Warehouses',
    description: 'Warehouses with code, name, city, country and status (no street address).',
    prismaModel: 'warehouse',
    companyScope: 'global',
    defaultDateField: 'createdAt',
    prismaSelect: { id: true, code: true, name: true, city: true, country: true, status: true, createdAt: true },
    fields: {
      id: { key: 'id', label: 'Warehouse ID', type: 'uuid' },
      code: { key: 'code', label: 'Code', type: 'string', filterable: true, groupable: true },
      name: { key: 'name', label: 'Warehouse', type: 'string', filterable: true, groupable: true },
      city: { key: 'city', label: 'City', type: 'string', filterable: true, groupable: true },
      country: { key: 'country', label: 'Country', type: 'string', filterable: true, groupable: true },
      status: { key: 'status', label: 'Status', type: 'string', filterable: true, groupable: true },
      createdAt: { key: 'createdAt', label: 'Created At', type: 'date', filterable: true },
    },
  },

  locations: {
    entity: 'locations',
    label: 'Warehouse Locations',
    description: 'Storage locations (zones, aisles, racks, bins) per warehouse with type, status and capacity.',
    prismaModel: 'location',
    companyScope: 'global',
    warehouseField: 'warehouseId',
    defaultDateField: 'createdAt',
    prismaSelect: {
      id: true,
      warehouseId: true,
      name: true,
      fullPath: true,
      type: true,
      status: true,
      aisle: true,
      rack: true,
      bin: true,
      maxWeightKg: true,
      maxCbm: true,
      maxPalletPositions: true,
      createdAt: true,
      warehouse: { select: { code: true } },
    },
    fields: {
      id: { key: 'id', label: 'Location ID', type: 'uuid' },
      warehouseId: { key: 'warehouseId', label: 'Warehouse ID', type: 'uuid', filterable: true, groupable: true },
      warehouseCode: { key: 'warehouseCode', label: 'Warehouse', type: 'string', relationPath: ['warehouse', 'code'], groupable: true },
      name: { key: 'name', label: 'Location', type: 'string', filterable: true, groupable: true },
      fullPath: { key: 'fullPath', label: 'Full Path', type: 'string', filterable: true, groupable: true },
      type: { key: 'type', label: 'Type', type: 'string', filterable: true, groupable: true },
      status: { key: 'status', label: 'Status', type: 'string', filterable: true, groupable: true },
      aisle: { key: 'aisle', label: 'Aisle', type: 'string', filterable: true, groupable: true },
      rack: { key: 'rack', label: 'Rack', type: 'string', filterable: true, groupable: true },
      bin: { key: 'bin', label: 'Bin', type: 'string', filterable: true, groupable: true },
      maxWeightKg: { key: 'maxWeightKg', label: 'Max Weight (kg)', type: 'number', aggregatable: true },
      maxCbm: { key: 'maxCbm', label: 'Max Volume (CBM)', type: 'number', aggregatable: true },
      maxPalletPositions: { key: 'maxPalletPositions', label: 'Pallet Positions', type: 'number', aggregatable: true },
      createdAt: { key: 'createdAt', label: 'Created At', type: 'date', filterable: true },
    },
  },

  inventory_lots: {
    entity: 'inventory_lots',
    label: 'Batches (Lots)',
    description: 'Product batches/lots with lot number, manufacture and expiry dates, per client.',
    prismaModel: 'lot',
    companyScope: 'via_relation_path',
    companyPath: ['product'],
    defaultDateField: 'receivedAt',
    prismaSelect: {
      id: true,
      productId: true,
      lotNumber: true,
      expiryDate: true,
      manufactureDate: true,
      receivedAt: true,
      product: { select: { companyId: true, sku: true, name: true, company: { select: { name: true } } } },
    },
    fields: {
      id: { key: 'id', label: 'Lot ID', type: 'uuid' },
      lotNumber: { key: 'lotNumber', label: 'Lot Number', type: 'string', filterable: true, groupable: true },
      productId: { key: 'productId', label: 'Product ID', type: 'uuid', filterable: true, groupable: true },
      productSku: { key: 'productSku', label: 'SKU', type: 'string', relationPath: ['product', 'sku'], groupable: true },
      productName: { key: 'productName', label: 'Product', type: 'string', relationPath: ['product', 'name'], groupable: true },
      companyId: { key: 'companyId', label: 'Client ID', type: 'uuid', relationPath: ['product', 'companyId'], filterable: true, groupable: true },
      companyName: { key: 'companyName', label: 'Client', type: 'string', relationPath: ['product', 'company', 'name'], groupable: true },
      expiryDate: { key: 'expiryDate', label: 'Expiry Date', type: 'date', filterable: true, groupable: true },
      manufactureDate: { key: 'manufactureDate', label: 'Manufacture Date', type: 'date', filterable: true },
      receivedAt: { key: 'receivedAt', label: 'Received At', type: 'date', filterable: true, groupable: true },
    },
  },

  shipping_companies: {
    entity: 'shipping_companies',
    label: 'Carriers',
    description: 'Carriers (carriers) with code, name and whether they are enabled. No credentials or webhook secrets.',
    prismaModel: 'shippingProvider',
    companyScope: 'global',
    defaultDateField: 'createdAt',
    prismaSelect: { id: true, code: true, name: true, enabled: true, createdAt: true },
    fields: {
      id: { key: 'id', label: 'Carrier ID', type: 'uuid' },
      code: { key: 'code', label: 'Code', type: 'string', filterable: true, groupable: true },
      name: { key: 'name', label: 'Carrier', type: 'string', filterable: true, groupable: true },
      enabled: { key: 'enabled', label: 'Enabled', type: 'boolean', filterable: true, groupable: true },
      createdAt: { key: 'createdAt', label: 'Created At', type: 'date', filterable: true },
    },
  },

  shipping_fee_rates: {
    entity: 'shipping_fee_rates',
    label: 'Shipping Fee Rates',
    description: 'Client shipping fee groups: base rate and weight policy per area group (USD). Money: hidden from money-hidden roles.',
    prismaModel: 'shippingFeeGroup',
    companyScope: 'direct',
    priceListFields: ['baseRate', 'incrementCharge'],
    defaultDateField: 'createdAt',
    prismaSelect: {
      id: true,
      companyId: true,
      nameAr: true,
      nameEn: true,
      areaCategory: true,
      baseRate: true,
      baseWeightKg: true,
      incrementKg: true,
      incrementCharge: true,
      active: true,
      createdAt: true,
      company: { select: { name: true } },
    },
    fields: {
      id: { key: 'id', label: 'Fee Group ID', type: 'uuid' },
      companyId: { key: 'companyId', label: 'Client ID', type: 'uuid', filterable: true, groupable: true },
      companyName: { key: 'companyName', label: 'Client', type: 'string', relationPath: ['company', 'name'], groupable: true },
      nameEn: { key: 'nameEn', label: 'Group (EN)', type: 'string', filterable: true, groupable: true },
      nameAr: { key: 'nameAr', label: 'Group (AR)', type: 'string', filterable: true, groupable: true },
      areaCategory: { key: 'areaCategory', label: 'Area Category', type: 'string', filterable: true, groupable: true },
      baseRate: { key: 'baseRate', label: 'Base Rate (USD)', type: 'number', aggregatable: true },
      baseWeightKg: { key: 'baseWeightKg', label: 'Base Weight (kg)', type: 'number', aggregatable: true },
      incrementKg: { key: 'incrementKg', label: 'Increment (kg)', type: 'number', aggregatable: true },
      incrementCharge: { key: 'incrementCharge', label: 'Increment Charge (USD)', type: 'number', aggregatable: true },
      active: { key: 'active', label: 'Active', type: 'boolean', filterable: true, groupable: true },
      createdAt: { key: 'createdAt', label: 'Created At', type: 'date', filterable: true },
    },
  },

  carrier_costs: {
    entity: 'carrier_costs',
    label: 'Carrier Costs',
    description: 'Carrier cost updates per shipment with amount and currency (SYP or USD, never added together). Money: hidden from money-hidden roles.',
    prismaModel: 'carrierCostChange',
    companyScope: 'via_relation_path',
    companyPath: ['carrierShipment', 'outboundOrder'],
    currencyField: 'currency',
    perCurrencyFields: ['amount', 'previousAmount'],
    dollarsBehindLira: { fields: ['amount', 'previousAmount'], orderCurrency: ['carrierShipment', 'outboundOrder', 'currency'] },
    defaultDateField: 'createdAt',
    prismaSelect: {
      id: true,
      providerCode: true,
      source: true,
      applied: true,
      amount: true,
      currency: true,
      previousAmount: true,
      previousCurrency: true,
      eventAt: true,
      createdAt: true,
      carrierShipment: {
        select: { outboundOrder: { select: { companyId: true, currency: true, company: { select: { name: true } } } } },
      },
    },
    fields: {
      id: { key: 'id', label: 'Cost Change ID', type: 'uuid' },
      providerCode: { key: 'providerCode', label: 'Carrier', type: 'string', filterable: true, groupable: true },
      source: { key: 'source', label: 'Source', type: 'string', filterable: true, groupable: true },
      applied: { key: 'applied', label: 'Applied', type: 'boolean', filterable: true, groupable: true },
      companyId: { key: 'companyId', label: 'Client ID', type: 'uuid', relationPath: ['carrierShipment', 'outboundOrder', 'companyId'], filterable: true, groupable: true },
      companyName: { key: 'companyName', label: 'Client', type: 'string', relationPath: ['carrierShipment', 'outboundOrder', 'company', 'name'], groupable: true },
      amount: { key: 'amount', label: 'Carrier Cost', type: 'number', aggregatable: true },
      currency: { key: 'currency', label: 'Currency', type: 'string', filterable: true, groupable: true, currency: 'carrier' },
      previousAmount: { key: 'previousAmount', label: 'Previous Cost', type: 'number', aggregatable: true },
      previousCurrency: { key: 'previousCurrency', label: 'Previous Currency', type: 'string', filterable: true, groupable: true, currency: 'carrier' },
      eventAt: { key: 'eventAt', label: 'Event Time', type: 'date', filterable: true },
      createdAt: { key: 'createdAt', label: 'Created At', type: 'date', filterable: true, groupable: true },
    },
  },

  billing_plans: {
    entity: 'billing_plans',
    label: 'Billing Plans',
    description: 'Client billing plans: cycle length, subscription and per-order fees (USD). Money: hidden from money-hidden roles. Settlements are the place for money.',
    prismaModel: 'billingPlan',
    companyScope: 'direct',
    priceListFields: ['fixedSubscriptionFee', 'inboundOrderFee', 'outboundOrderFee', 'outboundBaseFee', 'packagingFee', 'qualityCheckFee'],
    defaultDateField: 'createdAt',
    prismaSelect: {
      id: true,
      companyId: true,
      active: true,
      autoRenew: true,
      cycleLengthDays: true,
      fixedSubscriptionFee: true,
      inboundOrderFee: true,
      outboundOrderFee: true,
      outboundBaseFee: true,
      packagingFee: true,
      qualityCheckFee: true,
      codFeePercent: true,
      createdAt: true,
      company: { select: { name: true } },
    },
    fields: {
      id: { key: 'id', label: 'Plan ID', type: 'uuid' },
      companyId: { key: 'companyId', label: 'Client ID', type: 'uuid', filterable: true, groupable: true },
      companyName: { key: 'companyName', label: 'Client', type: 'string', relationPath: ['company', 'name'], groupable: true },
      active: { key: 'active', label: 'Active', type: 'boolean', filterable: true, groupable: true },
      autoRenew: { key: 'autoRenew', label: 'Auto Renew', type: 'boolean', filterable: true, groupable: true },
      cycleLengthDays: { key: 'cycleLengthDays', label: 'Cycle Length (days)', type: 'number', filterable: true, aggregatable: true },
      fixedSubscriptionFee: { key: 'fixedSubscriptionFee', label: 'Subscription Fee', type: 'number', aggregatable: true },
      inboundOrderFee: { key: 'inboundOrderFee', label: 'Inbound Order Fee', type: 'number', aggregatable: true },
      outboundOrderFee: { key: 'outboundOrderFee', label: 'Outbound Order Fee', type: 'number', aggregatable: true },
      outboundBaseFee: { key: 'outboundBaseFee', label: 'Outbound Base Fee', type: 'number', aggregatable: true },
      packagingFee: { key: 'packagingFee', label: 'Packaging Fee', type: 'number', aggregatable: true },
      qualityCheckFee: { key: 'qualityCheckFee', label: 'Quality Check Fee', type: 'number', aggregatable: true },
      codFeePercent: { key: 'codFeePercent', label: 'COD Fee %', type: 'number', aggregatable: true },
      createdAt: { key: 'createdAt', label: 'Created At', type: 'date', filterable: true },
    },
  },
};

export const REPORTING_FILTER_OPERATORS = [
  'eq',
  'neq',
  'in',
  'gte',
  'lte',
  'gt',
  'lt',
  'contains',
] as const;

export const REPORTING_AGG_FUNCTIONS = ['count', 'sum', 'avg', 'min', 'max'] as const;

export const ReportingFilterSchema = z
  .object({
    field: z.string().min(1).max(64),
    op: z.enum(REPORTING_FILTER_OPERATORS),
    value: z.union([
      z.string().max(200),
      z.number().finite(),
      z.boolean(),
      z.array(z.union([z.string().max(200), z.number().finite()])).min(1).max(50),
    ]),
  })
  .strict();

export const ReportingAggregationSchema = z
  .object({
    fn: z.enum(REPORTING_AGG_FUNCTIONS),
    field: z.string().min(1).max(64),
    as: z
      .string()
      .min(1)
      .max(64)
      .regex(/^[a-zA-Z][a-zA-Z0-9_ ]*$/),
  })
  .strict();

export const ReportingOrderBySchema = z
  .object({
    field: z.string().min(1).max(64),
    dir: z.enum(['asc', 'desc']).default('desc'),
  })
  .strict();

export const ReportingDateRangeSchema = z
  .object({
    field: z.string().min(1).max(64).optional(),
    from: z.string().min(4).max(40).optional(),
    to: z.string().min(4).max(40).optional(),
  })
  .strict();

/**
 * Strictly validated structured reporting query specification.
 * `.strict()` guarantees arbitrary keys like `sql`, `rawSql`, `mutation`, `operation` are rejected.
 */
export const ReportingQuerySpecSchema = z
  .object({
    entity: z.string().min(1).max(64),
    fields: z.array(z.string().min(1).max(64)).max(15).optional(),
    filters: z.array(ReportingFilterSchema).max(10).optional(),
    dateRange: ReportingDateRangeSchema.optional(),
    groupBy: z.array(z.string().min(1).max(64)).max(3).optional(),
    aggregations: z.array(ReportingAggregationSchema).max(8).optional(),
    orderBy: z.array(ReportingOrderBySchema).max(3).optional(),
    limit: z.coerce.number().int().min(1).max(500).default(100),
  })
  .strict();

export type ReportingQuerySpec = z.infer<typeof ReportingQuerySpecSchema>;

function assertNotBlockedField(field: string): void {
  const normalized = field.trim().toLowerCase().replace(/[^a-z0-9_]/g, '');
  if (BLOCKED_SENSITIVE_FIELDS.has(normalized)) {
    throw new BadRequestException(
      `Field "${field}" is restricted and cannot be queried through the Reporting API.`,
    );
  }
}

/**
 * Validates any reporting query spec (from built-in definitions, templates, or LLM chat)
 * against the strict Zod schema and explicit entity/field allowlist.
 */
export function validateReportingQuerySpec(raw: unknown): {
  spec: ReportingQuerySpec;
  entityDef: ReportingEntityDef;
} {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new BadRequestException('Reporting query specification must be a JSON object.');
  }

  const parsed = ReportingQuerySpecSchema.safeParse(raw);
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    throw new BadRequestException(
      `Invalid reporting query specification: ${first?.path.join('.') || 'spec'} — ${first?.message || 'validation failed'}`,
    );
  }

  const spec = parsed.data;
  const entityDef = REPORTING_ENTITIES[spec.entity];
  if (!entityDef) {
    throw new BadRequestException(
      `Entity "${spec.entity}" is not in the permitted reporting allowlist.`,
    );
  }

  const allowedFields = entityDef.fields;

  // Validate selected fields
  if (spec.fields) {
    for (const f of spec.fields) {
      assertNotBlockedField(f);
      if (!allowedFields[f]) {
        throw new BadRequestException(
          `Field "${f}" is not permitted on entity "${spec.entity}".`,
        );
      }
    }
  }

  // Validate filters
  if (spec.filters) {
    for (const flt of spec.filters) {
      assertNotBlockedField(flt.field);
      const def = allowedFields[flt.field];
      if (!def || !def.filterable) {
        throw new BadRequestException(
          `Filter field "${flt.field}" is not permitted on entity "${spec.entity}".`,
        );
      }
    }
  }

  // Validate dateRange
  if (spec.dateRange?.field) {
    assertNotBlockedField(spec.dateRange.field);
    const def = allowedFields[spec.dateRange.field];
    if (!def || def.type !== 'date') {
      throw new BadRequestException(
        `Date range field "${spec.dateRange.field}" is not a valid date field on "${spec.entity}".`,
      );
    }
  }

  // Validate groupBy
  if (spec.groupBy) {
    for (const g of spec.groupBy) {
      assertNotBlockedField(g);
      const def = allowedFields[g];
      if (!def || !def.groupable) {
        throw new BadRequestException(
          `Group-by field "${g}" is not permitted on entity "${spec.entity}".`,
        );
      }
    }
  }

  // Validate aggregations
  const aggAliases = new Set<string>();
  if (spec.aggregations) {
    for (const agg of spec.aggregations) {
      if (agg.field !== '*') {
        assertNotBlockedField(agg.field);
        const def = allowedFields[agg.field];
        if (!def) {
          throw new BadRequestException(
            `Aggregation field "${agg.field}" is not permitted on entity "${spec.entity}".`,
          );
        }
        if (agg.fn !== 'count' && !def.aggregatable) {
          throw new BadRequestException(
            `Aggregation "${agg.fn}" is only supported on numeric fields ("${agg.field}" is ${def.type}).`,
          );
        }
      } else if (agg.fn !== 'count') {
        throw new BadRequestException('Wildcard "*" is only allowed with count aggregation.');
      }
      aggAliases.add(agg.as);
    }
  }

  // Validate orderBy
  if (spec.orderBy) {
    for (const ord of spec.orderBy) {
      assertNotBlockedField(ord.field);
      if (!allowedFields[ord.field] && !aggAliases.has(ord.field)) {
        throw new BadRequestException(
          `Order-by field "${ord.field}" is not a permitted field or aggregation alias on "${spec.entity}".`,
        );
      }
    }
  }

  return { spec, entityDef };
}

/**
 * Generates a compact, safe catalog description of permitted reporting entities & fields
 * for the AI chat assistant (never mentions restricted tables or PII fields).
 */
export function buildReportingSchemaSummaryForPrompt(
  entities: ReportingEntityDef[] = Object.values(REPORTING_ENTITIES),
): string {
  return entities
    .map((e) => {
      const cols = Object.values(e.fields)
        .map((f) => {
          const flags = [
            f.type,
            f.groupable ? 'groupable' : null,
            f.aggregatable ? 'numeric-agg' : null,
          ]
            .filter(Boolean)
            .join(',');
          return `${f.key}(${flags})`;
        })
        .join(', ');
      return `- entity "${e.entity}": ${e.description}\n  fields: ${cols}`;
    })
    .join('\n');
}
