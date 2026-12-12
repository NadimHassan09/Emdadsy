import { useMutation, useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useState, type FormEvent, type ReactElement } from 'react';
import { Link, useNavigate } from 'react-router-dom';

import { Button, Textarea, InternationalPhoneInput, RecipientNameInput, createInternationalPhoneValue } from '@ds';
import { Button as Ds5Button, Icon, IconButton, Page, PageHead } from '@ds5';

import { CompaniesApi } from '../api/companies';
import { InventoryApi } from '../api/inventory';
import type { CreateOmsOrderInput, OmsPaymentMethod } from '../api/oms';
import { OmsApi } from '../api/oms';
import type { Product } from '../api/products';
import { ProductsApi } from '../api/products';
import { useAuth } from '../auth/AuthContext';
import { CascadingAddressSelector } from '../components/CascadingAddressSelector';
import { validateSyrianAddressHierarchy } from '../data/syria-address';
import { Combobox } from '../components/Combobox';
import { DeliveryLocationMap } from '../components/DeliveryLocationMap';
import { SelectField } from '../components/SelectField';
import { TextField } from '../components/TextField';
import { useToast } from '../components/ToastProvider';
import { QK } from '../constants/query-keys';
import { companyFilterComboboxOptions } from '../lib/company-filter-options';
import { isYmdOnOrAfterLocalToday, localCalendarDateYmd } from '../lib/order-planning-dates';
import { canAccessInternalTransfer } from '../lib/rbac';
import {
  isValidRecipientName,
  phoneFromStoredValue,
} from '../../../shared/lib/recipient-contact';
import { streetForCreate } from '../../../shared/lib/order-street';
import {
  clearListUiCache,
  readListUiCache,
  writeListUiCache,
} from '../../../shared/design-system-next/hooks/listUiCache';
import { tr } from '../lib/ui-text';
import { addressAreaChanged } from '../lib/address-area';

type DraftLine = {
  key: string;
  productId: string;
  requestedQuantity: string;
  unitPrice: string;
};

type OmsCreateDraft = {
  companyId: string;
  shipDate: string;
  recipientName: string;
  recipientPhone: string;
  recipientPhoneCountry?: string;
  city: string;
  district: string;
  addressLine1: string;
  addressLine2: string;
  deliveryLat: string;
  deliveryLng: string;
  paymentMethod: OmsPaymentMethod | '';
  notes: string;
  lines: DraftLine[];
};

const OMS_CREATE_DRAFT_KEY = 'form:/orders/oms/new';

function readOmsCreateDraft(): OmsCreateDraft | undefined {
  return readListUiCache<OmsCreateDraft>(OMS_CREATE_DRAFT_KEY);
}

const emptyLine = (): DraftLine => ({
  key: `n-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
  productId: '',
  requestedQuantity: '',
  unitPrice: '',
});

function SectionHeading({ title }: { title: string }): ReactElement {
  return (
    <h2 className="ed-card-title">
      {title}
    </h2>
  );
}

function formatAvailable(n: number | undefined): string {
  if (n === undefined || !Number.isFinite(n)) return '…';
  return n.toLocaleString(undefined, { maximumFractionDigits: 4 });
}

export function OmsOrderCreatePage(): ReactElement {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const toast = useToast();
  const { user } = useAuth();
  const isAdmin = canAccessInternalTransfer(user?.role);
  const savedDraft = readOmsCreateDraft();

  const [companyId, setCompanyId] = useState(
    savedDraft?.companyId || user?.tenantCompanyId || '',
  );
  const [shipDate, setShipDate] = useState(
    () => savedDraft?.shipDate || localCalendarDateYmd(),
  );
  const [recipientName, setRecipientName] = useState(savedDraft?.recipientName ?? '');
  const [recipientPhone, setRecipientPhone] = useState(() => {
    const stored = phoneFromStoredValue(
      savedDraft?.recipientPhone,
      savedDraft?.recipientPhoneCountry,
    );
    return createInternationalPhoneValue(stored.countryIso, stored.nationalNumber);
  });
  const [contactSubmitted, setContactSubmitted] = useState(false);
  const [city, setCity] = useState(savedDraft?.city ?? '');
  const [district, setDistrict] = useState(savedDraft?.district ?? '');
  const [addressLine1, setAddressLine1] = useState(savedDraft?.addressLine1 ?? '');
  const [addressLine2, setAddressLine2] = useState(savedDraft?.addressLine2 ?? '');
  const [deliveryLat, setDeliveryLat] = useState(savedDraft?.deliveryLat ?? '');
  const [deliveryLng, setDeliveryLng] = useState(savedDraft?.deliveryLng ?? '');
  // The order's own currency: dollar, new Syrian pound or old Syrian pound. Carriers still get their own.
  const [paymentMethod, setPaymentMethod] = useState<OmsPaymentMethod | ''>(
    savedDraft?.paymentMethod ?? '',
  );
  const [notes, setNotes] = useState(savedDraft?.notes ?? '');
  const [lines, setLines] = useState<DraftLine[]>(
    savedDraft?.lines?.length ? savedDraft.lines : [emptyLine()],
  );
  const [error, setError] = useState<string | null>(null);

  const effectiveCompanyId = companyId || user?.tenantCompanyId || '';

  const companies = useQuery({
    queryKey: QK.companies,
    queryFn: () => CompaniesApi.list(),
    staleTime: 10 * 60_000,
    enabled: isAdmin,
  });

  const products = useQuery({
    queryKey: [...QK.products, effectiveCompanyId],
    queryFn: () => ProductsApi.list({ companyId: effectiveCompanyId || undefined, limit: 200 }),
    enabled: !!effectiveCompanyId,
  });

  const clientOptions = useMemo(
    () =>
      companyFilterComboboxOptions(companies.data, tr('Select client…', 'اختر العميل…')).filter((o) => o.value !== ''),
    [companies.data],
  );

  const activeProducts = useMemo(
    () => (products.data?.items ?? []).filter((p: Product) => p.status === 'active'),
    [products.data],
  );

  const productById = useMemo(() => {
    const map = new Map<string, Product>();
    for (const p of activeProducts) map.set(p.id, p);
    return map;
  }, [activeProducts]);

  const usedProductIds = useMemo(
    () => new Set(lines.map((l) => l.productId).filter(Boolean)),
    [lines],
  );

  const optionsForLine = (lineKey: string) => {
    const currentId = lines.find((l) => l.key === lineKey)?.productId;
    return activeProducts
      .filter((p) => p.id === currentId || !usedProductIds.has(p.id))
      .map((p) => ({
        value: p.id,
        label: `${p.sku} — ${p.name}`,
      }));
  };

  const canAddLine = activeProducts.some((p) => !usedProductIds.has(p.id));

  const distinctProductIds = useMemo(
    () => Array.from(new Set(lines.map((l) => l.productId).filter(Boolean))),
    [lines],
  );

  const availabilityResults = useQueries({
    queries: distinctProductIds.map((pid) => ({
      queryKey: QK.availability(pid, effectiveCompanyId),
      queryFn: () => InventoryApi.availability(pid, effectiveCompanyId),
      enabled: !!pid && !!effectiveCompanyId,
      staleTime: 10_000,
    })),
  });

  const availabilityByProduct = useMemo(() => {
    const m = new Map<string, number>();
    distinctProductIds.forEach((pid, i) => {
      const r = availabilityResults[i]?.data;
      if (r) m.set(pid, Number(r.available));
    });
    return m;
  }, [availabilityResults, distinctProductIds]);

  const requestedByProduct = useMemo(() => {
    const m = new Map<string, number>();
    for (const l of lines) {
      if (!l.productId) continue;
      const n = Number(l.requestedQuantity);
      if (!Number.isFinite(n) || n <= 0) continue;
      m.set(l.productId, (m.get(l.productId) ?? 0) + n);
    }
    return m;
  }, [lines]);

  const shortages = useMemo(() => {
    const out: { productId: string; requested: number; available: number }[] = [];
    requestedByProduct.forEach((qty, pid) => {
      const avail = availabilityByProduct.get(pid);
      if (avail !== undefined && qty > avail) {
        out.push({ productId: pid, requested: qty, available: avail });
      }
    });
    return out;
  }, [availabilityByProduct, requestedByProduct]);

  const clampNonNegativeQty = (raw: string): string => {
    if (raw === '') return raw;
    const n = Number(raw);
    if (!Number.isFinite(n)) return raw;
    if (n < 0) return '0';
    return raw;
  };

  const linesSum = useMemo(() => {
    return lines.reduce((sum, l) => {
      const qty = Number(l.requestedQuantity);
      const price = Number(l.unitPrice);
      if (!l.productId || !(qty > 0) || !(price >= 0) || Number.isNaN(price)) return sum;
      return sum + qty * price;
    }, 0);
  }, [lines]);

  const totalItems = useMemo(() => {
    return lines.reduce((sum, l) => {
      const qty = Number(l.requestedQuantity);
      if (!l.productId || !(qty > 0)) return sum;
      return sum + qty;
    }, 0);
  }, [lines]);


  const addLine = () => {
    if (!canAddLine) {
      toast.error(tr('All products are already on this order.', 'جميع المنتجات مضافة إلى هذا الطلب.'));
      return;
    }
    setLines((prev) => [...prev, emptyLine()]);
  };

  const createMut = useMutation({
    mutationFn: (payload: CreateOmsOrderInput) => OmsApi.create(payload),
    onSuccess: (order) => {
      clearListUiCache(OMS_CREATE_DRAFT_KEY);
      toast.success(tr('OMS order created.', 'تم إنشاء طلب OMS.'));
      void qc.invalidateQueries({ queryKey: QK.omsOrders });
      void qc.invalidateQueries({ queryKey: QK.omsDashboard });
      navigate(`/orders/oms/${order.id}`);
    },
    onError: (err: Error) => setError(err.message || tr('Could not submit order.', 'تعذر إرسال الطلب.')),
  });

  useEffect(() => {
    writeListUiCache<OmsCreateDraft>(OMS_CREATE_DRAFT_KEY, {
      companyId,
      shipDate,
      recipientName,
      recipientPhone: recipientPhone.e164 || recipientPhone.nationalNumber,
      recipientPhoneCountry: recipientPhone.countryIso,
      city,
      district,
      addressLine1,
      addressLine2,
      deliveryLat,
      deliveryLng,
      paymentMethod,
      notes,
      lines,
    });
  }, [
    companyId,
    shipDate,
    recipientName,
    recipientPhone,
    city,
    district,
    addressLine1,
    addressLine2,
    deliveryLat,
    deliveryLng,
    paymentMethod,
    notes,
    lines,
  ]);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    setContactSubmitted(true);
    if (!recipientName.trim()) {
      setError(tr('Recipient name is required.', 'اسم المستلم مطلوب.'));
      return;
    }
    if (!isValidRecipientName(recipientName)) {
      setError(tr('Name can only contain Arabic or English letters and spaces.', 'يمكن أن يحتوي الاسم على أحرف عربية أو إنجليزية ومسافات فقط.'));
      return;
    }
    if (recipientPhone.isEmpty || !recipientPhone.isValid) {
      setError(tr('Recipient phone is required.', 'هاتف المستلم مطلوب.'));
      return;
    }
    const addressValidation = validateSyrianAddressHierarchy({ city, district, addressLine1 });
    if (!addressValidation.valid) {
      setError(addressValidation.error ?? tr('Invalid address selection.', 'اختيار العنوان غير صالح.'));
      return;
    }
    // M2-08: the street is optional.
    if (!paymentMethod) {
      setError(tr('Payment method is required.', 'طريقة الدفع مطلوبة.'));
      return;
    }
    if (!effectiveCompanyId) {
      setError(tr('Pick a client.', 'اختر عميلًا.'));
      return;
    }
    if (!isYmdOnOrAfterLocalToday(shipDate)) {
      setError(tr('Required ship date cannot be before today.', 'لا يمكن أن يكون تاريخ الشحن المطلوب قبل اليوم.'));
      return;
    }
    // Stock shortages are informational only — Approve is the stock gate.

    // Map pin is optional — cascading address is sufficient for OMS create.

    const payloadLines: CreateOmsOrderInput['lines'] = [];
    for (const l of lines) {
      if (!l.productId || !l.requestedQuantity) continue;
      const qty = Number(l.requestedQuantity);
      const unitPrice = Number(l.unitPrice);
      if (!(qty > 0)) continue;
      if (Number.isNaN(unitPrice) || unitPrice < 0) {
        setError(tr('Each product line needs a valid price.', 'يحتاج كل بند منتج إلى سعر صالح.'));
        return;
      }
      payloadLines.push({
        productId: l.productId,
        requestedQuantity: qty,
        unitPrice,
      });
    }
    if (payloadLines.length === 0) {
      setError(tr('Add at least one line with quantity and price.', 'أضف بندًا واحدًا على الأقل بكمية وسعر.'));
      return;
    }
    setError(null);
    createMut.mutate({
      companyId: effectiveCompanyId,
      requiredShipDate: shipDate,
      recipientName: recipientName.trim() || undefined,
      recipientPhone: recipientPhone.e164 || undefined,
      city: city.trim() || undefined,
      district: district.trim() || undefined,
      addressLine1: addressLine1.trim() || undefined,
      addressLine2: streetForCreate(addressLine2),
      shippingReceiverLat: deliveryLat.trim() ? Number(deliveryLat) : undefined,
      shippingReceiverLng: deliveryLng.trim() ? Number(deliveryLng) : undefined,
      notes: notes.trim() || undefined,
      paymentMethod: paymentMethod || undefined,
      currency: 'USD',
      lines: payloadLines,
      shippingPhoneCountry: recipientPhone.countryIso || undefined,
    });
  };

  const loading = createMut.isPending;

  return (
    <Page>
      <div className="mx-auto w-full max-w-4xl space-y-3">
        <nav aria-label={tr('Breadcrumb', 'مسار التنقل')}>
          <Link to="/orders/oms" className="ed-back">
            <Icon name="chevron-left" />{tr('Back to online orders', 'العودة إلى الطلبات الإلكترونية')}</Link>
        </nav>
        <PageHead title={tr('New online order', 'طلب إلكتروني جديد')} subtitle={tr('Create an order from your store channel.', 'أنشئ طلبًا من قناة متجرك.')} />
      </div>

      <form id="create-admin-oms" onSubmit={submit} className="mx-auto w-full max-w-4xl space-y-4">
        {error ? (
          <p
            className="rounded-lg border border-status-danger-border bg-status-danger-bg px-3 py-2 text-sm text-status-danger-fg"
            role="alert"
          >
            {error}
          </p>
        ) : null}

        {isAdmin ? (
          <section className="ed-card ed-card-body space-y-5">
            <SectionHeading title={tr('Client', 'العميل')} />
            <Combobox
              label={tr('Client', 'العميل')}
              value={companyId}
              onChange={setCompanyId}
              options={clientOptions}
              placeholder={tr('Select client…', 'اختر العميل…')}
              disabled={loading}
            />
          </section>
        ) : null}

        <section className="ed-card ed-card-body space-y-5">
          <SectionHeading title={tr('Shipping information', 'معلومات الشحن')} />
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            <RecipientNameInput
              label={tr('Recipient name', 'اسم المستلم')}
              value={recipientName}
              onChange={setRecipientName}
              disabled={loading}
              submitted={contactSubmitted}
              required
            />
            <InternationalPhoneInput
              label={tr('Recipient phone', 'هاتف المستلم')}
              value={recipientPhone}
              onChange={setRecipientPhone}
              disabled={loading}
              submitted={contactSubmitted}
              required
            />
            <CascadingAddressSelector
              value={{ city, district, addressLine1 }}
              onChange={(next) => {
                if (addressAreaChanged({ city, district, addressLine1 }, next)) {
                  setDeliveryLat('');
                  setDeliveryLng('');
                }
                setCity(next.city);
                setDistrict(next.district);
                setAddressLine1(next.addressLine1);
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
                value={addressLine2}
                onChange={(e) => setAddressLine2(e.target.value)}
                disabled={loading}
                placeholder={tr('Street name, building, floor…', 'اسم الشارع، المبنى، الطابق…')}
              />
              <p className="mt-1 text-xs text-text-muted">
                Add it if you have it / أضفه إن توفر — الشارع، البناء، الطابق
              </p>
            </div>
          </div>
          <DeliveryLocationMap
            lat={deliveryLat}
            lng={deliveryLng}
            onChange={({ lat, lng }) => {
              setDeliveryLat(lat);
              setDeliveryLng(lng);
            }}
            onAddressResolved={(addr) => {
              setCity(addr.governorate);
              setDistrict(addr.cityRegion);
              setAddressLine1(addr.townNeighborhood);
              setDeliveryLat(addr.lat);
              setDeliveryLng(addr.lng);
            }}
            onAddressUnavailable={(msg) => toast.error(msg)}
            disabled={loading}
            governorate={city}
            city={district}
            neighborhood={addressLine1}
            street={addressLine2}
            onRemovePin={() => {
              setDeliveryLat('');
              setDeliveryLng('');
            }}
          />
        </section>

        <section className="ed-card ed-card-body space-y-5">
          <SectionHeading title={tr('Order details', 'تفاصيل الطلب')} />
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            <TextField
              label={tr('Required ship date', 'تاريخ الشحن المطلوب')}
              type="date"
              required
              min={localCalendarDateYmd()}
              value={shipDate}
              onChange={(e) => setShipDate(e.target.value)}
              disabled={loading}
            />
            <SelectField
              label={tr('Payment method', 'طريقة الدفع')}
              value={paymentMethod}
              onChange={(e) => setPaymentMethod(e.target.value as OmsPaymentMethod | '')}
              disabled={loading}
              required
              options={[
                { value: '', label: '—' },
                { value: 'COD', label: 'COD' },
                { value: 'PREPAID', label: tr('Prepaid', 'مدفوع مسبقًا') },
                { value: 'CREDIT', label: tr('Credit', 'آجل') },
              ]}
            />
          </div>
          <Textarea
            label={tr('Notes', 'ملاحظات')}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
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
              <span className="text-[10px] font-bold uppercase tracking-[0.08em] text-text-muted">{tr('Unit price', 'سعر الوحدة')}<span aria-hidden="true" className="ms-0.5 text-danger-600">
                  *
                </span>
              </span>
              <span className="sr-only">{tr('Remove', 'إزالة')}</span>
            </div>

            {lines.map((line) => {
              const p = productById.get(line.productId);
              const avail = line.productId
                ? availabilityByProduct.get(line.productId)
                : undefined;
              const summed = line.productId
                ? requestedByProduct.get(line.productId) ?? 0
                : 0;
              const isShort = avail !== undefined && summed > avail;

              return (
                <div
                  key={line.key}
                  className="grid grid-cols-1 items-start gap-3 sm:grid-cols-[minmax(0,1fr)_120px_120px_40px]"
                >
                  <div className="min-w-0">
                    <Combobox
                      value={line.productId}
                      onChange={(id) =>
                        setLines((prev) =>
                          prev.map((l) =>
                            l.key === line.key
                              ? {
                                  ...l,
                                  productId: id,
                                  requestedQuantity: clampNonNegativeQty(l.requestedQuantity),
                                }
                              : l,
                          ),
                        )
                      }
                      options={optionsForLine(line.key)}
                      placeholder={tr('Search and select a product...', 'ابحث واختر منتجًا...')}
                      disabled={loading || !effectiveCompanyId}
                      clearable={false}
                      dropdownInFlow
                      emptyMessage={tr('All products are already on this order.', 'جميع المنتجات مضافة إلى هذا الطلب.')}
                    />
                    {p ? (
                      <p className="mt-1.5 text-[11px] text-text-muted">{tr('Current quantity:', 'الكمية الحالية:')}{' '}
                        <span
                          className={[
                            'font-mono font-semibold',
                            isShort ? 'text-status-warning-fg' : 'text-text-strong',
                          ].join(' ')}
                        >
                          {formatAvailable(avail)}
                        </span>{' '}
                        <span className="uppercase text-text-body">{p.uom}</span>
                      </p>
                    ) : null}
                    {isShort ? (
                      <p className="mt-1 text-[11px] font-medium text-status-warning-fg">{tr('Insufficient stock — order can be created, but cannot be approved until stock is available.', 'المخزون غير كافٍ — يمكن إنشاء الطلب لكن لا يمكن الموافقة عليه حتى يتوفر المخزون.')}</p>
                    ) : null}
                  </div>
                  <TextField
                    type="number"
                    min={0}
                    step="1"
                    aria-label={tr('Quantity', 'الكمية')}
                    value={line.requestedQuantity}
                    onChange={(e) => {
                      const next = clampNonNegativeQty(e.target.value);
                      setLines((prev) =>
                        prev.map((l) =>
                          l.key === line.key ? { ...l, requestedQuantity: next } : l,
                        ),
                      );
                    }}
                    disabled={loading || !line.productId}
                    placeholder={line.productId ? tr('Enter Qty', 'أدخل الكمية') : tr('Select a product first', 'اختر منتجًا أولًا')}
                  />
                  <TextField
                    type="number"
                    min={0}
                    step="0.01"
                    aria-label={tr('Unit price', 'سعر الوحدة')}
                    value={line.unitPrice}
                    onChange={(e) =>
                      setLines((prev) =>
                        prev.map((l) =>
                          l.key === line.key ? { ...l, unitPrice: e.target.value } : l,
                        ),
                      )
                    }
                    required
                    disabled={loading || !line.productId}
                    placeholder={line.productId ? tr('Enter price', 'أدخل السعر') : tr('Select a product first', 'اختر منتجًا أولًا')}
                  />
                  <IconButton
                    icon="trash"
                    label={tr('Remove', 'إزالة')}
                    disabled={lines.length <= 1 || loading}
                    onClick={() => setLines((prev) => prev.filter((l) => l.key !== line.key))}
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
                disabled={loading || !effectiveCompanyId || !canAddLine}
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
              <span className="mx-2 text-border-strong">·</span>{tr('Subtotal:', 'المجموع الفرعي:')}{' '}
              <span className="font-semibold tabular-nums text-text-strong">
                {linesSum.toLocaleString(undefined, { maximumFractionDigits: 2 })} USD
              </span>
            </p>

            {shortages.length > 0 ? (
              <div
                className="rounded-md border border-status-warning-border bg-status-warning-bg p-3 text-xs text-status-warning-fg"
                role="status"
              >{tr('Insufficient stock. This order can be created, but it cannot be approved until sufficient stock is available.', 'المخزون غير كافٍ. يمكن إنشاء هذا الطلب لكن لا يمكن الموافقة عليه حتى يتوفر مخزون كافٍ.')}</div>
            ) : null}
          </div>
        </section>

        <div className="flex flex-wrap items-center justify-end gap-3 border-t border-border-subtle pt-6">
          <Button
            type="button"
            variant="ghost"
            disabled={loading}
            onClick={() => navigate('/orders/oms')}
          >{tr('Cancel', 'إلغاء')}</Button>
          <Ds5Button
            type="submit"
            form="create-admin-oms"
            variant="primary"
            icon="check"
            disabled={loading}
            aria-busy={loading}
          >{tr('Submit for approval', 'إرسال للموافقة')}</Ds5Button>
        </div>
      </form>
    </Page>
  );
}
