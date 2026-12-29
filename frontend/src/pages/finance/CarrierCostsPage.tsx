import { useEffect, useRef, useState } from 'react';

import { useMutation, useQuery, useQueryClient, keepPreviousData } from '@tanstack/react-query';
import { Alert, Badge, Button, Card, Input, Modal, Pagination, Skeleton } from '@ds';
import { FilterBar, Select, type FilterChip } from '@ds5';

import { AdminListPageShell } from '../../components/AdminListPageShell';
import { FinanceNav } from '../../components/finance/FinanceNav';
import { FinanceApi, type CarrierCostRow } from '../../api/finance';
import { useAppliedFilters } from '../../hooks/useAppliedFilters';
import { useUrlFilters } from '../../hooks/useUrlFilters';
import { carrierFeeCell } from '../../lib/order-money-cell';
import { isArabicUi, tr } from '../../lib/ui-text';
import {
  CARRIER_COST_FILTERS,
  CARRIER_COST_PAGE_SIZES,
  costSourceLabel,
  paidStatusLabel,
  providerOptions,
} from '../../lib/carrier-costs-view';
import { useDebouncedValue } from '../../../../shared/design-system-next/lib/use-debounced-value';

/** A carrier fee as the carrier charged it: "3.80 USD", "425.00 SYP". */
const feeText = (amount: string, currency: string | null | undefined) =>
  carrierFeeCell(null, { amount, currency: currency ?? null }, isArabicUi()).text;

export function CarrierCostsPage() {
  const qc = useQueryClient();
  const ar = isArabicUi();
  const { filters, setFilter, setPage, reset } = useAppliedFilters(CARRIER_COST_FILTERS);
  // The dashboard opens this page on unpaid costs (?paidStatus=unpaid).
  useUrlFilters(CARRIER_COST_FILTERS, setFilter);
  const { search, providerCode, paidStatus, page } = filters;
  const limit = CARRIER_COST_PAGE_SIZES.includes(Number(filters.limit) as 25) ? Number(filters.limit) : 25;

  // Typing searches after a short pause (not one request per key).
  const [searchInput, setSearchInput] = useState(search);
  const debouncedSearch = useDebouncedValue(searchInput, 350);
  useEffect(() => {
    if (debouncedSearch !== search) setFilter({ search: debouncedSearch });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [debouncedSearch]);
  useEffect(() => {
    setSearchInput(search); // "Reset all" / a chip removal clears the box too
  }, [search]);

  // Mark Paid Modal
  const [payRecord, setPayRecord] = useState<CarrierCostRow | null>(null);
  const [reference, setReference] = useState('');
  const [notes, setNotes] = useState('');
  const [actionError, setActionError] = useState<string | null>(null);

  const { data, isLoading, isFetching, error } = useQuery({ placeholderData: keepPreviousData,
    queryKey: ['finance', 'carrier-costs', { search, providerCode, paidStatus, page, limit }],
    queryFn: () =>
      FinanceApi.listCarrierCosts({
        search: search || undefined,
        providerCode: providerCode || undefined,
        paidStatus,
        page,
        limit,
      }),
  });

  // The provider list stays while a new page loads (it does not depend on the filters).
  const lastProviders = useRef<NonNullable<typeof data>['providers']>(undefined);
  if (data?.providers) lastProviders.current = data.providers;
  const providers = providerOptions(lastProviders.current, providerCode);
  const providerLabel = providers.find((o) => o.value.toUpperCase() === providerCode.toUpperCase())?.label ?? providerCode;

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

  const chips: FilterChip[] = [
    ...(search ? [{ key: 'search', label: tr('Search', 'بحث'), value: search, onRemove: () => setFilter({ search: '' }) }] : []),
    ...(providerCode ? [{ key: 'provider', label: tr('Provider', 'المزود'), value: providerLabel, onRemove: () => setFilter({ providerCode: '' }) }] : []),
    ...(paidStatus !== 'all'
      ? [{ key: 'paid', label: tr('Payment', 'الدفع'), value: paidStatusLabel(paidStatus, ar), onRemove: () => setFilter({ paidStatus: 'all' }) }]
      : []),
  ];
  const total = data?.total ?? 0;
  const items = data?.items ?? [];
  const openPay = (row: CarrierCostRow) => {
    setActionError(null);
    setReference('');
    setPayRecord(row);
  };
  const costCell = (row: CarrierCostRow) =>
    // Owner rule 2026-12-12: in the carrier's own currency (it said "$425" for a 425 SYP fee).
    row.shippingCost
      ? feeText(row.shippingCost, row.currency)
      : row.shippingCostHidden
        ? tr('Super admin only', 'لمدير النظام فقط')
        : tr('Pending quote', 'بانتظار التسعير');
  const orderLine = (row: CarrierCostRow) =>
    // Owner 2026-12-16: name the OMS order (OMS-2026-…); a direct outbound order keeps its own number.
    row.omsOrderNumber
      ? <>{tr('Order:', 'الطلب:')} {row.omsOrderNumber}</>
      : <>{tr('Outbound:', 'الصادر:')} {row.outboundOrderNumber ?? row.outboundOrderId.slice(0, 8)}</>;
  const paidCell = (row: CarrierCostRow) =>
    row.costPaidAt ? (
      <span className="inline-flex flex-col items-center">
        <Badge tone="success">{tr('Paid', 'مدفوع')}</Badge>
        <span className="text-[10px] text-text-muted">{new Date(row.costPaidAt).toLocaleDateString()}</span>
      </span>
    ) : (
      <Badge tone="warning">{tr('Unpaid', 'غير مدفوع')}</Badge>
    );
  const actionCell = (row: CarrierCostRow) =>
    !row.costPaidAt ? (
      <Button size="sm" variant="secondary" onClick={() => openPay(row)}>
        {tr('Mark Paid', 'تسجيل كمدفوع')}
      </Button>
    ) : (
      <span className="font-mono text-xs text-text-muted">{row.costPaidReference ?? tr('✓ Settled', '✓ مسوّى')}</span>
    );

  const providerFilter = (
    <Select
      aria-label={tr('Provider', 'المزود')}
      data-testid="carrier-costs-provider"
      value={providerCode}
      onChange={(e) => setFilter({ providerCode: e.target.value })}
    >
      <option value="">{tr('Provider: all', 'المزود: الكل')}</option>
      {providers.map((o) => (
        <option key={o.value} value={o.value}>{o.label}</option>
      ))}
    </Select>
  );

  const paidFilter = (
    <Select
      aria-label={tr('Payment status', 'حالة الدفع')}
      data-testid="carrier-costs-paid"
      value={paidStatus}
      onChange={(e) => setFilter({ paidStatus: e.target.value as 'all' | 'paid' | 'unpaid' })}
    >
      {(['all', 'unpaid', 'paid'] as const).map((v) => (
        <option key={v} value={v}>
          {(v === 'all' ? tr('Payment: ', 'الدفع: ') : '') + paidStatusLabel(v, ar, data?.counts)}
        </option>
      ))}
    </Select>
  );

  return (
    <AdminListPageShell
      icon="Orders"
      title={tr('Carrier Internal Costs', 'التكاليف الداخلية للناقلين')}
      subtitle={tr('Track carrier payables, provider invoices, confirmed costs, and carrier payments (Internal Only)', 'تتبع مستحقات الناقلين وفواتير المزودين والتكاليف المؤكدة والمدفوعات (داخلي فقط)')}
      showSectionNav={false}
    >
      <FinanceNav />

      {/* Internal confidentiality callout */}
      <Alert variant="warning" className="mb-4">
        <strong>{tr('Confidential:', 'سري:')}</strong> {tr('Carrier shipping costs and provider margins are internal to EMDAD and are never exposed to clients.', 'تكاليف الشحن وهوامش المزودين داخلية لدى إمداد ولا تُعرض للعملاء أبداً.')}
      </Alert>

      {/* Owner 2026-12-16: the same filter bar as the other lists (compact on a phone, filters apply on change). */}
      <div className="mb-4" data-testid="carrier-costs-filters">
        <FilterBar
          search={{
            value: searchInput,
            onChange: setSearchInput,
            placeholder: tr('Search AWB, order #, tracking, client', 'ابحث برقم البوليصة أو الطلب أو التتبع أو العميل'),
            label: tr('Search', 'بحث'),
          }}
          quick={
            <>
              {providerFilter}
              {paidFilter}
            </>
          }
          chips={chips}
          chipEditors={{ provider: () => providerFilter, paid: () => paidFilter }}
          resetLabel={tr('Reset all', 'إعادة تعيين الكل')}
          onResetAll={() => {
            setSearchInput('');
            reset();
          }}
          resetTestId="reset-filters"
          resultCount={tr(`${total.toLocaleString('en-US')} shipments`, `${total.toLocaleString('en-US')} شحنة`)}
          removeLabel={(label) => tr(`Remove ${label} filter`, `إزالة فلتر ${label}`)}
        />
      </div>

      {error ? (
        <Alert variant="error" className="mb-4">
          {tr('Failed to load carrier costs.', 'تعذر تحميل تكاليف الشحن.')}
        </Alert>
      ) : null}

      <Card padding="none" className="overflow-hidden" aria-busy={isFetching}>
        {isLoading ? (
          <div className="p-6"><Skeleton className="h-6 w-full" /></div>
        ) : items.length === 0 ? (
          <div className="p-8 text-center text-text-muted" data-testid="carrier-costs-empty">
            {paidStatus === 'paid' && (data?.counts?.paid ?? 0) === 0
              ? tr('No carrier cost has been marked paid yet.', 'لم يُسجَّل دفع أي تكلفة شحن بعد.')
              : tr('No carrier shipments match these filters.', 'لا توجد شحنات تطابق هذه الفلاتر.')}
          </div>
        ) : (
          <>
            {/* Phone: one card per shipment (owner 2026-12-16: clients use the system mostly on a phone). */}
            <ul className="divide-y divide-border-subtle md:hidden" data-testid="carrier-costs-cards">
              {items.map((row) => (
                <li key={row.id} className="space-y-2 p-3">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="font-semibold text-text-strong">{row.providerName}</div>
                      <div className="text-xs text-text-muted">{orderLine(row)}</div>
                    </div>
                    <div className="shrink-0 text-end font-bold tabular-nums text-text-strong">{costCell(row)}</div>
                  </div>
                  <div className="break-all font-mono text-[11px] text-text-muted">
                    {tr('AWB:', 'البوليصة:')} {row.externalAwb ?? row.trackingNumber ?? '—'}
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="text-text-muted">
                      {row.clientName ?? '—'} · {costSourceLabel(row.shippingCostSource, ar)}
                    </span>
                    <span className="flex items-center gap-2">
                      {paidCell(row)}
                      {actionCell(row)}
                    </span>
                  </div>
                </li>
              ))}
            </ul>

            <div className="hidden overflow-x-auto md:block">
              <table className="ed-table ed-table-legacy">
                <thead>
                  <tr>
                    <th>{tr('Carrier / Provider', 'الناقل / المزود')}</th>
                    <th>{tr('Shipment / AWB', 'الشحنة / البوليصة')}</th>
                    <th>{tr('Client', 'العميل')}</th>
                    <th className="ed-right ed-num">{tr('Carrier Cost', 'تكلفة الشحن')}</th>
                    <th>{tr('Cost Source', 'مصدر التكلفة')}</th>
                    <th className="text-center">{tr('Paid Status', 'حالة الدفع')}</th>
                    <th className="ed-right ed-num">{tr('Actions', 'الإجراءات')}</th>
                  </tr>
                </thead>
                <tbody>
                  {items.map((row) => (
                    <tr key={row.id}>
                      <td>
                        <div className="font-semibold text-text-strong">{row.providerName}</div>
                        <div className="font-mono text-xs text-text-muted">{row.providerCode}</div>
                      </td>
                      <td>
                        <div className="font-mono text-xs font-semibold text-text-strong">
                          {tr('AWB:', 'البوليصة:')} {row.externalAwb ?? row.trackingNumber ?? '—'}
                        </div>
                        <div className="text-xs text-text-muted">{orderLine(row)}</div>
                      </td>
                      <td className="text-xs">{row.clientName ?? '—'}</td>
                      <td className="ed-right ed-num font-bold tabular-nums">{costCell(row)}</td>
                      <td className="text-xs text-text-muted">
                        {costSourceLabel(row.shippingCostSource, ar)}
                        {row.shippingCostEventAt ? (
                          <div className="text-[10px]">{new Date(row.shippingCostEventAt).toLocaleDateString()}</div>
                        ) : null}
                      </td>
                      <td className="text-center">{paidCell(row)}</td>
                      <td className="ed-right ed-num">{actionCell(row)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}

        {/* Owner 2026-12-16: every shipment can be reached (it showed the first 25 of 2,678 and stopped). */}
        {total > 0 ? (
          <div className="border-t border-border-subtle px-3 py-2" data-testid="carrier-costs-pagination">
            <Pagination
              page={page - 1}
              pageSize={limit}
              total={total}
              loading={isFetching}
              pageSizeOptions={[...CARRIER_COST_PAGE_SIZES]}
              onPageChange={(p) => {
                setPage(p + 1);
                window.scrollTo({ top: 0, behavior: 'smooth' });
              }}
              onPageSizeChange={(size) => setFilter({ limit: size })}
              labels={{
                rowsPerPage: tr('Rows per page', 'عدد الصفوف'),
                rowsSuffix: tr('rows', 'صف'),
                previous: tr('Previous', 'السابق'),
                next: tr('Next', 'التالي'),
                countTemplate: (from, to, n) =>
                  tr(`${from}–${to} of ${n.toLocaleString('en-US')}`, `${from}–${to} من ${n.toLocaleString('en-US')}`),
              }}
            />
          </div>
        ) : null}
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
              {markPaidMut.isPending ? tr('Saving...', 'جارٍ الحفظ...') : tr('Confirm Paid to Carrier', 'تأكيد الدفع للناقل')}
            </Button>
          </div>
        }
      >
        <div className="space-y-3">
          {actionError ? <Alert variant="error">{actionError}</Alert> : null}
          <p className="text-sm text-text-strong">
            {tr('Record that EMDAD has paid carrier', 'سجّل أن إمداد دفعت للناقل')} <strong>{payRecord?.providerName}</strong> {tr('for shipment AWB', 'عن الشحنة ذات البوليصة')}{' '}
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
