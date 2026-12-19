import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { FormEvent, useEffect, useMemo, useState, type ReactElement, type ReactNode } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';

import { Alert, Button, Field, IconButton, Icon, Page, PageHead, StatusPill, type IconName } from '@ds5';

import { CompaniesApi } from '../../api/companies';
import { CreateInboundOrderInput, InboundApi } from '../../api/inbound';
import type { Product } from '../../api/products';
import { ProductsApi } from '../../api/products';
import { Combobox } from '../../components/Combobox';
import { ReceivingDockPicker } from '../../components/locations/ReceivingDockPicker';
import { StorageLocationPicker } from '../../components/locations/StorageLocationPicker';
import { TextField } from '../../components/TextField';
import { useToast } from '../../components/ToastProvider';
import { QK } from '../../constants/query-keys';
import { useDefaultWarehouseId } from '../../hooks/useDefaultWarehouse';
import type { InboundExecutionPlan, OrderExecutionMode } from '../../lib/execution-plan';
import { inboundAdminPlanReadinessIssues } from '../../lib/execution-plan';
import { inboundLinesEditable, inboundPlanUpdateBody } from '../../lib/inbound-plan-edit';
import { isYmdOnOrAfterLocalToday, localCalendarDateYmd } from '../../lib/order-planning-dates';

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
    'New inbound order': 'طلب وارد جديد',
    'Edit inbound plan': 'تعديل خطة الوارد',
    'Plan everything before execution.': 'خطّط كل شيء قبل التنفيذ.',
    'Create a warehouse receipt request': 'إنشاء طلب إيصال وارد للمستودع',
    'Back to inbound orders': 'العودة إلى طلبات الوارد',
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
    'Plan updated.': 'تم تحديث الخطة.',
    'Plan saved.': 'تم حفظ الخطة.',
    'Products and quantities can only change before the order is approved.':
      'لا يمكن تغيير المنتجات والكميات إلا قبل الموافقة على الطلب.',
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

export function InboundCreatePage() {
  const { id: editId } = useParams<{ id?: string }>();
  const isEdit = !!editId && editId !== 'new';
  const navigate = useNavigate();
  const toast = useToast();
  const qc = useQueryClient();
  const isArabic =
    typeof window !== 'undefined' &&
    (window.localStorage.getItem('wms-ui-language') === 'AR' || document.documentElement.dir === 'rtl');
  const t = (label: string) => tLabel(label, isArabic);

  const { warehouseId, warehouses } = useDefaultWarehouseId();
  const [selectedWarehouseId, setSelectedWarehouseId] = useState('');
  const effectiveWarehouseId =
    (selectedWarehouseId && warehouses.some((w) => w.id === selectedWarehouseId)
      ? selectedWarehouseId
      : warehouseId) || '';

  const [companyId, setCompanyId] = useState('');
  const [arrival, setArrival] = useState(() => localCalendarDateYmd());
  const [notes, setNotes] = useState('');
  const [mode, setMode] = useState<OrderExecutionMode>('admin');
  const [receivingDockId, setReceivingDockId] = useState('');
  const [lines, setLines] = useState<DraftLine[]>([
    { key: '1', productId: '', expectedQuantity: '', putaway: [{ key: '1a', locationId: '', qty: '' }] },
  ]);

  const existing = useQuery({
    queryKey: [...QK.inboundOrders, editId],
    queryFn: () => InboundApi.get(editId!),
    enabled: isEdit,
  });
  // P-008: after approval the products and quantities are locked (the receiving task uses them).
  const linesLocked = isEdit && !!existing.data && !inboundLinesEditable(existing.data.status);

  useEffect(() => {
    if (!existing.data) return;
    const o = existing.data;
    setCompanyId(o.companyId);
    setArrival(o.expectedArrivalDate.slice(0, 10));
    setNotes(o.notes ?? '');
    setMode(o.executionMode === 'workers' ? 'workers' : 'admin');
    const plan = o.executionPlan;
    if (plan?.warehouseId) setSelectedWarehouseId(plan.warehouseId);
    if (plan?.receivingDockId) setReceivingDockId(plan.receivingDockId);
    setLines(
      o.lines.map((l, i) => {
        const pl =
          plan?.lines.find((x) => x.orderLineId === l.id) ??
          plan?.lines.find((x) => x.productId === l.productId);
        const putaway =
          pl?.putaway?.length
            ? pl.putaway.map((p, j) => ({
                key: `${i}-${j}`,
                locationId: p.locationId,
                qty: String(p.qty),
              }))
            : [{ key: `${i}-0`, locationId: '', qty: String(l.expectedQuantity) }];
        return {
          key: l.id,
          productId: l.productId,
          expectedQuantity: String(l.expectedQuantity),
          putaway,
        };
      }),
    );
  }, [existing.data]);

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
    return activeProducts
      .filter((p) => p.id === current || !usedProductIds.has(p.id))
      .map((p) => ({ value: p.id, label: `${p.sku} — ${p.name}` }));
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

  const saveMut = useMutation({
    mutationFn: async () => {
      if (!isYmdOnOrAfterLocalToday(arrival)) {
        throw new Error('Expected arrival date cannot be before today.');
      }
      const validLines = lines.filter((l) => l.productId && Number(l.expectedQuantity) > 0);
      if (validLines.length === 0) throw new Error('Add at least one product line.');

      const ids = validLines.map((l) => l.productId);
      if (new Set(ids).size !== ids.length) {
        throw new Error(t('Each product can only appear once on the order.'));
      }

      let executionPlan: InboundExecutionPlan | undefined;
      if (mode === 'admin') {
        executionPlan = {
          warehouseId: effectiveWarehouseId,
          receivingDockId: receivingDockId.trim(),
          lines: validLines.map((l) => ({
            productId: l.productId,
            expectedQty: Number(l.expectedQuantity),
            putaway: l.putaway.map((r) => ({
              locationId: r.locationId.trim(),
              qty: Number(r.qty),
            })),
          })),
          planUpdatedAt: new Date().toISOString(),
        };
        const issues = inboundAdminPlanReadinessIssues(
          executionPlan,
          validLines.map((l) => ({
            productId: l.productId,
            expectedQuantity: l.expectedQuantity,
          })),
        );
        if (issues.length) throw new Error(issues[0]!);
      }

      const payload: CreateInboundOrderInput = {
        companyId,
        expectedArrivalDate: arrival,
        notes: notes.trim() || undefined,
        executionMode: mode,
        executionPlan,
        lines: validLines.map((l) => ({
          productId: l.productId,
          expectedQuantity: Number(l.expectedQuantity),
        })),
      };

      if (isEdit) {
        // P-008: the products and quantities are saved with the plan while they can change.
        return InboundApi.updatePlan(
          editId!,
          inboundPlanUpdateBody({
            linesEditable: !linesLocked,
            executionMode: mode,
            executionPlan,
            expectedArrivalDate: arrival,
            notes: notes.trim() || undefined,
            lines: payload.lines.map((l) => ({ productId: l.productId, expectedQuantity: l.expectedQuantity })),
          }),
        );
      }
      return InboundApi.create(payload);
    },
    onSuccess: (order) => {
      toast.success(isEdit ? t('Plan updated.') : t('Plan saved.'));
      qc.invalidateQueries({ queryKey: QK.inboundOrders });
      navigate(`/orders/inbound/${order.id}`);
    },
    onError: (err: Error) => toast.error(err.message),
  });

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    saveMut.mutate();
  }

  if (isEdit && existing.isLoading) {
    return <p className="p-6 text-sm text-text-muted">Loading…</p>;
  }

  const productLines = lines.filter((l) => l.productId);
  const loading = saveMut.isPending;

  return (
    <div className="mx-auto w-full max-w-4xl pb-10">
    <Page>
      <nav aria-label="Breadcrumb">
        <Link to="/orders/inbound" className="ed-back">
          <Icon name="chevron-left" />
          {t('Back to inbound orders')}
        </Link>
      </nav>
      <PageHead
        title={isEdit ? t('Edit inbound plan') : t('New inbound order')}
        subtitle={isEdit ? t('Plan everything before execution.') : t('Create a warehouse receipt request')}
      />

      <form id="inbound-plan-form" onSubmit={onSubmit} className="ed-stack">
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
              min={localCalendarDateYmd()}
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
        <FormCard
          title={t('Products')}
          sub={linesLocked ? t('Products and quantities can only change before the order is approved.') : undefined}
        >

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
                      disabled={!companyId || linesLocked}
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
                    disabled={!line.productId || linesLocked}
                    placeholder={line.productId ? t('Enter Qty') : t('Select a product first')}
                  />
                  <IconButton
                    icon="trash"
                    outline
                    label={t('Remove')}
                    disabled={lines.length <= 1 || linesLocked}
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
                disabled={!canAddLine || linesLocked}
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

        {mode === 'admin' ? (
          <>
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
                              {p ? `${p.sku} — ${p.name}` : '—'}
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

        <p className="text-sm text-text-muted">
          <span className="font-semibold text-text-strong">{t('Next steps')}: </span>
          {t(
            'Click Save plan to create a draft. Print and Approve (or Release) from the order page.',
          )}
        </p>

        <div className="ed-formbar">
          <Button disabled={loading} onClick={() => navigate('/orders/inbound')}>
            {t('Cancel')}
          </Button>
          <Button type="submit" variant="primary" icon="check" disabled={loading} aria-busy={loading}>
            {t('Save plan')}
          </Button>
        </div>
      </form>
    </Page>
    </div>
  );
}
