import { useMutation, useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import { FormEvent, useEffect, useMemo, useState, type ReactElement, type ReactNode } from 'react';

import { Button as DsButton, Modal } from '@ds';
import { Alert, Button, Field, Icon, IconButton, type IconName } from '@ds5';

import { CompaniesApi } from '../../api/companies';
import { InventoryApi } from '../../api/inventory';
import { CreateOutboundOrderInput, OutboundApi, type OutboundEditContext, type OutboundOrder } from '../../api/outbound';
import type { Product } from '../../api/products';
import { ProductsApi } from '../../api/products';
import { Combobox } from '../Combobox';
import { DispatchDockPicker } from '../locations/DispatchDockPicker';
import { PackingLocationPicker } from '../locations/PackingLocationPicker';
import { TextField } from '../TextField';
import { useToast } from '../ToastProvider';
import { QK } from '../../constants/query-keys';
import { useDefaultWarehouseId } from '../../hooks/useDefaultWarehouse';
import type { OrderExecutionMode, OutboundExecutionPlan } from '../../lib/execution-plan';
import { outboundAdminPlanReadinessIssues } from '../../lib/execution-plan';
import { isYmdOnOrAfterLocalToday, localCalendarDateYmd } from '../../lib/order-planning-dates';
import { tr } from '../../lib/ui-text';
import { changeOf, lineChanges, sameJson } from '../../lib/warehouse-order-edit';
import { EditSaveAlert } from '../oms/EditSaveAlert';

const NOTES_MAX = 500;

type DraftLine = {
  key: string;
  productId: string;
  requestedQuantity: string;
};

function tLabel(label: string, ar: boolean): string {
  if (!ar) return label;
  const map: Record<string, string> = {
    'Outbound orders': 'طلبات الصادر',
    'Save plan': 'حفظ الخطة',
    Cancel: 'إلغاء',
    'General information': 'معلومات عامة',
    Client: 'العميل',
    'Required ship date': 'تاريخ الشحن المطلوب',
    Notes: 'ملاحظات',
    'Add any notes about this outbound order…': 'أضف أي ملاحظات عن طلب الصادر…',
    'Destination address': 'عنوان الوجهة',
    'Linked OMS order': 'طلب OMS المرتبط',
    'Packing & dispatch': 'التغليف والإرسال',
    'Packing required': 'التغليف مطلوب',
    'Each product will be packed before dispatch.': 'سيُغلَّف كل منتج قبل الإرسال.',
    'When enabled, the workflow is: pick → pack → dispatch. When disabled, pick goes straight to the delivery area.':
      'عند التفعيل يكون المسار: التقاط ← تغليف ← إرسال. عند الإلغاء يذهب الالتقاط مباشرة إلى منطقة التسليم.',
    'Packing location': 'موقع التغليف',
    'Dispatch dock': 'رصيف الإرسال',
    Warehouse: 'المستودع',
    'Where items are packed before shipping.': 'مكان تغليف المنتجات قبل الشحن.',
    'Where the shipment leaves the warehouse.': 'مكان مغادرة الشحنة للمستودع.',
    'Set a default warehouse first.': 'عيّن مستودعاً افتراضياً أولاً.',
    'Select a packing location.': 'اختر موقع التغليف.',
    'Select a dispatch dock.': 'اختر رصيف الإرسال.',
    Shipping: 'الشحن',
    'Execution mode': 'وضع التنفيذ',
    'Execute by Admin': 'تنفيذ بواسطة المسؤول',
    'I will do the warehouse work myself, then Approve and complete each stage.':
      'سأتولى عمل المستودع بنفسي، ثم أوافق وأكمل كل مرحلة.',
    'Pick, pack (if required) and dispatch': 'التقاط وتغليف (إن لزم) وإرسال',
    'Saving the plan only configures the workflow — stages are completed on the order page.':
      'حفظ الخطة يضبط سير العمل فقط — إكمال المراحل يتم من صفحة الطلب.',
    'Execute by Workers': 'تنفيذ بواسطة العمال',
    'Release to workers after the plan is ready. Workers execute Tasks.':
      'أطلق للعمال بعد جاهزية الخطة. العمال ينفّذون المهام.',
    'Tasks will be created for workers': 'ستُنشأ مهام للعمال',
    'You can monitor progress from the order page.': 'يمكنك متابعة التقدم من صفحة الطلب.',
    Products: 'المنتجات',
    '+ Add line': '+ إضافة بند',
    Product: 'المنتج',
    Quantity: 'الكمية',
    'Enter Qty': 'أدخل الكمية',
    'Select a product first': 'اختر منتجاً أولاً',
    'Search and select a product...': 'ابحث واختر منتجاً...',
    'Current quantity:': 'الكمية الحالية:',
    Available: 'المتاح',
    'Total items:': 'إجمالي القطع:',
    'Next steps': 'الخطوات التالية',
    'Click Save plan to create a draft. Print and Approve (or Release) from the order page.':
      'اضغط حفظ الخطة لإنشاء مسودة. اطبع ووافق (أو أطلِق) من صفحة الطلب.',
    'Pick a client.': 'اختر عميلاً.',
    'Enter a destination address.': 'أدخل عنوان الوجهة.',
    'Required ship date cannot be before today.': 'لا يمكن أن يكون تاريخ الشحن المطلوب قبل اليوم.',
    'All products are already on this order.': 'كل المنتجات مضافة مسبقاً إلى هذا الطلب.',
    'Each product can only appear once on the order.': 'لا يمكن تكرار نفس المنتج أكثر من مرة في الطلب.',
    'Exceeds available stock': 'تتجاوز المخزون المتاح',
    Remove: 'إزالة',
  };
  return map[label] ?? label;
}

function FormCard({ title, sub, children }: { title: string; sub?: string; children: ReactNode }): ReactElement {
  return (
    <section className="ed-card">
      <div className="ed-card-head">
        <div>
          <h2 className="ed-card-title">{title}</h2>
          {sub ? <p className="ed-card-sub">{sub}</p> : null}
        </div>
      </div>
      <div className="ed-card-body ed-stack">{children}</div>
    </section>
  );
}

function formatOnHand(n: number | undefined): string {
  if (n === undefined) return '…';
  return n.toLocaleString(undefined, { maximumFractionDigits: 4 });
}

function ModeOption({
  selected,
  onSelect,
  icon,
  title,
  bullets,
}: {
  selected: boolean;
  onSelect: () => void;
  icon: IconName;
  title: string;
  bullets: string[];
}): ReactElement {
  return (
    <button type="button" className="ed-statcard" data-tone="success" aria-pressed={selected} onClick={onSelect}>
      <span className="ed-statcard-top">
        <span className="ed-statcard-label ed-cell-main">{title}</span>
        <span className="ed-statcard-icon">
          <Icon name={icon} />
        </span>
      </span>
      <ul className="ed-rows">
        {bullets.map((b) => (
          <li key={b} style={{ justifyContent: 'flex-start', whiteSpace: 'normal' }}>
            <Icon name="check" />
            <span>{b}</span>
          </li>
        ))}
      </ul>
    </button>
  );
}

export interface OutboundFormEdit {
  order: OutboundOrder;
  context: OutboundEditContext;
  onReload: () => void;
}

function valuesOf(o: OutboundOrder) {
  const plan = o.executionPlan;
  return {
    companyId: o.companyId,
    shipDate: o.requiredShipDate.slice(0, 10),
    destination: o.destinationAddress ?? '',
    notes: o.notes ?? '',
    requiresPacking: o.requiresPacking !== false,
    mode: (o.executionMode === 'workers' ? 'workers' : 'admin') as OrderExecutionMode,
    warehouseId: plan?.warehouseId ?? '',
    packing: plan?.packingLocationId ?? '',
    dock: plan?.dispatchDockId ?? '',
    lines: (o.lines ?? []).map((l): DraftLine => ({
      key: l.id,
      productId: l.productId,
      requestedQuantity: String(Number(l.requestedQuantity)),
    })),
  };
}

const productLines = (lines: DraftLine[]) =>
  lines.map((l) => ({ productId: l.productId, quantity: Number(l.requestedQuantity) }));

/**
 * The outbound order form. The creation page shows it as a page. With `edit` it is the edit window
 * (D-151): the same fields in any order status, client locked, one alert before saving. With `planOf` it
 * is the warehouse plan of an outbound made from an OMS order: the order itself is edited on the OMS
 * order, so its details are only shown here.
 */
export function OutboundOrderForm({
  edit,
  planOf,
  onClose,
  onSaved,
}: {
  edit?: OutboundFormEdit;
  planOf?: OutboundOrder;
  onClose: () => void;
  onSaved: (order: OutboundOrder) => void;
}): ReactElement {
  const existing = edit?.order ?? planOf;
  const before = useMemo(() => (existing ? valuesOf(existing) : null), [existing]);
  const isEdit = !!existing;
  const editId = existing?.id;
  const planOnly = !!planOf;
  const showPlan = !edit || edit.context.planEditable;
  const toast = useToast();
  const qc = useQueryClient();
  const isArabic =
    typeof window !== 'undefined' &&
    (window.localStorage.getItem('wms-ui-language') === 'AR' || document.documentElement.dir === 'rtl');
  const t = (label: string) => tLabel(label, isArabic);

  const [companyId, setCompanyId] = useState(before?.companyId ?? '');
  const [shipDate, setShipDate] = useState(() => before?.shipDate ?? localCalendarDateYmd());
  const [destination, setDestination] = useState(before?.destination ?? '');
  const [notes, setNotes] = useState(before?.notes ?? '');
  const [requiresPacking, setRequiresPacking] = useState(before?.requiresPacking ?? true);
  const [executionMode, setExecutionMode] = useState<OrderExecutionMode>(before?.mode ?? 'admin');
  const { warehouseId, warehouses } = useDefaultWarehouseId();
  const [selectedWarehouseId, setSelectedWarehouseId] = useState(before?.warehouseId ?? '');
  const [packingLocationId, setPackingLocationId] = useState(before?.packing ?? '');
  const [dispatchDockId, setDispatchDockId] = useState(before?.dock ?? '');
  const effectiveWarehouseId =
    (selectedWarehouseId && warehouses.some((w) => w.id === selectedWarehouseId)
      ? selectedWarehouseId
      : warehouseId) || '';
  const [lines, setLines] = useState<DraftLine[]>(
    before?.lines ?? [{ key: '1', productId: '', requestedQuantity: '' }],
  );
  const [error, setError] = useState<string | null>(null);
  const [stale, setStale] = useState(false);
  const [asking, setAsking] = useState(false);
  // The message sits at the top of a long form, so bring it into view.
  useEffect(() => {
    if (error) document.getElementById('order-edit-error')?.scrollIntoView?.({ block: 'center' });
  }, [error]);

  const companies = useQuery({
    queryKey: QK.companies,
    queryFn: () => CompaniesApi.list(),
  });

  const products = useQuery({
    queryKey: [...QK.products, companyId],
    queryFn: () => ProductsApi.list({ companyId, limit: 200 }),
    enabled: !!companyId,
    staleTime: 5 * 60_000,
  });

  useEffect(() => {
    if (isEdit) return;
    // Pre-select only when there is exactly one client — never fall back to a
    // configured default or the first row (that caused Acme resets on mobile).
    if (!companyId && companies.data?.length === 1) {
      setCompanyId(companies.data[0].id);
    }
  }, [companyId, companies.data, isEdit]);

  useEffect(() => {
    if (isEdit) return;
    setLines([{ key: String(Date.now()), productId: '', requestedQuantity: '' }]);
  }, [companyId, isEdit]);

  const productById = useMemo(() => {
    const m = new Map<string, Product>();
    for (const p of products.data?.items ?? []) m.set(p.id, p);
    return m;
  }, [products.data]);
  /** "SKU — name", also for a product of the order that is inactive or past the first page. */
  const productName = (id: string): string => {
    const p = productById.get(id) ?? existing?.lines?.find((l) => l.productId === id)?.product;
    return p ? `${p.sku} — ${p.name}` : id;
  };

  const activeProducts = useMemo(
    () => (products.data?.items ?? []).filter((p) => p.status === 'active'),
    [products.data],
  );

  const usedProductIds = useMemo(
    () => new Set(lines.map((l) => l.productId).filter(Boolean)),
    [lines],
  );

  const optionsForLine = (lineKey: string) => {
    const current = lines.find((l) => l.key === lineKey)?.productId;
    const options = activeProducts
      .filter((p) => p.id === current || !usedProductIds.has(p.id))
      .map((p) => ({ value: p.id, label: `${p.sku} — ${p.name}` }));
    if (current && !options.some((o) => o.value === current)) options.unshift({ value: current, label: productName(current) });
    return options;
  };

  const canAddLine = activeProducts.some((p) => !usedProductIds.has(p.id));

  const distinctProductIds = useMemo(
    () => Array.from(new Set(lines.map((l) => l.productId).filter(Boolean))),
    [lines],
  );

  const availabilityResults = useQueries({
    queries: distinctProductIds.map((pid) => ({
      queryKey: QK.availability(pid, companyId, isEdit ? editId : undefined),
      queryFn: () =>
        InventoryApi.availability(pid, companyId, isEdit ? editId : undefined),
      enabled: !!pid && !!companyId,
      staleTime: 10_000,
    })),
  });

  const ordered = useMemo(
    () => new Map((before?.lines ?? []).map((l) => [l.productId, Number(l.requestedQuantity)])),
    [before],
  );
  const availabilityByProduct = useMemo(() => {
    const m = new Map<string, number>();
    distinctProductIds.forEach((pid, i) => {
      const r = availabilityResults[i]?.data;
      // Sent units are no longer in stock: only the extra ones need to be there.
      if (r) m.set(pid, Number(r.available) + (existing?.status === 'shipped' ? (ordered.get(pid) ?? 0) : 0));
    });
    return m;
  }, [availabilityResults, distinctProductIds, existing?.status, ordered]);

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
    if (planOnly || existing?.status === 'cancelled') return out; // holds no stock to check here
    requestedByProduct.forEach((qty, pid) => {
      const avail = availabilityByProduct.get(pid);
      if (avail !== undefined && qty > avail && qty > (ordered.get(pid) ?? 0)) {
        out.push({ productId: pid, requested: qty, available: avail });
      }
    });
    return out;
  }, [availabilityByProduct, requestedByProduct, ordered, planOnly, existing?.status]);
  const shortIds = new Set(shortages.map((s) => s.productId));

  const totalItems = useMemo(
    () =>
      lines.reduce((sum, l) => {
        const n = Number(l.requestedQuantity);
        return sum + (Number.isFinite(n) && n > 0 ? n : 0);
      }, 0),
    [lines],
  );

  const validLines = lines.filter((l) => l.productId && Number(l.requestedQuantity) > 0);

  function checkLines(): void {
    if (validLines.length === 0) throw new Error(tr('Add at least one product line.', 'أضف بند منتج واحدًا على الأقل.'));
    const ids = validLines.map((l) => l.productId);
    if (new Set(ids).size !== ids.length) throw new Error(t('Each product can only appear once on the order.'));
    if (shortages.length > 0) {
      throw new Error(tr('Insufficient stock for one or more products.', 'المخزون غير كافٍ لمنتج واحد أو أكثر.'));
    }
  }

  function checkedPlan(): OutboundExecutionPlan {
    if (!effectiveWarehouseId.trim()) throw new Error(t('Set a default warehouse first.'));
    if (requiresPacking && !packingLocationId.trim()) throw new Error(t('Select a packing location.'));
    if (!dispatchDockId.trim()) throw new Error(t('Select a dispatch dock.'));
    const plan: OutboundExecutionPlan = {
      warehouseId: effectiveWarehouseId,
      requiresPacking,
      packingLocationId: requiresPacking ? packingLocationId.trim() : undefined,
      dispatchDockId: dispatchDockId.trim(),
      lines: validLines.map((l) => ({ productId: l.productId, expectedQty: Number(l.requestedQuantity) })),
      planUpdatedAt: new Date().toISOString(),
    };
    const issues = outboundAdminPlanReadinessIssues(
      plan,
      validLines.map((l) => ({ productId: l.productId, requestedQuantity: l.requestedQuantity })),
    );
    if (issues.length) throw new Error(issues[0]!);
    return plan;
  }

  // ---- edit window: only what changed is sent, and the same changes are listed in the alert
  const linesDiff = before ? lineChanges(productLines(before.lines), productLines(validLines), productName) : [];
  const planChanged =
    !!before &&
    showPlan &&
    !sameJson(
      [executionMode, requiresPacking, effectiveWarehouseId, packingLocationId, dispatchDockId],
      [before.mode, before.requiresPacking, before.warehouseId || effectiveWarehouseId, before.packing, before.dock],
    );
  const changes = before
    ? [
        ...changeOf(tr('Required ship date', 'تاريخ الشحن المطلوب'), before.shipDate, shipDate),
        ...changeOf(tr('Destination address', 'عنوان الوجهة'), before.destination, destination),
        ...changeOf(tr('Notes', 'ملاحظات'), before.notes, notes),
        ...linesDiff,
        ...(planChanged ? changeOf(tr('Warehouse plan', 'خطة المستودع'), tr('current plan', 'الخطة الحالية'), tr('new plan', 'خطة جديدة')) : []),
      ]
    : [];
  function editInput() {
    return {
      ...(shipDate !== before!.shipDate ? { requiredShipDate: shipDate } : {}),
      ...(destination.trim() !== before!.destination.trim() ? { destinationAddress: destination.trim() } : {}),
      ...(notes.trim() !== before!.notes.trim() ? { notes: notes.trim() } : {}),
      ...(linesDiff.length ? { lines: productLines(validLines) } : {}),
      ...(planChanged ? { executionMode, requiresPacking } : {}),
      ...(planChanged && executionMode === 'admin' ? { executionPlan: checkedPlan() } : {}),
    };
  }
  const editMut = useMutation({
    mutationFn: (note: string) =>
      OutboundApi.edit(edit!.order.id, {
        ...editInput(),
        editVersion: edit!.context.editVersion,
        ...(note ? { editNote: note } : {}),
      }),
    onSuccess: (order) => {
      setAsking(false);
      toast.success(tr('Order updated.', 'تم تحديث الطلب.'));
      void qc.invalidateQueries({ queryKey: QK.outboundOrders });
      void qc.invalidateQueries({ queryKey: ['availability'] });
      onSaved(order);
    },
    onError: (e: Error) => {
      setAsking(false);
      setStale(/Someone else edited this order/i.test(e.message));
      setError(e.message);
    },
  });

  const saveMut = useMutation({
    mutationFn: async () => {
      if (planOf) {
        return OutboundApi.updatePlan(planOf.id, {
          executionMode,
          executionPlan: executionMode === 'admin' ? checkedPlan() : undefined,
          requiresPacking,
        });
      }
      if (!companyId.trim()) throw new Error(t('Pick a client.'));
      if (!isYmdOnOrAfterLocalToday(shipDate)) {
        throw new Error(t('Required ship date cannot be before today.'));
      }
      if (!destination.trim()) throw new Error(t('Enter a destination address.'));
      checkLines();
      const input: CreateOutboundOrderInput = {
        companyId,
        destinationAddress: destination.trim(),
        requiredShipDate: shipDate,
        notes: notes.trim() || undefined,
        requiresPacking,
        executionMode,
        executionPlan: executionMode === 'admin' ? checkedPlan() : undefined,
        lines: validLines.map((l) => ({ productId: l.productId, requestedQuantity: Number(l.requestedQuantity) })),
      };
      return OutboundApi.create(input);
    },
    onSuccess: (order) => {
      toast.success(planOf ? tr('Plan updated.', 'تم تحديث الخطة.') : `Outbound order ${order.orderNumber} created.`);
      void qc.invalidateQueries({ queryKey: QK.outboundOrders });
      onSaved(order);
    },
    onError: (err: Error) => toast.error(err.message),
  });

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (!edit || !before) {
      saveMut.mutate();
      return;
    }
    setStale(false);
    try {
      if (shipDate !== before.shipDate && !isYmdOnOrAfterLocalToday(shipDate)) {
        throw new Error(t('Required ship date cannot be before today.'));
      }
      if (!destination.trim()) throw new Error(t('Enter a destination address.'));
      checkLines();
      if (changes.length === 0) throw new Error(tr('Nothing was changed.', 'لم يتغير شيء.'));
      editInput();
      setError(null);
      setAsking(true);
    } catch (err) {
      setError((err as Error).message);
    }
  }

  const loading = saveMut.isPending || editMut.isPending;

  const form = (
      <form id="outbound-plan-form" onSubmit={onSubmit} noValidate={isEdit} className="ed-stack">
        {showPlan ? (
        <FormCard title={t('Execution mode')}>
          <div className="grid gap-4 md:grid-cols-2">
            <ModeOption
              selected={executionMode === 'admin'}
              onSelect={() => setExecutionMode('admin')}
              icon="user"
              title={t('Execute by Admin')}
              bullets={[
                t('I will do the warehouse work myself, then Approve and complete each stage.'),
                t('Pick, pack (if required) and dispatch'),
                t('Saving the plan only configures the workflow — stages are completed on the order page.'),
              ]}
            />
            <ModeOption
              selected={executionMode === 'workers'}
              onSelect={() => setExecutionMode('workers')}
              icon="users"
              title={t('Execute by Workers')}
              bullets={[
                t('Release to workers after the plan is ready. Workers execute Tasks.'),
                t('Tasks will be created for workers'),
                t('You can monitor progress from the order page.'),
              ]}
            />
          </div>
        </FormCard>
        ) : null}

        {planOnly ? (
          <Alert
            tone="info"
            title={tr(
              'This outbound belongs to an OMS order. Only its warehouse plan is changed here; use Edit for the order itself.',
              'هذا الصادر تابع لطلب OMS. تُعدَّل هنا خطة المستودع فقط؛ استخدم «تعديل» لتعديل الطلب نفسه.',
            )}
          />
        ) : null}

        <FormCard title={t('General information')}>
          <div className="grid gap-5 md:grid-cols-2">
            <Combobox
              label={t('Client')}
              required
              value={companyId}
              onChange={setCompanyId}
              options={(companies.data ?? []).map((c) => ({ value: c.id, label: c.name }))}
              disabled={isEdit}
              clearable={false}
              dropdownInFlow
            />
            <TextField
              label={t('Required ship date')}
              type="date"
              required
              min={isEdit ? undefined : localCalendarDateYmd()}
              disabled={planOnly}
              value={shipDate}
              onChange={(e) => setShipDate(e.target.value)}
            />
            <div className="md:col-span-2">
              <TextField
                label={t('Destination address')}
                required
                disabled={planOnly}
                value={destination}
                onChange={(e) => setDestination(e.target.value)}
              />
            </div>
          </div>
          <Field label={t('Notes')} htmlFor="outbound-plan-notes">
            <textarea
              id="outbound-plan-notes"
              className="ed-textarea"
              disabled={planOnly}
              value={notes}
              onChange={(e) => setNotes(e.target.value.slice(0, NOTES_MAX))}
              rows={4}
              maxLength={NOTES_MAX}
              placeholder={t('Add any notes about this outbound order…')}
            />
            <span className="ed-help ed-num text-end">
              {notes.length} / {NOTES_MAX}
            </span>
          </Field>
        </FormCard>

        <FormCard title={t('Products')}>

          <div className="space-y-3">
            <div className="ed-line-row max-sm:!hidden">
              <span className="ed-label">
                {t('Product')}
                <span aria-hidden="true" className="ms-0.5 text-danger-600">
                  *
                </span>
              </span>
              <span className="ed-label">
                {t('Quantity')}
                <span aria-hidden="true" className="ms-0.5 text-danger-600">
                  *
                </span>
              </span>
              <span className="sr-only">{t('Remove')}</span>
            </div>

            {lines.map((line) => {
              const p = productById.get(line.productId);
              const avail = line.productId
                ? availabilityByProduct.get(line.productId)
                : undefined;
              const isShort = shortIds.has(line.productId);

              return (
                <div
                  key={line.key}
                  className="ed-line-row"
                >
                  <div className="min-w-0">
                    <Combobox
                      value={line.productId}
                      onChange={(id) =>
                        setLines((prev) =>
                          prev.map((l) =>
                            l.key === line.key ? { ...l, productId: id } : l,
                          ),
                        )
                      }
                      options={optionsForLine(line.key)}
                      placeholder={t('Search and select a product...')}
                      disabled={!companyId || planOnly}
                      clearable={false}
                      dropdownInFlow
                      emptyMessage={t('All products are already on this order.')}
                    />
                    {p ? (
                      <p className="mt-1.5 text-[11px] text-text-muted">
                        {t('Available')}:{' '}
                        <span
                          className={[
                            'font-mono font-semibold',
                            isShort ? 'text-status-error-fg' : 'text-text-strong',
                          ].join(' ')}
                        >
                          {formatOnHand(avail)}
                        </span>{' '}
                        <span className="uppercase text-text-body">{p.uom}</span>
                      </p>
                    ) : null}
                    {isShort ? (
                      <p className="mt-1 text-[11px] font-medium text-status-error-fg">
                        {t('Exceeds available stock')}
                      </p>
                    ) : null}
                  </div>
                  <TextField
                    type="number"
                    min={0}
                    step="1"
                    aria-label={t('Quantity')}
                    value={line.requestedQuantity}
                    onChange={(e) =>
                      setLines((prev) =>
                        prev.map((l) =>
                          l.key === line.key
                            ? { ...l, requestedQuantity: e.target.value }
                            : l,
                        ),
                      )
                    }
                    disabled={!line.productId || planOnly}
                    placeholder={line.productId ? t('Enter Qty') : t('Select a product first')}
                  />
                  <IconButton
                    icon="trash"
                    outline
                    label={t('Remove')}
                    disabled={lines.length <= 1 || loading || planOnly}
                    onClick={() => setLines((prev) => prev.filter((l) => l.key !== line.key))}
                  />
                </div>
              );
            })}

            <div className="ed-line-row">
              <div className="hidden sm:block" />
              <div className="hidden sm:block" />
              <IconButton
                icon="plus"
                outline
                label={t('+ Add line')}
                disabled={!companyId || !canAddLine || loading || planOnly}
                onClick={() => {
                  if (!canAddLine) {
                    toast.error(t('All products are already on this order.'));
                    return;
                  }
                  setLines((prev) => [
                    ...prev,
                    { key: `n-${Date.now()}`, productId: '', requestedQuantity: '' },
                  ]);
                }}
              />
            </div>
          </div>

          <p className="ed-summary-line">
            {t('Total items:')}{' '}
            <span className="ed-strong ed-num">
              {totalItems.toLocaleString(undefined, { maximumFractionDigits: 4 })}
            </span>
          </p>

          {shortages.length > 0 ? (
            <Alert tone="danger" title="Order cannot be saved — insufficient stock:">
              <ul className="mt-1 list-disc ps-4 text-xs">
                {shortages.map((s) => {
                  return (
                    <li key={s.productId}>
                      {productName(s.productId)}: requested {s.requested}, available{' '}
                      {s.available}
                    </li>
                  );
                })}
              </ul>
            </Alert>
          ) : null}
        </FormCard>

        {showPlan ? (
        <FormCard title={t('Packing & dispatch')}>
          <label className="flex cursor-pointer items-start gap-3">
            <input
              type="checkbox"
              checked={requiresPacking}
              onChange={(e) => {
                setRequiresPacking(e.target.checked);
                if (!e.target.checked) setPackingLocationId('');
              }}
              className="ed-check mt-1"
            />
            <span>
              <span className="block text-sm font-semibold text-text-strong">
                {t('Packing required')}
              </span>
              <span className="mt-1 block text-sm text-text-muted">
                {t(
                  'When enabled, the workflow is: pick → pack → dispatch. When disabled, pick goes straight to the delivery area.',
                )}
              </span>
            </span>
          </label>

          {executionMode === 'admin' ? (
            <div className="space-y-5">
              {warehouses.length > 1 ? (
                <Combobox
                  label={t('Warehouse')}
                  required
                  value={effectiveWarehouseId}
                  onChange={(id) => {
                    setSelectedWarehouseId(id);
                    setPackingLocationId('');
                    setDispatchDockId('');
                  }}
                  options={warehouses
                    .filter((w) => w.status === 'active')
                    .map((w) => ({ value: w.id, label: `${w.name} (${w.code})` }))}
                  clearable={false}
                  dropdownInFlow
                />
              ) : null}

              {effectiveWarehouseId ? (
                <>
                  {requiresPacking ? (
                    <div className="space-y-2">
                      <PackingLocationPicker
                        warehouseId={effectiveWarehouseId}
                        value={packingLocationId}
                        onChange={setPackingLocationId}
                        label={t('Packing location')}
                        dropdownInFlow
                      />
                      <p className="text-sm text-text-muted">
                        {t('Where items are packed before shipping.')}
                      </p>
                    </div>
                  ) : null}
                  <div className="space-y-2">
                    <DispatchDockPicker
                      warehouseId={effectiveWarehouseId}
                      value={dispatchDockId}
                      onChange={setDispatchDockId}
                      label={t('Dispatch dock')}
                      dropdownInFlow
                    />
                    <p className="text-sm text-text-muted">
                      {t('Where the shipment leaves the warehouse.')}
                    </p>
                  </div>
                </>
              ) : (
                <Alert tone="warning" title={t('Set a default warehouse first.')} />
              )}
            </div>
          ) : null}
        </FormCard>

        ) : null}

        {edit ? null : (
          <>
            {planOnly ? null : (
              <p className="text-sm text-text-muted">
                <span className="font-semibold text-text-strong">{t('Next steps')}: </span>
                {t(
                  'Click Save plan to create a draft. Print and Approve (or Release) from the order page.',
                )}
              </p>
            )}

            <div className="ed-formbar">
              <Button disabled={loading} onClick={onClose}>
                {t('Cancel')}
              </Button>
              <Button
                type="submit"
                variant="primary"
                icon="check"
                aria-busy={loading}
                disabled={loading || shortages.length > 0}
              >
                {t('Save plan')}
              </Button>
            </div>
          </>
        )}
      </form>
  );
  if (!edit) return form;
  return (
    <>
      <Modal
        open
        onClose={onClose}
        title={`${tr('Edit order', 'تعديل الطلب')} ${edit.order.orderNumber}`}
        widthClass="max-w-4xl"
        dismissOnOverlay={false}
        dismissOnEscape={!asking}
        footer={
          <>
            <DsButton type="submit" form="outbound-plan-form" loading={loading} data-testid="order-edit-save">
              {tr('Save', 'حفظ')}
            </DsButton>
            <DsButton type="button" variant="secondary" onClick={onClose} disabled={loading}>
              {tr('Cancel', 'إلغاء')}
            </DsButton>
          </>
        }
      >
        {error ? (
          <div id="order-edit-error" className="mb-4">
            <Alert tone="danger" title={error}>
              {stale ? (
                <DsButton type="button" size="sm" variant="secondary" onClick={edit.onReload}>
                  {tr('Reload the order', 'إعادة تحميل الطلب')}
                </DsButton>
              ) : null}
            </Alert>
          </div>
        ) : null}
        {form}
      </Modal>
      <EditSaveAlert
        open={asking}
        changes={changes}
        carrier={edit.context.carrier}
        saving={loading}
        onConfirm={(note) => editMut.mutate(note)}
        onClose={() => setAsking(false)}
      />
    </>
  );
}
