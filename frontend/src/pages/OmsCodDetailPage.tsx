import { statusLabel as wmsStatusLabel } from '../../../shared/design-system-next/lib/statusMeta';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type ReactNode, useState } from 'react';
import { Link, useLocation, useParams } from 'react-router-dom';

import { Alert, Card, Skeleton } from '@ds';
import { Icon, Page, PageHead, StatusPill, type Tone } from '@ds5';

import { COD_STATUS_LABELS, type CodRecordStatus } from '../api/oms';
import { CodApi, OmsApi } from '../api/oms';
import { Button } from '../components/Button';
import { Column, DataTable } from '../components/DataTable';
import { CodAmountModal } from '../components/oms/CodAmountEditor';
import { useToast } from '../components/ToastProvider';
import { useAuth } from '../auth/AuthContext';
import {
  availableConfirmationText,
  COD_ZERO_ROLES,
  hasFinanceLevel,
  isStaffCodStatus,
  needsAvailableConfirmation,
} from '../lib/finance-access';
import { QK } from '../constants/query-keys';
import { tr, isArabicUi } from '../lib/ui-text';
import { codEditLinesFromOrder } from '../lib/cod-amount-edit';
import { moneyText } from '../../../shared/lib/money-text';
import { currencyMark, formCurrency } from '../../../shared/lib/order-form-currency';

const canEditCodRole = (role: string | undefined | null) => !!role && COD_ZERO_ROLES.includes(role);

const COD_RECORD_STATUS_OPTIONS: { value: CodRecordStatus; label: string }[] = [
  { value: 'pending', get label() {
    return tr('Pending', 'قيد الانتظار');
  } },
  { value: 'available', get label() {
    return tr('Available', 'متاح');
  } },
];

/** FIN-0043: tones for every status (Paid out / Returned are shown, never offered). */
const COD_STATUS_TONE: Record<CodRecordStatus, Tone> = {
  pending: 'warning',
  available: 'info',
  paid_out: 'success',
  returned: 'danger',
  invalidated: 'neutral',
  settled: 'teal',
};

function Field({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div>
      <div className="text-xs font-medium text-text-muted">{label}</div>
      <div className="mt-0.5 text-sm text-text-strong">{value}</div>
    </div>
  );
}

const fmtMoney = (value: string | null | undefined, currency?: string | null) => moneyText(value, currency, isArabicUi() ? 'ar' : 'en');

function fmtDate(value: string | null | undefined): string {
  if (!value) return '—';
  return new Date(value).toLocaleString();
}

function statusLabel(status: CodRecordStatus): string {
  return COD_STATUS_LABELS[status]?.[isArabicUi() ? 'ar' : 'en'] ?? status.replace(/_/g, ' ');
}

export function OmsCodDetailPage() {
  const { id = '' } = useParams<{ id: string }>();
  const toast = useToast();
  const qc = useQueryClient();
  const { user } = useAuth();
  const canChangeStatus = hasFinanceLevel(user?.role, 'cod-status');
  // D-146: owner, admins, warehouse staff and finance change the COD (0 allowed).
  const canCorrect = canEditCodRole(user?.role);
  // Owner (2026-12-07): the order page's Edit -> "Correct COD" opens the audited correction here.
  const openCorrectionRequested = Boolean(
    (useLocation().state as { openCorrection?: boolean } | null)?.openCorrection,
  );
  const [correctOpen, setCorrectOpen] = useState(openCorrectionRequested && canCorrect);

  const detail = useQuery({
    queryKey: ['oms-cod-records', id],
    queryFn: () => CodApi.getRecord(id),
    enabled: !!id,
  });

  // D-146: the order's lines, for the broken-units choice of the COD change.
  const orderLinesQuery = useQuery({
    queryKey: ['oms-cod-records', id, 'cod-edit-lines', detail.data?.omsOrderId],
    queryFn: () => OmsApi.getOrder(detail.data!.omsOrderId),
    enabled: correctOpen && !!detail.data?.omsOrderId,
  });
  const codLines = codEditLinesFromOrder(orderLinesQuery.data);

  const invalidate = () => {
    void qc.invalidateQueries({ queryKey: ['oms-cod-records', id] });
    void qc.invalidateQueries({ queryKey: ['oms-cod-records'] });
  };

  const statusMut = useMutation({
    mutationFn: (status: CodRecordStatus) => CodApi.setStatus(id, status),
    onSuccess: () => {
      toast.success(tr('COD status updated.', 'تم تحديث حالة الدفع عند الاستلام.'));
      invalidate();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  if (!id) return null;

  if (detail.isLoading) {
    return (
      <Page>
        <Skeleton height={24} width="30%" />
        <Card>
          <div className="space-y-4" aria-busy="true">
            <Skeleton height={28} width="40%" />
            <Skeleton height={140} />
          </div>
        </Card>
      </Page>
    );
  }

  if (detail.isError || !detail.data) {
    return (
      <Page>
        <Link to="/oms/cod" className="ed-back">
          <Icon name="chevron-left" />{tr('Back to COD', 'العودة إلى الدفع عند الاستلام')}</Link>
        <Alert variant="error" title={tr('Could not load COD record.', 'تعذر تحميل سجل الدفع عند الاستلام.')} />
      </Page>
    );
  }

  const record = detail.data;
  /** FIN-0049: only an active COD (Pending or Available) can be corrected. */
  const correctable = record.status === 'pending' || record.status === 'available';
  const orderLabel = record.omsOrder?.orderNumber ?? record.omsOrderId.slice(0, 8);

  const adjustmentCols: Column<(typeof record.adjustments)[number]>[] = [
    {
      header: tr('Amount', 'المبلغ'),
      accessor: (row) => fmtMoney(row.amount, record.currency),
    },
    {
      header: tr('Reason', 'السبب'),
      accessor: (row) => row.reason?.trim() || '—',
    },
    {
      header: tr('Return', 'مرتجع'),
      accessor: (row) =>
        row.omsReturnId ? (
          <span className="font-mono text-xs">{row.omsReturnId.slice(0, 8)}…</span>
        ) : (
          '—'
        ),
    },
    {
      header: tr('Created', 'تاريخ الإنشاء'),
      accessor: (row) => fmtDate(row.createdAt),
    },
  ];

  return (
    <Page>
      <Link to="/oms/cod" className="ed-back">
        <Icon name="chevron-left" />{tr('Back to COD', 'العودة إلى الدفع عند الاستلام')}</Link>

      <PageHead
        title={tr(`COD · ${orderLabel}`, `الدفع عند الاستلام · ${orderLabel}`)}
        subtitle={record.company?.name ?? undefined}
        actions={
          !canChangeStatus || !isStaffCodStatus(record.status) ? (
            <span data-testid="cod-status-readonly">
              <StatusPill tone={COD_STATUS_TONE[record.status]}>{statusLabel(record.status)}</StatusPill>
            </span>
          ) : (
          <div className="min-w-[180px]" onClick={(e) => e.stopPropagation()}>
            <label className="block min-w-0">
              <span className="mb-1 block text-xs font-medium text-text-muted">{tr('Status', 'الحالة')}</span>
              <select
                aria-label={tr('COD status', 'حالة الدفع عند الاستلام')}
                name="cod-detail-status"
                value={record.status}
                disabled={statusMut.isPending}
                data-tone={COD_STATUS_TONE[record.status]}
                className="ed-select ed-select-status w-full"
                onChange={(e) => {
                  const next = e.target.value as CodRecordStatus;
                  if (next === record.status) return;
                  if (
                    needsAvailableConfirmation(record.status, next) &&
                    !window.confirm(availableConfirmationText(1, false))
                  ) {
                    e.target.value = record.status;
                    return;
                  }
                  statusMut.mutate(next);
                }}
              >
                {COD_RECORD_STATUS_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </label>
          </div>
          )
        }
      />

      <div className="grid gap-5 lg:grid-cols-2">
        <Card padding="none">
          <Card.Header>
            <Card.Title>{tr('Record', 'السجل')}</Card.Title>
          </Card.Header>
          <Card.Body className="px-4 py-4 sm:px-5">
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label={tr('Status', 'الحالة')} value={statusLabel(record.status)} />
              {record.status === 'invalidated' ? (
                <Field
                  label={tr('Invalidated', 'مُبطل')}
                  value={`${fmtDate(record.invalidatedAt)}${record.invalidationReason ? ` — ${record.invalidationReason}` : ''}`}
                />
              ) : null}
              <Field label={tr('Currency', 'العملة')} value={currencyMark(formCurrency(record.currency), isArabicUi())} />
              <Field
                label={tr('Original amount', 'المبلغ الأصلي')}
                value={fmtMoney(record.originalAmount, record.currency)}
              />
              <Field
                label={tr('Current amount', 'المبلغ الحالي')}
                value={
                  <span className="font-semibold">
                    {fmtMoney(record.currentAmount, record.currency)}
                  </span>
                }
              />
              <Field label={tr('Available at', 'متاح بتاريخ')} value={fmtDate(record.availableAt)} />
              <Field label={tr('Paid out at', 'دُفع بتاريخ')} value={fmtDate(record.paidOutAt)} />
              <Field label={tr('Created', 'تاريخ الإنشاء')} value={fmtDate(record.createdAt)} />
              <Field label={tr('Updated', 'تاريخ التحديث')} value={fmtDate(record.updatedAt)} />
            </div>
            {record.notes?.trim() ? (
              <div className="mt-4">
                <Field label={tr('Notes', 'ملاحظات')} value={record.notes} />
              </div>
            ) : null}
          </Card.Body>
        </Card>

        <Card padding="none">
          <Card.Header>
            <Card.Title>{tr('Order & client', 'الطلب والعميل')}</Card.Title>
          </Card.Header>
          <Card.Body className="px-4 py-4 sm:px-5">
            <div className="grid gap-3 sm:grid-cols-2">
              <Field
                label={tr('Order', 'الطلب')}
                value={
                  <Link
                    to={`/orders/oms/${record.omsOrderId}`}
                    className="font-medium text-brand-700 hover:underline"
                  >
                    {orderLabel}
                  </Link>
                }
              />
              <Field
                label={tr('Order status', 'حالة الطلب')}
                value={(isArabicUi() && record.omsOrder?.status ? wmsStatusLabel(record.omsOrder.status, true) : record.omsOrder?.status?.replace(/_/g, ' ')) ?? '—'}
              />
              <Field label={tr('Client', 'العميل')} value={record.company?.name ?? '—'} />
              <Field
                label={tr('Recipient', 'المستلم')}
                value={record.omsOrder?.recipientName?.trim() || '—'}
              />
              <Field
                label={tr('Payment method', 'طريقة الدفع')}
                value={(isArabicUi() ? ({ cod: 'الدفع عند الاستلام', prepaid: 'مدفوع مسبقًا', credit: 'آجل' } as Record<string, string>)[record.omsOrder?.paymentMethod ?? ''] : null) ?? record.omsOrder?.paymentMethod ?? '—'}
              />
            </div>
          </Card.Body>
        </Card>
      </div>

      <Card padding="none">
        <Card.Header>
          <Card.Title>{tr('Adjustments', 'التعديلات')}</Card.Title>
          {canCorrect && correctable ? (
            <Button variant="secondary" onClick={() => setCorrectOpen(true)} data-testid="cod-change-open">
              <Icon name="pencil" />{tr('Change COD', 'تعديل مبلغ التحصيل')}</Button>
          ) : null}
        </Card.Header>
        <Card.Body className="px-0 py-0 sm:px-0">
          <DataTable
            columns={adjustmentCols}
            rows={record.adjustments}
            rowKey={(row) => row.id}
            empty={tr('No adjustments on this COD record.', 'لا توجد تعديلات على سجل الدفع عند الاستلام هذا.')}
          />
        </Card.Body>
      </Card>

      {correctOpen ? (
        <CodAmountModal
          open={correctOpen}
          onClose={() => setCorrectOpen(false)}
          onDone={() => {
            toast.success(tr('COD amount changed.', 'تم تعديل مبلغ التحصيل.'));
            invalidate();
            void qc.invalidateQueries({ queryKey: [...QK.omsOrders, record.omsOrderId] });
          }}
          orderId={record.omsOrderId}
          codRecordId={record.id}
          orderNumber={orderLabel}
          current={Number(record.currentAmount)}
          currency={record.currency}
          lines={codLines}
        />
      ) : null}
    </Page>
  );
}
