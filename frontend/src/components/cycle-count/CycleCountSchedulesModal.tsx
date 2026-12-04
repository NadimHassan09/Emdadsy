import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useState } from 'react';

import { CompaniesApi } from '../../api/companies';
import { CycleCountApi } from '../../api/cycle-count';
import { ProductsApi } from '../../api/products';
import { WarehousesApi } from '../../api/warehouses';
import { QK } from '../../constants/query-keys';
import { companyFilterComboboxOptions } from '../../lib/company-filter-options';
import {
  formatAleppoDateTime,
  formatCurrentAleppoTime,
  formatScheduleTime,
  parseScheduleTime,
  validateScheduleForm,
} from '../../lib/m1-04-cycle-count-helpers';
import { Button } from '../Button';
import { Combobox } from '../Combobox';
import { Modal } from '../Modal';
import { TextField } from '../TextField';
import { useToast } from '../ToastProvider';

type Props = {
  open: boolean;
  onClose: () => void;
  defaultWarehouseId: string;
  defaultCompanyId: string;
  isArabic: boolean;
};

const QUICK_INTERVALS = [3, 7, 14, 30, 90];

export function CycleCountSchedulesModal({
  open,
  onClose,
  defaultWarehouseId,
  defaultCompanyId,
  isArabic,
}: Props) {
  const qc = useQueryClient();
  const toast = useToast();
  const t = (en: string, ar: string) => (isArabic ? ar : en);

  const [companyId, setCompanyId] = useState(defaultCompanyId);
  const [warehouseId, setWarehouseId] = useState(defaultWarehouseId);
  const [intervalDays, setIntervalDays] = useState('30');
  const [runTime, setRunTime] = useState('09:00');
  const [enabled, setEnabled] = useState(true);
  const [includeZeroOnHand, setIncludeZeroOnHand] = useState(false);

  const [productId, setProductId] = useState('');
  const [prodIntervalDays, setProdIntervalDays] = useState('3');
  const [prodRunTime, setProdRunTime] = useState('16:00');
  const [prodEnabled, setProdEnabled] = useState(true);
  const [aleppoNow, setAleppoNow] = useState(() => formatCurrentAleppoTime());

  useEffect(() => {
    if (!open) return;
    setAleppoNow(formatCurrentAleppoTime());
    const id = window.setInterval(() => setAleppoNow(formatCurrentAleppoTime()), 1000);
    return () => window.clearInterval(id);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    setCompanyId(defaultCompanyId);
    setWarehouseId(defaultWarehouseId);
  }, [open, defaultCompanyId, defaultWarehouseId]);

  const companies = useQuery({
    queryKey: QK.companies,
    queryFn: () => CompaniesApi.list(),
    staleTime: 10 * 60_000,
    enabled: open,
  });

  const warehouses = useQuery({
    queryKey: QK.warehouses,
    queryFn: () => WarehousesApi.list(),
    staleTime: 10 * 60_000,
    enabled: open,
  });

  const schedules = useQuery({
    queryKey: QK.cycleCount.schedules(companyId || 'all'),
    queryFn: () => CycleCountApi.listSchedules(companyId || undefined),
    enabled: open,
  });

  const productSchedules = useQuery({
    queryKey: QK.cycleCount.productSchedules(companyId || 'all', warehouseId || 'all'),
    queryFn: () =>
      CycleCountApi.listProductSchedules({
        companyId: companyId || undefined,
        warehouseId: warehouseId || undefined,
      }),
    enabled: open,
  });

  const products = useQuery({
    queryKey: [...QK.products, 'cycle-count-sched', companyId],
    queryFn: () => ProductsApi.list({ companyId, limit: 500 }),
    enabled: open && !!companyId,
  });

  useEffect(() => {
    if (!companyId || !warehouseId || !schedules.data) return;
    const match = schedules.data.find(
      (s) => s.companyId === companyId && s.warehouseId === warehouseId,
    );
    if (match) {
      setIntervalDays(String(match.intervalDays));
      setRunTime(formatScheduleTime(match.runHour ?? 9, match.runMinute ?? 0));
      setEnabled(match.enabled);
      setIncludeZeroOnHand(match.includeZeroOnHand);
    } else {
      setIntervalDays('30');
      setRunTime('09:00');
      setEnabled(true);
      setIncludeZeroOnHand(false);
    }
  }, [companyId, warehouseId, schedules.data]);

  const saveWarehouseSched = useMutation({
    mutationFn: CycleCountApi.upsertSchedule,
    onSuccess: () => {
      toast.success(t('Warehouse schedule saved.', 'تم حفظ جدول المستودع.'));
      qc.invalidateQueries({ queryKey: QK.cycleCount.all });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const saveProductSched = useMutation({
    mutationFn: CycleCountApi.upsertProductSchedule,
    onSuccess: () => {
      toast.success(t('Product schedule saved.', 'تم حفظ جدول المنتج.'));
      setProductId('');
      qc.invalidateQueries({ queryKey: QK.cycleCount.all });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const deleteProductSched = useMutation({
    mutationFn: CycleCountApi.deleteProductSchedule,
    onSuccess: () => {
      toast.success(t('Product schedule removed.', 'تم حذف جدول المنتج.'));
      qc.invalidateQueries({ queryKey: QK.cycleCount.all });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const clientOptions = useMemo(
    () => companyFilterComboboxOptions(companies.data, t('Select client', 'اختر العميل')),
    [companies.data, isArabic],
  );

  const warehouseOptions = useMemo(
    () => [
      { value: '', label: t('Select warehouse', 'اختر المستودع') },
      ...(warehouses.data ?? [])
        .filter((w) => w.status === 'active')
        .map((w) => ({ value: w.id, label: `${w.code} — ${w.name}` })),
    ],
    [warehouses.data, isArabic],
  );

  const productOptions = useMemo(
    () => [
      { value: '', label: t('Select product…', 'اختر المنتج…') },
      ...(products.data?.items ?? []).map((p) => ({
        value: p.id,
        label: `${p.sku} · ${p.name}`,
      })),
    ],
    [products.data, isArabic],
  );

  const showValidationError = (err: ReturnType<typeof validateScheduleForm>) => {
    if (err === 'missing_company') toast.error(t('Please select a client.', 'يرجى اختيار العميل.'));
    else if (err === 'missing_warehouse')
      toast.error(t('Please select a warehouse.', 'يرجى اختيار المستودع.'));
    else if (err === 'missing_product')
      toast.error(t('Please select a product.', 'يرجى اختيار المنتج.'));
    else if (err === 'invalid_interval')
      toast.error(t('Interval must be between 1 and 365 days.', 'الفترة يجب أن تكون بين 1 و 365 يوماً.'));
    else if (err === 'invalid_time')
      toast.error(t('Enter a valid time (HH:MM).', 'أدخل وقتاً صحيحاً (HH:MM).'));
  };

  const handleSaveWarehouse = () => {
    const days = Number(intervalDays);
    const err = validateScheduleForm({ companyId, warehouseId, intervalDays: days, time: runTime });
    if (err) {
      showValidationError(err);
      return;
    }
    const parsed = parseScheduleTime(runTime)!;
    saveWarehouseSched.mutate({
      companyId,
      warehouseId,
      intervalDays: days,
      runHour: parsed.runHour,
      runMinute: parsed.runMinute,
      enabled,
      includeZeroOnHand,
    });
  };

  const handleSaveProduct = () => {
    const days = Number(prodIntervalDays);
    const err = validateScheduleForm({
      companyId,
      warehouseId,
      productId,
      requireProduct: true,
      intervalDays: days,
      time: prodRunTime,
    });
    if (err) {
      showValidationError(err);
      return;
    }
    const parsed = parseScheduleTime(prodRunTime)!;
    saveProductSched.mutate({
      companyId,
      warehouseId,
      productId,
      intervalDays: days,
      runHour: parsed.runHour,
      runMinute: parsed.runMinute,
      enabled: prodEnabled,
    });
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={t('Cycle count schedules', 'جداول الجرد الدوري')}
      widthClass="max-w-3xl"
      footer={
        <div className="flex justify-end">
          <Button variant="ghost" onClick={onClose}>
            {t('Close', 'إغلاق')}
          </Button>
        </div>
      }
    >
      <div className="space-y-6 p-4">
        <div className="space-y-2 rounded-md border border-brand-200 bg-brand-50 px-3 py-2 text-xs text-text-strong dark:border-brand-800 dark:bg-brand-950/40">
          <p>
            {t(
              'Automatic default: every stocked client & warehouse without a custom schedule is counted every 30 days at 09:00 (Aleppo time, UTC+3), and warehouse staff are notified automatically when a count becomes due.',
              'الجدول الافتراضي التلقائي: كل عميل ومستودع لديه مخزون بدون جدول مخصص يُجرد كل 30 يوماً الساعة 09:00 (توقيت حلب، UTC+3)، ويُرسل إشعار تلقائي لفريق المستودع عند استحقاق الجرد.',
            )}
          </p>
          <p className="font-mono text-[11px] text-brand-700 dark:text-brand-300">
            {t('Current Aleppo time (UTC+3):', 'الوقت الحالي في حلب (UTC+3):')} {aleppoNow}
          </p>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <Combobox
            label={t('Client', 'العميل')}
            value={companyId}
            onChange={(v) => {
              setCompanyId(v);
              setProductId('');
            }}
            options={clientOptions}
          />
          <Combobox
            label={t('Warehouse', 'المستودع')}
            value={warehouseId}
            onChange={setWarehouseId}
            options={warehouseOptions}
          />
        </div>

        <section className="space-y-3 rounded-lg border border-border p-4">
          <h3 className="text-sm font-semibold text-text-strong">
            {t('Warehouse schedule (default for all products of this client)', 'جدول المستودع (الافتراضي لجميع منتجات العميل)')}
          </h3>
          <div className="flex flex-wrap gap-1.5">
            {QUICK_INTERVALS.map((d) => (
              <button
                key={d}
                type="button"
                onClick={() => setIntervalDays(String(d))}
                className={`rounded border px-2.5 py-1 text-xs ${
                  Number(intervalDays) === d
                    ? 'border-brand-600 bg-brand-50 font-semibold text-brand-700'
                    : 'border-border bg-surface-card text-text-body'
                }`}
              >
                {d} {t('days', 'يوم')}
              </button>
            ))}
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <TextField
              label={t('Every N days (1–365)', 'كل عدد أيام (1–365)')}
              type="number"
              min={1}
              max={365}
              value={intervalDays}
              onChange={(e) => setIntervalDays(e.target.value)}
            />
            <TextField
              label={t('Notification time (Aleppo)', 'وقت الإشعار (توقيت حلب)')}
              type="time"
              value={runTime}
              onChange={(e) => setRunTime(e.target.value)}
            />
          </div>
          <div className="flex flex-wrap items-center gap-4 text-xs">
            <label className="inline-flex items-center gap-2">
              <input
                type="checkbox"
                checked={enabled}
                onChange={(e) => setEnabled(e.target.checked)}
              />
              {t('Schedule enabled', 'تفعيل الجدول')}
            </label>
            <label className="inline-flex items-center gap-2">
              <input
                type="checkbox"
                checked={includeZeroOnHand}
                onChange={(e) => setIncludeZeroOnHand(e.target.checked)}
              />
              {t('Include zero-quantity stock rows', 'تضمين الأرصدة الصفرية')}
            </label>
          </div>
          <Button
            variant="primary"
            onClick={handleSaveWarehouse}
            loading={saveWarehouseSched.isPending}
            disabled={saveWarehouseSched.isPending}
          >
            {t('Save warehouse schedule', 'حفظ جدول المستودع')}
          </Button>
        </section>

        <section className="space-y-3 rounded-lg border border-border p-4">
          <h3 className="text-sm font-semibold text-text-strong">
            {t('Per-product schedule override (e.g. Product X every 3 days at 16:00)', 'جدول مخصص لمنتج محدد (مثال: منتج X كل 3 أيام الساعة 16:00)')}
          </h3>
          <div className="grid gap-3 sm:grid-cols-3">
            <Combobox
              label={t('Product', 'المنتج')}
              value={productId}
              onChange={setProductId}
              options={productOptions}
            />
            <TextField
              label={t('Every N days', 'كل عدد أيام')}
              type="number"
              min={1}
              max={365}
              value={prodIntervalDays}
              onChange={(e) => setProdIntervalDays(e.target.value)}
            />
            <TextField
              label={t('Time (Aleppo)', 'الوقت (توقيت حلب)')}
              type="time"
              value={prodRunTime}
              onChange={(e) => setProdRunTime(e.target.value)}
            />
          </div>
          <div className="flex items-center justify-between">
            <label className="inline-flex items-center gap-2 text-xs">
              <input
                type="checkbox"
                checked={prodEnabled}
                onChange={(e) => setProdEnabled(e.target.checked)}
              />
              {t('Enabled', 'مفعل')}
            </label>
            <Button
              variant="secondary"
              onClick={handleSaveProduct}
              loading={saveProductSched.isPending}
              disabled={saveProductSched.isPending}
            >
              {t('Save product schedule', 'حفظ جدول المنتج')}
            </Button>
          </div>

          {(productSchedules.data?.length ?? 0) > 0 ? (
            <div className="divide-y divide-border-subtle rounded border border-border-subtle">
              {productSchedules.data!.map((ps) => (
                <div key={ps.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-xs">
                  <div>
                    <span className="font-mono font-semibold">{ps.product.sku}</span>{' '}
                    <span>{ps.product.name}</span>
                    <span className="text-text-muted">
                      {' '}
                      · {ps.warehouse.code} · {ps.company.name}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-3">
                    <span className="font-mono">
                      {ps.intervalDays}d @ {formatScheduleTime(ps.runHour, ps.runMinute)}{' '}
                      {t('(Aleppo)', '(حلب)')}
                    </span>
                    <span className="font-mono text-[11px] text-text-muted">
                      {t('Next:', 'التالي:')} {formatAleppoDateTime(ps.nextRunAt)}
                    </span>
                    <Button
                      variant="ghost"
                      className="!px-2 !py-0.5 text-xs text-status-error-fg"
                      onClick={() => deleteProductSched.mutate(ps.id)}
                      disabled={deleteProductSched.isPending}
                    >
                      {t('Remove', 'حذف')}
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <p className="text-xs text-text-muted">
              {t('No per-product overrides yet.', 'لا توجد جداول مخصصة لمنتجات بعد.')}
            </p>
          )}
        </section>
      </div>
    </Modal>
  );
}
