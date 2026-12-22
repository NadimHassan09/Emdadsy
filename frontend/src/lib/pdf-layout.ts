/** P-007 (client 2026-12-22): the choices for sorting and grouping the orders of a PDF report. */
export type PdfDirection = 'asc' | 'desc';
export type PdfLayout<S extends string = string, G extends string = string> = { sort: S; dir: PdfDirection; group: G };

type Text = { en: string; ar: string };
type Kind = 'text' | 'number' | 'date' | 'amount' | 'status';
export type SortOption<S extends string> = Text & { value: S; kind: Kind };
export type GroupOption<G extends string> = Text & { value: G };

/** What each direction means in words: "ascending" says little about a date or a name. */
export const DIRECTION_LABEL: Record<Kind, Record<PdfDirection, Text>> = {
  text: { asc: { en: 'A to Z', ar: 'من أ إلى ي' }, desc: { en: 'Z to A', ar: 'من ي إلى أ' } },
  number: { asc: { en: 'Lowest number first', ar: 'الرقم الأصغر أولاً' }, desc: { en: 'Highest number first', ar: 'الرقم الأكبر أولاً' } },
  date: { asc: { en: 'Oldest first', ar: 'الأقدم أولاً' }, desc: { en: 'Newest first', ar: 'الأحدث أولاً' } },
  amount: { asc: { en: 'Smallest first', ar: 'الأقل أولاً' }, desc: { en: 'Largest first', ar: 'الأعلى أولاً' } },
  status: { asc: { en: 'Delivered first', ar: 'المسلّم أولاً' }, desc: { en: 'Returned first', ar: 'المرتجع أولاً' } },
};

export type SettlementPdfSort = 'status' | 'number' | 'date' | 'created' | 'shipped' | 'city' | 'recipient' | 'cod' | 'net';
export type SettlementPdfGroup = 'none' | 'status' | 'city' | 'day';
export type SettlementPdfLayout = PdfLayout<SettlementPdfSort, SettlementPdfGroup>;

export const SETTLEMENT_PDF_SORTS: SortOption<SettlementPdfSort>[] = [
  { value: 'status', kind: 'status', en: 'Status', ar: 'الحالة' },
  { value: 'number', kind: 'number', en: 'Order number', ar: 'رقم الطلب' },
  { value: 'date', kind: 'date', en: 'Delivery or return date', ar: 'تاريخ التسليم أو الإرجاع' },
  { value: 'created', kind: 'date', en: 'Creation date', ar: 'تاريخ الإنشاء' },
  { value: 'shipped', kind: 'date', en: 'Shipping date', ar: 'تاريخ الشحن' },
  { value: 'city', kind: 'text', en: 'City', ar: 'المدينة' },
  { value: 'recipient', kind: 'text', en: 'Recipient', ar: 'المستلم' },
  { value: 'cod', kind: 'amount', en: 'Collected amount', ar: 'مبلغ التحصيل' },
  { value: 'net', kind: 'amount', en: 'Net amount', ar: 'الصافي' },
];
export const SETTLEMENT_PDF_GROUPS: GroupOption<SettlementPdfGroup>[] = [
  { value: 'none', en: 'No grouping', ar: 'بدون تجميع' },
  { value: 'status', en: 'Status', ar: 'الحالة' },
  { value: 'city', en: 'City', ar: 'المدينة' },
  { value: 'day', en: 'Delivery or return day', ar: 'يوم التسليم أو الإرجاع' },
];

export type CodPdfSort = 'created' | 'number' | 'collected' | 'paid' | 'client' | 'city' | 'recipient' | 'amount';
export type CodPdfGroup = 'none' | 'client' | 'status' | 'city';
export type CodPdfLayout = PdfLayout<CodPdfSort, CodPdfGroup>;

export const COD_PDF_SORTS: SortOption<CodPdfSort>[] = [
  { value: 'created', kind: 'date', en: 'Record date (as in the list)', ar: 'تاريخ السجل (كما في القائمة)' },
  { value: 'number', kind: 'number', en: 'Order number', ar: 'رقم الطلب' },
  { value: 'collected', kind: 'date', en: 'Collection date', ar: 'تاريخ التحصيل' },
  { value: 'paid', kind: 'date', en: 'Payout date', ar: 'تاريخ الدفع' },
  { value: 'client', kind: 'text', en: 'Client', ar: 'العميل' },
  { value: 'city', kind: 'text', en: 'City', ar: 'المدينة' },
  { value: 'recipient', kind: 'text', en: 'Recipient', ar: 'المستلم' },
  { value: 'amount', kind: 'amount', en: 'COD amount', ar: 'مبلغ التحصيل' },
];
export const COD_PDF_GROUPS: GroupOption<CodPdfGroup>[] = [
  { value: 'none', en: 'No grouping', ar: 'بدون تجميع' },
  { value: 'client', en: 'Client', ar: 'العميل' },
  { value: 'status', en: 'Collection status', ar: 'حالة التحصيل' },
  { value: 'city', en: 'City', ar: 'المدينة' },
];
/** The list on the page: newest record first. */
export const COD_PDF_STANDARD: CodPdfLayout = { sort: 'created', dir: 'desc', group: 'none' };

export const samePdfLayout = (a: PdfLayout, b: PdfLayout) => a.sort === b.sort && a.dir === b.dir && a.group === b.group;
