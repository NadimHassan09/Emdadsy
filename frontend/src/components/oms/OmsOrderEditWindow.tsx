import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useState, type FormEvent, type ReactElement } from 'react';

import { Button, Modal } from '@ds';

import { CompaniesApi } from '../../api/companies';
import { OmsApi, type OmsEditContext, type OmsEditResult, type OmsOrderDetail, type OmsStockInstruction } from '../../api/oms';
import { useAuth } from '../../auth/AuthContext';
import { QK } from '../../constants/query-keys';
import {
  nextSettlementDifference,
  nextSettlementNote,
  omsFormProblem,
  omsOrderEdit,
  omsValuesFromOrder,
  signedMoney,
  type OmsOrderFormValues,
} from '../../lib/oms-order-edit';
import { canSeeMoney } from '../../lib/rbac';
import { isArabicUi, tr } from '../../lib/ui-text';
import { TextField } from '../TextField';
import { formCurrency } from '../../../../shared/lib/order-form-currency';
import { useToast } from '../ToastProvider';
import { EditSaveAlert } from './EditSaveAlert';
import { OmsOrderFormFields, SectionHeading, useOmsFormStock, type OmsFormEdit } from './OmsOrderFormFields';
import { OmsStockMoves } from './OmsStockMoves';

type Loaded = { context: OmsEditContext; order: OmsOrderDetail };

/**
 * D-151 (owner 2026-12-20): the one edit window of an OMS order. Every Edit button opens it, in any order
 * status, on the same form as the creation page. It saves in EMDAD only, after one "are you sure" alert.
 */
export function OmsOrderEditWindow({
  orderId,
  onClose,
  onSaved,
}: {
  /** The window is open while this is set. */
  orderId: string | null;
  onClose: () => void;
  onSaved?: (order: OmsOrderDetail) => void;
}): ReactElement | null {
  const loaded = useQuery({
    queryKey: ['oms-order-edit', orderId],
    queryFn: async (): Promise<Loaded> => {
      // The version first: an edit saved in between then makes ours stale (refused), never overwritten.
      const context = await OmsApi.editContext(orderId!);
      return { context, order: await OmsApi.getOrder(orderId!) };
    },
    enabled: !!orderId,
    staleTime: Infinity,
    gcTime: 0,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
  if (!orderId) return null;
  if (!loaded.data || loaded.isFetching) {
    return (
      <Modal open onClose={onClose} title={tr('Edit order', 'تعديل الطلب')} widthClass="max-w-4xl">
        {loaded.isError && !loaded.isFetching ? (
          <div className="space-y-4">
            <p role="alert" className="text-sm text-status-danger-fg">
              {tr('Could not load the order.', 'تعذر تحميل الطلب.')} {(loaded.error as Error).message}
            </p>
            <div className="flex justify-end">
              <Button type="button" variant="secondary" onClick={() => void loaded.refetch()}>
                {tr('Try again', 'حاول مرة أخرى')}
              </Button>
            </div>
          </div>
        ) : (
          <p className="text-sm text-text-muted" aria-busy="true">{tr('Loading the order…', 'جارٍ تحميل الطلب…')}</p>
        )}
      </Modal>
    );
  }
  return (
    <EditForm
      key={loaded.dataUpdatedAt}
      loaded={loaded.data}
      onClose={onClose}
      onSaved={onSaved}
      onReload={() => void loaded.refetch()}
    />
  );
}

function EditForm({
  loaded: { context, order },
  onClose,
  onSaved,
  onReload,
}: {
  loaded: Loaded;
  onClose: () => void;
  onSaved?: (order: OmsOrderDetail) => void;
  onReload: () => void;
}): ReactElement {
  const toast = useToast();
  const qc = useQueryClient();
  const { user } = useAuth();
  const showMoney = canSeeMoney(user?.role);
  const currency = formCurrency(order.currency);
  const before = useMemo(() => omsValuesFromOrder(order), [order]);
  const [values, setValues] = useState(before);
  const update = (patch: Partial<OmsOrderFormValues>) => setValues((prev) => ({ ...prev, ...patch }));
  const [submitted, setSubmitted] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [stale, setStale] = useState(false);
  const [asking, setAsking] = useState(false);
  const [moves, setMoves] = useState<OmsStockInstruction[] | null>(null);

  const edit: OmsFormEdit = useMemo(
    () => ({
      outboundOrderId: order.linkedOutboundOrder?.id ?? order.outboundOrderId ?? undefined,
      products: order.lines.map((l) => ({
        id: l.productId,
        label: l.product ? `${l.product.sku} — ${l.product.name}` : l.productId,
        uom: l.product?.uom ?? '',
      })),
      ordered: new Map(order.lines.map((l) => [l.productId, Number(l.requestedQuantity)])),
      sent: context.stockStage === 'sent',
      needsStock: context.stockStage !== 'lines_only',
    }),
    [order, context.stockStage],
  );
  const stock = useOmsFormStock(values, edit);

  const companies = useQuery({ queryKey: QK.companies, queryFn: () => CompaniesApi.list(), staleTime: 10 * 60_000 });
  const clientName = companies.data?.find((c) => c.id === order.companyId)?.name ?? order.company?.name ?? '';

  // Product names come from the order, then from the loaded product list.
  const productName = (id: string) => {
    const known = edit.products.find((p) => p.id === id)?.label;
    if (known) return known;
    const lists = qc.getQueriesData<{ items?: Array<{ id: string; sku: string; name: string }> }>({ queryKey: QK.products });
    for (const [, data] of lists) {
      const p = data?.items?.find((x) => x.id === id);
      if (p) return `${p.sku} — ${p.name}`;
    }
    return id;
  };
  const { input, changes } = omsOrderEdit(before, values, productName, currency);
  const difference = showMoney ? nextSettlementDifference(before, values, context, currency) : null;

  // The warehouse sees where the units come from and go back to before saving.
  const preview = useQuery({
    queryKey: ['oms-line-stock-preview', order.id, input.lines],
    queryFn: () => OmsApi.previewLineStock(order.id, input.lines!),
    enabled: asking && !!input.lines && (context.stockStage === 'reserved' || context.stockStage === 'sent'),
    retry: false,
  });

  const save = useMutation({
    mutationFn: (note: string) =>
      OmsApi.update(order.id, { ...input, editVersion: context.editVersion, ...(note ? { editNote: note } : {}) }),
    onSuccess: (saved: OmsOrderDetail & OmsEditResult) => {
      setAsking(false);
      const next = nextSettlementNote(saved.editMoney, isArabicUi(), currency);
      toast.success([tr('Order updated.', 'تم تحديث الطلب.'), next].filter(Boolean).join(' '));
      void qc.invalidateQueries({ queryKey: QK.omsOrders });
      void qc.invalidateQueries({ queryKey: ['availability'] });
      onSaved?.(saved);
      // The staff still have units to take or put back: keep that list on screen.
      if (saved.stockInstructions?.length) setMoves(saved.stockInstructions);
      else onClose();
    },
    onError: (e: Error) => {
      setAsking(false);
      setStale(/Someone else edited this order/i.test(e.message));
      setError(e.message);
    },
  });

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    setSubmitted(true);
    setStale(false);
    const problem =
      omsFormProblem(values, before, currency) ??
      (stock.shortIds.size > 0
        ? tr('Not enough stock for one or more products.', 'لا يوجد مخزون كافٍ لمنتج واحد أو أكثر.')
        : null) ??
      (changes.length === 0 ? tr('Nothing was changed.', 'لم يتغير شيء.') : null);
    setError(problem);
    if (!problem) setAsking(true);
  };
  // The message sits at the top of a long form, so bring it into view.
  useEffect(() => {
    if (error) document.getElementById('oms-edit-error')?.scrollIntoView?.({ block: 'center' });
  }, [error]);

  const settledIn = context.money.settlementNumber ? ` (${context.money.settlementNumber})` : '';
  const title = `${tr('Edit order', 'تعديل الطلب')} ${order.orderNumber}`;
  if (moves) {
    return (
      <Modal open onClose={onClose} title={title} widthClass="max-w-4xl">
        <div className="space-y-4" data-testid="oms-saved-stock-moves">
          <OmsStockMoves instructions={moves} saved />
          <div className="flex justify-end border-t border-border-subtle pt-4">
            <Button type="button" onClick={onClose}>{tr('Done', 'تم')}</Button>
          </div>
        </div>
      </Modal>
    );
  }
  return (
    <>
      <Modal
        open
        onClose={onClose}
        title={title}
        widthClass="max-w-4xl"
        dismissOnOverlay={false}
        dismissOnEscape={!asking}
        footer={
          <>
            <Button type="submit" form="oms-edit-form" loading={save.isPending} data-testid="oms-edit-save">
              {tr('Save', 'حفظ')}
            </Button>
            <Button type="button" variant="secondary" onClick={onClose} disabled={save.isPending}>
              {tr('Cancel', 'إلغاء')}
            </Button>
          </>
        }
      >
        <form id="oms-edit-form" onSubmit={onSubmit} noValidate className="space-y-4" data-testid="oms-edit-window">
          {error ? (
            <div
              id="oms-edit-error"
              role="alert"
              className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-status-danger-border bg-status-danger-bg px-3 py-2 text-sm text-status-danger-fg"
            >
              <span>{error}</span>
              {stale ? (
                <Button type="button" size="sm" variant="secondary" onClick={onReload} data-testid="oms-edit-reload">
                  {tr('Reload the order', 'إعادة تحميل الطلب')}
                </Button>
              ) : null}
            </div>
          ) : null}
          <section className="ed-card ed-card-body space-y-5">
            <SectionHeading title={tr('Client', 'العميل')} />
            <TextField label={tr('Client', 'العميل')} value={clientName} readOnly disabled data-testid="oms-edit-client" />
          </section>
          <OmsOrderFormFields
            values={values}
            onChange={update}
            stock={stock}
            edit={edit}
            loading={save.isPending}
            submitted={submitted}
            showMoney={showMoney}
            currency={currency}
            liraFee={currency === 'SYP' ? { mayEdit: user?.role === 'super_admin', amount: order.shippingFeeLira, state: order.shippingFeeState } : undefined}
          />
        </form>
      </Modal>
      <EditSaveAlert
        open={asking}
        changes={changes}
        carrier={context.carrier}
        saving={save.isPending}
        onConfirm={(note) => save.mutate(note)}
        onClose={() => setAsking(false)}
      >
        {preview.data ? (
          <OmsStockMoves instructions={preview.data.instructions} shortages={preview.data.shortages} />
        ) : null}
        {difference != null ? (
          <div
            role="status"
            data-testid="edit-next-settlement"
            className="rounded-lg border border-border-subtle bg-surface-sunken px-3 py-2 text-sm text-text-body"
          >
            {tr(
              `This order is already settled${settledIn}. That settlement stays as it is; ${difference === 'after_saving' ? "the difference in SYP goes to the client's next settlement. You see the amount after you save" : `${signedMoney(difference, currency)} goes to the client's next settlement`}.`,
              `هذا الطلب تمت تسويته${settledIn}. تبقى تلك التسوية كما هي، ${difference === 'after_saving' ? 'ويُضاف الفرق بالليرة السورية إلى التسوية القادمة للعميل. يظهر المبلغ بعد الحفظ' : `ويُضاف \u2066${signedMoney(difference, currency)}\u2069 إلى التسوية القادمة للعميل`}.`,
            )}
          </div>
        ) : null}
      </EditSaveAlert>
    </>
  );
}
