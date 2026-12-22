/**
 * Emdad v5 design system, React port for the admin app.
 *
 * Same components, class names and rules as the design-system artifact (components/bundle.js). The look
 * lives only in ds5.css, generated from the design system: pages compose these components and never
 * restyle them with utility classes. Rules carried here:
 * - one primary button per view; lucide icons only (16px, 18px in icon buttons), named from icons.ts;
 * - status only as a pill with words; one border level; sentence-case labels;
 * - filters apply on change; destructive menu items last, after a divider, in red;
 * - motion only on colour, opacity and transform, under 300ms, reduced motion respected (in the CSS).
 */
import {
  forwardRef,
  Fragment,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type CSSProperties,
  type InputHTMLAttributes,
  type ReactNode,
  type SelectHTMLAttributes,
} from 'react';
import { createPortal } from 'react-dom';

import { DIRECTIONAL_ICONS, ICONS, type IconName } from './icons';

export function cx(...parts: Array<string | false | null | undefined>): string {
  return parts.filter(Boolean).join(' ');
}

/* ---------------- Icon ---------------- */

export function Icon({ name, size = 16, className }: { name: IconName; size?: 16 | 18; className?: string }) {
  const Svg = ICONS[name];
  return (
    <Svg
      className={cx('ed-icon', size === 18 && 'ed-icon-18', DIRECTIONAL_ICONS.has(name) && 'ed-flip', className)}
      strokeWidth={1.5}
      aria-hidden="true"
      focusable="false"
    />
  );
}

/* ---------------- Anchored layers (menus, popovers) ---------------- */

export type LayerAlign = 'start' | 'end';

/**
 * Places a layer (menu, popover) in a fixed position next to its button, above everything, so no scroll
 * container clips it. It follows the button on scroll and resize, flips above when there is no room below,
 * and closes on Escape (focus back to the button) or a press outside. Arrow keys move between menu items.
 */
export function useAnchoredLayer({
  open,
  onClose,
  anchorRef,
  layerRef,
  align = 'end',
  side = 'below',
  anchorKey,
}: {
  open: boolean;
  onClose: () => void;
  anchorRef: { current: HTMLElement | null };
  layerRef: { current: HTMLElement | null };
  align?: LayerAlign;
  side?: 'below' | 'above';
  /** Changes when the layer moves to another button, so it is placed again. */
  anchorKey?: string;
}): { top: number; left: number } | null {
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  const place = useCallback(() => {
    // An anchor that left the page (a filter tag whose value was emptied) keeps the layer where it is.
    if (!anchorRef.current?.isConnected) return;
    const b = anchorRef.current.getBoundingClientRect();
    const m = layerRef.current;
    const w = m?.offsetWidth ?? 200;
    const h = m?.offsetHeight ?? 0;
    const rtl = document.documentElement.dir === 'rtl';
    const atStart = (align === 'start') !== rtl;
    let left = atStart ? b.left : b.right - w;
    left = Math.max(8, Math.min(left, window.innerWidth - w - 8));
    let top = side === 'above' ? b.top - h - 6 : b.bottom + 6;
    if (side === 'below' && h && top + h > window.innerHeight - 8) top = Math.max(8, b.top - h - 6);
    if (side === 'above' && top < 8) top = Math.min(b.bottom + 6, window.innerHeight - h - 8);
    setPos({ top, left });
  }, [anchorRef, layerRef, align, side]);

  useLayoutEffect(() => {
    if (open) place();
    else setPos(null);
  }, [open, place, anchorKey]);

  useEffect(() => {
    if (!open) return;
    const close = (ev: Event) => {
      const t = ev.target as Node | null;
      if (t && (layerRef.current?.contains(t) || anchorRef.current?.contains(t))) return;
      closeRef.current();
    };
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        closeRef.current();
        anchorRef.current?.focus();
      }
      if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') {
        const list = Array.from(
          layerRef.current?.querySelectorAll<HTMLElement>('[role="menuitem"]:not([disabled]), [role="menuitemradio"]:not([disabled])') ?? [],
        );
        if (!list.length) return;
        ev.preventDefault();
        const i = list.indexOf(document.activeElement as HTMLElement);
        const next = ev.key === 'ArrowDown' ? (i + 1) % list.length : (i - 1 + list.length) % list.length;
        list[next]?.focus();
      }
    };
    const follow = () => place();
    window.addEventListener('pointerdown', close);
    window.addEventListener('keydown', onKey);
    window.addEventListener('resize', follow);
    window.addEventListener('scroll', follow, true);
    return () => {
      window.removeEventListener('pointerdown', close);
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('resize', follow);
      window.removeEventListener('scroll', follow, true);
    };
  }, [open, place, anchorRef, layerRef]);

  return pos;
}

/* ---------------- Buttons ---------------- */

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger';

export type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: ButtonVariant;
  size?: 'md' | 'sm';
  icon?: IconName;
  iconRight?: IconName;
  /** Tinted, colour-coded action (scan and bulk actions). The page's one primary stays `variant="primary"`. */
  tone?: Tone;
};

export function Button({ variant = 'secondary', size = 'md', icon, iconRight, tone, className, children, type = 'button', ...rest }: ButtonProps) {
  return (
    <button
      type={type}
      {...rest}
      data-tone={tone}
      className={cx('ed-btn', variant !== 'secondary' && `ed-btn-${variant}`, size === 'sm' && 'ed-btn-sm', className)}
    >
      {icon ? <Icon name={icon} /> : null}
      {children}
      {iconRight ? <Icon name={iconRight} /> : null}
    </button>
  );
}

/** Buttons that belong together (one action, several targets). */
export function ButtonGroup({ children, label }: { children: ReactNode; label?: string }) {
  return (
    <div className="ed-btn-group" role="group" aria-label={label}>
      {children}
    </div>
  );
}

export type IconButtonProps = Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children'> & {
  icon: IconName;
  /** Accessible name; also the tooltip. Required: an icon button always says what it does. */
  label: string;
  outline?: boolean;
  /** Filled emerald (the send button of a chat). Counts as the view's one primary. */
  primary?: boolean;
  size?: 'md' | 'sm';
  count?: number;
};

export const IconButton = forwardRef<HTMLButtonElement, IconButtonProps>(function IconButton(
  { icon, label, outline, primary, size = 'md', count, className, type = 'button', ...rest },
  ref,
) {
  return (
    <button
      ref={ref}
      type={type}
      aria-label={label}
      title={label}
      {...rest}
      className={cx('ed-iconbtn', outline && 'ed-iconbtn-outline', primary && 'ed-iconbtn-primary', size === 'sm' && 'ed-iconbtn-sm', className)}
    >
      <Icon name={icon} size={18} />
      {count ? <span className="ed-count">{count > 99 ? '99+' : count}</span> : null}
    </button>
  );
});

/* ---------------- Amounts and time ---------------- */

export type Owes = 'client_owes_emdad' | 'emdad_owes_client' | 'even';

/**
 * Who owes whom, said in words (design system "BalanceAmount"): the amount is always positive, red when the
 * client owes Emdad, green when Emdad owes the client, muted when nothing is owed.
 */
export function BalanceAmount({
  amount,
  owes,
  who,
  compact,
  align,
  testId,
}: {
  amount: ReactNode;
  owes: Owes;
  /** The sentence ("Client owes Emdad"); dropped when `compact`. */
  who?: ReactNode;
  compact?: boolean;
  align?: 'start' | 'end';
  testId?: string;
}) {
  const kind = owes === 'client_owes_emdad' ? 'owes-emdad' : owes === 'emdad_owes_client' ? 'owes-client' : 'even';
  return (
    <span className={cx('ed-amount', `ed-amount-${kind}`)} style={align === 'end' ? { alignItems: 'flex-end' } : undefined} data-testid={testId}>
      <span className="ed-amount-value ed-num">{amount}</span>
      {!compact && who ? <span className="ed-amount-who">{who}</span> : null}
    </span>
  );
}

/** Anything under a week shows as relative time ("3 days ago"); older shows the date. */
export function relativeTime(iso: string | null | undefined, isArabic: boolean): string {
  if (!iso) return '—';
  const at = new Date(iso);
  const ms = at.getTime();
  if (Number.isNaN(ms)) return '—';
  const diff = (ms - Date.now()) / 1000;
  const abs = Math.abs(diff);
  const rtf = new Intl.RelativeTimeFormat(isArabic ? 'ar' : 'en', { numeric: 'auto', style: 'short' });
  if (abs < 60) return rtf.format(0, 'second');
  if (abs < 3600) return rtf.format(Math.round(diff / 60), 'minute');
  if (abs < 86400) return rtf.format(Math.round(diff / 3600), 'hour');
  if (abs < 7 * 86400) return rtf.format(Math.round(diff / 86400), 'day');
  return formatDate(iso, isArabic);
}

export function formatDate(iso: string | null | undefined, isArabic: boolean): string {
  if (!iso) return '—';
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return '—';
  return at.toLocaleDateString(isArabic ? 'ar' : 'en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
}

/** Summary strip: a few labelled figures in one bordered row. */
export function SummaryStrip({ items, testId, label }: { items: { key: string; label: ReactNode; value: ReactNode; tone?: 'red' | 'green'; sub?: ReactNode; testId?: string }[]; testId?: string; label?: string }) {
  return (
    <div className="ed-strip ed-strip-auto" data-testid={testId} role="group" aria-label={label}>
      {items.map((it) => (
        <div key={it.key}>
          <span>{it.label}</span>
          <b className={it.tone ? `ed-${it.tone}` : undefined} data-testid={it.testId}>
            {it.value}
          </b>
          {it.sub ? <small className="ed-strip-sub">{it.sub}</small> : null}
        </div>
      ))}
    </div>
  );
}

/* ---------------- Status ---------------- */

export type Tone = 'success' | 'info' | 'warning' | 'danger' | 'violet' | 'orange' | 'neutral' | 'blue' | 'teal' | 'fuchsia';

/** Status mapping kept from shared/design-system-next/lib/statusMeta.ts (same as the artifact). */
const STATUS_TONE: Record<string, Tone> = {
  delivered: 'success', paid: 'success', settled: 'success', active: 'success', completed: 'success',
  out_for_delivery: 'info', ready_to_ship: 'info', confirmed: 'info', shipped: 'info',
  pending: 'warning', pending_approval: 'warning', processing: 'warning', picking: 'warning', packing: 'warning', on_hold: 'warning',
  cancelled: 'danger', rejected: 'danger', failed: 'danger', failed_delivery: 'danger',
  return_pending_receipt: 'violet',
  returned: 'orange', partially_received: 'orange',
  draft: 'neutral', archived: 'neutral',
};

export function toneFor(status: string | null | undefined): Tone {
  return STATUS_TONE[String(status ?? '').toLowerCase().replace(/[\s-]+/g, '_')] ?? 'neutral';
}

export function StatusPill({ status, tone, children, title, icon }: { status?: string; tone?: Tone; children?: ReactNode; title?: string; icon?: IconName }) {
  const t = tone ?? toneFor(status);
  const label = children ?? String(status ?? '').replace(/[_-]+/g, ' ');
  return (
    <span className={cx('ed-pill', `ed-tone-${t}`)} title={title}>
      {/* A flag beside a status can carry its own icon, so it never reads as a second status. */}
      {icon ? <Icon name={icon} className="ed-pill-icon" /> : <span className="ed-pill-dot" aria-hidden="true" />}
      {label}
    </span>
  );
}

/* ---------------- Page ---------------- */

export function Page({ children, flush = true }: { children: ReactNode; flush?: boolean }) {
  return <div className={cx('ed-scope', 'ed-page', flush && 'ed-page-flush')}>{children}</div>;
}

export function PageHead({ title, subtitle, actions }: { title: ReactNode; subtitle?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="ed-page-head">
      <div>
        <h1 className="ed-page-title">{title}</h1>
        {subtitle ? <p className="ed-page-sub">{subtitle}</p> : null}
      </div>
      {actions ? <div className="ed-page-actions">{actions}</div> : null}
    </div>
  );
}

/* ---------------- Alert ---------------- */

export function Alert({ tone = 'warning', title, children, testId }: { tone?: Tone; title?: ReactNode; children?: ReactNode; testId?: string }) {
  return (
    <div className={cx('ed-alert', `ed-tone-${tone}`)} role="alert" data-testid={testId}>
      <Icon name={tone === 'danger' ? 'circle-alert' : 'alert'} />
      <div className="ed-alert-body">
        {title ? <div className="ed-alert-title">{title}</div> : null}
        {children}
      </div>
    </div>
  );
}

/* ---------------- Fields ---------------- */

export function Field({ label, htmlFor, help, error, children }: { label?: ReactNode; htmlFor?: string; help?: ReactNode; error?: ReactNode; children: ReactNode }) {
  return (
    <div className="ed-field">
      {label ? (
        <label className="ed-label" htmlFor={htmlFor}>
          {label}
        </label>
      ) : null}
      {children}
      {error ? <span className="ed-error">{error}</span> : help ? <span className="ed-help">{help}</span> : null}
    </div>
  );
}

export function Input({ icon, invalid, size = 'md', className, ...rest }: Omit<InputHTMLAttributes<HTMLInputElement>, 'size'> & { icon?: IconName; invalid?: boolean; size?: 'md' | 'sm' }) {
  const input = (
    <input
      {...rest}
      aria-invalid={invalid ? 'true' : rest['aria-invalid']}
      className={cx('ed-input', size === 'sm' && 'ed-input-sm', invalid && 'ed-invalid', className)}
    />
  );
  if (!icon) return input;
  return (
    <div className="ed-input-icon">
      <Icon name={icon} />
      {input}
    </div>
  );
}

export function Select({ size = 'md', className, children, ...rest }: Omit<SelectHTMLAttributes<HTMLSelectElement>, 'size'> & { size?: 'md' | 'sm' }) {
  return (
    <select {...rest} className={cx('ed-select', size === 'sm' && 'ed-select-sm', className)}>
      {children}
    </select>
  );
}

/* ---------------- Filter bar ---------------- */

export type FilterChip = { key: string; label: string; value: string; onRemove: () => void };

/**
 * One row: search + up to 3 quick filters + More filters. Active filters show as removable chips with
 * "Reset all" and the result count. Filters apply on change: there is no Apply button.
 *
 * Phones (owner 2026-12-16, clients use the system mostly on a phone): the bar was taller than the status
 * cards. Below 640px only the search and one row [Filters (n)] [actions] show; the quick filters and More
 * filters open from the Filters button. Active filters stay visible as chips, so nothing hides silently.
 * Desktop is unchanged (the button is hidden there and the filters always show).
 */
export function FilterBar({
  search,
  quick,
  moreLabel = (typeof document !== 'undefined' && document.documentElement.dir === 'rtl') ? 'المزيد من الفلاتر' : 'More filters',
  moreCount,
  onMore,
  right,
  chips = [],
  resetLabel = (typeof document !== 'undefined' && document.documentElement.dir === 'rtl') ? 'إعادة ضبط الكل' : 'Reset all',
  onResetAll,
  resultCount,
  removeLabel = (label: string) => `Remove ${label} filter`,
  resetTestId,
  filtersLabel,
  chipEditors = {},
}: {
  /** Omit when the list has no free-text search. */
  search?: { value: string; onChange: (v: string) => void; placeholder: string; label: string };
  quick?: ReactNode;
  moreLabel?: string;
  moreCount?: number;
  onMore?: () => void;
  right?: ReactNode;
  chips?: FilterChip[];
  resetLabel?: string;
  onResetAll?: () => void;
  resultCount?: ReactNode;
  removeLabel?: (label: string) => string;
  resetTestId?: string;
  /** Label of the phone-only button that opens the filters. Default: Filters / الفلاتر. */
  filtersLabel?: string;
  /**
   * P-005 (D-157): by chip key, the control of that filter alone. Its tag becomes a button that opens the control at
   * the tag, so changing one filter never needs the More filters panel. `close` closes it (after a pick).
   */
  chipEditors?: Record<string, (close: () => void) => ReactNode>;
}) {
  const [filtersOpen, setFiltersOpen] = useState(false);
  const filtersId = useId();
  const hasFilters = Boolean(quick || onMore);
  const rtl = typeof document !== 'undefined' && document.documentElement.dir === 'rtl';
  const activeCount = chips.length;
  const [editing, setEditing] = useState<{ key: string; label: string } | null>(null);
  const editingTagRef = useRef<HTMLElement | null>(null);
  const editorRef = useRef<HTMLDivElement>(null);
  const editorId = useId();
  const closeEditor = useCallback(() => setEditing(null), []);
  // Closed from inside (a pick, a key): the focus goes back to the tag.
  const finishEditor = useCallback(() => {
    setEditing(null);
    if (editingTagRef.current?.isConnected) editingTagRef.current.focus();
  }, []);
  const editorPos = useAnchoredLayer({
    open: editing != null,
    onClose: closeEditor,
    anchorRef: editingTagRef,
    layerRef: editorRef,
    align: 'start',
    anchorKey: editing ? `${editing.key}|${chips.some((c) => c.key === editing.key)}` : undefined,
  });
  useEffect(() => {
    if (!editing) return;
    editorRef.current?.querySelector<HTMLElement>('input, select, button')?.focus();
    const onFocusIn = (e: FocusEvent) => {
      const t = e.target as Node;
      if (!editorRef.current?.contains(t) && !editingTagRef.current?.contains(t)) closeEditor();
    };
    document.addEventListener('focusin', onFocusIn);
    return () => document.removeEventListener('focusin', onFocusIn);
  }, [editing, closeEditor]);
  return (
    <div className="ed-filterbar" role="search" data-filters-open={filtersOpen ? 'true' : 'false'}>
      <div className="ed-filter-row">
        {search ? (
          <Input
            icon="search"
            value={search.value}
            onChange={(e) => search.onChange(e.target.value)}
            placeholder={search.placeholder}
            aria-label={search.label}
          />
        ) : null}
        {hasFilters ? (
          <Button
            className="ed-filter-toggle"
            icon="sliders"
            aria-expanded={filtersOpen}
            aria-controls={filtersId}
            onClick={() => setFiltersOpen((v) => !v)}
          >
            {filtersLabel ?? (rtl ? 'الفلاتر' : 'Filters')}
            {activeCount ? <span className="ed-tab-count">{activeCount}</span> : null}
          </Button>
        ) : null}
        {hasFilters ? (
          <div id={filtersId} className="ed-filter-quick">
            {quick}
            {onMore ? (
              <Button icon="sliders" onClick={onMore} aria-haspopup="dialog">
                {moreLabel}
                {moreCount ? <span className="ed-tab-count">{moreCount}</span> : null}
              </Button>
            ) : null}
          </div>
        ) : null}
        {/* Active filters sit on the same row: choosing one must not push the page down. */}
        {chips.length ? (
          <div className="ed-chips">
            {chips.map((c) => (
              <span key={c.key} className="ed-chip" title={`${c.label}: ${c.value}`}>
                {chipEditors[c.key] ? (
                  <button
                    type="button"
                    // A tag emptied and filled again is a new button: the filter stays tied to it.
                    ref={editing?.key === c.key ? (el) => void (el && (editingTagRef.current = el)) : undefined}
                    className="ed-chip-edit"
                    aria-haspopup="dialog"
                    aria-expanded={editing?.key === c.key}
                    aria-controls={editing?.key === c.key ? editorId : undefined}
                    onClick={(e) => {
                      editingTagRef.current = e.currentTarget;
                      setEditing(editing?.key === c.key ? null : { key: c.key, label: c.label });
                    }}
                  >
                    <span className="ed-chip-text">{c.label}: <b>{c.value}</b></span>
                    <Icon name="chevron-down" />
                  </button>
                ) : (
                  <span className="ed-chip-text">{c.label}: <b>{c.value}</b></span>
                )}
                <button
                  type="button"
                  className="ed-chip-x"
                  aria-label={removeLabel(c.label)}
                  onClick={() => {
                    closeEditor();
                    c.onRemove();
                  }}
                >
                  <Icon name="x" />
                </button>
              </span>
            ))}
            {onResetAll ? (
              <button type="button" className="ed-textbtn" data-testid={resetTestId} onClick={() => { closeEditor(); onResetAll(); }}>
                {resetLabel}
              </button>
            ) : null}
            {resultCount != null ? <span className="ed-result-count ed-num">{resultCount}</span> : null}
          </div>
        ) : null}
        <span className="ed-filter-spacer" />
        {right}
      </div>
      {editing && chipEditors[editing.key]
        ? createPortal(
            <div
              ref={editorRef}
              id={editorId}
              role="dialog"
              aria-label={editing.label}
              className="ed-popover ed-scope ed-chip-editor"
              style={{ top: editorPos?.top ?? -9999, left: editorPos?.left ?? -9999 }}
              onKeyDown={(e) => {
                // Filters apply as they change, so Enter only closes. The client list uses Enter to pick.
                const el = e.target as HTMLElement;
                const clientList = el.getAttribute('role') === 'combobox';
                if (e.key === 'Enter' && el.tagName === 'INPUT' && !clientList) finishEditor();
                // The client list is the only control of its filter: Tab leaves it for the tag.
                if (e.key === 'Tab' && clientList) {
                  e.preventDefault();
                  finishEditor();
                }
              }}
            >
              {chipEditors[editing.key](finishEditor)}
            </div>,
            document.body,
          )
        : null}
    </div>
  );
}

/* ---------------- Pill tabs ---------------- */

export type PillTabItem = {
  value: string;
  label: ReactNode;
  count?: number | null;
  title?: string;
  /** An icon before the words, in the tone's colour. */
  icon?: IconName;
  /** A pill that asks for attention: its icon, and the pill itself when selected, take the tone's colour. */
  tone?: Tone;
};

/**
 * Status strip. `mode="toggle"` (default) renders toggle buttons with aria-pressed, for filters that
 * change the list below; `mode="tabs"` renders a tablist for switching views.
 */
export function PillTabs({
  label,
  items,
  value,
  onChange,
  size = 'md',
  mode = 'toggle',
}: {
  label: string;
  items: PillTabItem[];
  value: string;
  onChange: (value: string) => void;
  size?: 'md' | 'sm';
  mode?: 'toggle' | 'tabs';
}) {
  return (
    <div className={cx('ed-tabs', size === 'sm' && 'ed-tabs-sm')} role={mode === 'tabs' ? 'tablist' : 'group'} aria-label={label}>
      {items.map((it) => {
        const on = it.value === value;
        return (
          <button
            key={it.value || '__all'}
            type="button"
            className="ed-tab"
            data-tone={it.tone}
            title={it.title}
            role={mode === 'tabs' ? 'tab' : undefined}
            aria-selected={mode === 'tabs' ? on : undefined}
            aria-pressed={mode === 'toggle' ? on : undefined}
            onClick={() => onChange(it.value)}
          >
            {it.icon ? <Icon name={it.icon} /> : null}
            {it.label}
            {it.count !== undefined ? (
              <span className="ed-tab-count">{it.count == null ? '—' : it.count.toLocaleString('en-US')}</span>
            ) : null}
          </button>
        );
      })}
    </div>
  );
}

/* ---------------- Status cards ---------------- */

export type StatusCardItem = { value: string; label: ReactNode; count?: number | null; tone: Tone; icon: IconName; title?: string; /** A short figure under the label (an amount). */ sub?: ReactNode };

/** From a million a count is shown short (2.5M); below it, exact. */
const STATUS_COUNT_SHORT_FROM = 1_000_000;
const shortCount = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 });

/**
 * The status strip of a list page: one colour-coded card per status with an icon, the count and the
 * label. Toggle buttons (aria-pressed); the pressed card is the active filter.
 *
 * Owner 2026-12-17 (direction B): a strip of counters is laid out as icon-led tiles (`data-layout="tiles"`):
 * a large solid icon in the status colour, the number under it, the name under that; on a phone three a
 * row with the first "all" card (value '' or 'all') as a wide summary card on top. The number is sized
 * from the card's width by CSS (`--n` = its length), so it never leaves the card; from a million it is
 * short (2.5M) with the exact number for screen readers and on hover. A strip of choices without counts
 * (the shipping method) passes layout="cards" and keeps the plain card look.
 */
export function StatusCards({
  label,
  items,
  value,
  onChange,
  layout = 'tiles',
}: {
  label: string;
  items: StatusCardItem[];
  value: string;
  onChange: (value: string) => void;
  /** 'tiles' (default): a strip of counters. 'cards': choices without counts (e.g. the shipping method). */
  layout?: 'tiles' | 'cards';
}) {
  const tiles = layout === 'tiles';
  return (
    <div className="ed-statcards" role="group" aria-label={label} data-layout={tiles ? 'tiles' : undefined}>
      {items.map((it, index) => {
        const exact = typeof it.count === 'number' ? it.count.toLocaleString('en-US') : null;
        const short = typeof it.count === 'number' && it.count >= STATUS_COUNT_SHORT_FROM ? shortCount.format(it.count) : null;
        const countText = it.count === undefined ? ' ' : it.count === null ? '—' : (exact as string);
        const shown = short ?? countText;
        const summary = tiles && index === 0 && (it.value === '' || it.value === 'all');
        return (
        <button
          key={it.value || '__all'}
          type="button"
          className="ed-statcard"
          data-tone={it.tone}
          data-summary={summary ? 'true' : undefined}
          data-zero={tiles && it.count === 0 ? 'true' : undefined}
          style={tiles ? ({ '--n': shown.length } as CSSProperties) : undefined}
          title={it.title ?? (short ? (exact as string) : undefined)}
          aria-pressed={it.value === value}
          onClick={() => onChange(it.value)}
        >
          <span className="ed-statcard-top">
            <span className="ed-statcard-count">
              {short ? (
                <>
                  <span aria-hidden="true">{short}</span>
                  <span className="sr-only-ed">{exact}</span>
                </>
              ) : (
                countText
              )}
            </span>
            <span className="ed-statcard-icon">
              <Icon name={it.icon} />
            </span>
          </span>
          <span className="ed-statcard-label">{it.label}</span>
          {it.sub != null ? <span className="ed-statcard-sub ed-num">{it.sub}</span> : null}
        </button>
        );
      })}
    </div>
  );
}

/* ---------------- Row menu ---------------- */

export type RowMenuItem = { key: string; label: ReactNode; onClick: () => void; icon?: IconName; danger?: boolean; disabled?: boolean };

/**
 * ⋮ menu for one row. Destructive items go last, after a divider, in red: pass them with `danger` and
 * the menu orders them. Opens in a layer above the table so the table's scroll never clips it.
 */
export function RowMenu({ items, label = 'Row actions' }: { items: RowMenuItem[]; label?: string }) {
  const [open, setOpen] = useState(false);
  const btnRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const menuId = useId();
  const pos = useAnchoredLayer({ open, onClose: () => setOpen(false), anchorRef: btnRef, layerRef: menuRef, align: 'end' });

  const safe = items.filter((i) => !i.danger);
  const danger = items.filter((i) => i.danger);

  if (items.length === 0) return null;

  const renderItem = (it: RowMenuItem) => (
    <button
      key={it.key}
      type="button"
      role="menuitem"
      disabled={it.disabled}
      className={cx('ed-menu-item', it.danger && 'ed-danger')}
      onClick={() => {
        setOpen(false);
        it.onClick();
      }}
    >
      {it.icon ? <Icon name={it.icon} /> : null}
      {it.label}
    </button>
  );

  return (
    <span className="ed-rowmenu" onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
      <IconButton
        ref={btnRef}
        icon="more-vertical"
        label={label}
        size="sm"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        onClick={() => setOpen((o) => !o)}
      />
      {open
        ? createPortal(
            <div
              ref={menuRef}
              id={menuId}
              role="menu"
              className="ed-menu"
              style={{ position: 'fixed', top: pos?.top ?? -9999, left: pos?.left ?? -9999 }}
              onClick={(e) => e.stopPropagation()}
            >
              {safe.map(renderItem)}
              {safe.length && danger.length ? <div className="ed-menu-sep" role="separator" /> : null}
              {danger.map(renderItem)}
            </div>,
            document.body,
          )
        : null}
    </span>
  );
}

/* ---------------- Data table ---------------- */

export type DataColumn<T> = {
  key: string;
  label: ReactNode;
  render: (row: T) => ReactNode;
  align?: 'start' | 'right';
  shrink?: boolean;
};

export type TablePager = {
  total: number;
  page: number;
  pageSize: number;
  onPageChange: (page: number) => void;
};

export type DataTableLabels = {
  selectAll: string;
  selectRow: (row: string) => string;
  selected: (n: number) => string;
  range: (from: number, to: number, total: number) => string;
  previous: string;
  next: string;
  actions: string;
  /** The box on a group-by header row (optional so older label sets keep working). */
  selectGroup?: (group: string, n: number) => string;
};

export const DATA_TABLE_LABELS_EN: DataTableLabels = {
  selectAll: 'Select all on page',
  selectRow: (r) => `Select ${r}`,
  selectGroup: (g, n) => `Select all ${n.toLocaleString('en-US')} in ${g}`,
  selected: (n) => `${n.toLocaleString('en-US')} selected`,
  range: (a, b, t) => `${a.toLocaleString('en-US')}–${b.toLocaleString('en-US')} of ${t.toLocaleString('en-US')}`,
  previous: 'Previous page',
  next: 'Next page',
  actions: 'Actions',
};

export const DATA_TABLE_LABELS_AR: DataTableLabels = {
  selectAll: 'تحديد الكل في الصفحة',
  selectRow: (r) => `تحديد ${r}`,
  selectGroup: (g, n) => `تحديد الكل (${n.toLocaleString('en-US')}) في ${g}`,
  selected: (n) => `تم تحديد ${n.toLocaleString('en-US')}`,
  range: (a, b, t) => `${a.toLocaleString('en-US')}–${b.toLocaleString('en-US')} من ${t.toLocaleString('en-US')}`,
  previous: 'الصفحة السابقة',
  next: 'الصفحة التالية',
  actions: 'الإجراءات',
};

function groupPath(v: string | string[]): string[] {
  return Array.isArray(v) ? v : [v];
}

/** Number of group colours (--ed-group-1..N in ds5.css). */
const GROUP_COLOURS = 6;
const groupKey = (levels: string[], l: number) => levels.slice(0, l + 1).join('\u001f');

/**
 * Owner 2026-12-12: for each group and subgroup (by its path), the ids of its rows on this page; and
 * for each top-level group, its colour, in order of appearance so neighbouring groups always differ.
 */
function groupIndex<T>(rows: T[], ids: string[], groupBy: (row: T) => string | string[]) {
  const members = new Map<string, string[]>();
  const colour = new Map<string, string>();
  rows.forEach((row, i) => {
    const levels = groupPath(groupBy(row));
    levels.forEach((_, l) => {
      const k = groupKey(levels, l);
      const list = members.get(k);
      if (list) list.push(ids[i]);
      else members.set(k, [ids[i]]);
    });
    const top = groupKey(levels, 0);
    if (!colour.has(top)) colour.set(top, `var(--ed-group-${(colour.size % GROUP_COLOURS) + 1})`);
  });
  return { members, colour };
}

/**
 * 48px rows, sunken header, right-aligned numbers, ⋮ row menu, selection → bulk bar, pager in the foot.
 * `groupBy` adds a header row each time a group (or nested level) starts; pass rows already ordered.
 */
export function DataTable<T>({
  columns,
  rows,
  rowKey,
  rowLabel,
  selection,
  rowMenu,
  onRowClick,
  groupBy,
  loading,
  empty,
  toolbar,
  bulk,
  pager,
  pageSizeControl,
  rowMenuLabel = 'Open actions',
  labels = DATA_TABLE_LABELS_EN,
}: {
  columns: DataColumn<T>[];
  rows: T[];
  rowKey: (row: T) => string;
  /** Short name of a row for its checkbox label (e.g. the order number). */
  rowLabel?: (row: T) => string;
  selection?: { selected: ReadonlySet<string>; onToggle: (id: string, on: boolean) => void; onToggleAll: (on: boolean) => void };
  rowMenu?: (row: T) => RowMenuItem[];
  onRowClick?: (row: T) => void;
  groupBy?: (row: T) => string | string[];
  loading?: boolean;
  empty?: ReactNode;
  toolbar?: ReactNode;
  /** Bulk actions, shown in the bar above the rows while rows are selected. */
  bulk?: ReactNode;
  pager?: TablePager;
  pageSizeControl?: ReactNode;
  /** Accessible name of each row's ⋮ button. */
  rowMenuLabel?: string;
  labels?: DataTableLabels;
}) {
  const ids = rows.map(rowKey);
  const selectedOnPage = selection ? ids.filter((id) => selection.selected.has(id)).length : 0;
  const allOn = rows.length > 0 && selectedOnPage === rows.length;
  const someOn = selectedOnPage > 0 && !allOn;
  const colCount = columns.length + (selection ? 1 : 0) + (rowMenu ? 1 : 0);
  const selectedCount = selection?.selected.size ?? 0;
  const groups = groupBy ? groupIndex(rows, ids, groupBy) : null;
  const toggleGroup = (members: string[], on: boolean) => {
    if (!selection) return;
    for (const id of members) if (selection.selected.has(id) !== on) selection.onToggle(id, on);
  };

  const from = pager && pager.total > 0 ? (pager.page - 1) * pager.pageSize + 1 : 0;
  const to = pager ? Math.min(pager.page * pager.pageSize, pager.total) : rows.length;
  const lastPage = pager ? Math.max(1, Math.ceil(pager.total / pager.pageSize)) : 1;

  return (
    <div className="ed-table-wrap">
      {toolbar ? <div className="ed-table-toolbar">{toolbar}</div> : null}
      {selection && selectedCount > 0 && bulk ? (
        <div className="ed-bulkbar" aria-live="polite">
          <span className="ed-bulkbar-count">{labels.selected(selectedCount)}</span>
          {bulk}
        </div>
      ) : null}
      <div className="ed-table-scroll">
        <table className="ed-table">
          <thead>
            <tr>
              {selection ? (
                <th className="ed-shrink" scope="col">
                  <input
                    type="checkbox"
                    className="ed-check"
                    aria-label={labels.selectAll}
                    checked={allOn}
                    ref={(el) => {
                      if (el) el.indeterminate = someOn;
                    }}
                    onChange={(e) => selection.onToggleAll(e.target.checked)}
                  />
                </th>
              ) : null}
              {columns.map((c) => (
                <th key={c.key} scope="col" className={cx(c.align === 'right' && 'ed-right', c.shrink && 'ed-shrink')}>
                  {c.label}
                </th>
              ))}
              {rowMenu ? (
                <th className="ed-shrink" scope="col">
                  <span className="sr-only-ed">{labels.actions}</span>
                </th>
              ) : null}
            </tr>
          </thead>
          <tbody>
            {loading ? (
              Array.from({ length: 6 }).map((_, i) => (
                <tr key={`sk-${i}`} aria-hidden="true">
                  {Array.from({ length: colCount }).map((__, j) => (
                    <td key={j}>
                      <span className="ed-skel" style={{ width: j === 0 && selection ? 16 : `${50 + ((i + j) % 4) * 10}%` }} />
                    </td>
                  ))}
                </tr>
              ))
            ) : rows.length === 0 ? (
              <tr>
                <td colSpan={colCount} style={{ height: 'auto' }}>
                  {empty}
                </td>
              </tr>
            ) : (
              rows.map((row, idx) => {
                const id = ids[idx];
                const on = selection?.selected.has(id) ?? false;
                const levels = groupBy ? groupPath(groupBy(row)) : [];
                const prev = groupBy && idx > 0 ? groupPath(groupBy(rows[idx - 1])) : null;
                const firstNew =
                  prev == null
                    ? 0
                    : levels.findIndex((_, l) => levels.slice(0, l + 1).join('\u001f') !== prev.slice(0, l + 1).join('\u001f'));
                const headers = groupBy && firstNew >= 0 ? levels.slice(firstNew).map((_, i) => firstNew + i) : [];
                // Every row and header of a top-level group carries its colour (a bar on the leading edge).
                const groupColour = groups ? groups.colour.get(groupKey(levels, 0)) : undefined;
                const colourStyle = groupColour ? ({ '--ed-grp': groupColour } as CSSProperties) : undefined;
                return (
                  <Fragment key={id}>
                    {headers.map((l) => {
                      const members = groups?.members.get(groupKey(levels, l)) ?? [];
                      const name = levels[l] || '—';
                      const onCount = selection ? members.filter((m) => selection.selected.has(m)).length : 0;
                      const allIn = members.length > 0 && onCount === members.length;
                      return (
                        <tr
                          key={`g-${l}`}
                          className={cx('ed-group-row', 'ed-grouped', l > 0 && 'ed-group-sub')}
                          style={colourStyle}
                          data-testid={`table-group-${l}`}
                        >
                          {/* Owner 2026-12-12: the box steps in with its level (a tree), so each box is read
                              with its own header; level 0 lines up with the rows' boxes. */}
                          <td colSpan={colCount} style={{ paddingInlineStart: 16 + l * 24 }}>
                            <span className="ed-group-head">
                              {selection ? (
                                <input
                                  type="checkbox"
                                  className="ed-check"
                                  aria-label={(labels.selectGroup ?? DATA_TABLE_LABELS_EN.selectGroup!)(name, members.length)}
                                  checked={allIn}
                                  ref={(el) => {
                                    if (el) el.indeterminate = onCount > 0 && !allIn;
                                  }}
                                  onChange={(e) => toggleGroup(members, e.target.checked)}
                                />
                              ) : null}
                              {/* An Arabic name in an English page (and the reverse) must not swallow its count. */}
                              <bdi>{name}</bdi>
                              <span className="ed-group-count">{members.length.toLocaleString('en-US')}</span>
                            </span>
                          </td>
                        </tr>
                      );
                    })}
                    <tr
                      className={cx(on && 'ed-selected', onRowClick && 'ed-clickable', groupColour && 'ed-grouped')}
                      style={colourStyle}
                      onClick={onRowClick ? () => onRowClick(row) : undefined}
                    >
                      {selection ? (
                        <td onClick={(e) => e.stopPropagation()}>
                          <input
                            type="checkbox"
                            className="ed-check"
                            aria-label={labels.selectRow(rowLabel ? rowLabel(row) : id)}
                            checked={on}
                            onChange={(e) => selection.onToggle(id, e.target.checked)}
                          />
                        </td>
                      ) : null}
                      {columns.map((c) => (
                        <td key={c.key} className={cx(c.align === 'right' && 'ed-right ed-num', c.shrink && 'ed-shrink')}>
                          {c.render(row)}
                        </td>
                      ))}
                      {rowMenu ? (
                        <td className="ed-shrink">
                          <RowMenu items={rowMenu(row)} label={rowMenuLabel} />
                        </td>
                      ) : null}
                    </tr>
                  </Fragment>
                );
              })
            )}
          </tbody>
        </table>
      </div>
      {pager ? (
        <div className="ed-table-foot">
          {pageSizeControl}
          <div className="ed-pager">
            <span className="ed-num">{labels.range(from, to, pager.total)}</span>
            <IconButton
              icon="chevron-left"
              label={labels.previous}
              size="sm"
              outline
              disabled={pager.page <= 1}
              onClick={() => pager.onPageChange(Math.max(1, pager.page - 1))}
            />
            <IconButton
              icon="chevron-right"
              label={labels.next}
              size="sm"
              outline
              disabled={pager.page >= lastPage}
              onClick={() => pager.onPageChange(Math.min(lastPage, pager.page + 1))}
            />
          </div>
        </div>
      ) : null}
    </div>
  );
}

/* ---------------- Empty state ---------------- */

export function EmptyState({ icon = 'inbox', title, text, action }: { icon?: IconName; title: ReactNode; text?: ReactNode; action?: ReactNode }) {
  return (
    <div className="ed-empty">
      <span className="ed-empty-icon">
        <Icon name={icon} size={18} />
      </span>
      <h3>{title}</h3>
      {text ? <p>{text}</p> : null}
      {action}
    </div>
  );
}

/* ---------------- Floating bar ---------------- */

/** Stays in view at the bottom while a long list scrolls; for the selection's main actions. */
export function FloatBar({ children, label }: { children: ReactNode; label?: string }) {
  return createPortal(
    <div className="ed-floatbar" role="region" aria-label={label}>
      {children}
    </div>,
    document.body,
  );
}

/* ---------------- Sheet ---------------- */

/** Side panel for secondary forms (More filters). Escape and the scrim close it; focus moves in. */
export function Sheet({
  open,
  title,
  onClose,
  closeLabel = (typeof document !== 'undefined' && document.documentElement.dir === 'rtl') ? 'إغلاق' : 'Close',
  children,
  footer,
}: {
  open: boolean;
  title: ReactNode;
  onClose: () => void;
  closeLabel?: string;
  children: ReactNode;
  footer?: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const titleId = useId();
  // Pages pass a new onClose on every render; keep it in a ref so focus moves in only when the sheet opens.
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  useEffect(() => {
    if (!open) return;
    const prev = document.activeElement as HTMLElement | null;
    const first = ref.current?.querySelector<HTMLElement>('input, select, textarea, button:not(.ed-iconbtn)');
    first?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCloseRef.current();
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      prev?.focus?.();
    };
  }, [open]);
  if (!open) return null;
  return createPortal(
    <>
      <div className="ed-sheet-scrim" onClick={onClose} aria-hidden="true" />
      <div ref={ref} className="ed-sheet" role="dialog" aria-modal="true" aria-labelledby={titleId}>
        <div className="ed-sheet-head">
          <h2 id={titleId} className="ed-sheet-title">
            {title}
          </h2>
          <IconButton icon="x" label={closeLabel} size="sm" onClick={onClose} />
        </div>
        <div className="ed-sheet-body">{children}</div>
        {footer ? <div className="ed-sheet-foot">{footer}</div> : null}
      </div>
    </>,
    document.body,
  );
}
