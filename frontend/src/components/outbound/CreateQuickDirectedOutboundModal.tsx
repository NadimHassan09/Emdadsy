import { useId, useState } from 'react';

import { Button, Field, IconButton, Input, Select } from '@ds5';

import type {
  QuickDirectedOutboundInput,
  QuickDirectedOutboundReasonCode,
} from '../../api/outbound';
import { BarcodeScanModal } from '../BarcodeScanModal';
import { Modal } from '../Modal';
import { QUICK_DIRECTED_REASON_OPTIONS } from '../../lib/quick-directed-outbound';
import { useWmsTranslation } from '../../lib/ui-i18n';

export function CreateQuickDirectedOutboundModal({
  open,
  onClose,
  loading,
  onSubmit,
}: {
  open: boolean;
  onClose: () => void;
  loading?: boolean;
  onSubmit: (input: Omit<QuickDirectedOutboundInput, 'warehouseId'>) => void;
}) {
  const { t, isArabic } = useWmsTranslation();
  const [productCode, setProductCode] = useState('');
  const [quantity, setQuantity] = useState('1');
  const [reasonCode, setReasonCode] = useState<QuickDirectedOutboundReasonCode>('consumption');
  const [scanOpen, setScanOpen] = useState(false);
  const uid = useId();

  function reset() {
    setProductCode('');
    setQuantity('1');
    setReasonCode('consumption');
    setScanOpen(false);
  }

  function handleClose() {
    if (!loading) {
      reset();
      onClose();
    }
  }

  function handleSubmit() {
    const qty = Number(quantity);
    if (!Number.isFinite(qty) || qty <= 0) {
      return;
    }
    const code = productCode.trim();
    if (!code) return;
    onSubmit({ productCode: code, quantity: qty, reasonCode });
  }

  const reasonOptions = QUICK_DIRECTED_REASON_OPTIONS.map((option) => ({
    value: option.value,
    label: isArabic ? option.labelAr : option.labelEn,
  }));

  return (
    <>
      <Modal
        open={open}
        onClose={handleClose}
        title={t(['New quick outbound', 'إخراج سريع جديد'])}
        widthClass="max-w-lg"
        footer={
          <div className="ed-row" style={{ justifyContent: 'flex-end' }}>
            <Button type="button" onClick={handleClose} disabled={loading}>
              {t(['Cancel', 'إلغاء'])}
            </Button>
            <Button
              type="button"
              variant="primary"
              icon="check"
              onClick={handleSubmit}
              disabled={loading || !productCode.trim() || !quantity.trim()}
            >
              {t(['Confirm outbound', 'تأكيد الإخراج'])}
            </Button>
          </div>
        }
      >
        <div className="ed-stack">
          <Field label={t(['Barcode / SKU', 'الباركود / SKU'])} htmlFor={`${uid}-code`}>
            <div className="ed-row" style={{ flexWrap: 'nowrap' }}>
              <Input
                id={`${uid}-code`}
                value={productCode}
                onChange={(event) => setProductCode(event.target.value)}
                placeholder={t(['Scan or type barcode / SKU', 'امسح أو اكتب الباركود / SKU'])}
              />
              <IconButton
                icon="scan"
                outline
                label={t(['Scan product', 'مسح المنتج'])}
                onClick={() => setScanOpen(true)}
              />
            </div>
          </Field>
          <Field label={t(['Quantity', 'الكمية'])} htmlFor={`${uid}-qty`}>
            <Input
              id={`${uid}-qty`}
              type="number"
              min="1"
              step="1"
              value={quantity}
              onChange={(event) => setQuantity(event.target.value)}
            />
          </Field>
          <Field label={t(['Reason', 'سبب الإخراج'])} htmlFor={`${uid}-reason`}>
            <Select
              id={`${uid}-reason`}
              value={reasonCode}
              onChange={(event) => setReasonCode(event.target.value as QuickDirectedOutboundReasonCode)}
            >
              {reasonOptions.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </Select>
          </Field>
        </div>
      </Modal>

      <BarcodeScanModal
        open={scanOpen}
        onClose={() => setScanOpen(false)}
        onScan={(code) => {
          setProductCode(code.trim());
          setScanOpen(false);
        }}
      />
    </>
  );
}
