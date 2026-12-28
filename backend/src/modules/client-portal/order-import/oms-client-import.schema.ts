import { rowsToCsv } from '../../oms/oms-orders-csv.util';
import { LIRA_PRICE_HEADING } from './oms-import-template.columns';
import type { HeaderAliasMap } from './order-import.grouping';

/**
 * Client Portal OMS import columns.
 * `product_name` is documentation-only (ignored by the importer).
 * The currency is in the template's stamp and its price heading (D-166), not in a column.
 */
export const OMS_CLIENT_IMPORT_HEADERS = [
  'order_number',
  'required_ship_date',
  'recipient_name',
  'country_code',
  'recipient_phone',
  'governorate',
  'city',
  'neighborhood',
  'street',
  'payment_method',
  'notes',
  'sku',
  'product_name',
  'quantity',
  'unit_price',
] as const;

export const OMS_CLIENT_IMPORT_ALIASES: HeaderAliasMap = {
  order_number: ['external_reference', 'order_no', 'order number', 'external_order_id', 'order ref', 'order_ref'],
  required_ship_date: ['ship_date', 'required ship date'],
  recipient_name: ['customer', 'customer_name', 'recipient', 'recipient name'],
  country_code: ['phone_country', 'dial_code', 'country code', 'phone_country_code'],
  recipient_phone: ['phone', 'customer_phone', 'national_phone'],
  governorate: ['gov'],
  city: ['area', 'city_area'],
  neighborhood: ['town'],
  street: ['detailed_address', 'detailed address', 'address in details', 'street address', 'street / building'],
  payment_method: ['payment', 'payment method'],
  notes: ['note'],
  store_channel: ['channel'],
  sku: ['product_sku', 'product sku'],
  product_name: ['product', 'item_name', 'product name'],
  quantity: ['qty', 'requested_quantity'],
  unit_price: ['price', 'unit price', 'unit price (usd)', LIRA_PRICE_HEADING],
  // M2-04: the ship date is three columns in the template.
  ship_day: ['ship day'],
  ship_month: ['ship month'],
  ship_year: ['ship year'],
};

export const OMS_LEGACY_REJECTED_HEADERS = [
  'district',
  'address_line1',
  'address line 1',
  'address_line2',
  'address line 2',
];

export const OMS_ORDER_LEVEL_FIELDS = [
  'required_ship_date',
  'ship_day',
  'ship_month',
  'ship_year',
  'recipient_name',
  'country_code',
  'recipient_phone',
  'governorate',
  'city',
  'neighborhood',
  'street',
  'payment_method',
  'notes',
  'store_channel',
] as const;

/**
 * Columns every upload must have (M2-04). The order ref, country code, street, product name
 * and the ship date columns are optional: an empty ref makes each row its own order, an empty
 * country means Syria, and an empty ship date means today.
 */
export const OMS_CLIENT_IMPORT_REQUIRED_COLUMNS = [
  'recipient_name',
  'recipient_phone',
  'governorate',
  'city',
  'neighborhood',
  'payment_method',
  'sku',
  'quantity',
  'unit_price',
];

export function getOmsClientImportTemplate(): { filename: string; body: string } {
  const headers = [...OMS_CLIENT_IMPORT_HEADERS];
  const body = rowsToCsv(headers, [
    [
      'WA-20260901-001',
      '9/01/2026',
      'Ahmed Ali',
      '963',
      '944000001',
      'حلب',
      'أتارب',
      'أرناز',
      'شارع المتنبي - بناء السلام طابق 2',
      'COD',
      '',
      'SKU-A',
      'Sample product A',
      '2',
      '10',
    ],
    [
      'WA-20260901-001',
      '9/01/2026',
      'Ahmed Ali',
      '963',
      '944000001',
      'حلب',
      'أتارب',
      'أرناز',
      'شارع المتنبي - بناء السلام طابق 2',
      'COD',
      '',
      'SKU-B',
      'Sample product B',
      '3',
      '15',
    ],
    [
      'WA-20260902-002',
      '9/02/2026',
      'Sara Hassan',
      '963',
      '944000002',
      'حلب',
      'أتارب',
      'أرناز',
      'شارع الجمهورية - جانب حديقة تشرين',
      'Prepaid',
      '',
      'SKU-A',
      'Sample product A',
      '1',
      '10',
    ],
  ]);
  return { filename: 'oms-orders-import-template.csv', body };
}


