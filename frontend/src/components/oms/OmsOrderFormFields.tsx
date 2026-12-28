import { useQueries, useQuery } from '@tanstack/react-query';
import { useMemo, useState, type ReactElement } from 'react';

import { InternationalPhoneInput, RecipientNameInput, Textarea } from '@ds';
import { IconButton } from '@ds5';

import { InventoryApi } from '../../api/inventory';
import type { OmsPaymentMethod } from '../../api/oms';
import type { Product } from '../../api/products';
import { ProductsApi } from '../../api/products';
import { QK } from '../../constants/query-keys';
import { addressAreaChanged } from '../../lib/address-area';
import { emptyOmsLine, LIRA_FEE_LABEL, omsLinesTotal, shownCod, type OmsFormLine, type OmsOrderFormValues } from '../../lib/oms-order-edit';
import { localCalendarDateYmd } from '../../lib/order-planning-dates';
import { isArabicUi, tr } from '../../lib/ui-text';
import { moneyText, SHIPPING_FEE_STATE, type ShippingFeeState } from '../../../../shared/lib/money-text';
import { currencyMark, type FormCurrency } from '../../../../shared/lib/order-form-currency';
import { CascadingAddressSelector } from '../CascadingAddressSelector';
import { Combobox } from '../Combobox';
import { DeliveryLocationMap } from '../DeliveryLocationMap';
import { SelectField } from '../SelectField';
import { TextField } from '../TextField';
import { useToast } from '../ToastProvider';

const NO_PIN = { deliveryLat: '', deliveryLng: '' };

/** What the edit window adds to the creation form. */
export interface OmsFormEdit {
  /** The outbound whose own reservation counts as available. */
  outboundOrderId?: string;
  /** The products as they are on the order (listed even when inactive or past the first page). */
  products: Array<{ id: string; label: string; uom: string }>;
  /** Quantity of each product on the order now: it never counts as a shortage. */
  ordered: Map<string, number>;
  /** The units already left the warehouse, so only the extra units need stock. */
  sent: boolean;
  /** Extra units need stock now (false while the order holds none, for example cancelled). */
  needsStock: boolean;
}

const requested = (lines: OmsFormLine[]) => {
  const m = new Map<string, number>();
  for (const l of lines) {
    const n = Number(l.requestedQuantity);
    if (l.productId && n > 0) m.set(l.productId, (m.get(l.productId) ?? 0) + n);
  }
  return m;
};

/** Free stock per product on the form, and the products that do not have enough. */
export function useOmsFormStock(v: OmsOrderFormValues, edit?: OmsFormEdit) {
  const ids = useMemo(() => [...new Set(v.lines.map((l) => l.productId).filter(Boolean))], [v.lines]);
  const results = useQueries({
    queries: ids.map((pid) => ({
      queryKey: QK.availability(pid, v.companyId, edit?.outboundOrderId),
      queryFn: () => InventoryApi.availability(pid, v.companyId, edit?.outboundOrderId),
      enabled: !!v.companyId,
      staleTime: 10_000,
    })),
  });
  const available = new Map<string, number>();
  ids.forEach((pid, i) => {
    const data = results[i]?.data;
    if (data) available.set(pid, Number(data.available) + (edit?.sent ? (edit.ordered.get(pid) ?? 0) : 0));
  });
  const shortIds = new Set<string>();
  if (!edit || edit.needsStock) {
    requested(v.lines).forEach((qty, pid) => {
      const free = available.get(pid);
      if (free !== undefined && qty > free && qty > (edit?.ordered.get(pid) ?? 0)) shortIds.add(pid);
    });
  }
  return { available, shortIds };
}

export function SectionHeading({ title }: { title: string }): ReactElement {
  return <h2 className="ed-card-title">{title}</h2>;
}

function formatAvailable(n: number | undefined): string {
  if (n === undefined || !Number.isFinite(n)) return '…';
  return n.toLocaleString(undefined, { maximumFractionDigits: 4 });
}

const clampNonNegativeQty = (raw: string): string => (raw !== '' && Number(raw) < 0 ? '0' : raw);

/** "300 SYP. Estimate. …", or when it is calculated. Dollars are never written here. */
function LiraFee({ amount, state }: { amount?: string | null; state?: ShippingFeeState | null }): ReactElement {
  const words = SHIPPING_FEE_STATE[amount && state ? state : 'at_settlement'];
  return (
    <>
      {amount ? <><bdi className="font-semibold">{moneyText(amount, 'SYP', isArabicUi() ? 'ar' : 'en')}</bdi>. </> : null}
      {tr(words.en, words.ar)}
    </>
  );
}

/**
 * The OMS order form: Shipping information, Order details, Products. The creation page and the edit
 * window (D-151) both render this, so an order is edited on the same form it was created with. The edit
 * window adds the COD amount and the shipping fee as two more plain fields.
 */
export function OmsOrderFormFields({
  values: v,
  onChange: set,
  stock,
  edit,
  loading = false,
  submitted = false,
  showMoney = true,
  currency,
  liraFee,
}: {
  values: OmsOrderFormValues;
  onChange: (patch: Partial<OmsOrderFormValues>) => void;
  stock: ReturnType<typeof useOmsFormStock>;
  edit?: OmsFormEdit;
  loading?: boolean;
  submitted?: boolean;
  showMoney?: boolean;
  /** The currency of the prices; null while it is not known, and then no price can be typed. */
  currency: FormCurrency | null;
  /** A lira order: its shipping price is in dollars, for super admins only. The others see the estimate in lira. */
  liraFee?: { mayEdit: boolean; amount?: string | null; state?: ShippingFeeState | null };
}): ReactElement {
  const toast = useToast();
  const { available: availabilityByProduct, shortIds } = stock;
  const products = useQuery({
    queryKey: [...QK.products, v.companyId],
    queryFn: () => ProductsApi.list({ companyId: v.companyId || undefined, limit: 200 }),
    enabled: !!v.companyId,
  });
  const activeProducts = useMemo(
    () => (products.data?.items ?? []).filter((p: Product) => p.status === 'active'),
    [products.data],
  );
  const productById = useMemo(() => new Map(activeProducts.map((p) => [p.id, p])), [activeProducts]);
  const known = useMemo(() => new Map((edit?.products ?? []).map((p) => [p.id, p])), [edit?.products]);
  const options = useMemo(
    () => [
      ...activeProducts.map((p) => ({ value: p.id, label: `${p.sku} — ${p.name}` })),
      ...[...known.values()].filter((p) => !productById.has(p.id)).map((p) => ({ value: p.id, label: p.label })),
    ],
    [activeProducts, productById, known],
  );
  const usedProductIds = new Set(v.lines.map((l) => l.productId).filter(Boolean));
  const optionsForLine = (lineKey: string) => {
    const currentId = v.lines.find((l) => l.key === lineKey)?.productId;
    return options.filter((o) => o.value === currentId || !usedProductIds.has(o.value));
  };
  const canAddLine = options.some((o) => !usedProductIds.has(o.value));
  const setLine = (key: string, patch: Partial<OmsFormLine>) =>
    set({ lines: v.lines.map((l) => (l.key === key ? { ...l, ...patch } : l)) });
  const addLine = () => set({ lines: [...v.lines, emptyOmsLine()] });
  const linesSum = omsLinesTotal(v.lines);
  // D-159: a prepaid order has no amount, so its products need no price.
  const prepaid = v.paymentMethod === 'PREPAID';
  const mark = currency ? currencyMark(currency, isArabicUi()) : '';
  const withMark = (text: string) => (mark ? `${text} (${mark})` : text);
  const step = currency === 'SYP' ? '1' : '0.01';
  const [savedFee] = useState(v.shippingFee);
  const totalItems = [...requested(v.lines).values()].reduce((t, n) => t + n, 0);

  return (
    <>
      <section className="ed-card ed-card-body space-y-5">
        <SectionHeading title={tr('Shipping information', 'معلومات الشحن')} />
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          <RecipientNameInput
            label={tr('Recipient name', 'اسم المستلم')}
            value={v.recipientName}
            onChange={(recipientName) => set({ recipientName })}
            disabled={loading}
            submitted={submitted}
            required
          />
          <InternationalPhoneInput
            label={tr('Recipient phone', 'هاتف المستلم')}
            value={v.recipientPhone}
            onChange={(recipientPhone) => set({ recipientPhone })}
            disabled={loading}
            submitted={submitted}
            required
          />
          <CascadingAddressSelector
            value={{ city: v.city, district: v.district, addressLine1: v.addressLine1 }}
            onChange={(next) => {
              set({
                city: next.city,
                district: next.district,
                addressLine1: next.addressLine1,
                ...(addressAreaChanged(v, next) ? NO_PIN : {}),
              });
            }}
            cityLabel={tr('Governorate', 'المحافظة')}
            districtLabel={tr('City/Region', 'المدينة/المنطقة')}
            addressLine1Label={tr('Town/Neighborhood', 'البلدة/الحي')}
            cityPlaceholder={tr('Select or type governorate…', 'اختر أو اكتب المحافظة…')}
            districtPlaceholder={tr('Select or type city/region…', 'اختر أو اكتب المدينة/المنطقة…')}
            addressLine1Placeholder={tr('Select or type town/neighborhood…', 'اختر أو اكتب البلدة/الحي…')}
            disabled={loading}
            cityRequired
            districtRequired
            addressLine1Required
          />
          <div className="md:col-span-2">
            <TextField
              label={tr('Street / Detailed Address (optional)', 'الشارع / العنوان التفصيلي (اختياري)')}
              value={v.addressLine2}
              onChange={(e) => set({ addressLine2: e.target.value })}
              disabled={loading}
              placeholder={tr('Street name, building, floor…', 'اسم الشارع، المبنى، الطابق…')}
            />
            <p className="mt-1 text-xs text-text-muted">
              Add it if you have it / أضفه إن توفر — الشارع، البناء، الطابق
            </p>
          </div>
        </div>
        <DeliveryLocationMap
          lat={v.deliveryLat}
          lng={v.deliveryLng}
          onChange={({ lat, lng }) => set({ deliveryLat: lat, deliveryLng: lng })}
          onAddressResolved={(addr) =>
            set({
              city: addr.governorate,
              district: addr.cityRegion,
              addressLine1: addr.townNeighborhood,
              deliveryLat: addr.lat,
              deliveryLng: addr.lng,
            })
          }
          onAddressUnavailable={(msg) => toast.error(msg)}
          disabled={loading}
          governorate={v.city}
          city={v.district}
          neighborhood={v.addressLine1}
          street={v.addressLine2}
          onRemovePin={() => set(NO_PIN)}
        />
      </section>

      <section className="ed-card ed-card-body space-y-5">
        <SectionHeading title={tr('Order details', 'تفاصيل الطلب')} />
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          <TextField
            label={tr('Required ship date', 'تاريخ الشحن المطلوب')}
            type="date"
            required
            // An old date already on the order may stay; a newly chosen one is checked on save.
            min={edit ? undefined : localCalendarDateYmd()}
            value={v.shipDate}
            onChange={(e) => set({ shipDate: e.target.value })}
            disabled={loading}
          />
          <SelectField
            label={tr('Payment method', 'طريقة الدفع')}
            value={v.paymentMethod}
            onChange={(e) => set({ paymentMethod: e.target.value as OmsPaymentMethod | '' })}
            disabled={loading}
            required
            options={[
              { value: '', label: '—' },
              { value: 'COD', label: 'COD' },
              { value: 'PREPAID', label: tr('Prepaid', 'مدفوع مسبقًا') },
              { value: 'CREDIT', label: tr('Credit', 'آجل') },
            ]}
          />
          {edit && showMoney && v.paymentMethod === 'COD' ? (
            <div>
              <TextField
                label={withMark(tr('COD amount', 'مبلغ الدفع عند الاستلام'))}
                type="number"
                min={0}
                step={step}
                required
                data-testid="oms-form-cod"
                value={shownCod(v)}
                onChange={(e) => set({ codAmount: e.target.value, codFollows: false })}
                disabled={loading}
              />
              {v.codFollows ? (
                <p className="mt-1 text-xs text-text-muted">{tr('Follows the products total.', 'يتبع إجمالي المنتجات.')}</p>
              ) : Number(v.codAmount || NaN) !== linesSum ? (
                <button
                  type="button"
                  className="mt-1 text-xs font-medium text-brand-700 hover:underline"
                  data-testid="oms-form-cod-follow"
                  onClick={() => set({ codFollows: true })}
                  disabled={loading}
                >
                  {tr(`Use the products total (${linesSum})`, `استخدم إجمالي المنتجات (${linesSum})`)}
                </button>
              ) : null}
            </div>
          ) : null}
          {edit && showMoney && (!liraFee || liraFee.mayEdit) ? (
            <div>
              <TextField
                label={`${liraFee ? tr(LIRA_FEE_LABEL.en, LIRA_FEE_LABEL.ar) : tr('Shipping fee', 'رسوم الشحن')} (USD)`}
                type="number"
                min={0}
                step="0.01"
                data-testid="oms-form-fee"
                value={v.shippingFee}
                onChange={(e) => set({ shippingFee: e.target.value })}
                disabled={loading}
              />
              {liraFee ? (
                <p className="mt-1 text-xs text-text-muted" data-testid="oms-form-fee-lira">
                  {v.shippingFee === savedFee ? <>{tr('In lira:', 'بالليرة:')} <LiraFee {...liraFee} /></> : tr('The estimate in lira is updated when you save.', 'يُحدَّث التقدير بالليرة عند الحفظ.')}
                </p>
              ) : null}
            </div>
          ) : null}
          {edit && showMoney && liraFee && !liraFee.mayEdit ? (
            <div>
              <span className="mb-1 block text-xs font-medium text-text-muted">{tr('Shipping fee', 'رسوم الشحن')}</span>
              <p className="text-sm text-text-strong" data-testid="oms-form-fee-lira"><LiraFee {...liraFee} /></p>
            </div>
          ) : null}
        </div>
        <Textarea
          label={tr('Notes', 'ملاحظات')}
          value={v.notes}
          onChange={(e) => set({ notes: e.target.value })}
          rows={2}
          disabled={loading}
        />
      </section>

      <section className="space-y-4">
        <SectionHeading title={tr('Products', 'المنتجات')} />

        <div className="space-y-3">
          <div className="hidden gap-3 px-0.5 sm:grid sm:grid-cols-[minmax(0,1fr)_120px_120px_40px]">
            <span className="text-[10px] font-bold uppercase tracking-[0.08em] text-text-muted">{tr('Product', 'المنتج')}<span aria-hidden="true" className="ms-0.5 text-danger-600">
                *
              </span>
            </span>
            <span className="text-[10px] font-bold uppercase tracking-[0.08em] text-text-muted">{tr('Quantity', 'الكمية')}<span aria-hidden="true" className="ms-0.5 text-danger-600">
                *
              </span>
            </span>
            <span className="text-[10px] font-bold uppercase tracking-[0.08em] text-text-muted">{withMark(tr('Unit price', 'سعر الوحدة'))}{prepaid ? null : <span aria-hidden="true" className="ms-0.5 text-danger-600">
                *
              </span>}
            </span>
            <span className="sr-only">{tr('Remove', 'إزالة')}</span>
          </div>

          {showMoney && mark ? (
            <p className="text-xs text-text-muted sm:hidden">{tr(`Prices are in ${mark}`, `الأسعار بـ ${mark}`)}</p>
          ) : null}

          {v.lines.map((line) => {
            const uom = productById.get(line.productId)?.uom ?? known.get(line.productId)?.uom;
            const avail = line.productId
              ? availabilityByProduct.get(line.productId)
              : undefined;
            const isShort = shortIds.has(line.productId);

            return (
              <div
                key={line.key}
                className="grid grid-cols-1 items-start gap-3 sm:grid-cols-[minmax(0,1fr)_120px_120px_40px]"
              >
                <div className="min-w-0">
                  <Combobox
                    value={line.productId}
                    onChange={(id) =>
                      setLine(line.key, {
                        productId: id,
                        requestedQuantity: clampNonNegativeQty(line.requestedQuantity),
                        discount: undefined,
                        specificLotId: undefined,
                      })
                    }
                    options={optionsForLine(line.key)}
                    placeholder={tr('Search and select a product...', 'ابحث واختر منتجًا...')}
                    disabled={loading || !v.companyId}
                    clearable={false}
                    dropdownInFlow
                    emptyMessage={tr('All products are already on this order.', 'جميع المنتجات مضافة إلى هذا الطلب.')}
                  />
                  {uom ? (
                    <p className="mt-1.5 text-[11px] text-text-muted">{tr('Current quantity:', 'الكمية الحالية:')}{' '}
                      <span
                        className={[
                          'font-mono font-semibold',
                          isShort ? 'text-status-warning-fg' : 'text-text-strong',
                        ].join(' ')}
                      >
                        {formatAvailable(avail)}
                      </span>{' '}
                      <span className="uppercase text-text-body">{uom}</span>
                    </p>
                  ) : null}
                  {isShort ? (
                    <p className="mt-1 text-[11px] font-medium text-status-warning-fg">{edit ? tr('Not enough stock for this quantity.', 'لا يوجد مخزون كافٍ لهذه الكمية.') : tr('Insufficient stock — order can be created, but cannot be approved until stock is available.', 'المخزون غير كافٍ — يمكن إنشاء الطلب لكن لا يمكن الموافقة عليه حتى يتوفر المخزون.')}</p>
                  ) : null}
                </div>
                <TextField
                  type="number"
                  min={0}
                  step="1"
                  aria-label={tr('Quantity', 'الكمية')}
                  value={line.requestedQuantity}
                  onChange={(e) => setLine(line.key, { requestedQuantity: clampNonNegativeQty(e.target.value) })}
                  disabled={loading || !line.productId}
                  placeholder={line.productId ? tr('Enter Qty', 'أدخل الكمية') : tr('Select a product first', 'اختر منتجًا أولًا')}
                />
                {showMoney ? (
                  <TextField
                    type="number"
                    min={0}
                    step={step}
                    aria-label={tr('Unit price', 'سعر الوحدة')}
                    value={line.unitPrice}
                    onChange={(e) => setLine(line.key, { unitPrice: e.target.value })}
                    required={!edit && !prepaid}
                    disabled={loading || !line.productId || !currency}
                    placeholder={line.productId ? (prepaid ? tr('Optional', 'اختياري') : tr('Enter price', 'أدخل السعر')) : tr('Select a product first', 'اختر منتجًا أولًا')}
                  />
                ) : (
                  <div className="hidden sm:block" />
                )}
                <IconButton
                  icon="trash"
                  label={tr('Remove', 'إزالة')}
                  disabled={v.lines.length <= 1 || loading}
                  onClick={() => set({ lines: v.lines.filter((l) => l.key !== line.key) })}
                  outline
                />
              </div>
            );
          })}

          <div className="grid grid-cols-1 items-start gap-3 sm:grid-cols-[minmax(0,1fr)_120px_120px_40px]">
            <div className="hidden sm:block" />
            <div className="hidden sm:block" />
            <div className="hidden sm:block" />
            <IconButton
              icon="plus"
              label={tr('+ Add line', '+ إضافة بند')}
              disabled={loading || !v.companyId || !canAddLine}
              title={
                !canAddLine && activeProducts.length > 0
                  ? tr('All products are already on this order.', 'جميع المنتجات مضافة إلى هذا الطلب.')
                  : tr('+ Add line', '+ إضافة بند')
              }
              onClick={addLine}
              outline
            />
          </div>

          <p className="text-sm text-text-muted">{tr('Total items:', 'إجمالي العناصر:')}{' '}
            <span className="font-semibold tabular-nums text-text-strong">
              {totalItems.toLocaleString(undefined, { maximumFractionDigits: 4 })}
            </span>
            {showMoney ? (
              <>
                <span className="mx-2 text-border-strong">·</span>{tr('Subtotal:', 'المجموع الفرعي:')}{' '}
            <span className="font-semibold tabular-nums text-text-strong">
              {prepaid && linesSum === 0 ? '—' : `${linesSum.toLocaleString(undefined, { maximumFractionDigits: 2 })} ${mark}`}
            </span>
              </>
            ) : null}
          </p>

          {shortIds.size > 0 ? (
            <div
              className="rounded-md border border-status-warning-border bg-status-warning-bg p-3 text-xs text-status-warning-fg"
              role="status"
            >{edit ? tr('Not enough stock for the quantities marked above. Lower them to save.', 'لا يوجد مخزون كافٍ للكميات المحددة أعلاه. قلّلها للحفظ.') : tr('Insufficient stock. This order can be created, but it cannot be approved until sufficient stock is available.', 'المخزون غير كافٍ. يمكن إنشاء هذا الطلب لكن لا يمكن الموافقة عليه حتى يتوفر مخزون كافٍ.')}</div>
          ) : null}
        </div>
      </section>
    </>
  );
}
