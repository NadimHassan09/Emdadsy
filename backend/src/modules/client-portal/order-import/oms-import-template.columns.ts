import type { OrderCurrency } from '../../../common/money/order-currency';

/**
 * M2-04 — the columns of the online-orders template, in the order a trader thinks about an
 * order. The template builder draws them; the importer maps their labels back to fields.
 */
export const OMS_TEMPLATE_HEADER_ROW = 2;

type Kind = 'text' | 'list' | 'auto' | 'number' | 'money' | 'date';

type Column = {
  key: string;
  /** Importer field this column fills. */
  field: string;
  section: string;
  label: string;
  width: number;
  kind: Kind;
  required: boolean;
  what: string;
  example: string;
  ar: string;
};

export const OMS_TEMPLATE_COLUMNS = [
  {
    key: 'order_ref', field: 'order_number', section: 'ORDER', label: 'Order Ref', width: 14, kind: 'text', required: false,
    what: 'Your own order number, if you have one. Rows with the same ref become one order.',
    example: 'A-1042', ar: 'رقم طلبك إن وجد. الأسطر بنفس الرقم = طلب واحد بعدة منتجات.',
  },
  {
    key: 'recipient_name', field: 'recipient_name', section: 'RECIPIENT', label: 'Recipient Name', width: 24, kind: 'text', required: true,
    what: 'Full name of the person receiving the order.', example: 'أحمد علي', ar: 'الاسم الكامل للمستلم.',
  },
  {
    key: 'recipient_phone', field: 'recipient_phone', section: 'RECIPIENT', label: 'Phone', width: 16, kind: 'text', required: true,
    what: 'Mobile number as you have it. Spaces and + are fine.', example: '0944 123 456', ar: 'رقم الموبايل كما هو.',
  },
  {
    key: 'country_code', field: 'country_code', section: 'RECIPIENT', label: 'Country Code', width: 17, kind: 'list', required: false,
    what: 'Pick from the list. Leave empty for Syria.', example: '963 Syria', ar: 'اختياري. فارغ = سوريا.',
  },
  {
    key: 'governorate', field: 'governorate', section: 'DELIVERY ADDRESS', label: 'Governorate', width: 15, kind: 'list', required: true,
    what: 'Pick from the list.', example: 'حلب', ar: 'اختر المحافظة من القائمة.',
  },
  {
    key: 'city', field: 'city', section: 'DELIVERY ADDRESS', label: 'City', width: 22, kind: 'list', required: true,
    what: 'Pick the governorate first; the list shows its cities.', example: 'أتارب', ar: 'اختر المحافظة أولاً ثم المدينة.',
  },
  {
    key: 'neighborhood', field: 'neighborhood', section: 'DELIVERY ADDRESS', label: 'Neighborhood', width: 24, kind: 'list', required: true,
    what: 'Pick the city first; the list shows its neighborhoods.', example: 'أرناز', ar: 'اختر المدينة أولاً ثم الحي.',
  },
  {
    key: 'street', field: 'street', section: 'DELIVERY ADDRESS', label: 'Street / Building', width: 30, kind: 'text', required: false,
    what: 'Street, building, floor or a landmark.', example: 'شارع المتنبي، بناء 4', ar: 'اختياري: الشارع، البناء، الطابق.',
  },
  {
    key: 'sku', field: 'sku', section: 'PRODUCT', label: 'SKU', width: 16, kind: 'list', required: true,
    what: 'Pick one of your products. Its name appears in the next column.', example: 'SKU-A', ar: 'اختر رمز المنتج من القائمة.',
  },
  {
    key: 'product_name', field: 'product_name', section: 'PRODUCT', label: 'Product Name', width: 26, kind: 'auto', required: false,
    what: 'Filled in automatically from the SKU.', example: 'Sample product A', ar: 'يُملأ تلقائياً.',
  },
  {
    key: 'quantity', field: 'quantity', section: 'PRODUCT', label: 'Quantity', width: 11, kind: 'number', required: true,
    what: 'A number above 0.', example: '2', ar: 'رقم أكبر من صفر.',
  },
  {
    key: 'unit_price', field: 'unit_price', section: 'PRODUCT', label: 'Unit Price (USD)', width: 19, kind: 'money', required: true,
    what: 'Price of one item in US dollars. Decimals are fine. Leave it empty for Prepaid.', example: '12.50',
    ar: 'سعر القطعة بالدولار. اتركه فارغاً إذا كان الطلب مدفوعاً مسبقاً.',
  },
  {
    key: 'payment_method', field: 'payment_method', section: 'PAYMENT & SHIPPING', label: 'Payment Method', width: 20, kind: 'list', required: true,
    what: 'COD (cash on delivery), Prepaid or Credit.', example: 'COD', ar: 'الدفع عند الاستلام أو مدفوع مسبقاً أو آجل.',
  },
  {
    key: 'ship_day', field: 'ship_day', section: 'PAYMENT & SHIPPING', label: 'Ship Day', width: 10, kind: 'date', required: false,
    what: 'Day, month and year of shipping. Leave all three empty to ship today.', example: '5',
    ar: 'اترك اليوم والشهر والسنة فارغة ليُشحن اليوم.',
  },
  {
    key: 'ship_month', field: 'ship_month', section: 'PAYMENT & SHIPPING', label: 'Ship Month', width: 12, kind: 'date', required: false,
    what: 'Month number, 1 to 12.', example: '6', ar: 'رقم الشهر من 1 إلى 12.',
  },
  {
    key: 'ship_year', field: 'ship_year', section: 'PAYMENT & SHIPPING', label: 'Ship Year', width: 10, kind: 'date', required: false,
    what: 'Pick the year.', example: 'Next year', ar: 'اختر السنة.',
  },
  {
    key: 'notes', field: 'notes', section: 'NOTES', label: 'Notes', width: 30, kind: 'text', required: false,
    what: 'Anything the warehouse or courier should know.', example: 'Call before delivery', ar: 'ملاحظات للمستودع أو المندوب.',
  },
] as const satisfies readonly Column[];

/** D-166: the full name of the lira is on the heading, because people still say "lira" for the old one. */
export const LIRA_PRICE_HEADING = 'Unit Price (SYP)\nسعر القطعة بالليرة السورية الجديدة';

type OmsTemplateColumn = Omit<Column, 'key'> & { key: OmsTemplateColumnKey };

/** The columns of a template in this currency: only the price differs. */
export function omsTemplateColumns(currency: OrderCurrency): readonly OmsTemplateColumn[] {
  if (currency === 'USD') return OMS_TEMPLATE_COLUMNS;
  return OMS_TEMPLATE_COLUMNS.map((c) =>
    c.key === 'unit_price'
      ? {
          ...c,
          label: LIRA_PRICE_HEADING,
          width: 32,
          what: 'Price of one item in new Syrian pounds (SYP), a whole number. Leave it empty for Prepaid.',
          example: '1500',
          ar: 'سعر القطعة بالليرة السورية الجديدة، رقم صحيح بدون كسور. اتركه فارغاً إذا كان الطلب مدفوعاً مسبقاً.',
        }
      : c,
  );
}

export type OmsTemplateColumnKey = (typeof OMS_TEMPLATE_COLUMNS)[number]['key'];
