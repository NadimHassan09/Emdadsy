import { useMutation, useQuery } from '@tanstack/react-query';
import { FormEvent, useEffect, useMemo, useState } from 'react';

import { CompaniesApi } from '../../api/companies';
import type { CreateOmsOrderInput, OmsOrderDetail, OmsPaymentMethod, OmsStockInstruction } from '../../api/oms';
import { CodApi, OmsApi } from '../../api/oms';
import type { Product } from '../../api/products';
import { ProductsApi } from '../../api/products';
import { useAuth } from '../../auth/AuthContext';
import { Button } from '../Button';
import { CascadingAddressSelector } from '../CascadingAddressSelector';
import { validateSyrianAddressHierarchy } from '../../data/syria-address';
import { Combobox } from '../Combobox';
import { DeliveryLocationMap } from '../DeliveryLocationMap';
import { Modal } from '../Modal';
import { SelectField } from '../SelectField';
import { TextField } from '../TextField';
import {
  InternationalPhoneInput,
  RecipientNameInput,
  createInternationalPhoneValue,
  type InternationalPhoneValue,
} from '@ds';
import { useToast } from '../ToastProvider';
import { LinesLockedNotice } from './OmsEditNotices';
import { OmsStockMoves } from './OmsStockMoves';
import {
  MSG_CARRIER_NOT_UPDATED_AR,
  MSG_CARRIER_NOT_UPDATED_EN,
  contactChanges,
  shippingKeysForUpdate,
  showCarrierNotUpdatedWarning,
} from '../../lib/oms-contact-edit';
import { QK } from '../../constants/query-keys';
import { companyFilterComboboxOptions } from '../../lib/company-filter-options';
import { isYmdOnOrAfterLocalToday, localCalendarDateYmd } from '../../lib/order-planning-dates';
import { canAccessInternalTransfer } from '../../lib/rbac';
import {
  DEFAULT_PHONE_COUNTRY,
  isValidRecipientName,
  phoneFromStoredValue,
} from '../../../../shared/lib/recipient-contact';
import { streetForCreate, streetForUpdate } from '../../../../shared/lib/order-street';
import { tr } from '../../lib/ui-text';
import { canEditCodAmount } from '../../lib/finance-access';
import {
  codEditLinesFromOrder,
  codEditPayload,
  codEditProblem,
  emptyCodEditDraft,
  type CodEditDraft,
} from '../../lib/cod-amount-edit';
import { CodAmountFields } from './CodAmountEditor';
import { addressAreaChanged } from '../../lib/address-area';

type LineDraft = { productId: string; requestedQuantity: string; unitPrice: string };

const emptyLine = (): LineDraft => ({ productId: '', requestedQuantity: '1', unitPrice: '' });

export function OmsOrderFormModal({
  open,
  mode,
  initial,
  onClose,
  onSaved,
}: {
  open: boolean;
  mode: 'create' | 'edit';
  initial?: OmsOrderDetail | null;
  onClose: () => void;
  onSaved: (order: OmsOrderDetail) => void;
}) {
  const toast = useToast();
  const { user } = useAuth();
  const isAdmin = canAccessInternalTransfer(user?.role);
  // M1-07 (D-131): products and quantities may be edited before picking starts. The server decides
  // (`editRules`); when it says no, the lines stay on screen with its reason. Without rules: locked.
  const lineRule = mode === 'edit' ? initial?.editRules?.lines : undefined;
  const linesLocked = mode === 'edit' && !!initial && !(lineRule?.editable === true);

  const [companyId, setCompanyId] = useState('');
  const [requiredShipDate, setRequiredShipDate] = useState(localCalendarDateYmd());
  const [recipientName, setRecipientName] = useState('');
  const [recipientPhone, setRecipientPhone] = useState<InternationalPhoneValue>(() =>
    createInternationalPhoneValue(DEFAULT_PHONE_COUNTRY),
  );
  const [contactSubmitted, setContactSubmitted] = useState(false);
  const [city, setCity] = useState('');
  const [district, setDistrict] = useState('');
  const [addressLine1, setAddressLine1] = useState('');
  const [addressLine2, setAddressLine2] = useState('');
  const [deliveryLat, setDeliveryLat] = useState('');
  const [deliveryLng, setDeliveryLng] = useState('');
  const [notes, setNotes] = useState('');
  const [paymentMethod, setPaymentMethod] = useState<OmsPaymentMethod | ''>('');
  const [shippingFee, setShippingFee] = useState('');
  const [currency, setCurrency] = useState('USD');
  const [lines, setLines] = useState<LineDraft[]>([emptyLine()]);
  // Owner 2026-12-11: after saving a product change on a picked order, the stock moves stay on screen.
  const [savedMoves, setSavedMoves] = useState<OmsStockInstruction[] | null>(null);
  const [savedOrder, setSavedOrder] = useState<OmsOrderDetail | null>(null);
  // D-146 (owner 2026-12-18): staff change the COD here (0 allowed, or broken units taken off), with a
  // reason. Null = the COD is not being changed.
  const [codDraft, setCodDraft] = useState<CodEditDraft | null>(null);
  const canChangeCod = mode === 'edit' && !!initial && canEditCodAmount(user?.role, initial, null);
  const codCurrent = Number(initial?.codAmount ?? 0);
  const codLines = useMemo(() => codEditLinesFromOrder(initial), [initial]);

  const companies = useQuery({
    queryKey: QK.companies,
    queryFn: () => CompaniesApi.list(),
    staleTime: 10 * 60_000,
  });

  const effectiveCompanyId = companyId || initial?.companyId || user?.tenantCompanyId || '';

  const products = useQuery({
    queryKey: [...QK.products, effectiveCompanyId],
    queryFn: () => ProductsApi.list({ companyId: effectiveCompanyId || undefined, limit: 200 }),
    enabled: !!effectiveCompanyId && open,
  });

  // The saved stock moves are cleared only when the window opens again (the page reloads the order after
  // saving, which must not hide them).
  useEffect(() => {
    if (!open) return;
    setSavedMoves(null);
    setSavedOrder(null);
    setCodDraft(null);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    if (mode === 'edit' && initial) {
      setCompanyId(initial.companyId);
      setRequiredShipDate(initial.requiredShipDate.slice(0, 10));
      setRecipientName(initial.recipientName ?? '');
      const stored = phoneFromStoredValue(initial.recipientPhone, initial.shippingPhoneCountry);
      setRecipientPhone(createInternationalPhoneValue(stored.countryIso, stored.nationalNumber));
      setContactSubmitted(false);
      setCity(initial.city ?? '');
      setDistrict(initial.district ?? '');
      setAddressLine1(initial.addressLine1 ?? '');
      setAddressLine2((initial as { addressLine2?: string }).addressLine2 ?? '');
      setDeliveryLat(initial.shippingReceiverLat != null ? String(initial.shippingReceiverLat) : '');
      setDeliveryLng(initial.shippingReceiverLng != null ? String(initial.shippingReceiverLng) : '');
      setNotes(initial.notes ?? '');
      setPaymentMethod(initial.paymentMethod ?? '');
      setShippingFee(initial.shippingFee ?? '');
      setCurrency(initial.currency ?? 'USD');
      setLines(
        initial.lines.length
          ? initial.lines.map((l) => ({
              productId: l.productId,
              requestedQuantity: String(Number(l.requestedQuantity)),
              unitPrice: l.unitPrice != null ? String(Number(l.unitPrice)) : '',
            }))
          : [emptyLine()],
      );
    } else if (mode === 'create') {
      setCompanyId(user?.tenantCompanyId ?? '');
      setRequiredShipDate(localCalendarDateYmd());
      setRecipientName('');
      setRecipientPhone(createInternationalPhoneValue(DEFAULT_PHONE_COUNTRY));
      setContactSubmitted(false);
      setCity('');
      setDistrict('');
      setAddressLine1('');
      setAddressLine2('');
      setDeliveryLat('');
      setDeliveryLng('');
      setNotes('');
      setPaymentMethod('');
      setShippingFee('');
      setCurrency('USD');
      setLines([emptyLine()]);
    }
  }, [open, mode, initial, user?.tenantCompanyId]);

  const clientOptions = useMemo(
    () => companyFilterComboboxOptions(companies.data, tr('Select client…', 'اختر العميل…')),
    [companies.data],
  );

  const productOptions = useMemo(() => {
    const options = (products.data?.items ?? [])
      .filter((p: Product) => p.status === 'active')
      .map((p: Product) => ({
        value: p.id,
        label: `${p.sku} — ${p.name}`,
      }));
    // M1-07: the products already on the order are always listed (even past the first page of products).
    for (const l of initial?.lines ?? []) {
      if (l.product && !options.some((o) => o.value === l.productId)) {
        options.push({ value: l.productId, label: `${l.product.sku} — ${l.product.name}` });
      }
    }
    return options;
  }, [products.data, initial]);

  const linesSum = useMemo(() => {
    return lines.reduce((sum, l) => {
      const qty = Number(l.requestedQuantity);
      const price = Number(l.unitPrice);
      if (!l.productId || !(qty > 0) || !(price >= 0) || Number.isNaN(price)) return sum;
      return sum + qty * price;
    }, 0);
  }, [lines]);

  const shipAmount = shippingFee ? Number(shippingFee) || 0 : 0;


  /** Subtotal = shipping fee + sum(price × qty) for each line. */
  const calculatedSubtotal = useMemo(() => {
    // M1-07: while the products can be edited, the subtotal follows what is on screen.
    if (mode === 'edit' && initial && !linesLocked) return linesSum + shipAmount;
    if (mode === 'edit' && initial) {
      const existingLinesSum = initial.lines.reduce((sum, l) => {
        if (l.lineTotal != null && l.lineTotal !== '') return sum + Number(l.lineTotal);
        const qty = Number(l.requestedQuantity);
        const price = Number(l.unitPrice ?? 0);
        return sum + (Number.isFinite(qty * price) ? qty * price : 0);
      }, 0);
      return existingLinesSum + shipAmount;
    }
    return linesSum + shipAmount;
  }, [mode, initial, linesLocked, linesSum, shipAmount]);

  const contactChange = contactChanges(initial ?? {}, {
    recipientName,
    recipientPhoneE164: recipientPhone.e164 || '',
  });
  const carrierWarning = mode === 'edit' && showCarrierNotUpdatedWarning(initial, contactChange);

  // Owner 2026-12-11 (option A): products changed on a picked order → show where to take / put back stock
  // before saving. Only once picking started (earlier, the warehouse simply re-allocates).
  const pickedOrder =
    mode === 'edit' &&
    !!initial &&
    !linesLocked &&
    ['picking', 'packing', 'ready_to_ship'].includes(initial.status);
  const previewLines = useMemo(
    () =>
      lines
        .filter((l) => l.productId && Number(l.requestedQuantity) > 0)
        .map((l) => ({ productId: l.productId, requestedQuantity: Number(l.requestedQuantity) })),
    [lines],
  );
  const linesDiffer = useMemo(() => {
    if (!initial) return false;
    const k = (rows: Array<{ productId: string; requestedQuantity: number }>) =>
      rows.map((r) => `${r.productId}|${r.requestedQuantity}`).sort().join(';');
    return (
      k(previewLines) !==
      k(initial.lines.map((l) => ({ productId: l.productId, requestedQuantity: Number(l.requestedQuantity) })))
    );
  }, [previewLines, initial]);
  const [debouncedLines, setDebouncedLines] = useState(previewLines);
  useEffect(() => {
    const t = window.setTimeout(() => setDebouncedLines(previewLines), 400);
    return () => window.clearTimeout(t);
  }, [previewLines]);
  const stockPreview = useQuery({
    queryKey: ['oms-line-stock-preview', initial?.id, debouncedLines],
    queryFn: () => OmsApi.previewLineStock(initial!.id, debouncedLines),
    enabled: open && pickedOrder && linesDiffer && debouncedLines.length > 0,
    retry: false,
    staleTime: 10_000,
  });

  const saveMut = useMutation({
    mutationFn: async () => {
      if (mode === 'create') {
        const parsedLines = lines
          .filter((l) => l.productId && Number(l.requestedQuantity) > 0)
          .map((l) => {
            const qty = Number(l.requestedQuantity);
            const unitPrice = Number(l.unitPrice);
            if (Number.isNaN(unitPrice) || unitPrice < 0) {
              throw new Error(tr('Each product line needs a valid price.', 'يحتاج كل بند منتج إلى سعر صالح.'));
            }
            return {
              productId: l.productId,
              requestedQuantity: qty,
              unitPrice,
            };
          });

        if (!effectiveCompanyId) throw new Error(tr('Pick a client.', 'اختر عميلًا.'));
        if (!isYmdOnOrAfterLocalToday(requiredShipDate)) {
          throw new Error(tr('Required ship date cannot be before today.', 'لا يمكن أن يكون تاريخ الشحن المطلوب قبل اليوم.'));
        }
        if (parsedLines.length === 0) throw new Error(tr('Add at least one line.', 'أضف بندًا واحدًا على الأقل.'));
        const seenProductIds = new Set<string>();
        for (const line of parsedLines) {
          if (seenProductIds.has(line.productId)) {
            throw new Error(tr('Duplicate product line: Each product can only appear once in an order.', 'بند منتج مكرر: يمكن أن يظهر كل منتج مرة واحدة فقط في الطلب.'));
          }
          seenProductIds.add(line.productId);
        }
        if (!recipientName.trim()) throw new Error(tr('Recipient name is required.', 'اسم المستلم مطلوب.'));
        if (!isValidRecipientName(recipientName)) {
          throw new Error(tr('Name can only contain Arabic or English letters and spaces.', 'يمكن أن يحتوي الاسم على أحرف عربية أو إنجليزية ومسافات فقط.'));
        }
        if (recipientPhone.isEmpty || !recipientPhone.isValid) {
          throw new Error(tr('Recipient phone is required.', 'هاتف المستلم مطلوب.'));
        }
        const addressValidation = validateSyrianAddressHierarchy({ city, district, addressLine1 });
        if (!addressValidation.valid) {
          throw new Error(addressValidation.error ?? tr('Invalid address selection.', 'اختيار العنوان غير صالح.'));
        }
        // M2-08: the street is optional.
        const payload: CreateOmsOrderInput = {
          companyId: effectiveCompanyId,
          requiredShipDate,
          recipientName: recipientName.trim() || undefined,
          recipientPhone: recipientPhone.e164 || undefined,
          city: city || undefined,
          district: district || undefined,
          addressLine1: addressLine1 || undefined,
          addressLine2: streetForCreate(addressLine2),
          shippingReceiverLat: deliveryLat.trim() ? Number(deliveryLat) : undefined,
          shippingReceiverLng: deliveryLng.trim() ? Number(deliveryLng) : undefined,
          notes: notes || undefined,
          paymentMethod: paymentMethod || undefined,
          shippingFee: shippingFee ? shipAmount : undefined,
          currency: currency || undefined,
          lines: parsedLines,
          shippingPhoneCountry: recipientPhone.countryIso || undefined,
        };
        return OmsApi.create(payload);
      }

      if (!initial) throw new Error(tr('Order not loaded.', 'لم يتم تحميل الطلب.'));
      if (city || district || addressLine1) {
        const addressValidation = validateSyrianAddressHierarchy({
          city: city || initial.city || undefined,
          district: district || initial.district || undefined,
          addressLine1: addressLine1 || initial.addressLine1 || undefined,
        });
        if (!addressValidation.valid) {
          throw new Error(addressValidation.error ?? tr('Invalid address selection.', 'اختيار العنوان غير صالح.'));
        }
      }
      // M1-07 (D-131): the product list is sent only when it really changed (and only while it is editable);
      // a COD amount is sent only when the admin typed a different one (typing it marks it as typed by hand).
      let lineChange: { lines: CreateOmsOrderInput['lines'] } | undefined;
      if (!linesLocked) {
        const parsed = lines
          .filter((l) => l.productId && Number(l.requestedQuantity) > 0)
          .map((l) => {
            const blank = l.unitPrice.trim() === '';
            const unitPrice = Number(l.unitPrice);
            // A line that had no price on the order may stay without one; a new line needs its price.
            const hadNoPrice = initial.lines.some((o) => o.productId === l.productId && o.unitPrice == null);
            if (blank ? !hadNoPrice : Number.isNaN(unitPrice) || unitPrice < 0) {
              throw new Error(tr('Each product line needs a valid price.', 'يحتاج كل بند منتج إلى سعر صالح.'));
            }
            return {
              productId: l.productId,
              requestedQuantity: Number(l.requestedQuantity),
              ...(blank ? {} : { unitPrice }),
            };
          });
        if (parsed.length === 0) throw new Error(tr('Add at least one line.', 'أضف بندًا واحدًا على الأقل.'));
        if (new Set(parsed.map((l) => l.productId)).size !== parsed.length) {
          throw new Error(tr('Duplicate product line: Each product can only appear once in an order.', 'بند منتج مكرر: يمكن أن يظهر كل منتج مرة واحدة فقط في الطلب.'));
        }
        const key = (rows: Array<{ productId: string; requestedQuantity: number; unitPrice?: number | null }>) =>
          rows.map((l) => `${l.productId}|${l.requestedQuantity}|${l.unitPrice ?? ''}`).sort().join(';');
        const before = initial.lines.map((l) => ({
          productId: l.productId,
          requestedQuantity: Number(l.requestedQuantity),
          unitPrice: l.unitPrice != null ? Number(l.unitPrice) : null,
        }));
        if (key(parsed) !== key(before)) lineChange = { lines: parsed };
      }
      // Owner 2026-12-12: the COD follows the product prices; D-146 (2026-12-18): staff may also change
      // it below (saved after the order, so a product change cannot overwrite it).
      const updated = await OmsApi.update(initial.id, {
        recipientName: recipientName.trim() || undefined,
        recipientPhone: recipientPhone.e164 || undefined,
        city,
        district,
        addressLine1,
        // M2-08: an emptied street is sent as null so it is really cleared.
        addressLine2: streetForUpdate(addressLine2),
        requiredShipDate,
        notes,
        paymentMethod: paymentMethod || undefined,
        shippingFee: shippingFee ? shipAmount : 0,
        // Owner 2026-12-12: the currency is not edited here (the order keeps its currency).
        // Shipping keys only when their value really changed: a name-only or phone-only edit never
        // trips the shipping lock (the lock itself is unchanged).
        ...shippingKeysForUpdate(initial, {
          phoneCountryIso: recipientPhone.countryIso || '',
          phoneChanged: contactChange.phoneChanged,
          lat: deliveryLat,
          lng: deliveryLng,
        }),
        ...lineChange,
      });
      if (!codDraft) return updated;
      try {
        await CodApi.setOrderAmount(initial.id, codEditPayload(codLines, codDraft));
      } catch (err) {
        throw new Error(
          tr('The order was saved, but the COD was not changed: ', 'تم حفظ الطلب، لكن لم يُعدَّل مبلغ التحصيل: ') +
            (err as Error).message,
        );
      }
      const fresh = await OmsApi.getOrder(initial.id);
      return {
        ...fresh,
        stockInstructions: (updated as { stockInstructions?: OmsStockInstruction[] }).stockInstructions,
        codKeptManual: (updated as { codKeptManual?: boolean }).codKeptManual,
      } as OmsOrderDetail;
    },
    onSuccess: (order) => {
      toast.success(mode === 'create' ? tr('OMS order created.', 'تم إنشاء طلب OMS.') : tr('OMS order updated.', 'تم تحديث طلب OMS.'));
      // D-131.2: a hand-typed COD amount was kept after a product change; tell the admin.
      if ((order as { codKeptManual?: boolean }).codKeptManual) {
        toast.push('info', tr('The COD amount was typed by hand, so it was kept. Check it against the new products.', 'أُدخل مبلغ الدفع عند الاستلام يدويًا لذا تم الاحتفاظ به. تحقق منه مقابل المنتجات الجديدة.'));
      }
      onSaved(order);
      // Owner 2026-12-11: keep the window open on the stock moves the staff must do now.
      const moves = (order as { stockInstructions?: OmsStockInstruction[] }).stockInstructions ?? [];
      if (moves.length) {
        setSavedOrder(order);
        setSavedMoves(moves);
        return;
      }
      onClose();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    setContactSubmitted(true);
    // D-146: a COD change must be complete (amount or broken units, and the reason) before saving.
    if (codDraft) {
      const codProblem = codEditProblem(codCurrent, codLines, codDraft);
      if (codProblem) {
        toast.error(codProblem);
        return;
      }
    }
    if (!recipientName.trim()) {
      toast.error(tr('Recipient name is required.', 'اسم المستلم مطلوب.'));
      return;
    }
    if (!isValidRecipientName(recipientName)) return;
    if (recipientPhone.isEmpty || !recipientPhone.isValid) {
      toast.error(tr('Recipient phone is required.', 'هاتف المستلم مطلوب.'));
      return;
    }
    if (mode === 'create' && (!city.trim() || !district.trim() || !addressLine1.trim())) {
      toast.error(tr('Governorate, City/Region, and Town/Neighborhood are required.', 'المحافظة والمدينة/المنطقة والبلدة/الحي مطلوبة.'));
      return;
    }
    if (mode === 'edit' && (!city.trim() || !district.trim() || !addressLine1.trim())) {
      toast.error(tr('Governorate, City/Region, and Town/Neighborhood are required.', 'المحافظة والمدينة/المنطقة والبلدة/الحي مطلوبة.'));
      return;
    }
    if (!paymentMethod) {
      toast.error(tr('Payment method is required.', 'طريقة الدفع مطلوبة.'));
      return;
    }
    saveMut.mutate();
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={mode === 'create' ? tr('Create OMS Order', 'إنشاء طلب OMS') : tr('Edit OMS Order', 'تعديل طلب OMS')}
      widthClass="max-w-4xl"
    >
      {savedMoves ? (
        <div className="space-y-4" data-testid="oms-saved-stock-moves">
          <OmsStockMoves instructions={savedMoves} saved />
          <div className="flex justify-end border-t border-border-subtle pt-4">
            <Button type="button" onClick={onClose}>
              {tr('Done', 'تم')}
              {savedOrder?.orderNumber ? ` · ${savedOrder.orderNumber}` : ''}
            </Button>
          </div>
        </div>
      ) : (
      <form onSubmit={onSubmit} className="space-y-4">
        {isAdmin ? (
          <Combobox
            label={tr('Client', 'العميل')}
            value={companyId}
            onChange={setCompanyId}
            options={clientOptions}
            disabled={mode === 'edit'}
          />
        ) : null}

        {mode === 'create' ? (
          <p className="rounded-lg border border-border-subtle bg-surface-sunken px-3 py-2 text-xs text-text-body">{tr('Order will be submitted as ', 'سيُرسل الطلب بحالة ')}<span className="font-medium">{tr('pending approval', 'بانتظار الموافقة')}</span>{tr('. Approving generates the warehouse outbound order.', '. تؤدي الموافقة إلى إنشاء طلب الصادر في المستودع.')}</p>
        ) : null}

        {carrierWarning ? (
          <div
            role="alert"
            data-testid="carrier-not-updated-warning"
            className="rounded-lg border border-status-warning-border bg-status-warning-bg px-3 py-2 text-sm text-status-warning-fg"
          >
            <p className="font-medium">{MSG_CARRIER_NOT_UPDATED_EN}</p>
            <p className="mt-1" dir="rtl">
              {MSG_CARRIER_NOT_UPDATED_AR}
            </p>
          </div>
        ) : null}

        {mode === 'edit' && initial?.linkedOutboundOrder?.hasCarrierShipment ? (
          <div
            role="status"
            className="rounded-lg border border-status-warning-border bg-status-warning-bg px-3 py-2 text-sm text-status-warning-fg"
          >
            <p className="font-medium">{tr('Carrier shipment already exists — this save updates EMDAD only.', 'شحنة شركة الشحن موجودة بالفعل — هذا الحفظ يحدّث EMDAD فقط.')}</p>
            <p className="mt-1 text-xs">{tr('Babel, Sila, and Sena have no edit API. If the courier must see address, COD, or phone changes, cancel the shipment from the order actions and resend. Delivery Joud can edit via its own API when that path is used.', 'لا تملك Babel وSila وSena واجهة تعديل. إذا كان يجب أن يرى المندوب تغييرات العنوان أو الدفع عند الاستلام أو الهاتف، فألغِ الشحنة من إجراءات الطلب وأعد إرسالها. يمكن لـ Delivery Joud التعديل عبر واجهتها الخاصة عند استخدام ذلك المسار.')}</p>
            <p className="mt-1 text-xs" dir="rtl">
              الشحنة موجودة عند الناقل — التعديل هنا محلي في إمداد فقط. لو لازم الناقل يشوف التغيير:
              ألغِ الشحنة من إجراءات الطلب وأعد الإرسال.
            </p>
          </div>
        ) : null}

        <div className="grid gap-3 md:grid-cols-2">
          <RecipientNameInput
            label={tr('Recipient name', 'اسم المستلم')}
            value={recipientName}
            onChange={setRecipientName}
            submitted={contactSubmitted}
            required
          />
          <InternationalPhoneInput
            label={tr('Recipient phone', 'هاتف المستلم')}
            value={recipientPhone}
            onChange={setRecipientPhone}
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
            cityRequired
            districtRequired
            addressLine1Required
          />
          <div>
            <TextField
              label={tr('Street / Detailed Address (optional)', 'الشارع / العنوان التفصيلي (اختياري)')}
              value={addressLine2}
              onChange={(e) => setAddressLine2(e.target.value)}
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
          governorate={city}
          city={district}
          neighborhood={addressLine1}
          street={addressLine2}
          onRemovePin={() => {
            setDeliveryLat('');
            setDeliveryLng('');
          }}
        />
        <div className="grid gap-3 md:grid-cols-2">
          <TextField
            label={tr('Required ship date', 'تاريخ الشحن المطلوب')}
            type="date"
            value={requiredShipDate}
            onChange={(e) => setRequiredShipDate(e.target.value)}
          />
        </div>

        <div className="grid gap-3 md:grid-cols-3">
          <SelectField
            label={tr('Payment method', 'طريقة الدفع')}
            value={paymentMethod}
            onChange={(e) => setPaymentMethod(e.target.value as OmsPaymentMethod | '')}
            required
            options={[
              { value: '', label: '—' },
              { value: 'COD', label: 'COD' },
              { value: 'PREPAID', label: tr('Prepaid', 'مدفوع مسبقًا') },
              { value: 'CREDIT', label: tr('Credit', 'آجل') },
            ]}
          />
          <TextField
            label={tr('Shipping fee', 'رسوم الشحن')}
            value={shippingFee}
            onChange={(e) => setShippingFee(e.target.value)}
          />
          {/* Owner 2026-12-12: no Currency or Subtotal in the edit form. */}
          {mode === 'create' ? (
            <TextField label={tr('Currency', 'العملة')} value={currency} onChange={(e) => setCurrency(e.target.value)} />
          ) : null}
          {mode === 'create' ? (
            <div>
              <div className="mb-1 text-xs font-medium text-text-body">{tr('Subtotal', 'المجموع الفرعي')}</div>
              <div className="rounded-lg border border-border bg-surface-sunken px-3 py-2 text-sm text-text-strong">
                {calculatedSubtotal || 0}
                <span className="ms-2 text-xs text-text-muted">{tr('(lines + shipping)', '(البنود + الشحن)')}</span>
              </div>
            </div>
          ) : null}
        </div>

        <TextField label={tr('Notes', 'ملاحظات')} value={notes} onChange={(e) => setNotes(e.target.value)} />

        {mode === 'edit' && linesLocked ? (
          <div className="space-y-2">
            <LinesLockedNotice reason={lineRule?.reason ?? null} />
            <ul className="space-y-1 text-sm text-text-body" data-testid="locked-lines">
              {(initial?.lines ?? []).map((l) => (
                <li key={l.id}>
                  {l.product ? `${l.product.sku} — ${l.product.name}` : l.productId} × {Number(l.requestedQuantity)}
                  {l.unitPrice != null ? ` @ ${Number(l.unitPrice)}` : ''}
                </li>
              ))}
            </ul>
          </div>
        ) : null}

        {mode === 'edit' && !linesLocked && paymentMethod === 'COD' ? (
          <p className="text-xs text-text-muted" data-testid="cod-follows-prices">
            {tr(
              `COD: ${linesSum || 0} (the products total). To change the COD, change the product prices.`,
              `الدفع عند الاستلام: ${linesSum || 0} (إجمالي المنتجات). لتغيير المبلغ غيّر أسعار المنتجات.`,
            )}
          </p>
        ) : null}

        {canChangeCod && initial ? (
          <div className="space-y-2 rounded-lg border border-border-subtle p-3" data-testid="oms-edit-cod">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-sm">
                <span className="font-medium text-text-strong">{tr('COD amount', 'مبلغ الدفع عند الاستلام')}: </span>
                {codCurrent.toFixed(2)} {initial.currency ?? 'USD'}
              </div>
              <Button
                type="button"
                size="sm"
                variant="secondary"
                onClick={() => setCodDraft(codDraft ? null : emptyCodEditDraft())}
                data-testid="oms-edit-cod-toggle"
              >
                {codDraft ? tr('Keep the COD', 'إبقاء المبلغ') : tr('Change COD', 'تعديل مبلغ التحصيل')}
              </Button>
            </div>
            {codDraft ? (
              <>
                <CodAmountFields
                  current={codCurrent}
                  currency={initial.currency ?? 'USD'}
                  lines={codLines}
                  draft={codDraft}
                  onChange={setCodDraft}
                  idPrefix="oms-edit-cod"
                />
                <p className="text-xs text-text-muted">
                  {tr(
                    'Saved with the order, with your name and the reason. Not possible once the COD is on an issued or paid settlement. If a carrier already has the shipment, it may still collect the old amount.',
                    'يُحفظ مع الطلب باسمك ومع السبب. غير ممكن بعد إدراج التحصيل في تسوية صادرة أو مدفوعة. إن كانت الشحنة لدى شركة شحن فقد تحصّل المبلغ القديم.',
                  )}
                </p>
                {codEditProblem(codCurrent, codLines, codDraft) ? (
                  <p className="text-xs text-status-error-fg" data-testid="oms-edit-cod-problem">
                    {codEditProblem(codCurrent, codLines, codDraft)}
                  </p>
                ) : null}
              </>
            ) : null}
          </div>
        ) : null}

        {mode === 'create' || !linesLocked ? (
          <div className="space-y-2">
            <div className="text-sm font-medium text-text-strong">{tr('Order lines', 'بنود الطلب')}</div>
            {lines.map((line, idx) => (
              <div key={idx} className="grid gap-2 md:grid-cols-[1fr_100px_120px_auto]">
                <Combobox
                  label={idx === 0 ? tr('Product', 'المنتج') : undefined}
                  value={line.productId}
                  onChange={(v) =>
                    setLines((prev) =>
                      prev.map((row, i) => (i === idx ? { ...row, productId: v } : row)),
                    )
                  }
                  options={productOptions}
                  placeholder={tr('Pick product…', 'اختر منتجًا…')}
                />
                <TextField
                  label={idx === 0 ? tr('Qty', 'الكمية') : undefined}
                  value={line.requestedQuantity}
                  onChange={(e) =>
                    setLines((prev) =>
                      prev.map((row, i) =>
                        i === idx ? { ...row, requestedQuantity: e.target.value } : row,
                      ),
                    )
                  }
                />
                <TextField
                  label={idx === 0 ? tr('Price', 'السعر') : undefined}
                  value={line.unitPrice}
                  onChange={(e) =>
                    setLines((prev) =>
                      prev.map((row, i) =>
                        i === idx ? { ...row, unitPrice: e.target.value } : row,
                      ),
                    )
                  }
                  placeholder="0"
                  required
                />
                <div className={idx === 0 ? 'pt-6' : 'pt-1'}>
                  <Button
                    type="button"
                    variant="danger"
                    onClick={() => setLines((prev) => prev.filter((_, i) => i !== idx))}
                    disabled={lines.length <= 1}
                  >{tr('Remove', 'إزالة')}</Button>
                </div>
              </div>
            ))}
            <Button
              type="button"
              variant="secondary"
              onClick={() => setLines((prev) => [...prev, emptyLine()])}
            >{tr('+ Add line', '+ إضافة بند')}</Button>
            {pickedOrder && linesDiffer && stockPreview.data ? (
              <OmsStockMoves
                instructions={stockPreview.data.instructions}
                shortages={stockPreview.data.shortages}
              />
            ) : null}
          </div>
        ) : null}


        <div className="flex justify-end gap-2 border-t border-border-subtle pt-4">
          <Button type="button" variant="danger" onClick={onClose}>{tr('Cancel', 'إلغاء')}</Button>
          <Button type="submit" loading={saveMut.isPending}>
            {mode === 'create' ? tr('Submit for approval', 'إرسال للموافقة') : tr('Save changes', 'حفظ التغييرات')}
          </Button>
        </div>
      </form>
      )}
    </Modal>
  );
}
