import { useState } from 'react';

import {
  appendWhatsAppLine,
  buildWhatsAppMessage,
  buildWhatsAppUrl,
  whatsAppButtonProps,
  whatsAppDigitsForOrder,
  whatsAppInsertOptions,
  type WhatsAppOrderInput,
} from '../../lib/whatsapp-link';
import { Button } from '../Button';
import { Modal } from '../Modal';

/** M2-03: opens an editable WhatsApp message (prefilled with the standard Arabic text) for this order's recipient. */
export function WhatsAppButton({ order }: { order: WhatsAppOrderInput }) {
  const isArabic =
    typeof window !== 'undefined' &&
    (window.localStorage.getItem('wms-ui-language') === 'AR' || document.documentElement.dir === 'rtl');
  const t = (en: string, ar: string) => (isArabic ? ar : en);
  const p = whatsAppButtonProps(order, isArabic);
  const base =
    'ms-2 inline-flex h-7 w-7 items-center justify-center rounded-md border border-border align-middle transition';

  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');

  if (p.disabled) {
    return (
      <span
        role="img"
        className={`${base} cursor-not-allowed text-text-faint opacity-60`}
        title={p.title}
        aria-label={p.title}
      >
        <i className="fa-brands fa-whatsapp text-base" aria-hidden="true" />
      </span>
    );
  }

  const defaultText = buildWhatsAppMessage(order);
  const inserts = whatsAppInsertOptions(order, isArabic);

  const send = () => {
    const digits = whatsAppDigitsForOrder(order);
    if (!digits || !text.trim()) return;
    window.open(buildWhatsAppUrl(digits, text), '_blank', 'noopener,noreferrer');
    setOpen(false);
  };

  return (
    <>
      <button
        type="button"
        onClick={() => {
          setText(defaultText);
          setOpen(true);
        }}
        className={`${base} text-emerald-600 hover:bg-surface-hover dark:text-emerald-400`}
        title={p.title}
        aria-label={p.label}
      >
        <i className="fa-brands fa-whatsapp text-base" aria-hidden="true" />
      </button>
      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title={t('WhatsApp message', 'رسالة واتساب')}
        widthClass="max-w-xl"
        footer={
          <div className="flex flex-wrap justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setOpen(false)}>
              {t('Cancel', 'إلغاء')}
            </Button>
            <Button type="button" variant="secondary" onClick={() => setText(defaultText)}>
              {t('Reset to default', 'استعادة الافتراضي')}
            </Button>
            <Button type="button" onClick={send} disabled={!text.trim()}>
              {t('Send via WhatsApp', 'إرسال عبر واتساب')}
            </Button>
          </div>
        }
      >
        <textarea
          dir="auto"
          aria-label={t('WhatsApp message', 'رسالة واتساب')}
          className="h-56 w-full rounded-md border border-border bg-surface p-2 text-sm text-text-body"
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
        {inserts.length ? (
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <span className="text-xs text-text-muted">{t('Insert', 'إدراج')}:</span>
            {inserts.map((o) => (
              <button
                key={o.key}
                type="button"
                className="rounded-full border border-border px-2 py-0.5 text-xs text-text-body hover:bg-surface-hover"
                onClick={() => setText((cur) => appendWhatsAppLine(cur, o.line))}
              >
                {o.label}
              </button>
            ))}
          </div>
        ) : null}
      </Modal>
    </>
  );
}
