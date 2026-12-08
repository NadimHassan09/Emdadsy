import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';

import { OmsApi, OmsReturnsApi } from '../../api/oms';
import { QK } from '../../constants/query-keys';
import {
  arrangeReturnCodBlock,
  buildReceiptPayload,
  initialReceiptRows,
  receiptFormError,
  receiptRemainder,
  receiptRowError,
  type ReceiptDisposition,
  type ReceiptRow,
} from '../../lib/m1-05-return-receipt';
import { Button } from '../Button';
import { Modal } from '../Modal';
import { useToast } from '../ToastProvider';
import { tr } from '../../lib/ui-text';

/**
 * M1-05 (D-129, D-134): "Confirm return receipt" with the good quantity per line.
 * Opens at full quantity; anything below expected is damaged and goes to quarantine (preselected) or
 * scrap. Bulk confirmation elsewhere keeps receiving everything, as before.
 */
export function ReturnReceiptModal({
  orderId,
  orderNumber,
  onClose,
  onDone,
}: {
  /** The order to receive; the modal is open while it is set. */
  orderId: string | null;
  orderNumber?: string | null;
  onClose: () => void;
  onDone?: () => void;
}) {
  const toast = useToast();
  const qc = useQueryClient();
  const [rows, setRows] = useState<ReceiptRow[]>([]);

  const returnQuery = useQuery({
    queryKey: ['m1-05-return-receipt', orderId],
    enabled: !!orderId,
    queryFn: async () => {
      const order = await OmsApi.getOrder(orderId!);
      const activeId = (order as { activeReturn?: { id?: string } | null }).activeReturn?.id;
      if (!activeId) throw new Error(tr('No return is awaiting warehouse receipt for this order.', 'لا يوجد مرتجع بانتظار استلام المستودع لهذا الطلب.'));
      return OmsReturnsApi.get(activeId);
    },
  });

  useEffect(() => {
    if (returnQuery.data) setRows(initialReceiptRows(returnQuery.data.lines ?? []));
  }, [returnQuery.data]);

  useEffect(() => {
    if (!orderId) setRows([]);
  }, [orderId]);

  const confirmMut = useMutation({
    mutationFn: () => OmsApi.confirmReturnReceipt(orderId!, buildReceiptPayload(rows)),
    onSuccess: () => {
      toast.success(tr('Return receipt confirmed and stock updated.', 'تم تأكيد استلام المرتجع وتحديث المخزون.'));
      void qc.invalidateQueries({ queryKey: QK.omsOrders });
      void qc.invalidateQueries({ queryKey: ['oms-returns'] });
      void qc.invalidateQueries({ queryKey: ['m1-05-return-receipt'] });
      onDone?.();
      onClose();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const formError = returnQuery.data ? receiptFormError(rows) : null;
  const update = (i: number, patch: Partial<ReceiptRow>) =>
    setRows((prev) => prev.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const damagedTotal = rows.reduce((t, r) => t + receiptRemainder(r), 0);

  return (
    <Modal
      open={!!orderId}
      onClose={() => !confirmMut.isPending && onClose()}
      title={orderNumber ? tr(`Confirm return receipt: ${orderNumber}`, `تأكيد استلام المرتجع: ${orderNumber}`) : tr('Confirm return receipt', 'تأكيد استلام المرتجع')}
      widthClass="max-w-2xl"
      footer={
        <>
          <Button
            type="button"
            data-testid="return-receipt-confirm"
            loading={confirmMut.isPending}
            disabled={!returnQuery.data || !!formError}
            onClick={() => confirmMut.mutate()}
          >{tr('Confirm receipt', 'تأكيد الاستلام')}</Button>
          <Button type="button" variant="secondary" disabled={confirmMut.isPending} onClick={onClose}>{tr('Cancel', 'إلغاء')}</Button>
        </>
      }
    >
      <div data-testid="return-receipt-dialog" className="space-y-3 text-sm">
        <p className="text-text-body">{tr('Enter how many units came back in good condition. The rest is recorded as damaged and goes to quarantine or scrap. The returned-order fee and the COD do not change.', 'أدخل عدد الوحدات التي عادت بحالة جيدة. يُسجل الباقي كتالف ويذهب إلى الحجر أو الإتلاف. لا تتغير رسوم الطلب المرتجع ولا الدفع عند الاستلام.')}</p>
        {returnQuery.isLoading ? <p className="text-text-muted">{tr('Loading the return…', 'جارٍ تحميل المرتجع…')}</p> : null}
        {returnQuery.error ? (
          <p className="text-danger-600">{(returnQuery.error as Error).message}</p>
        ) : null}
        {rows.length > 0 ? (
          <table className="ed-table ed-table-legacy">
            <thead>
              <tr>
                <th>{tr('Product', 'المنتج')}</th>
                <th className="ed-right ed-num">{tr('Expected', 'المتوقع')}</th>
                <th className="ed-right ed-num">{tr('Good', 'جيد')}</th>
                <th className="ed-right ed-num">{tr('Damaged', 'تالف')}</th>
                <th>{tr('Damaged units go to', 'الوحدات التالفة تذهب إلى')}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row, i) => {
                const remainder = receiptRemainder(row);
                const error = receiptRowError(row);
                return (
                  <tr key={row.lineId}>
                    <td>
                      <div className="font-medium text-text-strong">{row.name}</div>
                      <div className="font-mono text-xs text-text-muted">{row.sku}</div>
                    </td>
                    <td className="ed-right ed-num">{row.expected}</td>
                    <td className="ed-right ed-num">
                      <input
                        type="number"
                        min={0}
                        max={row.expected}
                        step="any"
                        aria-label={tr(`Good quantity for ${row.sku}`, `الكمية الجيدة لـ ${row.sku}`)}
                        data-testid={`return-receipt-good-${i}`}
                        className="w-20 rounded border border-border-subtle bg-surface-card px-2 py-1 text-end"
                        value={row.good}
                        onChange={(e) => update(i, { good: e.target.value })}
                      />
                      {error ? <div className="mt-1 text-xs text-danger-600">{error}</div> : null}
                    </td>
                    <td className="ed-right ed-num" data-testid={`return-receipt-remainder-${i}`}>
                      {remainder}
                    </td>
                    <td>
                      <select
                        aria-label={tr(`Damaged units of ${row.sku} go to`, `وحدات ${row.sku} التالفة تذهب إلى`)}
                        data-testid={`return-receipt-disposition-${i}`}
                        className="rounded border border-border-subtle bg-surface-card px-2 py-1 disabled:opacity-50"
                        value={row.disposition}
                        disabled={remainder <= 0}
                        onChange={(e) => update(i, { disposition: e.target.value as ReceiptDisposition })}
                      >
                        <option value="quarantine">{tr('Quarantine', 'الحجر')}</option>
                        <option value="scrap">{tr('Scrap', 'الإتلاف')}</option>
                      </select>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        ) : null}
        {damagedTotal > 0 && !formError ? (
          <p className="text-text-muted">
            {damagedTotal}{tr(' damaged unit(s) will be recorded and kept out of sellable stock.', ' وحدة تالفة ستُسجل وتُستبعد من المخزون القابل للبيع.')}</p>
        ) : null}
      </div>
    </Modal>
  );
}

/**
 * M1-05 (D-134): the one-click "Arrange return" for a Delivered order. Uses the existing express-return
 * service (a return for every unit still with the customer); the order becomes Return pending receipt.
 */
export function ArrangeReturnModal({
  order,
  onClose,
  onDone,
}: {
  order: { id: string; orderNumber?: string | null } | null;
  onClose: () => void;
  onDone?: () => void;
}) {
  const toast = useToast();
  const qc = useQueryClient();
  // D-010: list rows carry no COD status, so the dialog loads the order and refuses a locked COD.
  const orderQuery = useQuery({
    queryKey: ['m1-05-arrange-return', order?.id],
    enabled: !!order,
    queryFn: () => OmsApi.getOrder(order!.id),
  });
  const codBlock = orderQuery.data ? arrangeReturnCodBlock(orderQuery.data.codStatus) : null;
  const mut = useMutation({
    mutationFn: async () => {
      const res = await OmsReturnsApi.expressReturn({ omsOrderIds: [order!.id], reason: 'Arranged return' });
      if (!res.created?.length) {
        throw new Error(res.failed?.[0]?.error || tr('The return could not be arranged.', 'تعذر ترتيب المرتجع.'));
      }
      return res.created[0];
    },
    onSuccess: (created) => {
      toast.success(tr(`Return arranged (${created.returnNumber}). Stock is unchanged until the warehouse confirms receipt.`, `تم ترتيب المرتجع (${created.returnNumber}). لا يتغير المخزون حتى يؤكد المستودع الاستلام.`));
      void qc.invalidateQueries({ queryKey: QK.omsOrders });
      void qc.invalidateQueries({ queryKey: ['oms-returns'] });
      onDone?.();
      onClose();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  return (
    <Modal
      open={!!order}
      onClose={() => !mut.isPending && onClose()}
      title={order?.orderNumber ? tr(`Arrange return: ${order.orderNumber}`, `ترتيب مرتجع: ${order.orderNumber}`) : tr('Arrange return', 'ترتيب مرتجع')}
      footer={
        <>
          <Button
            type="button"
            data-testid="arrange-return-confirm"
            loading={mut.isPending}
            disabled={!orderQuery.data || !!codBlock}
            onClick={() => mut.mutate()}
          >{tr('Yes, arrange return', 'نعم، رتّب المرتجع')}</Button>
          <Button type="button" variant="secondary" disabled={mut.isPending} onClick={onClose}>{tr('Cancel', 'إلغاء')}</Button>
        </>
      }
    >
      {codBlock ? (
        <p className="text-sm text-danger-600" data-testid="arrange-return-blocked">
          {codBlock}
        </p>
      ) : (
        <>
          <p className="text-sm text-text-body">{tr('Arrange a return for every unit still with the customer?', 'هل تريد ترتيب مرتجع لكل وحدة لا تزال لدى العميل؟')}</p>
          <p className="mt-2 text-sm text-text-muted">{tr('The order becomes Return pending receipt. Stock changes only when the warehouse confirms receipt.', 'يصبح الطلب «مرتجع بانتظار الاستلام». لا يتغير المخزون إلا عند تأكيد المستودع الاستلام.')}</p>
        </>
      )}
      {orderQuery.error ? (
        <p className="mt-2 text-sm text-danger-600">{(orderQuery.error as Error).message}</p>
      ) : null}
    </Modal>
  );
}
