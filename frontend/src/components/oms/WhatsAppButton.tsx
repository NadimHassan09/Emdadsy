import { whatsAppButtonProps, type WhatsAppOrderInput } from '../../lib/whatsapp-link';

/** M2-03: opens WhatsApp with the prepared Arabic message for this order's recipient. */
export function WhatsAppButton({ order }: { order: WhatsAppOrderInput }) {
  const isArabic =
    typeof window !== 'undefined' &&
    (window.localStorage.getItem('wms-ui-language') === 'AR' || document.documentElement.dir === 'rtl');
  const p = whatsAppButtonProps(order, isArabic);
  const base =
    'ms-2 inline-flex h-7 w-7 items-center justify-center rounded-md border border-border align-middle transition';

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

  return (
    <a
      href={p.href}
      target={p.target}
      rel={p.rel}
      className={`${base} text-emerald-600 hover:bg-surface-hover dark:text-emerald-400`}
      title={p.title}
      aria-label={p.label}
    >
      <i className="fa-brands fa-whatsapp text-base" aria-hidden="true" />
    </a>
  );
}
