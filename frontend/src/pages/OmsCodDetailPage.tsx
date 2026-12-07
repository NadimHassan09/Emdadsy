import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type ReactNode, useState } from 'react';
import { Link, useLocation, useParams } from 'react-router-dom';

import { Alert, Card, ListPageHeader, Skeleton } from '@ds';

import { COD_STATUS_LABELS, type CodRecordStatus } from '../api/oms';
import { CodApi } from '../api/oms';
import { Button } from '../components/Button';
import { Column, DataTable } from '../components/DataTable';
import { Modal } from '../components/Modal';
import { TextField } from '../components/TextField';
import { useToast } from '../components/ToastProvider';
import { useAuth } from '../auth/AuthContext';
import {
  availableConfirmationText,
  hasFinanceLevel,
  isStaffCodStatus,
  needsAvailableConfirmation,
} from '../lib/finance-access';

const COD_RECORD_STATUS_OPTIONS: { value: CodRecordStatus; label: string }[] = [
  { value: 'pending', label: 'Pending' },
  { value: 'available', label: 'Available' },
];

/** FIN-0043: tones for every status (Paid out / Returned are shown, never offered). */
const COD_STATUS_SELECT_CLASS: Record<CodRecordStatus, string> = {
  pending:
    'border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-700/60 dark:bg-amber-950/40 dark:text-amber-100',
  available:
    'border-brand-300 bg-brand-50 text-brand-900 dark:border-brand-700/50 dark:bg-brand-950/40 dark:text-brand-100',
  paid_out:
    'border-emerald-300 bg-emerald-50 text-emerald-900 dark:border-emerald-700/60 dark:bg-emerald-950/40 dark:text-emerald-100',
  returned:
    'border-rose-300 bg-rose-50 text-rose-900 dark:border-rose-700/60 dark:bg-rose-950/40 dark:text-rose-100',
  invalidated:
    'border-slate-300 bg-slate-50 text-slate-700 dark:border-slate-600 dark:bg-slate-800/60 dark:text-slate-200',
  settled:
    'border-teal-300 bg-teal-50 text-teal-900 dark:border-teal-700/60 dark:bg-teal-950/40 dark:text-teal-100',
};

function Field({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div>
      <div className="text-xs font-medium text-text-muted">{label}</div>
      <div className="mt-0.5 text-sm text-text-strong">{value}</div>
    </div>
  );
}

function fmtMoney(value: string | null | undefined, currency?: string | null): string {
  if (!value) return '—';
  return `${value}${currency ? ` ${currency}` : ''}`;
}

function fmtDate(value: string | null | undefined): string {
  if (!value) return '—';
  return new Date(value).toLocaleString();
}

function statusLabel(status: CodRecordStatus): string {
  return COD_STATUS_LABELS[status]?.en ?? status.replace(/_/g, ' ');
}

export function OmsCodDetailPage() {
  const { id = '' } = useParams<{ id: string }>();
  const toast = useToast();
  const qc = useQueryClient();
  const { user } = useAuth();
  const canChangeStatus = hasFinanceLevel(user?.role, 'cod-status');
  const canCorrect = hasFinanceLevel(user?.role, 'write');
  // Owner (2026-12-07): the order page's Edit -> "Correct COD" opens the audited correction here.
  const openCorrectionRequested = Boolean(
    (useLocation().state as { openCorrection?: boolean } | null)?.openCorrection,
  );
  const [correctOpen, setCorrectOpen] = useState(openCorrectionRequested && canCorrect);
  const [newAmount, setNewAmount] = useState('');
  const [reason, setReason] = useState('');

  const detail = useQuery({
    queryKey: ['oms-cod-records', id],
    queryFn: () => CodApi.getRecord(id),
    enabled: !!id,
  });

  const invalidate = () => {
    void qc.invalidateQueries({ queryKey: ['oms-cod-records', id] });
    void qc.invalidateQueries({ queryKey: ['oms-cod-records'] });
  };

  const statusMut = useMutation({
    mutationFn: (status: CodRecordStatus) => CodApi.setStatus(id, status),
    onSuccess: () => {
      toast.success('COD status updated.');
      invalidate();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const correctMut = useMutation({
    mutationFn: (input: { amount: number; reason: string }) => CodApi.addAdjustment(id, input),
    onSuccess: () => {
      toast.success('COD amount corrected.');
      setCorrectOpen(false);
      setNewAmount('');
      setReason('');
      invalidate();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  if (!id) return null;

  if (detail.isLoading) {
    return (
      <div className="space-y-5 animate-enter">
        <Skeleton height={24} width="30%" />
        <Card>
          <div className="space-y-4" aria-busy="true">
            <Skeleton height={28} width="40%" />
            <Skeleton height={140} />
          </div>
        </Card>
      </div>
    );
  }

  if (detail.isError || !detail.data) {
    return (
      <div className="space-y-5 animate-enter">
        <Link
          to="/oms/cod"
          className="inline-flex items-center gap-1.5 text-sm font-medium text-text-muted transition-colors hover:text-text-strong"
        >
          <i className="fa-solid fa-arrow-left rtl:rotate-180 text-xs" aria-hidden="true" />
          Back to COD
        </Link>
        <Alert variant="error" title="Could not load COD record." />
      </div>
    );
  }

  const record = detail.data;
  /** FIN-0049: only an active COD (Pending or Available) can be corrected. */
  const correctable = record.status === 'pending' || record.status === 'available';
  const target = Number(newAmount);
  const delta = Math.round((target - Number(record.currentAmount)) * 10000) / 10000;
  const correctionProblem =
    newAmount.trim() === '' || !Number.isFinite(target)
      ? 'Enter the new amount.'
      : target <= 0
        ? 'The COD amount must be above 0.'
        : delta === 0
          ? 'The new amount is the same as the current amount.'
          : reason.trim().length < 3
            ? 'A reason is required (at least 3 characters).'
            : null;
  const orderLabel = record.omsOrder?.orderNumber ?? record.omsOrderId.slice(0, 8);

  const adjustmentCols: Column<(typeof record.adjustments)[number]>[] = [
    {
      header: 'Amount',
      accessor: (row) => fmtMoney(row.amount, record.currency),
    },
    {
      header: 'Reason',
      accessor: (row) => row.reason?.trim() || '—',
    },
    {
      header: 'Return',
      accessor: (row) =>
        row.omsReturnId ? (
          <span className="font-mono text-xs">{row.omsReturnId.slice(0, 8)}…</span>
        ) : (
          '—'
        ),
    },
    {
      header: 'Created',
      accessor: (row) => fmtDate(row.createdAt),
    },
  ];

  return (
    <div className="space-y-5 animate-enter">
      <Link
        to="/oms/cod"
        className="inline-flex items-center gap-1.5 text-sm font-medium text-text-muted transition-colors hover:text-text-strong"
      >
        <i className="fa-solid fa-arrow-left rtl:rotate-180 text-xs" aria-hidden="true" />
        Back to COD
      </Link>

      <ListPageHeader
        icon="fa-money-bill"
        title={`COD · ${orderLabel}`}
        subtitle={record.company?.name ?? undefined}
        actions={
          !canChangeStatus || !isStaffCodStatus(record.status) ? (
            <span
              className={`inline-flex rounded-lg border px-3 py-2 text-sm font-semibold capitalize ${COD_STATUS_SELECT_CLASS[record.status]}`}
              data-testid="cod-status-readonly"
            >
              {statusLabel(record.status)}
            </span>
          ) : (
          <div className="min-w-[180px]" onClick={(e) => e.stopPropagation()}>
            <label className="block min-w-0">
              <span className="mb-1 block text-xs font-medium text-text-muted">Status</span>
              <select
                aria-label="COD status"
                name="cod-detail-status"
                value={record.status}
                disabled={statusMut.isPending}
                className={`input-premium w-full rounded-lg border px-3 py-2 text-sm font-semibold ${COD_STATUS_SELECT_CLASS[record.status]}`}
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
            <Card.Title>Record</Card.Title>
          </Card.Header>
          <Card.Body className="px-4 py-4 sm:px-5">
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Status" value={statusLabel(record.status)} />
              {record.status === 'invalidated' ? (
                <Field
                  label="Invalidated"
                  value={`${fmtDate(record.invalidatedAt)}${record.invalidationReason ? ` — ${record.invalidationReason}` : ''}`}
                />
              ) : null}
              <Field label="Currency" value={record.currency || '—'} />
              <Field
                label="Original amount"
                value={fmtMoney(record.originalAmount, record.currency)}
              />
              <Field
                label="Current amount"
                value={
                  <span className="font-semibold">
                    {fmtMoney(record.currentAmount, record.currency)}
                  </span>
                }
              />
              <Field label="Available at" value={fmtDate(record.availableAt)} />
              <Field label="Paid out at" value={fmtDate(record.paidOutAt)} />
              <Field label="Created" value={fmtDate(record.createdAt)} />
              <Field label="Updated" value={fmtDate(record.updatedAt)} />
            </div>
            {record.notes?.trim() ? (
              <div className="mt-4">
                <Field label="Notes" value={record.notes} />
              </div>
            ) : null}
          </Card.Body>
        </Card>

        <Card padding="none">
          <Card.Header>
            <Card.Title>Order & client</Card.Title>
          </Card.Header>
          <Card.Body className="px-4 py-4 sm:px-5">
            <div className="grid gap-3 sm:grid-cols-2">
              <Field
                label="Order"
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
                label="Order status"
                value={record.omsOrder?.status?.replace(/_/g, ' ') ?? '—'}
              />
              <Field label="Client" value={record.company?.name ?? '—'} />
              <Field
                label="Recipient"
                value={record.omsOrder?.recipientName?.trim() || '—'}
              />
              <Field
                label="Payment method"
                value={record.omsOrder?.paymentMethod ?? '—'}
              />
            </div>
          </Card.Body>
        </Card>
      </div>

      <Card padding="none">
        <Card.Header>
          <Card.Title>Adjustments</Card.Title>
          {canCorrect && correctable ? (
            <Button variant="secondary" onClick={() => setCorrectOpen(true)}>
              <i className="fa-solid fa-pen text-xs me-1.5" aria-hidden="true" />
              Correct amount
            </Button>
          ) : null}
        </Card.Header>
        <Card.Body className="px-0 py-0 sm:px-0">
          <DataTable
            columns={adjustmentCols}
            rows={record.adjustments}
            rowKey={(row) => row.id}
            empty="No adjustments on this COD record."
          />
        </Card.Body>
      </Card>

      <Modal open={correctOpen} onClose={() => setCorrectOpen(false)} title="Correct COD amount">
        <div className="space-y-4">
          <p className="text-sm text-text-body">
            Current amount: <strong>{fmtMoney(record.currentAmount, record.currency)}</strong>. The original
            amount ({fmtMoney(record.originalAmount, record.currency)}) is kept; the correction is added as an
            adjustment with your reason.
          </p>
          <TextField
            label={`New amount (${record.currency})`}
            type="number"
            min="0"
            step="0.01"
            value={newAmount}
            onChange={(e) => setNewAmount(e.target.value)}
          />
          <TextField label="Reason" value={reason} onChange={(e) => setReason(e.target.value)} />
          {newAmount.trim() !== '' && Number.isFinite(target) && delta !== 0 ? (
            <p className="text-xs text-text-muted">
              Adjustment: {delta > 0 ? '+' : ''}
              {delta} {record.currency}
            </p>
          ) : null}
          {correctionProblem && (newAmount || reason) ? (
            <p className="text-xs text-status-error-fg">{correctionProblem}</p>
          ) : null}
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setCorrectOpen(false)}>
              Cancel
            </Button>
            <Button
              disabled={!!correctionProblem}
              loading={correctMut.isPending}
              onClick={() => correctMut.mutate({ amount: delta, reason: reason.trim() })}
            >
              Save correction
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
