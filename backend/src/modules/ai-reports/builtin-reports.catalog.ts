import { ReportingQuerySpec } from './reporting-query/reporting-schema.allowlist';

export type ReportOutputFormat = 'pdf' | 'xlsx' | 'csv';
export const SUPPORTED_REPORT_FORMATS: readonly ReportOutputFormat[] = ['pdf', 'xlsx', 'csv'] as const;

export interface BuiltinReportDefinition {
  key: string;
  name: string;
  nameAr: string;
  category: 'sales' | 'operations' | 'inventory' | 'finance' | 'shipping';
  description: string;
  descriptionAr: string;
  supportedFilters: Array<'dateRange' | 'companyId' | 'warehouseId'>;
  supportedFormats: ReportOutputFormat[];
  preferredChart: 'bar' | 'line' | 'pie' | 'auto';
  instructions: string;
  querySpec: ReportingQuerySpec;
}

export const BUILTIN_REPORTS: readonly BuiltinReportDefinition[] = [
  {
    key: 'best_selling_products',
    name: 'Best-Selling Products',
    nameAr: 'المنتجات الأكثر مبيعاً',
    category: 'sales',
    description:
      'Ranks products by total units sold and line revenue across OMS orders for the selected period.',
    descriptionAr:
      'يرتب المنتجات حسب إجمالي الوحدات المباعة والإيرادات في طلبات OMS خلال الفترة المحددة.',
    supportedFilters: ['dateRange', 'companyId'],
    supportedFormats: ['pdf', 'xlsx', 'csv'],
    preferredChart: 'bar',
    instructions:
      'Analyze the top-selling products by quantity sold and revenue. Highlight concentration (top 3 share), notable category leaders, and actionable inventory replenishment recommendations.',
    querySpec: {
      entity: 'oms_order_lines',
      groupBy: ['productSku', 'productName'],
      aggregations: [
        { fn: 'sum', field: 'requestedQuantity', as: 'units_sold' },
        { fn: 'sum', field: 'lineTotal', as: 'total_revenue' },
        { fn: 'count', field: '*', as: 'order_lines' },
      ],
      orderBy: [{ field: 'units_sold', dir: 'desc' }],
      limit: 50,
    },
  },
  {
    key: 'outbound_orders_performance',
    name: 'Outbound Orders Performance',
    nameAr: 'أداء أوامر الصادر',
    category: 'operations',
    description:
      'Summarizes outbound fulfillment orders grouped by client and status, including subtotal and COD totals.',
    descriptionAr:
      'يلخص أوامر الصادر حسب العميل والحالة مع المجاميع وقيم الدفع عند الاستلام.',
    supportedFilters: ['dateRange', 'companyId'],
    supportedFormats: ['pdf', 'xlsx', 'csv'],
    preferredChart: 'bar',
    instructions:
      'Evaluate outbound fulfillment performance by client and order status. Highlight delivery completion ratio, bottlenecks in pending/packing stages, and clients with highest volume.',
    querySpec: {
      entity: 'outbound_orders',
      groupBy: ['companyName', 'status'],
      aggregations: [
        { fn: 'count', field: '*', as: 'order_count' },
        { fn: 'sum', field: 'subtotal', as: 'total_subtotal' },
        { fn: 'sum', field: 'codAmount', as: 'total_cod' },
      ],
      orderBy: [{ field: 'order_count', dir: 'desc' }],
      limit: 100,
    },
  },
  {
    key: 'inbound_orders_summary',
    name: 'Inbound Orders Summary',
    nameAr: 'ملخص أوامر الوارد',
    category: 'operations',
    description:
      'Tracks inbound receiving orders grouped by client and status to monitor receiving throughput.',
    descriptionAr:
      'يتابع أوامر الوارد حسب العميل والحالة لمراقبة وتيرة الاستلام والتخزين.',
    supportedFilters: ['dateRange', 'companyId'],
    supportedFormats: ['pdf', 'xlsx', 'csv'],
    preferredChart: 'pie',
    instructions:
      'Summarize inbound order volume by client and status. Highlight completed vs pending receiving loads and any operational backlog.',
    querySpec: {
      entity: 'inbound_orders',
      groupBy: ['companyName', 'status'],
      aggregations: [{ fn: 'count', field: '*', as: 'inbound_count' }],
      orderBy: [{ field: 'inbound_count', dir: 'desc' }],
      limit: 100,
    },
  },
  {
    key: 'returns_analysis',
    name: 'Returns Analysis',
    nameAr: 'تحليل المرتجعات',
    category: 'operations',
    description:
      'Analyzes OMS return volume grouped by client, status, and carrier return stage (free-text reasons are not reported because they can hold customer names).',
    descriptionAr:
      'يحلل حجم مرتجعات OMS حسب العميل والحالة ومرحلة الإرجاع لدى شركة الشحن.',
    supportedFilters: ['dateRange', 'companyId'],
    supportedFormats: ['pdf', 'xlsx', 'csv'],
    preferredChart: 'bar',
    instructions:
      'Analyze return trends across clients, statuses, and carrier return stages. Identify top return drivers and recommend concrete steps to reduce return rates.',
    querySpec: {
      entity: 'oms_returns',
      groupBy: ['companyName', 'status', 'carrierReturnStage'],
      aggregations: [{ fn: 'count', field: '*', as: 'return_count' }],
      orderBy: [{ field: 'return_count', dir: 'desc' }],
      limit: 100,
    },
  },
  {
    key: 'cod_summary',
    name: 'COD Summary',
    nameAr: 'ملخص الدفع عند الاستلام (COD)',
    category: 'finance',
    description:
      'Summarizes Cash-on-Delivery collections, pending receivables, and settled USD account amounts by client and status.',
    descriptionAr:
      'يلخص مبالغ الدفع عند الاستلام المحصلة والمعلقة والمسواة حسب العميل والحالة.',
    supportedFilters: ['dateRange', 'companyId'],
    supportedFormats: ['pdf', 'xlsx', 'csv'],
    preferredChart: 'bar',
    instructions:
      'Summarize COD exposure and settlement progress across clients and statuses. Highlight uncollected or pending COD balances and top-volume clients.',
    querySpec: {
      entity: 'cod_records',
      groupBy: ['companyName', 'status'],
      aggregations: [
        { fn: 'count', field: '*', as: 'cod_orders' },
        { fn: 'sum', field: 'originalAmount', as: 'original_amount' },
        { fn: 'sum', field: 'accountAmount', as: 'usd_account_amount' },
      ],
      orderBy: [{ field: 'usd_account_amount', dir: 'desc' }],
      limit: 100,
    },
  },
  {
    key: 'revenue_by_client',
    name: 'Revenue by Client',
    nameAr: 'الإيرادات حسب العميل',
    category: 'finance',
    description:
      'Breaks down billed invoice totals, VAT, and settled amounts per client and invoice status.',
    descriptionAr:
      'يعرض تفصيل الفواتير الصادرة والضرائب والمبالغ المسواة حسب العميل وحالة الفاتورة.',
    supportedFilters: ['dateRange', 'companyId'],
    supportedFormats: ['pdf', 'xlsx', 'csv'],
    preferredChart: 'bar',
    instructions:
      'Analyze billed revenue and collection efficiency by client. Highlight highest-revenue clients and any gap between grand total and settled amount.',
    querySpec: {
      entity: 'invoices',
      groupBy: ['companyName', 'status'],
      aggregations: [
        { fn: 'count', field: '*', as: 'invoice_count' },
        { fn: 'sum', field: 'grandTotal', as: 'total_billed' },
        { fn: 'sum', field: 'settledAmount', as: 'total_settled' },
      ],
      orderBy: [{ field: 'total_billed', dir: 'desc' }],
      limit: 100,
    },
  },
  {
    key: 'inventory_movement_analysis',
    name: 'Inventory Movement Analysis',
    nameAr: 'تحليل حركة المخزون',
    category: 'inventory',
    description:
      'Aggregates stock movements by movement type and product across inbound, outbound, returns, and adjustments.',
    descriptionAr:
      'يجمع حركات المخزون حسب نوع الحركة والمنتج عبر الوارد والصادر والمرتجعات والتعديلات.',
    supportedFilters: ['dateRange', 'companyId'],
    supportedFormats: ['pdf', 'xlsx', 'csv'],
    preferredChart: 'bar',
    instructions:
      'Analyze inventory movement volume across movement types and products. Highlight high-velocity SKUs and any notable positive or negative adjustments.',
    querySpec: {
      entity: 'inventory_ledger',
      groupBy: ['movementType', 'productName'],
      aggregations: [
        { fn: 'count', field: '*', as: 'movement_events' },
        { fn: 'sum', field: 'quantity', as: 'total_units' },
      ],
      orderBy: [{ field: 'total_units', dir: 'desc' }],
      limit: 100,
    },
  },
  {
    key: 'warehouse_productivity',
    name: 'Warehouse Productivity',
    nameAr: 'إنتاجية المستودع',
    category: 'operations',
    description:
      'Measures warehouse task volume and completion across task types, warehouses, and statuses.',
    descriptionAr:
      'يقيس حجم مهام المستودع وإنجازها حسب نوع المهمة والمستودع والحالة.',
    supportedFilters: ['dateRange', 'warehouseId', 'companyId'],
    supportedFormats: ['pdf', 'xlsx', 'csv'],
    preferredChart: 'bar',
    instructions:
      'Evaluate warehouse task productivity by warehouse, task type, and completion status. Highlight completed vs pending/failed tasks and operational efficiency opportunities.',
    querySpec: {
      entity: 'warehouse_tasks',
      groupBy: ['warehouseCode', 'taskType', 'status'],
      aggregations: [{ fn: 'count', field: '*', as: 'task_count' }],
      orderBy: [{ field: 'task_count', dir: 'desc' }],
      limit: 100,
    },
  },
  {
    key: 'shipping_performance',
    name: 'Shipping Performance',
    nameAr: 'أداء الشحن وشركات التوصيل',
    category: 'shipping',
    description:
      'Compares carrier shipment volume, delivery status distribution, and shipping costs per carrier.',
    descriptionAr:
      'يقارن حجم الشحنات وتوزيع حالات التوصيل وتكاليف الشحن لكل شركة توصيل.',
    supportedFilters: ['dateRange', 'companyId'],
    supportedFormats: ['pdf', 'xlsx', 'csv'],
    preferredChart: 'bar',
    instructions:
      'Compare carrier shipping performance, delivery status ratios, and total/average shipping cost per carrier. Highlight top-performing carriers and high-cost outliers.',
    querySpec: {
      entity: 'carrier_shipments',
      groupBy: ['providerCode', 'status'],
      aggregations: [
        { fn: 'count', field: '*', as: 'shipment_count' },
        { fn: 'sum', field: 'shippingCost', as: 'total_shipping_cost' },
      ],
      orderBy: [{ field: 'shipment_count', dir: 'desc' }],
      limit: 100,
    },
  },
] as const;

export function getBuiltinReport(key: string): BuiltinReportDefinition | undefined {
  return BUILTIN_REPORTS.find((r) => r.key === key);
}
