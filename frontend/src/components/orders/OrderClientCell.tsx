import { adminMediaSrc } from '../../lib/admin-media';

/** Client name with its logo (or the first letter) in a small round avatar; design system v5 table cell. */
export function OrderClientCell({ name, logoUrl }: { name?: string | null; logoUrl?: string | null }) {
  const logoSrc = adminMediaSrc(logoUrl);
  const label = name?.trim() || '—';
  return (
    <span className="ed-row" style={{ gap: 'var(--ed-space-2)', flexWrap: 'nowrap', minWidth: 0 }}>
      <span className="ed-avatar" aria-hidden="true">
        {logoSrc ? <img src={logoSrc} alt="" /> : label.charAt(0).toUpperCase()}
      </span>
      <span className="ed-cell-main">{label}</span>
    </span>
  );
}
