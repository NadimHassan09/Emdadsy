import { useMutation, useQuery } from '@tanstack/react-query';
import { FormEvent, useEffect, useMemo, useState } from 'react';

import { CompaniesApi } from '../../api/companies';
import type { CreateOmsOrderInput, OmsOrderDetail, OmsPaymentMethod } from '../../api/oms';
import { OmsApi } from '../../api/oms';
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
import { CodKeptNotice, LinesLockedNotice } from './OmsEditNotices';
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
  const [codAmountInput, setCodAmountInput] = useState('');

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
      setCodAmountInput(initial.codAmount != null ? String(Number(initial.codAmount)) : '');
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
    () => companyFilterComboboxOptions(companies.data, 'Select client…'),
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

  const saveMut = useMutation({
    mutationFn: async () => {
      if (mode === 'create') {
        const parsedLines = lines
          .filter((l) => l.productId && Number(l.requestedQuantity) > 0)
          .map((l) => {
            const qty = Number(l.requestedQuantity);
            const unitPrice = Number(l.unitPrice);
            if (Number.isNaN(unitPrice) || unitPrice < 0) {
              throw new Error('Each product line needs a valid price.');
            }
            return {
              productId: l.productId,
              requestedQuantity: qty,
              unitPrice,
            };
          });

        if (!effectiveCompanyId) throw new Error('Pick a client.');
        if (!isYmdOnOrAfterLocalToday(requiredShipDate)) {
          throw new Error('Required ship date cannot be before today.');
        }
        if (parsedLines.length === 0) throw new Error('Add at least one line.');
        const seenProductIds = new Set<string>();
        for (const line of parsedLines) {
          if (seenProductIds.has(line.productId)) {
            throw new Error('Duplicate product line: Each product can only appear once in an order.');
          }
          seenProductIds.add(line.productId);
        }
        if (!recipientName.trim()) throw new Error('Recipient name is required.');
        if (!isValidRecipientName(recipientName)) {
          throw new Error('Name can only contain Arabic or English letters and spaces.');
        }
        if (recipientPhone.isEmpty || !recipientPhone.isValid) {
          throw new Error('Recipient phone is required.');
        }
        const addressValidation = validateSyrianAddressHierarchy({ city, district, addressLine1 });
        if (!addressValidation.valid) {
          throw new Error(addressValidation.error ?? 'Invalid address selection.');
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

      if (!initial) throw new Error('Order not loaded.');
      if (city || district || addressLine1) {
        const addressValidation = validateSyrianAddressHierarchy({
          city: city || initial.city || undefined,
          district: district || initial.district || undefined,
          addressLine1: addressLine1 || initial.addressLine1 || undefined,
        });
        if (!addressValidation.valid) {
          throw new Error(addressValidation.error ?? 'Invalid address selection.');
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
              throw new Error('Each product line needs a valid price.');
            }
            return {
              productId: l.productId,
              requestedQuantity: Number(l.requestedQuantity),
              ...(blank ? {} : { unitPrice }),
            };
          });
        if (parsed.length === 0) throw new Error('Add at least one line.');
        if (new Set(parsed.map((l) => l.productId)).size !== parsed.length) {
          throw new Error('Duplicate product line: Each product can only appear once in an order.');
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
      const typedCod = codAmountInput.trim();
      const initialCod = initial.codAmount != null ? String(Number(initial.codAmount)) : '';
      const codChange =
        !linesLocked && paymentMethod === 'COD' && typedCod !== '' && typedCod !== initialCod
          ? { codAmount: Number(typedCod) }
          : undefined;
      if (codChange && !(codChange.codAmount > 0)) throw new Error('The COD amount must be above 0.');
      return OmsApi.update(initial.id, {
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
        currency,
        // Shipping keys only when their value really changed: a name-only or phone-only edit never
        // trips the shipping lock (the lock itself is unchanged).
        ...shippingKeysForUpdate(initial, {
          phoneCountryIso: recipientPhone.countryIso || '',
          phoneChanged: contactChange.phoneChanged,
          lat: deliveryLat,
          lng: deliveryLng,
        }),
        ...lineChange,
        ...codChange,
      });
    },
    onSuccess: (order) => {
      toast.success(mode === 'create' ? 'OMS order created.' : 'OMS order updated.');
      // D-131.2: a hand-typed COD amount was kept after a product change; tell the admin.
      if ((order as { codKeptManual?: boolean }).codKeptManual) {
        toast.push('info', 'The COD amount was typed by hand, so it was kept. Check it against the new products.');
      }
      onSaved(order);
      onClose();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    setContactSubmitted(true);
    if (!recipientName.trim()) {
      toast.error('Recipient name is required.');
      return;
    }
    if (!isValidRecipientName(recipientName)) return;
    if (recipientPhone.isEmpty || !recipientPhone.isValid) {
      toast.error('Recipient phone is required.');
      return;
    }
    if (mode === 'create' && (!city.trim() || !district.trim() || !addressLine1.trim())) {
      toast.error('Governorate, City/Region, and Town/Neighborhood are required.');
      return;
    }
    if (mode === 'edit' && (!city.trim() || !district.trim() || !addressLine1.trim())) {
      toast.error('Governorate, City/Region, and Town/Neighborhood are required.');
      return;
    }
    if (!paymentMethod) {
      toast.error('Payment method is required.');
      return;
    }
    saveMut.mutate();
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={mode === 'create' ? 'Create OMS Order' : 'Edit OMS Order'}
      widthClass="max-w-4xl"
    >
      <form onSubmit={onSubmit} className="space-y-4">
        {isAdmin ? (
          <Combobox
            label="Client"
            value={companyId}
            onChange={setCompanyId}
            options={clientOptions}
            disabled={mode === 'edit'}
          />
        ) : null}

        {mode === 'create' ? (
          <p className="rounded-lg border border-border-subtle bg-surface-sunken px-3 py-2 text-xs text-text-body">
            Order will be submitted as <span className="font-medium">pending approval</span>. Approving
            generates the warehouse outbound order.
          </p>
        ) : null}

        {carrierWarning ? (
          <div
            role="alert"
            data-testid="carrier-not-updated-warning"
            className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-950"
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
            className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-950"
          >
            <p className="font-medium">
              Carrier shipment already exists — this save updates EMDAD only.
            </p>
            <p className="mt-1 text-xs">
              Babel, Sila, and Sena have no edit API. If the courier must see address, COD, or phone
              changes, cancel the shipment from the order actions and resend. Delivery Joud can edit
              via its own API when that path is used.
            </p>
            <p className="mt-1 text-xs" dir="rtl">
              الشحنة موجودة عند الناقل — التعديل هنا محلي في إمداد فقط. لو لازم الناقل يشوف التغيير:
              ألغِ الشحنة من إجراءات الطلب وأعد الإرسال.
            </p>
          </div>
        ) : null}

        <div className="grid gap-3 md:grid-cols-2">
          <RecipientNameInput
            label="Recipient name"
            value={recipientName}
            onChange={setRecipientName}
            submitted={contactSubmitted}
            required
          />
          <InternationalPhoneInput
            label="Recipient phone"
            value={recipientPhone}
            onChange={setRecipientPhone}
            submitted={contactSubmitted}
            required
          />
          <CascadingAddressSelector
            value={{ city, district, addressLine1 }}
            onChange={(next) => {
              setCity(next.city);
              setDistrict(next.district);
              setAddressLine1(next.addressLine1);
            }}
            cityLabel="Governorate"
            districtLabel="City/Region"
            addressLine1Label="Town/Neighborhood"
            cityPlaceholder="Select or type governorate…"
            districtPlaceholder="Select or type city/region…"
            addressLine1Placeholder="Select or type town/neighborhood…"
            cityRequired
            districtRequired
            addressLine1Required
          />
          <div>
            <TextField
              label="Street / Detailed Address (optional)"
              value={addressLine2}
              onChange={(e) => setAddressLine2(e.target.value)}
              placeholder="Street name, building, floor…"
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
            label="Required ship date"
            type="date"
            value={requiredShipDate}
            onChange={(e) => setRequiredShipDate(e.target.value)}
          />
        </div>

        <div className="grid gap-3 md:grid-cols-3">
          <SelectField
            label="Payment method"
            value={paymentMethod}
            onChange={(e) => setPaymentMethod(e.target.value as OmsPaymentMethod | '')}
            required
            options={[
              { value: '', label: '—' },
              { value: 'COD', label: 'COD' },
              { value: 'PREPAID', label: 'Prepaid' },
              { value: 'CREDIT', label: 'Credit' },
            ]}
          />
          <TextField
            label="Shipping fee"
            value={shippingFee}
            onChange={(e) => setShippingFee(e.target.value)}
          />
          <TextField label="Currency" value={currency} onChange={(e) => setCurrency(e.target.value)} />
          <div>
            <div className="mb-1 text-xs font-medium text-text-body">Subtotal</div>
            <div className="rounded-lg border border-border bg-surface-sunken px-3 py-2 text-sm text-text-strong">
              {calculatedSubtotal || 0}
              <span className="ms-2 text-xs text-text-muted">(lines + shipping)</span>
            </div>
          </div>
        </div>

        <TextField label="Notes" value={notes} onChange={(e) => setNotes(e.target.value)} />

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
          <div className="space-y-2">
            {initial?.codAmountManual ? <CodKeptNotice /> : null}
            <TextField
              label="COD amount"
              value={codAmountInput}
              onChange={(e) => setCodAmountInput(e.target.value)}
              placeholder={String(linesSum || '')}
            />
            <p className="text-xs text-text-muted">
              Follows the products total. Typing a different amount keeps it when the products change.
            </p>
          </div>
        ) : null}

        {mode === 'create' || !linesLocked ? (
          <div className="space-y-2">
            <div className="text-sm font-medium text-text-strong">Order lines</div>
            {lines.map((line, idx) => (
              <div key={idx} className="grid gap-2 md:grid-cols-[1fr_100px_120px_auto]">
                <Combobox
                  label={idx === 0 ? 'Product' : undefined}
                  value={line.productId}
                  onChange={(v) =>
                    setLines((prev) =>
                      prev.map((row, i) => (i === idx ? { ...row, productId: v } : row)),
                    )
                  }
                  options={productOptions}
                  placeholder="Pick product…"
                />
                <TextField
                  label={idx === 0 ? 'Qty' : undefined}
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
                  label={idx === 0 ? 'Price' : undefined}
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
                  >
                    Remove
                  </Button>
                </div>
              </div>
            ))}
            <Button
              type="button"
              variant="secondary"
              onClick={() => setLines((prev) => [...prev, emptyLine()])}
            >
              + Add line
            </Button>
          </div>
        ) : null}


        <div className="flex justify-end gap-2 border-t border-border-subtle pt-4">
          <Button type="button" variant="danger" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" loading={saveMut.isPending}>
            {mode === 'create' ? 'Submit for approval' : 'Save changes'}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
