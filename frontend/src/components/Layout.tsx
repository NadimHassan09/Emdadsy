/**
 * Admin Layout — Emdad v5 shell (src/ds5/shell.tsx, design system "AppShell" + "Motion").
 *
 *   Logo corner (black)  | Top bar — collapse, quick jump, language, theme, notifications, log out
 *   Sidebar (black)      | Main — the page
 *     grouped pill nav (RBAC-filtered via navItemsForRole), profile button at the bottom
 *
 * Theme, language and sidebar collapse switch smoothly with no loading screen. Nav IA and RBAC filtering
 * are unchanged.
 */
import { useRouteDocumentTitle } from "../hooks/useRouteDocumentTitle";
import { ErrorBoundary } from "./ErrorBoundary";
import { Fragment, Suspense, useEffect, useId, useRef, useState } from "react";
import { Outlet, useLocation, useNavigate } from "react-router-dom";

import { RequireRouteAccess } from "../auth/RequireRouteAccess";
import { useAuth } from "../auth/AuthContext";
import {
  defaultHomePath,
  navItemsForRole,
  type NavFeatures,
} from "../lib/rbac";
import { useFinanceFeatures } from "../hooks/useFinanceFeatures";
import { adminMediaSrc } from "../lib/admin-media";

import { WorkflowUxProvider } from "../workflow/WorkflowUxContext";
import { AssistantWidget } from './assistant/AssistantWidget';
import { WhatsNewModal } from './WhatsNewModal';
import { canUseAssistant, openAssistant } from '../lib/assistant-widget';
import { SectionSubNavCard } from "./SectionSubNavCard";
import {
  SectionNavOwnershipProvider,
  useSectionNavOwned,
} from "./section-nav-ownership";

import { AppShell, MaintenanceBanner, PageLoadFallback } from "@ds";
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
  type IconName,
  type NotificationEntry,
} from '@ds5';
import { useShellLanguage, useShellTheme } from "./shell-prefs";

import { useNotifications } from "../hooks/useNotifications";
import {
  localizedNotificationBody,
  localizedNotificationTitle,
} from "../modules/notifications/notification-links";
import { notificationHref } from "../services/notificationsService";

function sidebarLabel(label: string, isArabic: boolean): string {
  if (!isArabic) return label;
  const ar: Record<string, string> = {
    Dashboard: "لوحة التحكم",
    Reports: "التقارير",
    Orders: "الطلبات",
    WMS: "إدارة المستودع",
    OMS: "إدارة الطلبات",
    Inbound: "الوارد",
    Outbound: "الصادر",
    "OMS Dashboard": "لوحة OMS",
    "OMS Orders": "طلبات OMS",
    Batches: "المجموعات",
    COD: "COD",
    "OMS Returns": "مرتجعات OMS",
    "Needs attention": "بحاجة لمراجعة",
    Settlements: "التسويات",
    Inventory: "المخزون",
    Tasks: "المهام",
    "Cycle count": "الجرد الدوري",
    "Outbound Order Returns": "مرتجعات أوامر الصادر",
    Returns: "مرتجعات أوامر الصادر",
    Products: "المنتجات",
    Locations: "المواقع التخزينية",
    Warehouses: "المستودعات",
    Customers: "العملاء",
    Clients: "العملاء",
    Finance: "الإدارة المالية",
    Forms: "النماذج",
    Users: "المستخدمون",
    "Audit logs": "سجل التدقيق",
    "Order intake log": "سجل استلام الطلبات",
    Notifications: "الإشعارات",
    Settings: "الإعدادات",
    Backups: "النسخ الاحتياطي",
    "Carriers": "الناقلون",
    "Shipping Fee Rates": "تسعيرات الشحن",
    "Carrier catch-up": "استدراك تحديثات الشحن",
    "Order currency": "عملة الطلبات",
    Contracts: "العقود",
    Billing: "الفوترة",
    Profile: "الملف الشخصي",
    "Sign out": "تسجيل الخروج",
    "Carrier Costs": "تكاليف الناقلين",
    General: "عام",
    Admin: "الإدارة",
  };
  return ar[label] ?? label;
}

function friendlyRole(role: string): string {
  const m: Record<string, string> = {
    super_admin: "Super admin",
    wh_manager: "Admin",
    wh_operator: "Worker",
    finance: "Finance",
    client_admin: "Client admin",
    client_staff: "Client staff",
  };
  return m[role] ?? role;
}

function displayName(user: {
  fullName?: string;
  email?: string | null;
}): string {
  return user.fullName?.trim() || user.email || "Account";
}

interface FlatNavItem {
  label: string;
  icon: IconName;
  to: string;
  section: "general" | "wms" | "oms" | "finance" | "admin";
  active: (pathname: string, search: string) => boolean;
}

/** Lucide icon per page (design system: lucide only, named in ds5/icons.ts). */
const NAV_ICONS: Record<string, IconName> = {
  "/dashboard/overview": "dashboard",
  "/orders/inbound": "inbound",
  "/orders/outbound": "outbound",
  "/inventory/stock": "boxes",
  "/tasks": "tasks",
  "/cycle-count": "list-checks",
  "/returns": "undo",
  "/products": "tag",
  "/locations": "map-pin",
  "/warehouses": "warehouse",
  "/oms/dashboard": "grid",
  "/orders/oms": "shopping-bag",
  "/oms/batches": "layers",
  "/oms/cod": "banknote",
  "/oms/returns": "archive-restore",
  "/contracts/grn": "file-pen",
  "/reports": "file-chart",
  "/clients": "building",
  "/forms": "clipboard-pen",
  "/finance/overview": "wallet",
  "/finance/carrier-costs": "coins",
  "/finance/settlements": "handshake",
  "/finance/needs-attention": "alert",
  "/billing/plans": "receipt",
  "/users/warehouse_users": "users",
  "/audit-logs": "scroll-text",
  "/order-intake-logs": "scroll-text",
  "/notifications": "bell",
  "/backups": "database-backup",
  "/shipping/companies": "truck",
  "/shipping/fee-rates": "badge-dollar",
  "/shipping/catch-up": "rotate-ccw",
  "/settings/order-currency": "banknote",
};

const ADMIN_PATHS = [
  "/users",
  "/audit-logs",
  "/order-intake-logs",
  "/notifications",
  "/backups",
  "/settings",
  "/shipping",
];

function sectionOf(
  to: string,
  group: "wms" | "oms" | null | undefined,
): FlatNavItem["section"] {
  if (group) return group;
  if (to.startsWith("/finance") || to.startsWith("/billing")) return "finance";
  if (ADMIN_PATHS.some((p) => to.startsWith(p))) return "admin";
  return "general";
}

function buildFlatNav(
  t: (s: string) => string,
  role: string | undefined,
  features: NavFeatures = {},
): FlatNavItem[] {
  return navItemsForRole(role, features).map((item) => ({
    label: t(item.labelKey),
    icon: NAV_ICONS[item.to] ?? "grid",
    to: item.to,
    section: sectionOf(item.to, item.group),
    active: (p) => item.match(p),
  }));
}

const SECTIONS: Array<{ key: FlatNavItem["section"]; label: string | null }> = [
  { key: "general", label: null },
  { key: "wms", label: "WMS" },
  { key: "oms", label: "OMS" },
  { key: "finance", label: "Finance" },
  { key: "admin", label: "Admin" },
];

function SidebarNavContent({
  items,
  pathname,
  search,
  navigate,
  t,
  collapsed,
  label,
}: {
  items: FlatNavItem[];
  pathname: string;
  search: string;
  navigate: (to: string) => void;
  t: (s: string) => string;
  collapsed: boolean;
  label: string;
}) {
  return (
    <SideNav label={label}>
      {SECTIONS.map(({ key, label: sectionLabel }) => {
        const list = items.filter((i) => i.section === key);
        if (list.length === 0) return null;
        return (
          <Fragment key={key}>
            {sectionLabel ? <NavSection label={t(sectionLabel)} /> : null}
            {list.map((item) => (
              <NavItem
                key={item.to}
                href={item.to}
                icon={item.icon}
                label={item.label}
                current={item.active(pathname, search)}
                collapsed={collapsed}
                onNavigate={navigate}
              />
            ))}
          </Fragment>
        );
      })}
    </SideNav>
  );
}

export function Layout() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const { pathname, search } = useLocation();
  useRouteDocumentTitle(pathname);

  const [drawerOpen, setDrawerOpen] = useState(false);
  // Desktop sidebar can shrink to icons so tables get the room; the choice is remembered per browser.
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem("wms.sidebar.collapsed") === "1";
    } catch {
      return false;
    }
  });
  useEffect(() => {
    try {
      window.localStorage.setItem(
        "wms.sidebar.collapsed",
        sidebarCollapsed ? "1" : "0",
      );
    } catch {
      /* storage unavailable: the choice just is not remembered */
    }
  }, [sidebarCollapsed]);
  const [panel, setPanel] = useState<"notifications" | "user" | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);
  const [activeHit, setActiveHit] = useState(0);

  const { language, setLanguage, isArabic } = useShellLanguage();
  const { isDark, toggle: toggleTheme } = useShellTheme();

  const t = (label: string) => sidebarLabel(label, isArabic);

  const searchInputRef = useRef<HTMLInputElement>(null);
  const searchWrapRef = useRef<HTMLDivElement>(null);
  const bellRef = useRef<HTMLButtonElement>(null);
  const profileRef = useRef<HTMLButtonElement>(null);
  const notifId = useId();
  const userMenuId = useId();
  const searchListId = "admin-global-search-results";

  useEffect(() => {
    setDrawerOpen(false);
    setSearchOpen(false);
    setPanel(null);
  }, [pathname, search]);

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setSearchOpen(true);
        searchInputRef.current?.focus();
      }
      if (e.key === "Escape") {
        setSearchOpen(false);
        setDrawerOpen(false);
      }
    }
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  const homePath = defaultHomePath(user?.role);
  const financeFeatures = useFinanceFeatures(user?.role);
  const navItems = buildFlatNav(t, user?.role, financeFeatures);
  const notifications = useNotifications();

  const isMacShortcut =
    typeof navigator !== "undefined" &&
    (/Mac|iPhone|iPad|iPod/i.test(navigator.platform) ||
      /Mac OS X|Macintosh/i.test(navigator.userAgent));
  const quickJumpHint = isMacShortcut ? "⌘K" : "Ctrl+K";

  const qNorm = searchQuery.trim().toLowerCase();
  const filteredNavItems = qNorm
    ? navItems.filter((item) => item.label.toLowerCase().includes(qNorm))
    : navItems;

  function formatNotificationTime(iso: string): string {
    const diff = Date.now() - new Date(iso).getTime();
    const mins = Math.floor(diff / 60_000);
    if (mins < 1) return isArabic ? "الآن" : "Just now";
    if (mins < 60) return isArabic ? `منذ ${mins} د` : `${mins}m ago`;
    const hours = Math.floor(mins / 60);
    if (hours < 24) return isArabic ? `منذ ${hours} س` : `${hours}h ago`;
    const days = Math.floor(hours / 24);
    if (days < 7) return isArabic ? `منذ ${days} ي` : `${days}d ago`;
    return new Date(iso).toLocaleDateString();
  }

  async function onNotificationClick(item: NotificationEntry): Promise<void> {
    setPanel(null);
    if (!item.isRead) {
      await notifications.markRead(item.id);
    }
    const full = notifications.items.find((n) => n.id === item.id);
    const href = full ? notificationHref(full) : undefined;
    if (href) navigate(href);
  }

  async function handleLogout() {
    setPanel(null);
    await logout();
    navigate("/login", { replace: true });
  }

  function go(to: string) {
    setSearchOpen(false);
    setSearchQuery("");
    setDrawerOpen(false);
    navigate(to);
  }

  const name = user ? displayName(user) : "";
  const roleLabel = user ? friendlyRole(user.role) : "";

  const sidebar = (
    <>
      <SidebarBrand
        closeLabel={isArabic ? "إغلاق القائمة" : "Close menu"}
        onClose={() => setDrawerOpen(false)}
      />
      <SidebarNavContent
        items={navItems}
        pathname={pathname}
        search={search}
        navigate={go}
        t={t}
        collapsed={sidebarCollapsed}
        label={isArabic ? "التنقل الرئيسي" : "Main navigation"}
      />
      {user ? (
        <div className="ed-sidebar-foot">
          <ProfileButton
            ref={profileRef}
            name={name}
            role={roleLabel}
            avatarUrl={adminMediaSrc(user.avatarUrl)}
            label={isArabic ? `الحساب: ${name}` : `Account: ${name}`}
            expanded={panel === "user"}
            controls={userMenuId}
            onClick={() => setPanel((p) => (p === "user" ? null : "user"))}
          />
        </div>
      ) : null}
    </>
  );

  const topbar = (
    <>
      <Topbar>
        <IconButton
          className="ed-desktop-only"
          icon={sidebarCollapsed ? "panel-open" : "panel-close"}
          label={
            sidebarCollapsed
              ? isArabic
                ? "توسيع القائمة"
                : "Expand sidebar"
              : isArabic
                ? "طي القائمة"
                : "Collapse sidebar"
          }
          aria-pressed={sidebarCollapsed}
          onClick={() => setSidebarCollapsed((v) => !v)}
        />
        <IconButton
          className="ed-mobile-only"
          icon="menu"
          label={isArabic ? "فتح القائمة" : "Open menu"}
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
                if (
                  !searchWrapRef.current?.contains(
                    e.relatedTarget as Node | null,
                  )
                )
                  setSearchOpen(false);
              }}
              onKeyDown={(e) => {
                if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                  e.preventDefault();
                  const n = filteredNavItems.length;
                  if (n)
                    setActiveHit((i) =>
                      e.key === "ArrowDown" ? (i + 1) % n : (i - 1 + n) % n,
                    );
                }
                if (e.key === "Enter") {
                  e.preventDefault();
                  const hit =
                    filteredNavItems[activeHit] ?? filteredNavItems[0];
                  if (hit) go(hit.to);
                }
              }}
              placeholder={
                isArabic
                  ? "انتقال سريع إلى الصفحات..."
                  : "Quick jump to pages..."
              }
              aria-label={isArabic ? "انتقال سريع" : "Quick jump"}
              aria-expanded={searchOpen}
              aria-controls={searchListId}
              aria-activedescendant={
                searchOpen && filteredNavItems[activeHit]
                  ? `${searchListId}-${activeHit}`
                  : undefined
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
              aria-label={isArabic ? "انتقال سريع" : "Quick jump"}
              className="ed-menu"
              style={{
                top: 44,
                insetInline: 0,
                maxHeight: 340,
                overflowY: "auto",
              }}
            >
              <div className="ed-menu-label">
                {isArabic ? "انتقال سريع" : "Quick jump"}
              </div>
              {filteredNavItems.length === 0 ? (
                <div className="ed-menu-empty">
                  {isArabic ? "لا توجد نتائج" : "No matching pages"}
                </div>
              ) : (
                filteredNavItems.map((item, i) => (
                  <button
                    key={item.to}
                    id={`${searchListId}-${i}`}
                    type="button"
                    role="option"
                    aria-selected={i === activeHit}
                    tabIndex={-1}
                    className="ed-menu-item"
                    onMouseEnter={() => setActiveHit(i)}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => go(item.to)}
                  >
                    <Icon name={item.icon} />
                    {item.label}
                  </button>
                ))
              )}
            </div>
          ) : null}
        </div>

        {user ? (
          <div className="ed-topbar-right">
            <button
              type="button"
              className="ed-lang"
              lang={isArabic ? "en" : "ar"}
              aria-label={
                isArabic ? "Switch to English" : "التبديل إلى العربية"
              }
              title={isArabic ? "English" : "العربية"}
              onClick={() => setLanguage(isArabic ? "EN" : "AR")}
            >
              {isArabic ? "EN" : "العربية"}
            </button>
            <IconButton
              icon={isDark ? "sun" : "moon"}
              label={
                isDark
                  ? isArabic
                    ? "الوضع الفاتح"
                    : "Switch to light mode"
                  : isArabic
                    ? "الوضع الداكن"
                    : "Switch to dark mode"
              }
              onClick={toggleTheme}
            />
            <span
              className="ed-topbar-sep ed-desktop-only"
              aria-hidden="true"
            />
            {/* Owner 2026-12-16: on a phone the assistant lives here (no floating bubble over the page). */}
            {canUseAssistant(user.role) ? (
              <IconButton
                className="ed-mobile-only"
                data-testid="assistant-topbar"
                icon="sparkles"
                label={isArabic ? "المساعد الذكي" : "AI assistant"}
                onClick={openAssistant}
              />
            ) : null}
            <IconButton
              ref={bellRef}
              icon="bell"
              label={isArabic ? "الإشعارات" : "Notifications"}
              count={notifications.unreadCount}
              aria-haspopup="dialog"
              aria-expanded={panel === "notifications"}
              aria-controls={panel === "notifications" ? notifId : undefined}
              onClick={() =>
                setPanel((p) =>
                  p === "notifications" ? null : "notifications",
                )
              }
            />
            <IconButton
              icon="log-out"
              label={t("Sign out")}
              onClick={() => void handleLogout()}
            />
          </div>
        ) : null}
      </Topbar>
      <MaintenanceBanner isArabic={isArabic} />
    </>
  );

  return (
    <>
    <div id="admin-root" key={language}>
      <AppShell.SkipNav />
      <Shell
        collapsed={sidebarCollapsed}
        drawerOpen={drawerOpen}
        onCloseDrawer={() => setDrawerOpen(false)}
        corner={
          <ShellCorner href={homePath} label="EMDAD — Home" onNavigate={go} />
        }
        sidebar={sidebar}
        topbar={topbar}
      >
        <WorkflowUxProvider>
          <SectionNavOwnershipProvider>
            <MainWithOptionalSectionNav isArabic={isArabic} />
          </SectionNavOwnershipProvider>
        </WorkflowUxProvider>
      </Shell>

      <Popover
        open={panel === "notifications"}
        onClose={() => setPanel(null)}
        anchorRef={bellRef}
        id={notifId}
        label={isArabic ? "الإشعارات" : "Notifications"}
      >
        <NotificationList
          items={notifications.items.map((item) => ({
            id: item.id,
            title: localizedNotificationTitle(item, isArabic),
            body: localizedNotificationBody(item, isArabic),
            isRead: item.isRead,
            createdAt: item.createdAt,
          }))}
          loading={notifications.isLoading}
          title={isArabic ? "الإشعارات" : "Notifications"}
          emptyLabel={isArabic ? "لا توجد إشعارات" : "No notifications yet"}
          loadingLabel={isArabic ? "جارٍ التحميل…" : "Loading…"}
          markAllLabel={isArabic ? "تعليم الكل كمقروء" : "Mark all read"}
          viewAllLabel={isArabic ? "عرض الكل" : "View all"}
          formatTime={formatNotificationTime}
          onMarkAll={() => void notifications.markAllRead()}
          onItem={(item) => void onNotificationClick(item)}
          onViewAll={() => go("/notifications")}
        />
      </Popover>

      <Popover
        open={panel === "user"}
        onClose={() => setPanel(null)}
        anchorRef={profileRef}
        align="start"
        side="above"
        kind="menu"
        id={userMenuId}
        label={isArabic ? "الحساب" : "Account"}
      >
        <div className="ed-menu-head">
          <Avatar
            name={name}
            url={user ? adminMediaSrc(user.avatarUrl) : null}
          />
          <span style={{ minWidth: 0 }}>
            <b>{name}</b>
            <span>{roleLabel}</span>
          </span>
        </div>
        <div className="ed-menu-sep" role="separator" />
        <button
          type="button"
          role="menuitem"
          className="ed-menu-item"
          onClick={() => go("/profile")}
        >
          <Icon name="user" />
          {t("Profile")}
        </button>
        <div className="ed-menu-label">{isArabic ? "اللغة" : "Language"}</div>
        <button
          type="button"
          role="menuitemradio"
          aria-checked={language === "EN"}
          className="ed-menu-item"
          onClick={() => {
            setPanel(null);
            setLanguage("EN");
          }}
        >
          <Icon name="languages" />
          English
        </button>
        <button
          type="button"
          role="menuitemradio"
          aria-checked={language === "AR"}
          className="ed-menu-item"
          lang="ar"
          onClick={() => {
            setPanel(null);
            setLanguage("AR");
          }}
        >
          <Icon name="languages" />
          العربية
        </button>
        <div className="ed-menu-sep" role="separator" />
        <button
          type="button"
          role="menuitem"
          className="ed-menu-item ed-danger"
          onClick={() => void handleLogout()}
        >
          <Icon name="log-out" />
          {t("Sign out")}
        </button>
      </Popover>

      <AssistantWidget isArabic={isArabic} />
    </div>
    {/* Outside the frame above, which is rebuilt on a language change. */}
    <WhatsNewModal user={user} isArabic={isArabic} />
    </>
  );
}

function MainWithOptionalSectionNav({ isArabic }: { isArabic: boolean }) {
  const { pathname } = useLocation();
  const sectionNavOwned = useSectionNavOwned();
  return (
    <>
      {!sectionNavOwned ? <SectionSubNavCard isArabic={isArabic} /> : null}
      <Suspense fallback={<PageLoadFallback />}>
        <ErrorBoundary resetKey={pathname}>
          <RequireRouteAccess>
            <Outlet />
          </RequireRouteAccess>
        </ErrorBoundary>
      </Suspense>
    </>
  );
}
