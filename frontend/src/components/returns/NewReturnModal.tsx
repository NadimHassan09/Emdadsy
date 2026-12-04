import { useQuery } from '@tanstack/react-query';
import { useEffect, useMemo, useState } from 'react';

import { CompaniesApi } from '../../api/companies';
import { OutboundApi } from '../../api/outbound';
import { ProductsApi } from '../../api/products';
import { ReturnsApi, type CreateReturnOrderInput } from '../../api/returns';
import { QK } from '../../constants/query-keys';
import { companyFilterComboboxOptions } from '../../lib/company-filter-options';
import {
  type DraftReturnLine,
  validateNewReturnForm,
} from '../../lib/m1-04-returns-helpers';
import { Button } from '../Button';
import { Combobox } from '../Combobox';
import { Modal } from '../Modal';
import { TextField } from '../TextField';
import { useToast } from '../ToastProvider';

const MAX_RETURN_LINES = 50;

function emptyLine(): DraftReturnLine {
  return { productId: '', outboundOrderLineId: '', lotId: '', expectedQuantity: '' };
}

function ReturnLineLotSelect({
  productId,
  value,
  onChange,
  isArabic,
}: {
  productId: string;
  value: string;
  onChange: (lotId: string) => void;
  isArabic: boolean;
}) {
  const t = (en: string, ar: string) => (isArabic ? ar : en);
  const lots = useQuery({
    queryKey: ['products', productId, 'lots'],
    queryFn: () => ProductsApi.listLots(productId),
    enabled: !!productId,
    staleTime: 60_000,
  });

  const options = useMemo(
    () => [
      { value: '', label: t('Select lot (required)…', 'اختر الدفعة (مطلوب)…') },
      ...(lots.data ?? []).map((lot) => ({
        value: lot.id,
        label: lot.expiryDate ? `${lot.lotNumber} (${lot.expiryDate.slice(0, 10)})` : lot.lotNumber,
      })),
    ],
    [lots.data, isArabic],
  );

  return (
    <Combobox
      label={t('Lot', 'الدفعة')}
      value={value}
      onChange={onChange}
      options={options}
    />
  );
}

type Props = {
  open: boolean;
  onClose: () => void;
  loading: boolean;
  warehouseId: string;
  defaultCompanyId: string;
  onSubmit: (input: CreateReturnOrderInput) => void;
  isArabic: boolean;
};

export function NewReturnModal({
  open,
  onClose,
  loading,
  warehouseId,
  defaultCompanyId,
  onSubmit,
  isArabic,
}: Props) {
  const toast = useToast();
  const t = (en: string, ar: string) => (isArabic ? ar : en);

  const [companyId, setCompanyId] = useState(defaultCompanyId);
  const [outboundId, setOutboundId] = useState('');
  const [clientRef, setClientRef] = useState('');
  const [shipmentRef, setShipmentRef] = useState('');
  const [notes, setNotes] = useState('');
  const [lines, setLines] = useState<DraftReturnLine[]>([emptyLine()]);

  useEffect(() => {
    if (!open) return;
    setCompanyId(defaultCompanyId);
    setOutboundId('');
    setClientRef('');
    setShipmentRef('');
    setNotes('');
    setLines([emptyLine()]);
  }, [open, defaultCompanyId]);

  const companies = useQuery({
    queryKey: QK.companies,
    queryFn: () => CompaniesApi.list(),
    staleTime: 10 * 60_000,
    enabled: open,
  });

  // Strictly standalone shipped outbound orders only (OMS-linked outbounds are excluded by the API).
  const outbounds = useQuery({
    queryKey: QK.returns.eligibleOutbounds(companyId, warehouseId),
    queryFn: () =>
      ReturnsApi.listEligibleOutbounds({
        companyId: companyId || undefined,
        warehouseId: warehouseId || undefined,
      }),
    enabled: open && !!companyId,
  });

  const outboundDetail = useQuery({
    queryKey: ['outbound-orders', 'detail', outboundId],
    queryFn: () => OutboundApi.get(outboundId),
    enabled: open && !!outboundId,
  });

  const outboundQuota = useQuery({
    queryKey: QK.returns.outboundQuota(outboundId),
    queryFn: () => ReturnsApi.getOutboundQuota(outboundId),
    enabled: open && !!outboundId,
    staleTime: 30_000,
  });

  const products = useQuery({
    queryKey: [...QK.products, 'returns-create', companyId],
    queryFn: () => ProductsApi.list({ companyId, limit: 500 }),
    enabled: open && !!companyId && !outboundId,
  });

  const clientOptions = useMemo(
    () => companyFilterComboboxOptions(companies.data, t('Select client', 'اختر العميل')),
    [companies.data, isArabic],
  );

  const outboundOptions = useMemo(
    () => [
      { value: '', label: t('No outbound link (manual)', 'بدون ربط أمر صادر (يدوي)') },
      ...(outbounds.data ?? []).map((o) => ({
        value: o.id,
        label: `${o.orderNumber} · ${o.status}`,
      })),
    ],
    [outbounds.data, isArabic],
  );

  const quotaByLineId = useMemo(() => {
    const m = new Map<string, number>();
    for (const q of outboundQuota.data?.lines ?? []) {
      m.set(q.outboundOrderLineId, Number(q.remaining));
    }
    return m;
  }, [outboundQuota.data]);

  const productTrackingById = useMemo(() => {
    const m = new Map<string, string>();
    for (const p of products.data?.items ?? []) {
      m.set(p.id, p.trackingType);
    }
    return m;
  }, [products.data]);

  const productOptionsFromOutbound = useMemo(() => {
    const ob = outboundDetail.data;
    if (!ob) return [];
    return (ob.lines ?? []).map((l) => {
      const remaining = quotaByLineId.get(l.id) ?? Number(l.pickedQuantity);
      return {
        value: l.id,
        label: `${l.product?.sku ?? ''} · ${l.product?.name ?? ''} (${t('remaining', 'متبقي')} ${remaining})`,
        productId: l.productId,
        maxQty: remaining,
        disabled: remaining <= 0,
      };
    });
  }, [outboundDetail.data, quotaByLineId, isArabic]);

  const productOptionsManual = useMemo(
    () =>
      (products.data?.items ?? []).map((p) => ({
        value: p.id,
        label: `${p.sku} · ${p.name}${p.trackingType === 'lot' ? ` [${t('Lot', 'دفعة')}]` : ''}`,
      })),
    [products.data, isArabic],
  );

  const addLine = () => {
    setLines((prev) => {
      if (prev.length >= MAX_RETURN_LINES) return prev;
      return [...prev, emptyLine()];
    });
  };

  const removeLine = (idx: number) => {
    setLines((prev) => (prev.length <= 1 ? prev : prev.filter((_, i) => i !== idx)));
  };

  const submit = () => {
    const result = validateNewReturnForm({
      companyId,
      warehouseId,
      outboundId,
      lines,
      productTrackingById,
      quotaByOutboundLineId: quotaByLineId,
    });

    if (!result.ok) {
      const messages: Record<typeof result.errorCode, [string, string]> = {
        missing_company: ['Please select a client.', 'يرجى اختيار العميل.'],
        missing_warehouse: ['Warehouse is not resolved.', 'المستودع غير محدد.'],
        no_lines: ['Add at least one valid product line.', 'أضف بند منتج صالح واحد على الأقل.'],
        invalid_quantity: ['Quantity must be greater than zero.', 'يجب أن تكون الكمية أكبر من صفر.'],
        duplicate_line: [
          'Duplicate line detected. Combine quantities into a single line.',
          'يوجد بند مكرر. ادمج الكميات في بند واحد.',
        ],
        exceeds_quota: [
          'Quantity exceeds returnable remaining for the outbound order.',
          'الكمية تتجاوز المتبقي القابل للإرجاع لأمر الصادر.',
        ],
        missing_lot: [
          'Lot-tracked products require selecting a lot.',
          'المنتجات المتتبعة بالدفعة تتطلب اختيار دفعة.',
        ],
      };
      const [en, ar] = messages[result.errorCode];
      toast.error(t(en, ar));
      return;
    }

    onSubmit({
      companyId,
      warehouseId,
      originalOutboundOrderId: outboundId || undefined,
      clientReference: clientRef.trim() || undefined,
      shipmentReference: shipmentRef.trim() || undefined,
      notes: notes.trim() || undefined,
      lines: result.lines,
    });
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={t('New outbound order return', 'إرجاع أمر صادر جديد')}
      widthClass="max-w-2xl"
      footer={
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="ghost" onClick={onClose} disabled={loading}>
            {t('Cancel', 'إلغاء')}
          </Button>
          <Button variant="primary" onClick={submit} loading={loading} disabled={loading || !warehouseId}>
            {t('Create return', 'إنشاء الإرجاع')}
          </Button>
        </div>
      }
    >
      <div className="space-y-4 p-4">
        {!warehouseId ? (
          <p className="text-sm text-status-warning-fg">{t('Warehouse not resolved.', 'المستودع غير محدد.')}</p>
        ) : null}

        <p className="rounded-md border border-border-subtle bg-surface-sunken px-3 py-2 text-xs text-text-muted">
          {t(
            'Only standalone outbound orders appear here. To return an online (OMS) order, use OMS Returns.',
            'تظهر هنا أوامر الصادر المستقلة فقط. لإرجاع طلبية OMS، استخدم صفحة مرتجعات OMS.',
          )}
        </p>

        <div className="grid gap-4 sm:grid-cols-2">
          <Combobox
            label={t('Client', 'العميل')}
            value={companyId}
            onChange={(v) => {
              setCompanyId(v);
              setOutboundId('');
              setLines([emptyLine()]);
            }}
            options={clientOptions}
          />
          <Combobox
            label={t('Linked outbound (shipped, non-OMS)', 'أمر الصادر المرتبط (مشحون، غير OMS)')}
            value={outboundId}
            onChange={(v) => {
              setOutboundId(v);
              setLines([emptyLine()]);
            }}
            options={outboundOptions}
          />
          <TextField
            label={t('Client reference', 'مرجع العميل')}
            value={clientRef}
            onChange={(e) => setClientRef(e.target.value)}
          />
          <TextField
            label={t('Shipment reference', 'مرجع الشحنة')}
            value={shipmentRef}
            onChange={(e) => setShipmentRef(e.target.value)}
          />
        </div>

        <TextField
          label={t('Return reason / notes', 'سبب الإرجاع / ملاحظات')}
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
        />

        {outboundId && outboundQuota.data ? (
          <p className="rounded-md border border-brand-200 bg-brand-50 px-3 py-2 text-xs text-text-strong dark:border-brand-800 dark:bg-brand-950/40">
            {t(
              'Quantities are capped by shipped minus prior returns on this outbound.',
              'الكميات محدودة بالمشحون ناقص الإرجاعات السابقة على هذا الصادر.',
            )}
          </p>
        ) : null}

        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-text-strong">{t('Products', 'المنتجات')}</h3>
            <Button
              variant="ghost"
              className="!px-2 !py-1 text-xs"
              onClick={addLine}
              disabled={lines.length >= MAX_RETURN_LINES}
            >
              {t('+ Line', '+ بند')}
            </Button>
          </div>

          {lines.map((row, idx) => {
            const needsLotPicker = !outboundId && productTrackingById.get(row.productId) === 'lot';
            return (
              <div key={idx} className="space-y-2 rounded-lg border border-border p-3">
                <div className="grid gap-2 sm:grid-cols-12">
                  {outboundId ? (
                    <div className="sm:col-span-7">
                      <Combobox
                        label={t('Outbound line', 'بند الصادر')}
                        value={row.outboundOrderLineId}
                        onChange={(v) => {
                          const opt = productOptionsFromOutbound.find((o) => o.value === v);
                          setLines((prev) =>
                            prev.map((l, i) =>
                              i === idx
                                ? {
                                    ...l,
                                    outboundOrderLineId: v,
                                    productId: opt?.productId ?? '',
                                    lotId: '',
                                    expectedQuantity:
                                      opt && opt.maxQty > 0 ? String(opt.maxQty) : l.expectedQuantity,
                                  }
                                : l,
                            ),
                          );
                        }}
                        options={[
                          { value: '', label: t('Pick line…', 'اختر البند…') },
                          ...productOptionsFromOutbound
                            .filter(
                              (o) =>
                                o.value === row.outboundOrderLineId ||
                                !lines.some(
                                  (l, i) => i !== idx && l.outboundOrderLineId === o.value,
                                ),
                            )
                            .filter((o) => !o.disabled || o.value === row.outboundOrderLineId)
                            .map((o) => ({ value: o.value, label: o.label })),
                        ]}
                      />
                    </div>
                  ) : (
                    <div className="sm:col-span-7">
                      <Combobox
                        label={t('Product', 'المنتج')}
                        value={row.productId}
                        onChange={(v) =>
                          setLines((prev) =>
                            prev.map((l, i) =>
                              i === idx ? { ...l, productId: v, lotId: '' } : l,
                            ),
                          )
                        }
                        options={[
                          { value: '', label: t('Pick product…', 'اختر المنتج…') },
                          ...productOptionsManual,
                        ]}
                      />
                    </div>
                  )}
                  <div className="sm:col-span-3">
                    <TextField
                      label={t('Qty', 'الكمية')}
                      type="number"
                      min={0}
                      step="1"
                      value={row.expectedQuantity}
                      onChange={(e) => {
                        let v = e.target.value;
                        if (outboundId && row.outboundOrderLineId) {
                          const max =
                            quotaByLineId.get(row.outboundOrderLineId) ??
                            productOptionsFromOutbound.find(
                              (o) => o.value === row.outboundOrderLineId,
                            )?.maxQty;
                          if (max != null && Number(v) > max) v = String(max);
                        }
                        setLines((prev) =>
                          prev.map((l, i) => (i === idx ? { ...l, expectedQuantity: v } : l)),
                        );
                      }}
                    />
                  </div>
                  <div className="flex items-end sm:col-span-2">
                    <Button variant="ghost" className="!px-2" onClick={() => removeLine(idx)}>
                      {t('Remove', 'إزالة')}
                    </Button>
                  </div>
                </div>
                {needsLotPicker ? (
                  <ReturnLineLotSelect
                    productId={row.productId}
                    value={row.lotId}
                    onChange={(lotId) =>
                      setLines((prev) =>
                        prev.map((l, i) => (i === idx ? { ...l, lotId } : l)),
                      )
                    }
                    isArabic={isArabic}
                  />
                ) : null}
              </div>
            );
          })}
        </div>
      </div>
    </Modal>
  );
}
