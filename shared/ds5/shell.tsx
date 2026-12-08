/**
 * Emdad v5 app shell (design system "AppShell"): black logo corner, black sidebar with grouped pill nav and
 * the profile button at the bottom, white top bar with the collapse button, quick jump, language, theme,
 * notifications. Collapse animates the sidebar column; on phones the sidebar is a drawer.
 */
import { forwardRef, useRef, type MouseEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

import { cx, Icon, IconButton, useAnchoredLayer, type LayerAlign } from './components';
import type { IconName } from './icons';

export function Shell({
  collapsed,
  drawerOpen,
  onCloseDrawer,
  corner,
  sidebar,
  topbar,
  children,
  mainId = 'main-content',
}: {
  collapsed: boolean;
  drawerOpen: boolean;
  onCloseDrawer: () => void;
  corner: ReactNode;
  sidebar: ReactNode;
  /** `<Topbar>` and anything that sits right under it (the update banner). */
  topbar: ReactNode;
  children: ReactNode;
  mainId?: string;
}) {
  return (
    <div className={cx('ed-shell', collapsed && 'ed-collapsed', drawerOpen && 'ed-drawer-open')}>
      <div className="ed-corner ed-scope">{corner}</div>
      <aside className="ed-sidebar ed-scope">{sidebar}</aside>
      <div className="ed-topwrap">{topbar}</div>
      <div className="ed-scrim" aria-hidden="true" onClick={onCloseDrawer} />
      <main id={mainId} className="ed-main" tabIndex={-1}>
        {children}
      </main>
    </div>
  );
}

export function Topbar({ children }: { children: ReactNode }) {
  return <header className="ed-topbar ed-scope">{children}</header>;
}

/**
 * The logo corner: full white lockup, the mark alone when the sidebar is collapsed. `logo` replaces the full
 * lockup (the client portal keeps its own logo image).
 */
export function ShellCorner({ href, label, onNavigate, logo }: { href: string; label: string; onNavigate: (to: string) => void; logo?: ReactNode }) {
  return (
    <a
      href={href}
      aria-label={label}
      onClick={(e) => {
        e.preventDefault();
        onNavigate(href);
      }}
    >
      {logo ? <span className="ed-logo-full">{logo}</span> : <img className="ed-logo-full" src="/brand/emdad-lockup-white.svg" alt="" />}
      <img className="ed-logo-mark" src="/brand/emdad-mark-white.svg" alt="" />
    </a>
  );
}

/** Logo row shown inside the sidebar drawer on phones (the corner is hidden there). */
export function SidebarBrand({ closeLabel, onClose, logo }: { closeLabel: string; onClose: () => void; logo?: ReactNode }) {
  return (
    <div className="ed-sidebar-brand">
      {logo ?? <img src="/brand/emdad-lockup-white.svg" alt="EMDAD" />}
      <IconButton icon="x" label={closeLabel} onClick={onClose} />
    </div>
  );
}

export function SideNav({ label, children }: { label: string; children: ReactNode }) {
  return (
    <nav className="ed-nav" aria-label={label}>
      {children}
    </nav>
  );
}

export function NavSection({ label }: { label: string }) {
  return (
    <div className="ed-nav-section" role="presentation">
      <span>{label}</span>
    </div>
  );
}

export function NavItem({
  href,
  icon,
  label,
  current,
  collapsed,
  badge,
  onNavigate,
}: {
  href: string;
  icon: IconName;
  label: string;
  current: boolean;
  collapsed?: boolean;
  badge?: number;
  onNavigate: (to: string) => void;
}) {
  return (
    <a
      href={href}
      className="ed-nav-item"
      aria-current={current ? 'page' : undefined}
      title={collapsed ? label : undefined}
      onClick={(e: MouseEvent<HTMLAnchorElement>) => {
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
        e.preventDefault();
        onNavigate(href);
      }}
    >
      <Icon name={icon} size={18} />
      <span className="ed-nav-label">{label}</span>
      {badge ? <span className="ed-nav-badge">{badge}</span> : null}
    </a>
  );
}

export function initialsOf(name: string): string {
  const parts = name.trim().split(/[\s@._-]+/).filter(Boolean);
  return ((parts[0]?.[0] ?? '') + (parts.length > 1 ? parts[parts.length - 1][0] : '')).toUpperCase() || '?';
}

export function Avatar({ name, url }: { name: string; url?: string | null }) {
  return <span className="ed-avatar">{url ? <img src={url} alt="" /> : initialsOf(name)}</span>;
}

/** Profile button at the bottom of the sidebar: avatar, name, role; opens the account menu. */
export const ProfileButton = forwardRef<
  HTMLButtonElement,
  { name: string; role: string; avatarUrl?: string | null; label: string; expanded: boolean; controls?: string; onClick: () => void }
>(function ProfileButton({ name, role, avatarUrl, label, expanded, controls, onClick }, ref) {
  return (
    <button
      ref={ref}
      type="button"
      className="ed-profile"
      aria-label={label}
      title={name}
      aria-haspopup="menu"
      aria-expanded={expanded}
      aria-controls={expanded ? controls : undefined}
      onClick={onClick}
    >
      <Avatar name={name} url={avatarUrl} />
      <span className="ed-profile-text">
        <b>{name}</b>
        <span>{role}</span>
      </span>
      <Icon name="chevron-down" />
    </button>
  );
});

/** A layer anchored to a button (menu or panel), drawn above everything through a portal. */
export function Popover({
  open,
  onClose,
  anchorRef,
  align = 'end',
  side = 'below',
  kind = 'panel',
  id,
  label,
  children,
}: {
  open: boolean;
  onClose: () => void;
  anchorRef: { current: HTMLElement | null };
  align?: LayerAlign;
  side?: 'below' | 'above';
  /** `menu` is the small action list; `panel` the wider card (notifications). */
  kind?: 'menu' | 'panel';
  id?: string;
  label?: string;
  children: ReactNode;
}) {
  const layerRef = useRef<HTMLDivElement>(null);
  const pos = useAnchoredLayer({ open, onClose, anchorRef, layerRef, align, side });
  if (!open) return null;
  return createPortal(
    <div
      ref={layerRef}
      id={id}
      role={kind === 'menu' ? 'menu' : 'dialog'}
      aria-label={label}
      className={cx(kind === 'menu' ? 'ed-menu' : 'ed-popover', 'ed-scope')}
      style={{ position: 'fixed', zIndex: 75, top: pos?.top ?? -9999, left: pos?.left ?? -9999 }}
    >
      {children}
    </div>,
    document.body,
  );
}

export type NotificationEntry = { id: string; title: string; body?: string; isRead: boolean; createdAt: string };

/** Notifications panel content: unread dot, title, relative time; mark all read; view all. */
export function NotificationList({
  items,
  loading,
  title,
  emptyLabel,
  markAllLabel,
  viewAllLabel,
  loadingLabel,
  formatTime,
  onMarkAll,
  onItem,
  onViewAll,
}: {
  items: NotificationEntry[];
  loading: boolean;
  title: string;
  emptyLabel: string;
  markAllLabel: string;
  viewAllLabel: string;
  loadingLabel: string;
  formatTime: (iso: string) => string;
  onMarkAll: () => void;
  onItem: (item: NotificationEntry) => void;
  onViewAll: () => void;
}) {
  const unread = items.some((i) => !i.isRead);
  return (
    <>
      <div className="ed-popover-head">
        <h3>{title}</h3>
        {unread ? (
          <button type="button" className="ed-textbtn" onClick={onMarkAll}>
            <Icon name="check-check" />
            {markAllLabel}
          </button>
        ) : null}
      </div>
      <ul className="ed-popover-list">
        {loading && items.length === 0 ? <li className="ed-menu-empty">{loadingLabel}</li> : null}
        {!loading && items.length === 0 ? <li className="ed-menu-empty">{emptyLabel}</li> : null}
        {items.map((n) => (
          <li key={n.id}>
            <button type="button" className="ed-notif" data-read={n.isRead ? 'true' : 'false'} onClick={() => onItem(n)}>
              <span className="ed-notif-dot" aria-hidden="true" />
              <span className="ed-notif-body">
                <span className="ed-notif-title" dir="auto">
                  {n.title}
                </span>
                {n.body ? (
                  <span className="ed-notif-text" dir="auto">
                    {n.body}
                  </span>
                ) : null}
                <span className="ed-notif-time">{formatTime(n.createdAt)}</span>
              </span>
            </button>
          </li>
        ))}
      </ul>
      <div className="ed-popover-foot">
        <button type="button" className="ed-textbtn" onClick={onViewAll}>
          {viewAllLabel}
        </button>
      </div>
    </>
  );
}
