import { useState } from 'react';

import { useMutation, useQuery, useQueryClient, keepPreviousData } from '@tanstack/react-query';
import { Alert, Badge, Button, Card, Input, Modal, Skeleton } from '@ds';

import { AdminListPageShell } from '../../components/AdminListPageShell';
import { FinanceNav } from '../../components/finance/FinanceNav';
import { FinanceApi, type CarrierCostRow } from '../../api/finance';
import { useAppliedFilters } from '../../hooks/useAppliedFilters';
import { useUrlFilters } from '../../hooks/useUrlFilters';
import { carrierFeeCell } from '../../lib/order-money-cell';
import { isArabicUi, tr } from '../../lib/ui-text';

/** A carrier fee as the carrier charged it: "3.80 USD", "425.00 new SYP". */
const feeText = (amount: string, currency: string | null | undefined) =>
  carrierFeeCell(null, { amount, currency: currency ?? null }, isArabicUi()).text;

const CARRIER_COST_FILTERS: { search: string; providerCode: string; paidStatus: 'all' | 'paid' | 'unpaid'; page: number } = {
  search: '',
  providerCode: '',
  paidStatus: 'all',
  page: 1,
};

export function CarrierCostsPage() {
  const qc = useQueryClient();
  const { filters, setFilter, reset } = useAppliedFilters(CARRIER_COST_FILTERS);
  // The dashboard opens this page on unpaid costs (?paidStatus=unpaid).
  useUrlFilters(CARRIER_COST_FILTERS, setFilter);
  const { search, providerCode, paidStatus, page } = filters;
  const setSearch = (v: string) => setFilter({ search: v });
  const setProviderCode = (v: string) => setFilter({ providerCode: v });
  const setPaidStatus = (v: 'all' | 'paid' | 'unpaid') => setFilter({ paidStatus: v });

  // Mark Paid Modal
  const [payRecord, setPayRecord] = useState<CarrierCostRow | null>(null);
  const [reference, setReference] = useState('');
  const [notes, setNotes] = useState('');
  const [actionError, setActionError] = useState<string | null>(null);

  const { data, isLoading, error } = useQuery({ placeholderData: keepPreviousData,
    queryKey: ['finance', 'carrier-costs', { search, providerCode, paidStatus, page }],
    queryFn: () =>
      FinanceApi.listCarrierCosts({
        search: search || undefined,
        providerCode: providerCode || undefined,
        paidStatus,
        page,
        limit: 25,
      }),
  });

  const markPaidMut = useMutation({
    mutationFn: ({ id, ref, notes }: { id: string; ref?: string; notes?: string }) =>
      FinanceApi.markCarrierCostPaid(id, { reference: ref, notes }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['finance', 'carrier-costs'] });
      setPayRecord(null);
      setReference('');
      setNotes('');
      setActionError(null);
    },
    onError: (err: any) => {
      setActionError(err.response?.data?.message ?? err.message ?? tr('Mark paid failed', 'فشل تسجيل الدفع'));
    },
  });

  return (
    <AdminListPageShell
      icon="Orders"
      title={tr('Carrier Internal Costs', 'التكاليف الداخلية لشركات الشحن')}
      subtitle={tr('Track carrier payables, provider invoices, confirmed costs, and carrier payments (Internal Only)', 'تتبع مستحقات شركات الشحن وفواتير المزودين والتكاليف المؤكدة والمدفوعات (داخلي فقط)')}
      showSectionNav={false}
    >
      <FinanceNav />

      {/* Internal confidentiality callout */}
      <Alert variant="warning" className="mb-4">
        <strong>{tr('Confidential:', 'سري:')}</strong> {tr('Carrier shipping costs and provider margins are internal to EMDAD and are never exposed to clients.', 'تكاليف الشحن وهوامش المزودين داخلية لدى إمداد ولا تُعرض للعملاء أبداً.')}
      </Alert>

      {/* Filters */}
      <Card padding="md" className="mb-4">
        <div className="grid gap-3 sm:grid-cols-4">
          <div>
            <label className="mb-1 block text-xs font-semibold text-text-muted">{tr('Search', 'بحث')}</label>
            <Input
              placeholder={tr('Search AWB, order #, tracking...', 'ابحث برقم البوليصة أو الطلب أو التتبع...')}
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
              }}
            />
          </div>

          <div>
            <label className="mb-1 block text-xs font-semibold text-text-muted">{tr('Provider', 'المزود')}</label>
            <select
              value={providerCode}
              onChange={(e) => {
                setProviderCode(e.target.value);
              }}
              className="ed-select w-full"
            >
              <option value="">{tr('All Providers', 'كل المزودين')}</option>
              <option value="babel_express">Babel Express</option>
              <option value="sila_sy">Sila</option>
              <option value="sena_express">Sena Express</option>
            </select>
          </div>

          <div>
            <label className="mb-1 block text-xs font-semibold text-text-muted">{tr('Payment Status', 'حالة الدفع')}</label>
            <select
              value={paidStatus}
              onChange={(e) => {
                setPaidStatus(e.target.value as 'all' | 'paid' | 'unpaid');
              }}
              className="ed-select w-full"
            >
              <option value="all">{tr('All', 'الكل')}</option>
              <option value="unpaid">{tr('Unpaid', 'غير مدفوع')}</option>
              <option value="paid">{tr('Paid', 'مدفوع')}</option>
            </select>
          </div>

          <div className="flex items-end justify-end gap-3">
            <Button variant="secondary" size="sm" data-testid="reset-filters" onClick={reset}>
              {tr('Reset filters', 'إعادة ضبط المرشحات')}
            </Button>
            <span className="text-xs text-text-muted">
              {tr('Total:', 'الإجمالي:')} {data?.total ?? 0} {tr('shipments', 'شحنة')}
            </span>
          </div>
        </div>
      </Card>

      {error ? (
        <Alert variant="error" className="mb-4">
          {tr('Failed to load carrier costs.', 'تعذر تحميل تكاليف الشحن.')}
        </Alert>
      ) : null}

      <Card padding="none" className="overflow-hidden">
        <div className="overflow-x-auto">
          <table className="ed-table ed-table-legacy">
            <thead>
              <tr>
                <th>{tr('Carrier / Provider', 'شركة الشحن / المزود')}</th>
                <th>{tr('Shipment / AWB', 'الشحنة / البوليصة')}</th>
                <th>{tr('Client', 'العميل')}</th>
                <th className="ed-right ed-num">{tr('Carrier Cost', 'تكلفة الشحن')}</th>
                <th>{tr('Cost Source', 'مصدر التكلفة')}</th>
                <th className="text-center">{tr('Paid Status', 'حالة الدفع')}</th>
                <th className="ed-right ed-num">{tr('Actions', 'الإجراءات')}</th>
              </tr>
            </thead>
            <tbody>
              {isLoading ? (
                <tr>
                  <td colSpan={7} className="p-8 text-center">
                    <Skeleton className="h-6 w-full" />
                  </td>
                </tr>
              ) : (data?.items ?? []).length === 0 ? (
                <tr>
                  <td colSpan={7} className="p-8 text-center text-text-muted">
                    {tr('No carrier shipments found.', 'لا توجد شحنات.')}
                  </td>
                </tr>
              ) : (
                data!.items.map((row) => (
                  <tr key={row.id}>
                    <td>
                      <div className="font-semibold text-text-strong">{row.providerName}</div>
                      <div className="font-mono text-xs text-text-muted">{row.providerCode}</div>
                    </td>
                    <td>
                      <div className="font-mono text-xs font-semibold text-text-strong">
                        {tr('AWB:', 'البوليصة:')} {row.externalAwb ?? row.trackingNumber ?? '—'}
                      </div>
                      <div className="text-xs text-text-muted">
                        {/* Owner 2026-12-16: name the OMS order (OMS-2026-…); a direct outbound order keeps its own number. */}
                        {row.omsOrderNumber
                          ? <>{tr('Order:', 'الطلب:')} {row.omsOrderNumber}</>
                          : <>{tr('Outbound:', 'الصادر:')} {row.outboundOrderNumber ?? row.outboundOrderId.slice(0, 8)}</>}
                      </div>
                    </td>
                    <td className="text-xs">
                      {row.clientName ?? '—'}
                    </td>
                    <td className="ed-right ed-num font-bold tabular-nums">
                      {/* Owner rule 2026-12-12: in the carrier's own currency (it said "$425" for a 425 SYP fee). */}
                      {row.shippingCost ? feeText(row.shippingCost, row.currency) : tr('Pending Quote', 'بانتظار التسعير')}
                    </td>
                    <td className="text-xs text-text-muted">
                      {!row.shippingCostSource || row.shippingCostSource === 'api_estimate' ? tr('api_estimate', 'تقدير آلي') : row.shippingCostSource}
                      {row.shippingCostEventAt ? (
                        <div className="text-[10px]">{new Date(row.shippingCostEventAt).toLocaleDateString()}</div>
                      ) : null}
                    </td>
                    <td className="text-center">
                      {row.costPaidAt ? (
                        <div>
                          <Badge tone="success">{tr('Paid', 'مدفوع')}</Badge>
                          <div className="text-[10px] text-text-muted">{new Date(row.costPaidAt).toLocaleDateString()}</div>
                        </div>
                      ) : (
                        <Badge tone="warning">{tr('Unpaid', 'غير مدفوع')}</Badge>
                      )}
                    </td>
                    <td className="ed-right ed-num">
                      {!row.costPaidAt ? (
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() => {
                            setActionError(null);
                            setReference('');
                            setPayRecord(row);
                          }}
                        >
                          {tr('Mark Paid', 'تسجيل كمدفوع')}
                        </Button>
                      ) : (
                        <span className="font-mono text-xs text-text-muted">{row.costPaidReference ?? tr('✓ Settled', '✓ مسوّى')}</span>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </Card>

      {/* Mark Carrier Cost Paid Modal */}
      <Modal
        open={Boolean(payRecord)}
        onClose={() => setPayRecord(null)}
        title={tr('Record Carrier Invoice / Cost Payment', 'تسجيل دفع فاتورة / تكلفة الشحن')}
        footer={
          <div className="flex items-center justify-end gap-2">
            <Button variant="secondary" onClick={() => setPayRecord(null)}>
              {tr('Cancel', 'إلغاء')}
            </Button>
            <Button
              variant="primary"
              disabled={markPaidMut.isPending}
              onClick={() => {
                if (payRecord) {
                  markPaidMut.mutate({
                    id: payRecord.id,
                    ref: reference.trim() || undefined,
                    notes: notes.trim() || undefined,
                  });
                }
              }}
            >
              {markPaidMut.isPending ? tr('Saving...', 'جارٍ الحفظ...') : tr('Confirm Paid to Carrier', 'تأكيد الدفع لشركة الشحن')}
            </Button>
          </div>
        }
      >
        <div className="space-y-3">
          {actionError ? <Alert variant="error">{actionError}</Alert> : null}
          <p className="text-sm text-text-strong">
            {tr('Record that EMDAD has paid carrier', 'سجّل أن إمداد دفعت لشركة الشحن')} <strong>{payRecord?.providerName}</strong> {tr('for shipment AWB', 'عن الشحنة ذات البوليصة')}{' '}
            <span className="font-mono">{payRecord?.externalAwb ?? payRecord?.trackingNumber}</span> ({payRecord?.shippingCost ? feeText(payRecord.shippingCost, payRecord.currency) : tr('Cost', 'التكلفة')}).
          </p>
          <div>
            <label className="mb-1 block text-xs font-semibold text-text-strong">
              {tr('Payment Reference / Carrier Invoice #', 'مرجع الدفع / رقم فاتورة الشحن')}
            </label>
            <Input
              placeholder={tr('e.g. BABEL-INV-OCT-0941', 'مثال: BABEL-INV-OCT-0941')}
              value={reference}
              onChange={(e) => setReference(e.target.value)}
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-text-strong">{tr('Notes', 'ملاحظات')}</label>
            <Input
              placeholder={tr('e.g. Paid via bank transfer', 'مثال: دُفع بحوالة مصرفية')}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
            />
          </div>
        </div>
      </Modal>
    </AdminListPageShell>
  );
}

export default CarrierCostsPage;
