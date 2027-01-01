/**
 * Client Portal Layout — Emdad v5 shell (shared/ds5/shell.tsx), same chrome as the admin portal:
 *   logo corner (black) | top bar — collapse, quick jump, language, theme, notifications, sign out
 *   black sidebar       | page
 * Theme and language switch with one cross-fade (no loading screen).
 */
import { useLegacyMoney } from './LegacyMoney';
import { Fragment, Suspense, useEffect, useId, useRef, useState, type ReactElement } from 'react';
import { Outlet, useLocation, useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';

import { AppShell, MaintenanceBanner, PageLoadFallback } from '@ds';
import {
  Avatar,
  Icon,
  IconButton,
  NavItem,
  NavSection,
  NotificationList,
  Popover,
  ProfileButton,
  Shell,
  ShellCorner,
  SideNav,
  SidebarBrand,
  Topbar,
  useShellLanguage,
  useShellTheme,
  type IconName,
  type NotificationEntry,
} from '@ds5';

import { useAuth } from '../auth/AuthContext';
import { clientNotificationText } from '../../../shared/design-system-next/lib/notification-text-client';
import { useClientNotifications } from '../hooks/useClientNotifications';
import { clientMediaSrc } from '../lib/client-media';
import { clientNavForRole, type ClientNavItem } from '../lib/rbac';
import { resolveClientPageTitle } from '../lib/page-titles';
import { clientNotificationHref } from '../services/clientNotificationsService';
import { markWhatsNewSeen } from '../services/authService';
import { fetchClientFinanceFeatures } from '../services/clientSettlementsService';
import { BillingRestrictionBanner } from './BillingRestrictionBanner';
import { ClientRoleAccessBanner } from './ClientRoleAccessBanner';
import { ShopGuideModal } from './ShopGuideModal';

const NAV_ICONS: Record<string, IconName> = {
  '/dashboard': 'dashboard',
  '/finances': 'wallet',
  '/billing': 'badge-dollar',
  '/settlements': 'handshake',
  '/invoices': 'receipt',
  '/notifications': 'bell',
  '/inbound-orders': 'inbound',
  '/outbound-orders': 'outbound',
  '/products': 'boxes',
  '/ecommerce-orders': 'shopping-bag',
  '/my-profits': 'coins',
  '/ecommerce-orders/returns': 'undo',
  '/outbound-orders/returns': 'undo',
  '/apis': 'key',
  '/sheets': 'sheet',
  '/profile': 'user',
};

export function PortalLayout(): ReactElement {
  const { logout, user, refreshUser } = useAuth();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { pathname } = useLocation();
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(() => {
    try { return window.localStorage.getItem('client.sidebar.collapsed') === '1'; } catch { return false; }
  });
  useEffect(() => {
    try { window.localStorage.setItem('client.sidebar.collapsed', sidebarCollapsed ? '1' : '0'); } catch { /* noop */ }
  }, [sidebarCollapsed]);
  const [panel, setPanel] = useState<'notifications' | 'user' | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const [activeHit, setActiveHit] = useState(0);
  const { language, setLanguage, isArabic } = useShellLanguage();
  const { isDark, toggle: toggleTheme } = useShellTheme('client-ui-theme');

  const searchInputRef = useRef<HTMLInputElement>(null);
  const searchWrapRef = useRef<HTMLDivElement>(null);
  const bellRef = useRef<HTMLButtonElement>(null);
  const profileRef = useRef<HTMLButtonElement>(null);
  const notifId = useId();
  const userMenuId = useId();
  const searchListId = 'client-global-search-results';

  useEffect(() => {
    setDrawerOpen(false);
    setPanel(null);
    setSearchOpen(false);
  }, [pathname]);

  useEffect(() => {
    const title = resolveClientPageTitle(pathname);
    const label = isArabic ? title.ar : title.en;
    document.title = `${label} · ${isArabic ? 'بوابة العميل' : 'Client Portal'}`;
  }, [pathname, isArabic]);

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setSearchOpen(true);
        searchInputRef.current?.focus();
      }
      if (e.key === 'Escape') {
        setSearchOpen(false);
        setDrawerOpen(false);
      }
    }
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);

  async function handleLogout() {
    setPanel(null);
    await logout();
    queryClient.clear();
    navigate('/login', { replace: true });
  }

  function isActive(item: ClientNavItem): boolean {
    if (item.exact) return pathname === item.to;
    if (!(pathname === item.to || pathname.startsWith(`${item.to}/`))) return false;
    const longerMatch = navItems.some(
      (other) =>
        other.to.length > item.to.length &&
        (other.to === item.to || other.to.startsWith(`${item.to}/`)) &&
        (pathname === other.to || pathname.startsWith(`${other.to}/`)),
    );
    return !longerMatch;
  }

  function go(to: string) {
    setSearchOpen(false);
    setSearchQuery('');
    setDrawerOpen(false);
    navigate(to);
  }

  const navItems = clientNavForRole(user?.role);
  const byPath = (to: string) => navItems.find((n) => n.to === to);
  const dashboardItem = byPath('/dashboard');
  const financesEntry = byPath('/finances');
  const billingItem = byPath('/billing');
  // FIN-0141: the Settlements menu follows the server go-live switch.
  const featuresQuery = useQuery({ queryKey: ['client-finance-features'], queryFn: fetchClientFinanceFeatures, staleTime: 5 * 60_000 });
  const settlementsItem = featuresQuery.data?.settlementsEnabled ? byPath('/settlements') : undefined;
  // D-121: the old balance and invoice entries go away once settlements are live.
  const legacyMoney = useLegacyMoney();
  const financesItem = legacyMoney.visible ? financesEntry : undefined;
  const invoicesItem = legacyMoney.visible ? byPath('/invoices') : undefined;
  const apisItem = byPath('/apis');
  const sheetsItem = byPath('/sheets');
  const notificationsItem = byPath('/notifications');
  const wmsItems = navItems.filter((n) => n.group === 'wms');
  const omsItems = navItems.filter((n) => n.group === 'oms');
  const notifications = useClientNotifications();
  const displayName = user?.fullName?.trim() || user?.email || 'Account';
  const avatarSrc = clientMediaSrc(user?.avatarUrl);
  const roleDisplay =
    user?.role === 'client_admin' ? (isArabic ? 'مدير عميل' : 'Administrator') : isArabic ? 'موظف' : 'Staff';

  const isMacShortcut =
    typeof navigator !== 'undefined' &&
    (/Mac|iPhone|iPad|iPod/i.test(navigator.platform) ||
      /Mac OS X|Macintosh/i.test(navigator.userAgent));
  const quickJumpHint = isMacShortcut ? '⌘K' : 'Ctrl+K';

  type Destination = { to: string; icon: IconName; label: string; keywords: string[] };
  const searchDestinations: Destination[] = ([
    {
      to: '/dashboard',
      icon: 'dashboard',
      label: isArabic ? 'لوحة التحكم' : 'Dashboard',
      keywords: ['dashboard', 'home', 'لوحة'],
    },
    {
      to: '/ecommerce-orders',
      icon: 'shopping-bag',
      label: isArabic ? 'الطلبات الإلكترونية' : 'Online orders',
      keywords: ['oms', 'online', 'ecommerce', 'store', 'إلكتروني'],
    },
    {
      to: '/my-profits',
      icon: 'coins',
      label: isArabic ? 'الدفع عند الاستلام' : 'Cash on delivery',
      keywords: ['cod', 'cash', 'profits', 'أرباح', 'دفع', 'تحصيل'],
    },
    {
      to: '/ecommerce-orders/returns',
      icon: 'undo',
      label: isArabic ? 'المرتجعات' : 'Returns',
      keywords: ['return', 'مرتجع'],
    },
    {
      to: '/inbound-orders',
      icon: 'inbound',
      label: isArabic ? 'الوارد' : 'Inbound orders',
      keywords: ['inbound', 'inb', 'asn', 'وارد'],
    },
    {
      to: '/outbound-orders',
      icon: 'outbound',
      label: isArabic ? 'الصادر' : 'Outbound orders',
      keywords: ['outbound', 'out', 'ship', 'صادر'],
    },
    {
      to: '/outbound-orders/returns',
      icon: 'undo',
      label: isArabic ? 'مرتجعات الصادر' : 'Outbound returns',
      keywords: ['return', 'outbound', 'مرتجع', 'صادر'],
    },
    {
      to: '/products',
      icon: 'boxes',
      label: isArabic ? 'المخزون' : 'Inventory',
      keywords: ['product', 'sku', 'barcode', 'inventory', 'منتج', 'مخزون'],
    },
    {
      to: '/apis',
      icon: 'key',
      label: isArabic ? 'واجهات البرمجة' : 'APIs',
      keywords: ['api', 'key', 'secret', 'integration', 'shopify', 'erp'],
    },
    {
      to: '/finances',
      icon: 'wallet',
      label: isArabic ? 'الحساب المالي' : 'Financial Account',
      keywords: ['finances', 'finance', 'balance', 'payout', 'statement', 'رصيد', 'سحب', 'مالية', 'كشف حساب'],
    },
    {
      to: '/billing',
      icon: 'badge-dollar',
      label: isArabic ? 'الفوترة' : 'Billing',
      keywords: ['billing', 'subscription', 'plan', 'فوترة', 'اشتراك'],
    },
    {
      to: '/invoices',
      icon: 'receipt',
      label: isArabic ? 'الفواتير' : 'Invoices',
      keywords: ['invoice', 'inv', 'فاتورة', 'فواتير'],
    },
    {
      to: '/notifications',
      icon: 'bell',
      label: isArabic ? 'الإشعارات' : 'Notifications',
      keywords: ['notification', 'alert', 'إشعار'],
    },
    {
      to: '/profile',
      icon: 'user',
      label: isArabic ? 'الملف الشخصي' : 'Profile',
      keywords: ['profile', 'account', 'ملف'],
    },
  ] as Destination[]).filter(
    (d) =>
      d.to === '/profile' ||
      d.to === '/dashboard' ||
      d.to === '/outbound-orders/returns' ||
      (navItems.some((n) => n.to === d.to) && (legacyMoney.visible || (d.to !== '/finances' && d.to !== '/invoices'))),
  );

  const qNorm = searchQuery.trim().toLowerCase();
  const filteredSearchDestinations = qNorm
    ? searchDestinations.filter(
        (d) =>
          d.label.toLowerCase().includes(qNorm) ||
          d.keywords.some((k) => k.includes(qNorm) || qNorm.includes(k)),
      )
    : searchDestinations;

  function relativeTime(iso: string): string {
    const diff = Date.now() - new Date(iso).getTime();
    const mins = Math.floor(diff / 60_000);
    if (mins < 1) return isArabic ? 'الآن' : 'Just now';
    if (mins < 60) return isArabic ? `منذ ${mins} د` : `${mins}m ago`;
    const hours = Math.floor(mins / 60);
    if (hours < 24) return isArabic ? `منذ ${hours} س` : `${hours}h ago`;
    const days = Math.floor(hours / 24);
    return days < 7
      ? isArabic
        ? `منذ ${days} ي`
        : `${days}d ago`
      : new Date(iso).toLocaleDateString();
  }

  async function openNotification(item: NotificationEntry) {
    setPanel(null);
    if (!item.isRead) await notifications.markRead(item.id);
    const full = notifications.items.find((n) => n.id === item.id);
    const href = full ? clientNotificationHref(full) : undefined;
    if (href) navigate(href);
  }

  const accountItems = [financesItem, settlementsItem, billingItem, invoicesItem, notificationsItem, sheetsItem, apisItem].filter(
    (i): i is ClientNavItem => !!i,
  );
  const sections: { key: string; label: string | null; items: ClientNavItem[] }[] = [
    { key: 'home', label: null, items: dashboardItem ? [dashboardItem] : [] },
    { key: 'store', label: isArabic ? 'المتجر' : 'Store', items: omsItems },
    { key: 'warehouse', label: isArabic ? 'المستودع' : 'Warehouse', items: wmsItems },
    { key: 'account', label: isArabic ? 'المالية والحساب' : 'Finances & Account', items: accountItems },
  ];

  // Same mark as the admin panel and the sign-in page (white on the dark sidebar).
  const brandLogo = (
    <span className="ed-logo-row">
      <img src="/emdad-logo.png" alt="EMDAD" className="ed-logo-img" />
      <span className="ed-logo-word" aria-hidden="true">EMDAD</span>
    </span>
  );

  const profileButton = (
    <ProfileButton
      ref={profileRef}
      name={displayName}
      role={roleDisplay}
      avatarUrl={avatarSrc}
      label={isArabic ? `الحساب: ${displayName}` : `Account: ${displayName}`}
      expanded={panel === 'user'}
      controls={userMenuId}
      onClick={() => setPanel((p) => (p === 'user' ? null : 'user'))}
    />
  );

  const sidebar = (
    <>
      <SidebarBrand closeLabel={isArabic ? 'إغلاق القائمة' : 'Close menu'} onClose={() => setDrawerOpen(false)} logo={brandLogo} />
      <SideNav label={isArabic ? 'التنقل الرئيسي' : 'Main navigation'}>
        {sections.map((section) =>
          section.items.length === 0 ? null : (
            <Fragment key={section.key}>
              {section.label ? <NavSection label={section.label} /> : null}
              {section.items.map((item) => (
                <NavItem
                  key={item.to}
                  href={item.to}
                  icon={NAV_ICONS[item.to] ?? 'circle'}
                  label={isArabic ? item.labelAr : item.label}
                  current={isActive(item)}
                  collapsed={sidebarCollapsed}
                  badge={item.to === '/notifications' ? notifications.unreadCount || undefined : undefined}
                  onNavigate={go}
                />
              ))}
            </Fragment>
          ),
        )}
      </SideNav>
      <div className="ed-sidebar-foot">{profileButton}</div>
    </>
  );

  const topbar = (
    <>
      <Topbar>
        <IconButton
          className="ed-desktop-only"
          icon={sidebarCollapsed ? 'panel-open' : 'panel-close'}
          label={sidebarCollapsed ? (isArabic ? 'توسيع الشريط' : 'Expand sidebar') : (isArabic ? 'طيّ الشريط' : 'Collapse sidebar')}
          aria-pressed={sidebarCollapsed}
          onClick={() => setSidebarCollapsed((v) => !v)}
        />
        <IconButton
          className="ed-mobile-only"
          icon="menu"
          label={isArabic ? 'فتح القائمة' : 'Open menu'}
          aria-expanded={drawerOpen}
          onClick={() => setDrawerOpen(true)}
        />

        <div className="ed-quickjump" ref={searchWrapRef}>
          <span className="ed-input-icon">
            <Icon name="search" />
            <input
              ref={searchInputRef}
              className="ed-input"
              value={searchQuery}
              onChange={(e) => {
                setSearchQuery(e.target.value);
                setSearchOpen(true);
                setActiveHit(0);
              }}
              onFocus={() => setSearchOpen(true)}
              onBlur={(e) => {
                if (!searchWrapRef.current?.contains(e.relatedTarget as Node | null)) setSearchOpen(false);
              }}
              onKeyDown={(e) => {
                if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                  e.preventDefault();
                  const n = filteredSearchDestinations.length;
                  if (n) setActiveHit((i) => (e.key === 'ArrowDown' ? (i + 1) % n : (i - 1 + n) % n));
                }
                if (e.key === 'Enter') {
                  e.preventDefault();
                  const hit = filteredSearchDestinations[activeHit] ?? filteredSearchDestinations[0];
                  if (hit) go(hit.to);
                }
              }}
              placeholder={isArabic ? 'انتقال سريع إلى الصفحات...' : 'Quick jump to pages...'}
              aria-label={isArabic ? 'انتقال سريع' : 'Quick jump'}
              aria-expanded={searchOpen}
              aria-controls={searchListId}
              aria-activedescendant={
                searchOpen && filteredSearchDestinations[activeHit] ? `${searchListId}-${activeHit}` : undefined
              }
              role="combobox"
              autoComplete="off"
            />
            <kbd className="ed-kbd" dir="ltr">
              {quickJumpHint}
            </kbd>
          </span>
          {searchOpen ? (
            <div
              id={searchListId}
              role="listbox"
              aria-label={isArabic ? 'انتقال سريع' : 'Quick jump'}
              className="ed-menu"
              style={{ top: 44, insetInline: 0, maxHeight: 340, overflowY: 'auto' }}
            >
              <div className="ed-menu-label">{isArabic ? 'انتقال سريع' : 'Quick jump'}</div>
              {filteredSearchDestinations.length === 0 ? (
                <div className="ed-menu-empty">{isArabic ? 'لا توجد نتائج' : 'No matching pages'}</div>
              ) : (
                filteredSearchDestinations.map((d, i) => (
                  <button
                    key={d.to}
                    id={`${searchListId}-${i}`}
                    type="button"
                    role="option"
                    aria-selected={i === activeHit}
                    tabIndex={-1}
                    className="ed-menu-item"
                    onMouseEnter={() => setActiveHit(i)}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => go(d.to)}
                  >
                    <Icon name={d.icon} />
                    {d.label}
                  </button>
                ))
              )}
            </div>
          ) : null}
        </div>

        <div className="ed-topbar-right">
          <button
            type="button"
            className="ed-lang"
            lang={isArabic ? 'en' : 'ar'}
            aria-label={isArabic ? 'Switch to English' : 'التبديل إلى العربية'}
            title={isArabic ? 'English' : 'العربية'}
            onClick={() => setLanguage(isArabic ? 'EN' : 'AR')}
          >
            {isArabic ? 'EN' : 'العربية'}
          </button>
          <IconButton
            icon={isDark ? 'sun' : 'moon'}
            label={isDark ? (isArabic ? 'الوضع الفاتح' : 'Switch to light mode') : isArabic ? 'الوضع الداكن' : 'Switch to dark mode'}
            onClick={toggleTheme}
          />
          <span className="ed-topbar-sep ed-desktop-only" aria-hidden="true" />
          <IconButton
            ref={bellRef}
            icon="bell"
            label={isArabic ? 'الإشعارات' : 'Notifications'}
            count={notifications.unreadCount}
            aria-haspopup="dialog"
            aria-expanded={panel === 'notifications'}
            aria-controls={panel === 'notifications' ? notifId : undefined}
            onClick={() => setPanel((p) => (p === 'notifications' ? null : 'notifications'))}
          />
          <IconButton icon="log-out" label={isArabic ? 'تسجيل الخروج' : 'Sign out'} onClick={() => void handleLogout()} />
        </div>
      </Topbar>
      <MaintenanceBanner isArabic={isArabic} />
    </>
  );

  return (
    <>
    <div id="client-portal-root" key={language}>
      <AppShell.SkipNav />
      <Shell
        collapsed={sidebarCollapsed}
        drawerOpen={drawerOpen}
        onCloseDrawer={() => setDrawerOpen(false)}
        corner={
          <ShellCorner
            href="/dashboard"
            label={isArabic ? 'إمداد — لوحة التحكم' : 'EMDAD — Dashboard'}
            onNavigate={go}
            logo={brandLogo}
          />
        }
        sidebar={sidebar}
        topbar={topbar}
      >
        <>
          <BillingRestrictionBanner />
          <ClientRoleAccessBanner />
          {/* D-155: the design system's base text, as every admin page has (ds5 <Page>). */}
          <div className="ed-scope">
            <Suspense fallback={<PageLoadFallback />}>
              <Outlet />
            </Suspense>
          </div>
        </>
      </Shell>

      <Popover
        open={panel === 'notifications'}
        onClose={() => setPanel(null)}
        anchorRef={bellRef}
        id={notifId}
        label={isArabic ? 'الإشعارات' : 'Notifications'}
      >
        <NotificationList
          items={notifications.items.map((n) => ({
            id: n.id,
            ...clientNotificationText(n, isArabic),
            isRead: n.isRead,
            createdAt: n.createdAt,
          }))}
          loading={notifications.isLoading}
          title={isArabic ? 'الإشعارات' : 'Notifications'}
          emptyLabel={isArabic ? 'لا توجد إشعارات' : 'No notifications yet'}
          loadingLabel={isArabic ? 'جارٍ التحميل…' : 'Loading…'}
          markAllLabel={isArabic ? 'تعليم الكل كمقروء' : 'Mark all read'}
          viewAllLabel={isArabic ? 'عرض كل الإشعارات' : 'View all notifications'}
          formatTime={relativeTime}
          onMarkAll={() => void notifications.markAllRead()}
          onItem={(item) => void openNotification(item)}
          onViewAll={() => go('/notifications')}
        />
      </Popover>

      <Popover
        open={panel === 'user'}
        onClose={() => setPanel(null)}
        anchorRef={profileRef}
        align="start"
        side="above"
        kind="menu"
        id={userMenuId}
        label={isArabic ? 'الحساب' : 'Account'}
      >
        <div className="ed-menu-head">
          <Avatar name={displayName} url={avatarSrc} />
          <span style={{ minWidth: 0 }}>
            <b>{displayName}</b>
            <span>{roleDisplay}</span>
          </span>
        </div>
        <div className="ed-menu-sep" role="separator" />
        <button type="button" role="menuitem" className="ed-menu-item" onClick={() => go('/profile')}>
          <Icon name="user" />
          {isArabic ? 'الملف الشخصي' : 'Profile'}
        </button>
        <div className="ed-menu-label">{isArabic ? 'اللغة' : 'Language'}</div>
        <button
          type="button"
          role="menuitemradio"
          aria-checked={language === 'EN'}
          className="ed-menu-item"
          onClick={() => {
            setPanel(null);
            setLanguage('EN');
          }}
        >
          <Icon name="languages" />
          English
        </button>
        <button
          type="button"
          role="menuitemradio"
          aria-checked={language === 'AR'}
          className="ed-menu-item"
          lang="ar"
          onClick={() => {
            setPanel(null);
            setLanguage('AR');
          }}
        >
          <Icon name="languages" />
          العربية
        </button>
        <div className="ed-menu-sep" role="separator" />
        <button type="button" role="menuitem" className="ed-menu-item ed-danger" onClick={() => void handleLogout()}>
          <Icon name="log-out" />
          {isArabic ? 'تسجيل الخروج' : 'Sign out'}
        </button>
      </Popover>
    </div>
    {/* Outside the frame: a language change rebuilds the frame, and the guide would start again. */}
    <ShopGuideModal user={user} isArabic={isArabic} onSeen={(id) => markWhatsNewSeen(id).then(refreshUser)} />
    </>
  );
}
