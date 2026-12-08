import { useEffect, useState } from 'react';

import { ProductsApi, type ProductLot } from '../api/products';
import { useWmsTranslation } from '../lib/ui-i18n';
import { MODAL_CANCEL_BUTTON_CLASS } from '../lib/modal-button-styles';
import { Button } from './Button';
import { Modal } from './Modal';
import { useToast } from './ToastProvider';

interface ProductLabelModalProps {
  open: boolean;
  onClose: () => void;
  product: { id: string; name: string; sku: string } | null;
}

/** Print the product identification label: for the product, or for one of its lots. */
export function ProductLabelModal({ open, onClose, product }: ProductLabelModalProps) {
  const { t } = useWmsTranslation();
  const toast = useToast();
  const [lots, setLots] = useState<ProductLot[]>([]);
  const [lotId, setLotId] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open || !product) return;
    let cancelled = false;
    setLotId('');
    setLots([]);
    ProductsApi.listLots(product.id)
      .then((rows) => {
        if (!cancelled) setLots(rows);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [open, product]);

  if (!product) return null;

  const print = async () => {
    setBusy(true);
    try {
      await ProductsApi.downloadLabel(product.id, lotId || undefined);
      onClose();
    } catch (err) {
      toast.error(
        err instanceof Error && err.message
          ? err.message
          : t(['Could not create the label.', 'تعذر إنشاء الملصق.']),
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={`${t(['Print label', 'طباعة ملصق'])} · ${product.sku}`}
      widthClass="max-w-md"
      footer={
        <>
          <Button variant="danger" className={MODAL_CANCEL_BUTTON_CLASS} type="button" onClick={onClose} disabled={busy}>
            {t(['Cancel', 'إلغاء'])}
          </Button>
          <Button type="button" onClick={() => void print()} loading={busy} disabled={busy}>
            {t(['Print label', 'طباعة ملصق'])}
          </Button>
        </>
      }
    >
      <p className="mb-3 text-sm text-text-muted">{product.name}</p>
      {lots.length > 0 ? (
        <label className="block text-sm">
          <span className="mb-1 block font-medium">{t(['Label for', 'الملصق لـ'])}</span>
          <select
            aria-label={t(['Label for', 'الملصق لـ'])}
            className="w-full rounded-md border border-border-subtle bg-surface-panel px-3 py-2"
            value={lotId}
            onChange={(e) => setLotId(e.target.value)}
          >
            <option value="">{t(['Product only (no lot)', 'المنتج فقط (بدون دفعة)'])}</option>
            {lots.map((l) => (
              <option key={l.id} value={l.id}>
                {l.lotNumber}
                {l.expiryDate ? ` · ${l.expiryDate.slice(0, 10)}` : ''}
              </option>
            ))}
          </select>
        </label>
      ) : null}
    </Modal>
  );
}
