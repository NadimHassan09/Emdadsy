import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { FormEvent, useEffect, useMemo, useState, type ReactElement, type ReactNode } from 'react';

import { Button as DsButton, Modal } from '@ds';
import { Alert, Button, Field, IconButton, Icon, StatusPill, type IconName } from '@ds5';

import { CompaniesApi } from '../../api/companies';
import { CreateInboundOrderInput, InboundApi, type InboundEditContext, type InboundOrder } from '../../api/inbound';
import type { Product } from '../../api/products';
import { ProductsApi } from '../../api/products';
import { Combobox } from '../Combobox';
import { ReceivingDockPicker } from '../locations/ReceivingDockPicker';
import { StorageLocationPicker } from '../locations/StorageLocationPicker';
import { TextField } from '../TextField';
import { useToast } from '../ToastProvider';
import { QK } from '../../constants/query-keys';
import { useDefaultWarehouseId } from '../../hooks/useDefaultWarehouse';
import type { InboundExecutionPlan, OrderExecutionMode } from '../../lib/execution-plan';
import { inboundAdminPlanReadinessIssues } from '../../lib/execution-plan';
import { isYmdOnOrAfterLocalToday, localCalendarDateYmd } from '../../lib/order-planning-dates';
import { tr } from '../../lib/ui-text';
import { changeOf, lineChanges, sameJson } from '../../lib/warehouse-order-edit';
import { EditSaveAlert } from '../oms/EditSaveAlert';

const NOTES_MAX = 500;

type PutawayRow = { key: string; locationId: string; qty: string };
type DraftLine = {
  key: string;
  productId: string;
  expectedQuantity: string;
  putaway: PutawayRow[];
};

function tLabel(label: string, ar: boolean): string {
  if (!ar) return label;
  const map: Record<string, string> = {
    'Inbound orders': 'طلبات الوارد',
    'Save plan': 'حفظ الخطة',
    Cancel: 'إلغاء',
    'General information': 'معلومات عامة',
    Client: 'العميل',
    'Expected arrival': 'تاريخ الوصول المتوقع',
    Notes: 'ملاحظات',
    'Add any notes about this inbound order…': 'أضف أي ملاحظات عن طلب الوارد…',
    Products: 'المنتجات',
    '+ Add line': '+ إضافة بند',
    Product: 'المنتج',
    Quantity: 'الكمية',
    'Enter Qty': 'أدخل الكمية',
    'Select a product first': 'اختر منتجاً أولاً',
    'Search and select a product...': 'ابحث واختر منتجاً...',
    'Current quantity:': 'الكمية الحالية:',
    'Total items:': 'إجمالي القطع:',
    'Receiving dock': 'رصيف الاستلام',
    Warehouse: 'المستودع',
    'This is where the shipment will arrive. All items will be received at this dock first.':
      'هنا ستصل الشحنة. ستُستلم جميع الأصناف في هذا الرصيف أولاً.',
    'Putaway plan (where to store items)': 'خطة التخزين (أين تُخزَّن الأصناف)',
    'Distribute quantities across one or more storage locations. Total allocated quantity must equal the expected quantity for each product.':
      'وزّع الكميات على موقع تخزين واحد أو أكثر. يجب أن يساوي المجموع الكمية المتوقعة لكل منتج.',
    'Storage location': 'موقع التخزين',
    'Allocate qty': 'كمية التخصيص',
    Allocated: 'مخصص',
    'Add location': 'إضافة موقع',
    'Execution mode': 'وضع التنفيذ',
    Recommended: 'موصى به',
    'Execute by Admin': 'تنفيذ بواسطة المسؤول',
    'Who performs physical work after you Confirm. Same planning screen either way.':
      'من ينفّذ العمل الفعلي بعد التأكيد. شاشة التخطيط واحدة في الحالتين.',
    'I will do the warehouse work myself, then Approve and complete each stage.':
      'سأتولى عمل المستودع بنفسي، ثم أوافق وأكمل كل مرحلة.',
    'You will receive printable instructions': 'ستحصل على تعليمات قابلة للطباعة',
    'Saving the plan only configures the workflow — stages are completed on the order page.':
      'حفظ الخطة يضبط سير العمل فقط — إكمال المراحل يتم من صفحة الطلب.',
    'Execute by Workers': 'تنفيذ بواسطة العمال',
    'Release to workers after the plan is ready. Workers execute Tasks.':
      'أطلِق للعمل بعد جاهزية الخطة. ينفّذ العمال المهام.',
    'Workers will see tasks in their accounts': 'سيرى العمال المهام في حساباتهم',
    'You can monitor progress from the order page.': 'يمكنك متابعة التقدم من صفحة الطلب.',
    'Next steps': 'الخطوات التالية',
    'Click Save plan to create a draft. Print and Approve (or Release) from the order page.':
      'اضغط حفظ الخطة لإنشاء مسودة. اطبع ووافق (أو أطلِق) من صفحة الطلب.',
    'Pick product…': 'اختر منتجاً…',
    Remove: 'إزالة',
    'All products are already on this order.': 'كل المنتجات مضافة مسبقاً إلى هذا الطلب.',
    'Each product can only appear once on the order.': 'لا يمكن تكرار نفس المنتج أكثر من مرة في الطلب.',
    'Add products above to plan putaway.': 'أضف منتجات أعلاه لتخطيط التخزين.',
    Status: 'الحالة',
    'Expected qty': 'الكمية المتوقعة',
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

function formatOnHand(p: Product): string {
  const n = Number(p.totalOnHand ?? 0);
  return Number.isFinite(n) ? n.toLocaleString(undefined, { maximumFractionDigits: 4 }) : '0';
}

function AllocationBadge({
  allocated,
  expected,
  complete,
  label,
}: {
  allocated: number;
  expected: number;
  complete: boolean;
  label: string;
}) {
  return (
    <StatusPill tone={complete ? 'success' : 'warning'}>
      <span className="ed-num">
        {allocated.toLocaleString(undefined, { maximumFractionDigits: 4 })}
        {' / '}
        {expected.toLocaleString(undefined, { maximumFractionDigits: 4 })} {label}
      </span>
    </StatusPill>
  );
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

export interface InboundFormEdit {
  order: InboundOrder;
  context: InboundEditContext;
  onReload: () => void;
}

/** The values the window opens with: the received quantity once the order was received. */
function valuesOf(o: InboundOrder) {
  const plan = o.executionPlan;
  return {
    companyId: o.companyId,
    arrival: o.expectedArrivalDate.slice(0, 10),
    notes: o.notes ?? '',
    mode: (o.executionMode === 'workers' ? 'workers' : 'admin') as OrderExecutionMode,
    warehouseId: plan?.warehouseId ?? '',
    dock: plan?.receivingDockId ?? '',
    lines: o.lines.map((l, i): DraftLine => {
      const qty = String(Number(Number(l.receivedQuantity) > 0 ? l.receivedQuantity : l.expectedQuantity));
      const pl = plan?.lines.find((x) => x.orderLineId === l.id) ?? plan?.lines.find((x) => x.productId === l.productId);
      return {
        key: l.id,
        productId: l.productId,
        expectedQuantity: qty,
        putaway: pl?.putaway?.length
          ? pl.putaway.map((p, j) => ({ key: `${i}-${j}`, locationId: p.locationId, qty: String(p.qty) }))
          : [{ key: `${i}-0`, locationId: '', qty }],
      };
    }),
  };
}

/** The part of the plan people choose here, without rows that have no bin yet. */
const planKey = (v: { mode: string; warehouseId: string; dock: string; lines: DraftLine[] }) => ({
  mode: v.mode,
  warehouseId: v.warehouseId,
  dock: v.dock,
  putaway: v.lines.flatMap((l) => l.putaway.filter((r) => r.locationId).map((r) => [l.productId, r.locationId, Number(r.qty)])),
});

/**
 * The inbound order form. The creation page shows it as a page; with `edit` it is the edit window
 * (D-151): the same fields in any order status, client locked, one alert before saving.
 */
export function InboundOrderForm({
  edit,
  onClose,
  onSaved,
}: {
  edit?: InboundFormEdit;
  onClose: () => void;
  onSaved: (order: InboundOrder) => void;
}): ReactElement {
  const before = useMemo(() => (edit ? valuesOf(edit.order) : null), [edit]);
  const isEdit = !!edit;
  const showPlan = !edit || edit.context.planEditable;
  const showPutaway = !edit || edit.context.putawayEditable;
  const toast = useToast();
  const qc = useQueryClient();
  const isArabic =
    typeof window !== 'undefined' &&
    (window.localStorage.getItem('wms-ui-language') === 'AR' || document.documentElement.dir === 'rtl');
  const t = (label: string) => tLabel(label, isArabic);

  const { warehouseId, warehouses } = useDefaultWarehouseId();
  const [selectedWarehouseId, setSelectedWarehouseId] = useState(before?.warehouseId ?? '');
  const effectiveWarehouseId =
    (selectedWarehouseId && warehouses.some((w) => w.id === selectedWarehouseId)
      ? selectedWarehouseId
      : warehouseId) || '';

  const [companyId, setCompanyId] = useState(before?.companyId ?? '');
  const [arrival, setArrival] = useState(() => before?.arrival ?? localCalendarDateYmd());
  const [notes, setNotes] = useState(before?.notes ?? '');
  const [mode, setMode] = useState<OrderExecutionMode>(before?.mode ?? 'admin');
  const [receivingDockId, setReceivingDockId] = useState(before?.dock ?? '');
  const [lines, setLines] = useState<DraftLine[]>(
    before?.lines ?? [
      { key: '1', productId: '', expectedQuantity: '', putaway: [{ key: '1a', locationId: '', qty: '' }] },
    ],
  );
  const [error, setError] = useState<string | null>(null);
  const [stale, setStale] = useState(false);
  const [asking, setAsking] = useState(false);
  // The message sits at the top of a long form, so bring it into view.
  useEffect(() => {
    if (error) document.getElementById('order-edit-error')?.scrollIntoView?.({ block: 'center' });
  }, [error]);

  useEffect(() => {
    setSelectedWarehouseId((cur) =>
      cur && warehouses.some((w) => w.id === cur) ? cur : warehouseId,
    );
  }, [warehouseId, warehouses]);

  const companies = useQuery({ queryKey: QK.companies, queryFn: () => CompaniesApi.list() });
  const products = useQuery({
    queryKey: [...QK.products, companyId],
    queryFn: () => ProductsApi.list({ companyId, limit: 200 }),
    enabled: !!companyId,
    staleTime: 5 * 60_000,
  });

  useEffect(() => {
    // Pre-select only when there is exactly one client — never fall back to a
    // configured default or the first row (that caused Acme resets on mobile).
    if (!companyId && companies.data?.length === 1) {
      setCompanyId(companies.data[0].id);
    }
  }, [companyId, companies.data]);

  const productById = useMemo(() => {
    const m = new Map<string, Product>();
    for (const p of products.data?.items ?? []) m.set(p.id, p);
    return m;
  }, [products.data]);
  /** "SKU — name", also for a product of the order that is inactive or past the first page. */
  const productName = (id: string): string => {
    const p = productById.get(id) ?? edit?.order.lines.find((l) => l.productId === id)?.product;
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

  const totalItems = useMemo(
    () =>
      lines.reduce((sum, l) => {
        const n = Number(l.expectedQuantity);
        return sum + (Number.isFinite(n) && n > 0 ? n : 0);
      }, 0),
    [lines],
  );

  const addLine = () => {
    if (!canAddLine) {
      toast.error(t('All products are already on this order.'));
      return;
    }
    setLines((prev) => [
      ...prev,
      {
        key: `n-${Date.now()}`,
        productId: '',
        expectedQuantity: '',
        putaway: [{ key: `p-${Date.now()}`, locationId: '', qty: '' }],
      },
    ]);
  };

  const validLines = lines.filter((l) => l.productId && Number(l.expectedQuantity) > 0);
  const planNow = { mode, warehouseId: effectiveWarehouseId, dock: receivingDockId.trim(), lines: validLines };

  function checkedPlan(): InboundExecutionPlan {
    const plan: InboundExecutionPlan = {
      warehouseId: effectiveWarehouseId,
      receivingDockId: receivingDockId.trim(),
      lines: validLines.map((l) => ({
        productId: l.productId,
        expectedQty: Number(l.expectedQuantity),
        putaway: l.putaway.map((r) => ({ locationId: r.locationId.trim(), qty: Number(r.qty) })),
      })),
      planUpdatedAt: new Date().toISOString(),
    };
    const issues = inboundAdminPlanReadinessIssues(
      plan,
      validLines.map((l) => ({ productId: l.productId, expectedQuantity: l.expectedQuantity })),
    );
    if (issues.length) throw new Error(issues[0]!);
    return plan;
  }

  function checkLines(): void {
    if (validLines.length === 0) throw new Error(tr('Add at least one product line.', 'أضف بند منتج واحدًا على الأقل.'));
    const ids = validLines.map((l) => l.productId);
    if (new Set(ids).size !== ids.length) throw new Error(t('Each product can only appear once on the order.'));
  }

  // ---- edit window: only what changed is sent, and the same changes are listed in the alert
  const productLinesNow = validLines.map((l) => ({ productId: l.productId, quantity: Number(l.expectedQuantity) }));
  const productLinesBefore = (before?.lines ?? []).map((l) => ({ productId: l.productId, quantity: Number(l.expectedQuantity) }));
  const planChanged =
    !!before &&
    showPutaway &&
    !sameJson(planKey(planNow), planKey({ ...before, warehouseId: before.warehouseId || effectiveWarehouseId }));
  const linesChanged = !!before && lineChanges(productLinesBefore, productLinesNow, productName).length > 0;
  const changes = before
    ? [
        ...changeOf(tr('Expected arrival', 'الوصول المتوقع'), before.arrival, arrival),
        ...changeOf(tr('Notes', 'ملاحظات'), before.notes, notes),
        ...lineChanges(productLinesBefore, productLinesNow, productName),
        ...(planChanged ? changeOf(tr('Warehouse plan', 'خطة المستودع'), tr('current plan', 'الخطة الحالية'), tr('new plan', 'خطة جديدة')) : []),
      ]
    : [];
  // A quantity change needs a matching putaway split, if the plan already has bins.
  const sendPlan =
    mode === 'admin' && showPutaway && (planChanged || (linesChanged && planKey(planNow).putaway.length > 0));
  function editInput() {
    return {
      ...(arrival !== before!.arrival ? { expectedArrivalDate: arrival } : {}),
      ...(notes.trim() !== before!.notes.trim() ? { notes: notes.trim() } : {}),
      ...(linesChanged ? { lines: productLinesNow } : {}),
      ...(showPlan && mode !== before!.mode ? { executionMode: mode } : {}),
      ...(sendPlan ? { executionPlan: checkedPlan() } : {}),
    };
  }
  const editMut = useMutation({
    mutationFn: (note: string) =>
      InboundApi.edit(edit!.order.id, {
        ...editInput(),
        editVersion: edit!.context.editVersion,
        ...(note ? { editNote: note } : {}),
      }),
    onSuccess: (order) => {
      setAsking(false);
      toast.success(tr('Order updated.', 'تم تحديث الطلب.'));
      void qc.invalidateQueries({ queryKey: QK.inboundOrders });
      void qc.invalidateQueries({ queryKey: ['availability'] });
      onSaved(order);
    },
    onError: (e: Error) => {
      setAsking(false);
      setStale(/Someone else edited this order/i.test(e.message));
      setError(e.message);
    },
  });

  const createMut = useMutation({
    mutationFn: async () => {
      if (!isYmdOnOrAfterLocalToday(arrival)) {
        throw new Error('Expected arrival date cannot be before today.');
      }
      checkLines();
      const payload: CreateInboundOrderInput = {
        companyId,
        expectedArrivalDate: arrival,
        notes: notes.trim() || undefined,
        executionMode: mode,
        executionPlan: mode === 'admin' ? checkedPlan() : undefined,
        lines: validLines.map((l) => ({ productId: l.productId, expectedQuantity: Number(l.expectedQuantity) })),
      };
      return InboundApi.create(payload);
    },
    onSuccess: (order) => {
      toast.success(tr('Plan saved.', 'تم حفظ الخطة.'));
      void qc.invalidateQueries({ queryKey: QK.inboundOrders });
      onSaved(order);
    },
    onError: (err: Error) => toast.error(err.message),
  });

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (!before) {
      createMut.mutate();
      return;
    }
    setStale(false);
    try {
      if (arrival !== before.arrival && !isYmdOnOrAfterLocalToday(arrival)) {
        throw new Error(tr('Expected arrival date cannot be before today.', 'لا يمكن أن يكون تاريخ الوصول قبل اليوم.'));
      }
      checkLines();
      if (changes.length === 0) throw new Error(tr('Nothing was changed.', 'لم يتغير شيء.'));
      editInput();
      setError(null);
      setAsking(true);
    } catch (err) {
      setError((err as Error).message);
    }
  }

  const productLines = lines.filter((l) => l.productId);
  const loading = createMut.isPending || editMut.isPending;

  const form = (
      <form id="inbound-plan-form" onSubmit={onSubmit} noValidate={isEdit} className="ed-stack">
        {showPlan ? (
        <FormCard title={t('Execution mode')}>
          <div className="grid gap-4 md:grid-cols-2">
            <ModeOption
              selected={mode === 'admin'}
              onSelect={() => setMode('admin')}
              icon="user"
              title={t('Execute by Admin')}
              bullets={[
                t('I will do the warehouse work myself, then Approve and complete each stage.'),
                t('You will receive printable instructions'),
                t('Saving the plan only configures the workflow — stages are completed on the order page.'),
              ]}
            />
            <ModeOption
              selected={mode === 'workers'}
              onSelect={() => setMode('workers')}
              icon="users"
              title={t('Execute by Workers')}
              bullets={[
                t('Release to workers after the plan is ready. Workers execute Tasks.'),
                t('Workers will see tasks in their accounts'),
                t('You can monitor progress from the order page.'),
              ]}
            />
          </div>
        </FormCard>
        ) : null}

        {/* General information */}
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
              label={t('Expected arrival')}
              type="date"
              required
              min={isEdit ? undefined : localCalendarDateYmd()}
              value={arrival}
              onChange={(e) => setArrival(e.target.value)}
            />
          </div>
          <Field label={t('Notes')} htmlFor="inbound-plan-notes">
            <textarea
              id="inbound-plan-notes"
              className="ed-textarea"
              value={notes}
              onChange={(e) => setNotes(e.target.value.slice(0, NOTES_MAX))}
              rows={4}
              maxLength={NOTES_MAX}
              placeholder={t('Add any notes about this inbound order…')}
            />
            <span className="ed-help ed-num text-end">
              {notes.length} / {NOTES_MAX}
            </span>
          </Field>
        </FormCard>

        {/* Products */}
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
                            l.key !== line.key
                              ? l
                              : {
                                  ...l,
                                  productId: id,
                                  putaway:
                                    l.putaway.length === 1
                                      ? [{ ...l.putaway[0]!, qty: l.expectedQuantity }]
                                      : l.putaway,
                                },
                          ),
                        )
                      }
                      options={optionsForLine(line.key)}
                      placeholder={t('Search and select a product...')}
                      disabled={!companyId}
                      clearable={false}
                      dropdownInFlow
                      emptyMessage={t('All products are already on this order.')}
                    />
                    {p ? (
                      <p className="mt-1.5 text-[11px] text-text-muted">
                        {t('Current quantity:')}{' '}
                        <span className="font-mono font-semibold text-text-strong">
                          {formatOnHand(p)}
                        </span>{' '}
                        <span className="uppercase text-text-body">{p.uom}</span>
                      </p>
                    ) : null}
                  </div>
                  <TextField
                    type="number"
                    min={0}
                    step="1"
                    aria-label={t('Quantity')}
                    value={line.expectedQuantity}
                    onChange={(e) => {
                      const qty = e.target.value;
                      setLines((prev) =>
                        prev.map((l) =>
                          l.key !== line.key
                            ? l
                            : {
                                ...l,
                                expectedQuantity: qty,
                                putaway:
                                  l.putaway.length === 1
                                    ? [{ ...l.putaway[0]!, qty }]
                                    : l.putaway,
                              },
                        ),
                      );
                    }}
                    disabled={!line.productId}
                    placeholder={line.productId ? t('Enter Qty') : t('Select a product first')}
                  />
                  <IconButton
                    icon="trash"
                    outline
                    label={t('Remove')}
                    disabled={lines.length <= 1}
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
                disabled={!canAddLine}
                title={
                  !canAddLine && activeProducts.length > 0
                    ? t('All products are already on this order.')
                    : t('+ Add line')
                }
                onClick={addLine}
              />
            </div>

            <p className="ed-summary-line">
              {t('Total items:')}{' '}
              <span className="ed-strong ed-num">
                {totalItems.toLocaleString(undefined, { maximumFractionDigits: 4 })}
              </span>
            </p>
          </div>
        </FormCard>

        {mode === 'admin' && showPutaway ? (
          <>
            {showPlan ? (
            <FormCard title={t('Receiving dock')}>
              {warehouses.length > 1 ? (
                <Combobox
                  label={t('Warehouse')}
                  required
                  value={selectedWarehouseId || warehouseId}
                  onChange={setSelectedWarehouseId}
                  options={warehouses
                    .filter((w) => w.status === 'active')
                    .map((w) => ({ value: w.id, label: `${w.name} (${w.code})` }))}
                  clearable={false}
                  dropdownInFlow
                />
              ) : null}
              {effectiveWarehouseId ? (
                <ReceivingDockPicker
                  warehouseId={effectiveWarehouseId}
                  value={receivingDockId}
                  onChange={setReceivingDockId}
                  label={t('Receiving dock')}
                  dropdownInFlow
                />
              ) : (
                <Alert tone="warning" title="Set a default warehouse first." />
              )}
              <p className="text-sm text-text-muted">
                {t(
                  'This is where the shipment will arrive. All items will be received at this dock first.',
                )}
              </p>
            </FormCard>
            ) : null}

            <FormCard title={t('Putaway plan (where to store items)')}>
              <p className="text-sm text-text-muted">
                {t(
                  'Distribute quantities across one or more storage locations. Total allocated quantity must equal the expected quantity for each product.',
                )}
              </p>

              {productLines.length === 0 ? (
                <p className="text-sm text-text-muted">{t('Add products above to plan putaway.')}</p>
              ) : (
                <div className="space-y-6">
                  {productLines.map((line) => {
                    const p = productById.get(line.productId);
                    const expected = Number(line.expectedQuantity) || 0;
                    const allocated = line.putaway.reduce((a, r) => {
                      if (!r.locationId.trim()) return a;
                      return a + (Number(r.qty) || 0);
                    }, 0);
                    const complete = expected > 0 && Math.abs(allocated - expected) < 1e-6;

                    return (
                      <div key={line.key} className="space-y-3 border-b border-border-subtle pb-6 last:border-b-0 last:pb-0">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="min-w-0">
                            <div className="font-semibold text-text-strong">
                              {productName(line.productId)}
                            </div>
                            <div className="mt-0.5 text-xs text-text-muted">
                              {t('Expected qty')}:{' '}
                              <span className="font-mono font-semibold text-text-strong">
                                {line.expectedQuantity || '—'}
                              </span>
                              {p?.uom ? (
                                <span className="ms-1 uppercase text-text-body">{p.uom}</span>
                              ) : null}
                            </div>
                          </div>
                          <AllocationBadge
                            allocated={allocated}
                            expected={expected}
                            complete={complete}
                            label={t('Allocated')}
                          />
                        </div>

                        <div className="space-y-2.5">
                          {line.putaway.map((row) => (
                            <div
                              key={row.key}
                              className="ed-line-row"
                            >
                              {effectiveWarehouseId ? (
                                <StorageLocationPicker
                                  warehouseId={effectiveWarehouseId}
                                  value={row.locationId}
                                  onChange={(id) =>
                                    setLines((prev) =>
                                      prev.map((l) =>
                                        l.key !== line.key
                                          ? l
                                          : {
                                              ...l,
                                              putaway: l.putaway.map((r) =>
                                                r.key === row.key ? { ...r, locationId: id } : r,
                                              ),
                                            },
                                      ),
                                    )
                                  }
                                  label=""
                                  hint=""
                                  placeholder={t('Storage location')}
                                  dropdownInFlow
                                />
                              ) : (
                                <div />
                              )}
                              <TextField
                                type="number"
                                min={0}
                                step="0.0001"
                                aria-label={t('Allocate qty')}
                                value={row.qty}
                                onChange={(e) =>
                                  setLines((prev) =>
                                    prev.map((l) =>
                                      l.key !== line.key
                                        ? l
                                        : {
                                            ...l,
                                            putaway: l.putaway.map((r) =>
                                              r.key === row.key
                                                ? { ...r, qty: e.target.value }
                                                : r,
                                            ),
                                          },
                                    ),
                                  )
                                }
                                placeholder={t('Enter Qty')}
                              />
                              <IconButton
                                icon="trash"
                                outline
                                disabled={line.putaway.length <= 1}
                                label={t('Remove')}
                                onClick={() =>
                                  setLines((prev) =>
                                    prev.map((l) =>
                                      l.key !== line.key
                                        ? l
                                        : {
                                            ...l,
                                            putaway: l.putaway.filter((r) => r.key !== row.key),
                                          },
                                    ),
                                  )
                                }
                              />
                            </div>
                          ))}
                          <div className="ed-line-row">
                            <div className="hidden sm:block" aria-hidden />
                            <div className="hidden sm:block" aria-hidden />
                            <IconButton
                              icon="plus"
                              outline
                              label={t('Add location')}
                              title={t('Add location')}
                              onClick={() =>
                                setLines((prev) =>
                                  prev.map((l) =>
                                    l.key !== line.key
                                      ? l
                                      : {
                                          ...l,
                                          putaway: [
                                            ...l.putaway,
                                            { key: `${Date.now()}`, locationId: '', qty: '' },
                                          ],
                                        },
                                  ),
                                )
                              }
                            />
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </FormCard>
          </>
        ) : null}

        {isEdit ? null : (
          <>
            <p className="text-sm text-text-muted">
              <span className="font-semibold text-text-strong">{t('Next steps')}: </span>
              {t(
                'Click Save plan to create a draft. Print and Approve (or Release) from the order page.',
              )}
            </p>

            <div className="ed-formbar">
              <Button disabled={loading} onClick={onClose}>
                {t('Cancel')}
              </Button>
              <Button type="submit" variant="primary" icon="check" disabled={loading} aria-busy={loading}>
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
            <DsButton type="submit" form="inbound-plan-form" loading={loading} data-testid="order-edit-save">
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
        carrier={null}
        saving={loading}
        onConfirm={(note) => editMut.mutate(note)}
        onClose={() => setAsking(false)}
      />
    </>
  );
}
