import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type ReactElement } from 'react';
import { useMutation, useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useParams } from 'react-router-dom';

import {
  Alert,
  Button,
  Card,
  Combobox,
  InternationalPhoneInput,
  ListPageHeader,
  RecipientNameInput,
  SelectField,
  Textarea,
  TextField,
  createInternationalPhoneValue,
} from '@ds';

import { CascadingAddressSelector } from '../components/CascadingAddressSelector';
import { DeliveryLocationMap } from '../components/DeliveryLocationMap';
import { useClientOperationalAccess } from '../hooks/useClientOperationalAccess';
import { isClientArabic } from '../lib/client-ui-language';
import { isYmdOnOrAfterLocalToday, localCalendarDateYmd } from '../lib/order-planning-dates';
import {
  DEFAULT_PHONE_COUNTRY,
  isValidRecipientName,
  phoneFromStoredValue,
} from '../../../shared/lib/recipient-contact';
import { bilingualPart } from '../../../shared/lib/bilingual';
import {
  CURRENCY_UNKNOWN,
  currencyMark,
  formCurrency,
  LIRA_WHOLE,
  pricesClearedText,
  useOrderFormCurrency,
} from '../../../shared/lib/order-form-currency';
import { streetForCreate, streetForUpdate } from '../../../shared/lib/order-street';
import { canClientEditOrder, clientEditKeepsStatus } from '../lib/client-order-edit';
import { fetchProductAvailability } from '../services/clientInventoryService';
import { addressAreaChanged } from '../lib/address-area';
import { orderLinesFromDraft, type DraftOrderLine } from '../lib/order-lines';
import { ORDER_CURRENCY_QUERY } from '../services/clientMoneyService';
import {
  createClientOmsOrder,
  fetchClientOmsOrder,
  updateClientOmsOrder,
  type CreateClientOmsOrderInput,
} from '../services/clientOmsOrdersService';
import {
  fetchClientProducts,
  type ClientProductRow,
} from '../services/clientProductsService';


const emptyLine = (): DraftOrderLine => ({ productId: '', requestedQuantity: '1', unitPrice: '' });

function label(text: string, isArabic: boolean): string {
  if (!isArabic) return text;
  const ar: Record<string, string> = {
    'New online order': 'طلب إلكتروني جديد',
    'Edit online order': 'تعديل الطلب الإلكتروني',
    'Change what you need until the warehouse approves the order': 'عدّل ما تريد إلى أن يعتمد المستودع الطلب',
    'Save changes': 'حفظ التعديلات',
    'This order is waiting for the warehouse to approve it. Saving keeps it there, and the warehouse will see that you edited it.':
      'هذا الطلب بانتظار اعتماد المستودع. الحفظ يُبقيه كما هو، وسيرى المستودع أنك عدّلته.',
    'This order was approved, so it can no longer be edited here. Cancel it or ask the warehouse to change it.':
      'اعتُمد هذا الطلب فلا يمكن تعديله هنا. ألغِه أو اطلب من المستودع تغييره.',
    'Loading order…': 'جاري تحميل الطلب…',
    'Could not save the changes.': 'تعذر حفظ التعديلات.',
    'Create an order from your store channel': 'أنشئ طلباً من قناة متجرك',
    'Back to online orders': 'العودة إلى الطلبات الإلكترونية',
    'Required ship date': 'تاريخ الشحن المطلوب',
    'Recipient name': 'اسم المستلم',
    'Recipient phone': 'هاتف المستلم',
    'Recipient name is required.': 'اسم المستلم مطلوب.',
    'Recipient phone is required.': 'رقم هاتف المستلم مطلوب.',
    'Governorate, City/Region, and Town/Neighborhood are required.':
      'المحافظة والمدينة/المنطقة والبلدة/الحي مطلوبة.',
    'Street / Detailed Address (optional)': 'العنوان التفصيلي / الشارع (اختياري)',
    'Street name, building, floor…': 'اسم الشارع، البناء، الطابق…',
    'Name can only contain Arabic or English letters and spaces.':
      'الاسم يقبل حروف عربية أو إنجليزية ومسافات فقط.',
    Governorate: 'المحافظة',
    'City/Region': 'المدينة / المنطقة',
    'Town/Neighborhood': 'البلدة / الحي',
    'Select governorate…': 'اختر المحافظة…',
    'Select city/region…': 'اختر المدينة / المنطقة…',
    'Select town/neighborhood…': 'اختر البلدة / الحي…',
    'Select or type governorate…': 'اختر أو اكتب المحافظة…',
    'Select or type city/region…': 'اختر أو اكتب المدينة / المنطقة…',
    'Select or type town/neighborhood…': 'اختر أو اكتب البلدة / الحي…',
    'Payment method': 'طريقة الدفع',
    'Payment method is required.': 'طريقة الدفع مطلوبة.',
    'Product is required on every line.': 'المنتج مطلوب في كل سطر.',
    'Qty is required on every line.': 'الكمية مطلوبة في كل سطر.',
    'Qty must be a positive number.': 'الكمية يجب أن تكون رقمًا موجبًا.',
    Notes: 'ملاحظات',
    Product: 'المنتج',
    'Pick product…': 'اختر المنتج…',
    Qty: 'الكمية',
    Price: 'السعر',
    Optional: 'اختياري',
    Remove: 'إزالة',
    '+ Add line': '+ إضافة بند',
    Cancel: 'إلغاء',
    'Submit for approval': 'إرسال للموافقة',
    'Required ship date cannot be before today.': 'لا يمكن أن يكون تاريخ الشحن قبل اليوم.',
    'Add at least one line with quantity and price.': 'أضف بنداً واحداً على الأقل بكمية وسعر.',
    'Exceeds available stock': 'يتجاوز المخزون المتاح',
    Available: 'المتاح',
    'Requested across lines': 'المطلوب عبر البنود',
    'Insufficient stock. This order can be created, but it cannot be approved until sufficient stock is available.':
      'مخزون غير كافٍ. يمكن إنشاء الطلب، لكن لا يمكن اعتماده حتى تتوفر الكمية الكافية.',
    requested: 'مطلوب',
    available: 'متاح',
    'Insufficient stock for one or more products.': 'مخزون غير كافٍ لمنتج واحد أو أكثر.',
    'Each product line needs a valid price.': 'كل بند يحتاج سعراً صالحاً.',
    'Please enter a valid phone number.': 'يرجى إدخال رقم هاتف صالح.',
    'Shipping information': 'معلومات الشحن',
    'Order details': 'تفاصيل الطلب',
    Products: 'المنتجات',
    'Creating orders is not available for your account right now.':
      'إنشاء الطلبات غير متاح لحسابك حالياً.',
    [LIRA_WHOLE.price.en]: LIRA_WHOLE.price.ar,
    [LIRA_WHOLE.total.en]: LIRA_WHOLE.total.ar,
    [CURRENCY_UNKNOWN.en]: CURRENCY_UNKNOWN.ar,
    'Each product can only appear once in an order.':
      'لا يمكن تكرار نفس المنتج في أكثر من بند داخل الطلب الواحد.',
  };
  return ar[text] ?? text;
}

function formatOnHand(p: ClientProductRow): string {
  const n = Number(p.totalOnHand ?? 0);
  return Number.isFinite(n) ? n.toLocaleString(undefined, { maximumFractionDigits: 4 }) : '0';
}

export function CreateEcommerceOrderPage(): ReactElement {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const isArabic = isClientArabic();
  const t = (s: string) => label(s, isArabic);
  const billingAccess = useClientOperationalAccess(isArabic);
  // M1-07 (D-131.1): the same form edits an order until the warehouse approves it (/ecommerce-orders/:id/edit).
  const { id: editId } = useParams<{ id: string }>();
  const isEdit = Boolean(editId);

  const [shipDate, setShipDate] = useState(() => localCalendarDateYmd());
  const [recipientName, setRecipientName] = useState('');
  const [recipientPhone, setRecipientPhone] = useState(() =>
    createInternationalPhoneValue(DEFAULT_PHONE_COUNTRY),
  );
  const [contactSubmitted, setContactSubmitted] = useState(false);
  const [city, setCity] = useState('');
  const [district, setDistrict] = useState('');
  const [addressLine1, setAddressLine1] = useState('');
  const [addressLine2, setAddressLine2] = useState('');
  const [deliveryLat, setDeliveryLat] = useState('');
  const [deliveryLng, setDeliveryLng] = useState('');
  const [paymentMethod, setPaymentMethod] = useState('');
  const [notes, setNotes] = useState('');
  const [lines, setLines] = useState<DraftOrderLine[]>([emptyLine()]);
  const [error, setError] = useState<string | null>(null);

  const products = useQuery({
    queryKey: ['client', 'products', 'create-oms'],
    queryFn: () => fetchClientProducts({ limit: 200 }),
    enabled: billingAccess.operationalAllowed,
    staleTime: 5 * 60_000,
  });

  const editQuery = useQuery({
    queryKey: ['client', 'ecommerce-orders', editId],
    queryFn: () => fetchClientOmsOrder(editId!),
    enabled: isEdit,
  });
  const editOrder = editQuery.data;
  const editAllowed = !isEdit || (editOrder ? canClientEditOrder(editOrder.status) : false);
  const [originalShipDate, setOriginalShipDate] = useState<string | null>(null);
  const [prefilled, setPrefilled] = useState(false);

  useEffect(() => {
    if (!isEdit || !editOrder || prefilled) return;
    setPrefilled(true);
    const day = editOrder.requiredShipDate?.slice(0, 10) ?? localCalendarDateYmd();
    setShipDate(day);
    setOriginalShipDate(day);
    setRecipientName(editOrder.recipientName ?? '');
    const stored = phoneFromStoredValue(editOrder.recipientPhone, undefined);
    setRecipientPhone(createInternationalPhoneValue(stored.countryIso, stored.nationalNumber));
    setCity(editOrder.city ?? '');
    setDistrict(editOrder.district ?? '');
    setAddressLine1(editOrder.addressLine1 ?? '');
    setAddressLine2(editOrder.addressLine2 ?? '');
    setPaymentMethod(editOrder.paymentMethod ?? '');
    setNotes(editOrder.notes ?? '');
    setLines(
      editOrder.lines.length
        ? editOrder.lines.map((l) => ({
            productId: l.product?.id ?? '',
            requestedQuantity: String(Number(l.requestedQuantity)),
            unitPrice: l.unitPrice != null ? String(Number(l.unitPrice)) : '',
          }))
        : [emptyLine()],
    );
  }, [isEdit, editOrder, prefilled]);

  // D-162: a new order is in the currency of the switch; D-163: an existing one keeps its own.
  const live = useQuery({ ...ORDER_CURRENCY_QUERY, enabled: !isEdit });
  const newOrder = useOrderFormCurrency({
    live: live.data,
    hasPrices: lines.some((l) => l.unitPrice.trim() !== ''),
    clearPrices: useCallback(() => setLines((prev) => prev.map((l) => ({ ...l, unitPrice: '' }))), []),
    reload: live.refetch,
  });
  const pricesCleared = !isEdit && newOrder.cleared && lines.some((l) => l.unitPrice.trim() === '') ? newOrder.currency : null;
  // The button is at the end of a long form and the messages are at its start.
  const messages = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (error || pricesCleared) messages.current?.scrollIntoView?.({ block: 'center' });
  }, [error, pricesCleared]);
  const currency = isEdit ? (editOrder ? formCurrency(editOrder.currency) : null) : newOrder.currency;

  const updateMut = useMutation({
    mutationFn: (input: Parameters<typeof updateClientOmsOrder>[1]) => updateClientOmsOrder(editId!, input),
    onSuccess: (order) => {
      void queryClient.invalidateQueries({ queryKey: ['client', 'ecommerce-orders'] });
      navigate(`/ecommerce-orders/${order.id}`);
    },
    onError: (err: Error) => setError(bilingualPart(err.message, isArabic) || t('Could not save the changes.')),
  });

  const createMut = useMutation({
    mutationFn: createClientOmsOrder,
    onSuccess: (order) => {
      void queryClient.invalidateQueries({ queryKey: ['client', 'ecommerce-orders'] });
      navigate(`/ecommerce-orders/${order.id}`);
    },
    onError: (err: Error & { code?: string }) => {
      // One message: the notice about the emptied prices already says that the currency changed.
      const said = err.code === 'ORDER_CURRENCY_CHANGED' && newOrder.refused();
      if (!said) setError(bilingualPart(err.message, isArabic) || 'Could not submit order.');
    },
  });

  const productOptions = useMemo(() => {
    const options = (products.data?.items ?? []).map((p) => ({
      value: p.id,
      label: `${p.sku} — ${p.name}`,
      hint: `${p.uom} · on hand ${formatOnHand(p)}`,
    }));
    // M1-07: the products already on the order are always listed.
    for (const l of editOrder?.lines ?? []) {
      if (l.product && !options.some((o) => o.value === l.product!.id)) {
        options.push({ value: l.product.id, label: `${l.product.sku} — ${l.product.name}`, hint: '' });
      }
    }
    return options;
  }, [products.data, editOrder]);

  const distinctProductIds = useMemo(
    () => Array.from(new Set(lines.map((l) => l.productId).filter(Boolean))),
    [lines],
  );

  const availabilityResults = useQueries({
    queries: distinctProductIds.map((pid) => ({
      queryKey: ['client', 'availability', pid],
      queryFn: () => fetchProductAvailability(pid),
      enabled: billingAccess.operationalAllowed && !!pid,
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

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!billingAccess.operationalAllowed) {
      setError(
        billingAccess.actionBlockedReason ||
          t('Creating orders is not available for your account right now.'),
      );
      return;
    }
    if (!editAllowed) return;
    // An edit may keep the date the order already has; a new date cannot be in the past.
    if (!(isEdit && shipDate === originalShipDate) && !isYmdOnOrAfterLocalToday(shipDate)) {
      setError(t('Required ship date cannot be before today.'));
      return;
    }
    // Stock shortages are informational only — Approve is the stock gate.

    // Map pin is optional — hierarchy address is enough for OMS create.
    // Babel neighbourhood id is resolved later when a pin is present or at shipping time.

    if (!currency) {
      setError(t(CURRENCY_UNKNOWN.en));
      void live.refetch();
      return;
    }
    const checked = orderLinesFromDraft(lines, paymentMethod, { edit: isEdit, currency });
    if (!checked.lines) {
      setError(t(checked.error));
      return;
    }
    const payloadLines: CreateClientOmsOrderInput['lines'] = checked.lines;
    if (payloadLines.length === 0) {
      setError(t('Add at least one line with quantity and price.'));
      return;
    }
    const productIds = payloadLines.map((l) => l.productId);
    if (new Set(productIds).size !== productIds.length) {
      setError(t('Each product can only appear once in an order.'));
      return;
    }

    setContactSubmitted(true);
    if (!recipientName.trim()) {
      setError(t('Recipient name is required.'));
      return;
    }
    if (!isValidRecipientName(recipientName)) {
      setError(t('Name can only contain Arabic or English letters and spaces.'));
      return;
    }
    if (recipientPhone.isEmpty || !recipientPhone.isValid) {
      setError(t('Recipient phone is required.'));
      return;
    }
    if (!city.trim() || !district.trim() || !addressLine1.trim()) {
      setError(t('Governorate, City/Region, and Town/Neighborhood are required.'));
      return;
    }
    // M2-08: the street is optional.
    if (!paymentMethod) {
      setError(t('Payment method is required.'));
      return;
    }

    setError(null);
    if (isEdit) {
      updateMut.mutate({
        requiredShipDate: shipDate,
        recipientName: recipientName.trim() || undefined,
        recipientPhone: recipientPhone.e164 || undefined,
        city: city.trim() || undefined,
        district: district.trim() || undefined,
        addressLine1: addressLine1.trim() || undefined,
        // M2-08: an emptied street is sent as null so it is really cleared.
        addressLine2: streetForUpdate(addressLine2),
        notes: notes.trim() || undefined,
        paymentMethod: paymentMethod as CreateClientOmsOrderInput['paymentMethod'],
        lines: payloadLines,
      });
      return;
    }
    createMut.mutate({
      requiredShipDate: shipDate,
      recipientName: recipientName.trim() || undefined,
      recipientPhone: recipientPhone.e164 || undefined,
      shippingPhoneCountry: recipientPhone.countryIso || undefined,
      city: city.trim() || undefined,
      district: district.trim() || undefined,
      addressLine1: addressLine1.trim() || undefined,
      addressLine2: streetForCreate(addressLine2),
      shippingReceiverLat: deliveryLat.trim() ? Number(deliveryLat) : undefined,
      shippingReceiverLng: deliveryLng.trim() ? Number(deliveryLng) : undefined,
      notes: notes.trim() || undefined,
      paymentMethod: paymentMethod as CreateClientOmsOrderInput['paymentMethod'],
      currency,
      lines: payloadLines,
    });
  };

  const loading = createMut.isPending || updateMut.isPending;
  const fieldsDisabled =
    loading || !billingAccess.operationalAllowed || (isEdit && (!prefilled || !editAllowed));

  return (
    <div className="space-y-5 animate-enter" dir={isArabic ? 'rtl' : 'ltr'}>
      <nav aria-label="Breadcrumb">
        <Link
          to="/ecommerce-orders"
          className="inline-flex items-center gap-1.5 text-sm font-medium text-text-muted no-underline transition-colors hover:text-text-strong"
        >
          <i
            className={`fa-solid ${isArabic ? 'fa-arrow-right' : 'fa-arrow-left'} text-xs`}
            aria-hidden="true"
          />
          {t('Back to online orders')}
        </Link>
      </nav>

      <ListPageHeader
        icon="fa-cart-shopping"
        title={isEdit ? t('Edit online order') : t('New online order')}
        subtitle={
          isEdit
            ? t('Change what you need until the warehouse approves the order')
            : t('Create an order from your store channel')
        }
      />

      {isEdit && editQuery.isLoading ? (
        <p className="text-sm text-text-muted" role="status">{t('Loading order…')}</p>
      ) : null}
      {isEdit && editOrder && !editAllowed ? (
        <Alert
          variant="error"
          data-testid="edit-not-allowed"
          title={t('This order was approved, so it can no longer be edited here. Cancel it or ask the warehouse to change it.')}
        />
      ) : null}
      {isEdit && editOrder && editAllowed && clientEditKeepsStatus(editOrder.status) ? (
        <Alert
          variant="warning"
          role="status"
          data-testid="edit-keeps-status"
          title={t('This order is waiting for the warehouse to approve it. Saving keeps it there, and the warehouse will see that you edited it.')}
        />
      ) : null}

      {!billingAccess.operationalAllowed ? (
        <Alert
          variant="error"
          title={
            billingAccess.actionBlockedReason ||
            t('Creating orders is not available for your account right now.')
          }
        />
      ) : null}

      <form id="create-client-oms" onSubmit={submit} className="space-y-5">
        <div ref={messages} className="space-y-3 empty:hidden">
          {error ? <Alert variant="error" title={error} /> : null}
          {pricesCleared ? <Alert variant="warning" role="status" title={pricesClearedText(pricesCleared, isArabic)} /> : null}
        </div>

        <Card padding="none">
          <Card.Header>
            <Card.Title>{t('Shipping information')}</Card.Title>
          </Card.Header>
          <Card.Body className="space-y-4">
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              <RecipientNameInput
                label={t('Recipient name')}
                value={recipientName}
                onChange={setRecipientName}
                disabled={fieldsDisabled}
                isArabic={isArabic}
                submitted={contactSubmitted}
                required
              />
              <InternationalPhoneInput
                label={t('Recipient phone')}
                value={recipientPhone}
                onChange={setRecipientPhone}
                disabled={fieldsDisabled}
                isArabic={isArabic}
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
                cityLabel={t('Governorate')}
                districtLabel={t('City/Region')}
                addressLine1Label={t('Town/Neighborhood')}
                cityPlaceholder={t('Select or type governorate…')}
                districtPlaceholder={t('Select or type city/region…')}
                addressLine1Placeholder={t('Select or type town/neighborhood…')}
                disabled={fieldsDisabled}
                cityRequired
                districtRequired
                addressLine1Required
              />
              <div className="md:col-span-2">
                <TextField
                  label={t('Street / Detailed Address (optional)')}
                  value={addressLine2}
                  onChange={(e) => setAddressLine2(e.target.value)}
                  disabled={fieldsDisabled}
                  placeholder={t('Street name, building, floor…')}
                />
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
              onAddressUnavailable={(msg) => setError(msg)}
              disabled={fieldsDisabled}
              governorate={city}
              city={district}
              neighborhood={addressLine1}
              street={addressLine2}
              onRemovePin={() => {
                setDeliveryLat('');
                setDeliveryLng('');
              }}
            />
          </Card.Body>
        </Card>

        <Card padding="none">
          <Card.Header>
            <Card.Title>{t('Order details')}</Card.Title>
          </Card.Header>
          <Card.Body className="space-y-4">
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              <TextField
                label={t('Required ship date')}
                type="date"
                required
                min={localCalendarDateYmd()}
                value={shipDate}
                onChange={(e) => setShipDate(e.target.value)}
                disabled={fieldsDisabled}
              />
              <SelectField
                label={t('Payment method')}
                value={paymentMethod}
                onChange={(e) => setPaymentMethod(e.target.value)}
                disabled={fieldsDisabled}
                required
                options={[
                  { value: '', label: '—' },
                  { value: 'COD', label: 'COD' },
                  { value: 'PREPAID', label: 'Prepaid' },
                  { value: 'CREDIT', label: 'Credit' },
                ]}
              />
            </div>
            <Textarea
              label={t('Notes')}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              rows={2}
              disabled={fieldsDisabled}
            />
          </Card.Body>
        </Card>

        <Card padding="none">
          <Card.Header>
            <Card.Title>{t('Products')}</Card.Title>
          </Card.Header>
          <Card.Body className="space-y-3">
            {lines.map((line, idx) => {
              const avail = line.productId ? availabilityByProduct.get(line.productId) : undefined;
              const summed = line.productId ? requestedByProduct.get(line.productId) ?? 0 : 0;
              const isShort = avail !== undefined && summed > avail;
              return (
                <div key={idx} className="space-y-1">
                  <div className="grid grid-cols-1 gap-3 md:grid-cols-12">
                    <div className="min-w-0 md:col-span-6">
                      <Combobox
                        label={idx === 0 ? t('Product') : undefined}
                        value={line.productId}
                        onChange={(v) =>
                          setLines((prev) =>
                            prev.map((row, i) => (i === idx ? { ...row, productId: v } : row)),
                          )
                        }
                        options={productOptions}
                        placeholder={t('Pick product…')}
                        clearable={false}
                        dropdownInFlow
                        disabled={fieldsDisabled}
                        required
                      />
                    </div>
                    <div className="min-w-0 md:col-span-2">
                      <TextField
                        label={idx === 0 ? t('Qty') : undefined}
                        value={line.requestedQuantity}
                        onChange={(e) =>
                          setLines((prev) =>
                            prev.map((row, i) =>
                              i === idx ? { ...row, requestedQuantity: e.target.value } : row,
                            ),
                          )
                        }
                        required
                        disabled={fieldsDisabled}
                      />
                    </div>
                    <div className="min-w-0 md:col-span-2">
                      <TextField
                        label={idx === 0 ? `${t('Price')}${currency ? ` (${currencyMark(currency, isArabic)})` : ''}` : undefined}
                        inputMode={currency === 'SYP' ? 'numeric' : 'decimal'}
                        value={line.unitPrice}
                        onChange={(e) =>
                          setLines((prev) =>
                            prev.map((row, i) =>
                              i === idx ? { ...row, unitPrice: e.target.value } : row,
                            ),
                          )
                        }
                        required={paymentMethod !== 'PREPAID'}
                        placeholder={paymentMethod === 'PREPAID' ? t('Optional') : undefined}
                        disabled={fieldsDisabled || !currency}
                      />
                    </div>
                    <div className={`md:col-span-2 ${idx === 0 ? 'md:pt-6' : ''}`}>
                      <Button
                        type="button"
                        variant="danger"
                        size="md"
                        disabled={lines.length <= 1 || fieldsDisabled}
                        onClick={() => setLines((prev) => prev.filter((_, i) => i !== idx))}
                      >
                        {t('Remove')}
                      </Button>
                    </div>
                  </div>
                  {line.productId && avail !== undefined ? (
                    <div
                      className={`text-xs ${
                        isShort ? 'text-status-danger-fg' : 'text-status-success-fg'
                      }`}
                    >
                      {t('Available')}: {avail.toLocaleString(undefined, { maximumFractionDigits: 4 })}
                      {summed > 0 ? (
                        <>
                          {' '}
                          • {t('Requested across lines')}:{' '}
                          {summed.toLocaleString(undefined, { maximumFractionDigits: 4 })}
                          {isShort ? ` — ${t('Exceeds available stock')}` : ''}
                        </>
                      ) : null}
                    </div>
                  ) : null}
                </div>
              );
            })}
            <Button
              type="button"
              variant="secondary"
              size="md"
              disabled={fieldsDisabled}
              onClick={() => setLines((prev) => [...prev, emptyLine()])}
            >
              {t('+ Add line')}
            </Button>
          </Card.Body>
        </Card>

        {shortages.length > 0 ? (
          <Alert
            variant="warning"
            role="status"
            title={t(
              'Insufficient stock. This order can be created, but it cannot be approved until sufficient stock is available.',
            )}
          >
            <ul className="mt-1 list-disc ps-4 text-xs">
              {shortages.map((s) => {
                const p = products.data?.items.find((x) => x.id === s.productId);
                return (
                  <li key={s.productId}>
                    {p ? `${p.sku} — ${p.name}` : s.productId}: {t('requested')} {s.requested},{' '}
                    {t('available')} {s.available}
                  </li>
                );
              })}
            </ul>
          </Alert>
        ) : null}

        <div className="flex flex-wrap items-center justify-end gap-3 border-t border-border-subtle pt-5">
          <Button
            type="button"
            variant="secondary"
            size="md"
            disabled={loading}
            onClick={() => navigate(isEdit ? `/ecommerce-orders/${editId}` : '/ecommerce-orders')}
          >
            {t('Cancel')}
          </Button>
          <Button
            type="submit"
            form="create-client-oms"
            variant="primary"
            size="md"
            disabled={fieldsDisabled}
            loading={loading}
            startIcon={<i className="fa-solid fa-check text-xs" aria-hidden="true" />}
          >
            {isEdit ? t('Save changes') : t('Submit for approval')}
          </Button>
        </div>
      </form>
    </div>
  );
}
