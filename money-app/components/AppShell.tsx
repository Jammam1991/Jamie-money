"use client";

import { createPortal } from "react-dom";
import { useCallback, useEffect, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { Sidebar } from "./Sidebar";
import { useVisiblePoll } from "./useVisiblePoll";
import { BillReminderPopup, type PendingBillReminder } from "./BillReminderPopup";
import { AskClaudePanel } from "./AskClaudePanel";
import { UndoProvider } from "@/lib/undo-context";
import { UndoToast } from "./UndoToast";
import { UndoHistoryButton } from "./UndoHistoryButton";
import type { Person } from "@/lib/person";
import type { TopMode, GlobalSub } from "@/lib/view";
import { KIND_ICON, notificationHref, type NotificationKind } from "@/lib/notifications";
import { QuarantineBadge } from "./QuarantineBadge";
import { dismiss, dismissAll, markRead } from "@/app/notifications/actions";
import { SwipeRow } from "./SwipeRow";
import { AppBadgeSummary } from "./AppBadgeSummary";
import { hasAppBadgeInfo, type AppBadgeSummary as AppBadgeData } from "@/lib/app-badge";
import type { NavCustomization } from "@/lib/nav-customization";
import { DeploymentUpdateNotice } from "./DeploymentUpdateNotice";
import { NavProgressProvider, NavProgressBar } from "./NavProgress";
import { ModeSwitcher } from "./ModeSwitcher";
import { BottomTabs } from "./BottomTabs";
import { TasksMenu } from "./TasksMenu";
import { QuickAddMenu } from "./QuickAddMenu";
import { sideForPerson } from "@/lib/projects";

export function AppShell({
  children,
  selectedPerson: personFromLayout,
  topMode: topModeFromLayout,
  globalSub,
  darkSidebar = true,
  navCustomization,
}: {
  children: React.ReactNode;
  selectedPerson?: Person;
  topMode?: TopMode;
  globalSub?: GlobalSub;
  darkSidebar?: boolean;
  navCustomization?: NavCustomization;
}) {
  // Desktop always shows sidebar via lg:translate-x-0; start closed on mobile
  const [open, setOpen] = useState(false);
  const [userMenuOpen, setUserMenuOpen] = useState(false);
  const [askOpen, setAskOpen] = useState(false);
  const pathname = usePathname();

  // Personal-only copy: one person, one side. No profile tabs to follow, no
  // Business or Global to switch to.
  const selectedPerson: Person | undefined = personFromLayout;
  const topMode: TopMode | undefined = topModeFromLayout;
  const mode = "personal" as const;
  const switcherMode = "personal" as const;
  const askProfile: Person | undefined = selectedPerson;
  const tasksSide = selectedPerson ? sideForPerson(selectedPerson) : null;
  const tasksQuery = tasksSide === "personal" ? `?side=${tasksSide}` : "";

  // Ref kept for the scroll container; native pull-to-refresh is fully disabled
  // app-wide via `overscroll-behavior` (see globals.css). No custom gesture.
  const mainRef = useRef<HTMLElement>(null);

  // Mark the installed app on <html>. The CSS below needs to know, and
  // `display-mode: standalone` is the documented way to ask — but this is the
  // one iOS has answered correctly since forever, so it backs it up. Measured
  // on Chris's iPhone 16 Pro: the page stopped 63pt above the bottom of the
  // screen, which is roughly what iOS reserves for a Safari toolbar that is
  // not there when the app is launched from the home screen.
  useEffect(() => {
    const standalone =
      (window.navigator as Navigator & { standalone?: boolean }).standalone === true ||
      window.matchMedia("(display-mode: standalone)").matches;
    if (standalone) document.documentElement.setAttribute("data-standalone", "true");
    // The native iPhone app (ios/) hands the page the whole screen, home
    // indicator included, so the tab bar has to lift itself clear of it.
    if (/MoneyAppiOS/.test(navigator.userAgent)) {
      document.documentElement.setAttribute("data-native-ios", "true");
    }
  }, []);

  // Sync the mode to <html> so the whole document (including settings pages
  // entered from the gear) picks up the theme variables.
  useEffect(() => {
    const root = document.documentElement;
    const previous = root.getAttribute("data-mode");
    root.setAttribute("data-mode", mode);
    return () => {
      if (previous === null) root.removeAttribute("data-mode");
      else root.setAttribute("data-mode", previous);
    };
  }, [mode]);

  // Auto-close the drawer when the route or selected person changes.
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setOpen(false);
  }, [pathname, selectedPerson]);

  // ESC closes on desktop; lock body scroll while the drawer is open on mobile.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("keydown", onKey);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = prevOverflow;
    };
  }, [open]);

  return (
    <UndoProvider>
    <NavProgressProvider>
    {/* Fixed to the viewport top, so it stays visible however far down the
        page a filter was changed from. */}
    <NavProgressBar />
    <div
      data-mode={mode}
      data-sidebar-light={darkSidebar ? undefined : "true"}
      className="app-shell flex flex-col h-dvh overflow-hidden"
      style={{
        background: "var(--background)",
        // Landscape on a notched iPhone puts the notch on a SIDE, and the page
        // now reaches into it. Zero in portrait, which is how the app is used.
        paddingLeft: "env(safe-area-inset-left)",
        paddingRight: "env(safe-area-inset-right)",
      }}
    >
      {/* Top bar — always visible, all screen sizes.
          No bottom border on purpose: this row and the mode row below share a
          background, so with the divider gone they read as ONE bar instead of
          two stacked bands. The mode row's border is the single line between
          all the chrome and the page.

          The phone padding is deliberately tighter than the desktop's. Measured
          at 375px: the chrome was 166px — a fifth of the screen — before a page
          started. It is 143px now, and the rows cannot be merged any further.
          The mode pills are 246px and the profile tabs 206px against only 137px
          of free space in this row; even shrunk to 11px text they overflow a
          single row by 13px. Merging them would mean abbreviating the labels or
          dropping a control, so the height came out of the padding instead. */}
      <div
        className="flex items-center gap-3 px-3 sm:px-4 py-2 shrink-0 z-40"
        style={{
          background: "var(--sidebar-bg)",
          borderBottom: "1px solid var(--sidebar-border)",
          // iOS may or may not reserve the status bar for us depending on the
          // web-app status-bar style; max() means this is the existing 8px
          // either way, and grows only if the page really does own that strip.
          paddingTop: "max(0.5rem, env(safe-area-inset-top))",
        }}
      >
        {/* Where you are, and the way to everywhere else. The hamburger is
            gone: opening the nav drawer is the More tab's job now, which is
            labelled and sits under the thumb instead of in the far corner. */}
        {/* Legal keeps its own name in the header; it is Global for everything else. */}
        <ModeSwitcher mode={switcherMode} selectedPerson={selectedPerson} globalSub={globalSub} />

        {/* Right cluster: new task/event, tasks, ask claude, quarantine, bell, help, avatar */}
        <div className="ml-auto flex items-center gap-1.5">
          <QuickAddMenu query={tasksQuery} onAsk={() => setAskOpen(true)} />
          <TasksMenu query={tasksQuery} />
          <button
            type="button"
            onClick={() => setAskOpen(true)}
            title="Ask Claude"
            aria-label="Ask Claude"
            className="p-2 rounded-md transition-colors hover:bg-surface"
            style={{ color: "var(--sidebar-muted)" }}
          >
            {/* Claude brand mark */}
            <svg className="w-[18px] h-[18px]" viewBox="0 0 24 24" fill="currentColor" xmlns="http://www.w3.org/2000/svg">
              <path d="M12 1.5a1.06 1.06 0 0 1 1.025.787l1.572 5.886 5.886 1.572a1.06 1.06 0 0 1 0 2.05l-5.886 1.572-1.572 5.886a1.06 1.06 0 0 1-2.05 0l-1.572-5.886-5.886-1.572a1.06 1.06 0 0 1 0-2.05l5.886-1.572 1.572-5.886A1.06 1.06 0 0 1 12 1.5zm6.5 11.75a.6.6 0 0 1 .576.424l.674 2.525 2.525.674a.6.6 0 0 1 0 1.154l-2.525.674-.674 2.525a.6.6 0 0 1-1.154 0l-.674-2.525-2.525-.674a.6.6 0 0 1 0-1.154l2.525-.674.674-2.525a.6.6 0 0 1 .578-.424z"/>
            </svg>
          </button>
          <QuarantineBadge />
          <NotificationBell />
          <UserMenu onOpenChange={setUserMenuOpen} />
        </div>
      </div>

      {/* The Personal / Business / Global pills and the six profile tabs that
          used to live here are now the ModeSwitcher in the bar above. They cost
          two full rows and could not be merged into one at phone width — the
          pills alone measured 246px against 137px of free space. */}

      {/* Update banner — deliberately OUTSIDE <main>. <main> is the scroll
          container, so anything inside it scrolls away; on a long list (983
          transactions) the banner was gone after one flick and "Refresh now"
          became unreachable without scrolling back to the top. Sitting here as
          a shrink-0 sibling, above the content row, it stays put and the
          page's own sticky headers pin directly beneath it. */}
      <DeploymentUpdateNotice />

      {/* Content row: sidebar + main */}
      <div className="flex flex-1 overflow-hidden relative">
        {/* Mobile backdrop — z above any in-page sticky bars (budget KPI cards
            use z-50) so page content is fully covered, not bleeding through. */}
        {open && (
          <div
            className="fixed inset-0 z-[55] bg-black/60 lg:hidden"
            onClick={() => setOpen(false)}
          />
        )}

        {/* Sidebar wrapper — mobile: full-width slide-in drawer; desktop: icon rail that expands on hover, pushing content aside */}
        <div
          className={[
            "shrink-0 transition-all duration-200 ease-in-out",
            // z above the backdrop (z-55) and any in-page sticky bars (z-50) so
            // the open drawer sits cleanly on top instead of letting budget
            // amounts / category rows show through it.
            "absolute inset-y-0 left-0 z-[60] overflow-hidden w-64",
            // Desktop: wrapper reserves a constant 56px rail and never changes
            // width — the inner <aside> floats over the content on hover (see
            // Sidebar.tsx), so the page never reflows when the mouse grazes it.
            "lg:relative lg:inset-auto lg:z-[60] lg:top-0 lg:w-14 lg:translate-x-0 lg:overflow-visible",
            open ? "translate-x-0" : "-translate-x-full",
          ].join(" ")}
        >
          <Sidebar
            onClose={() => setOpen(false)}
            topMode={topMode}
            selectedPerson={selectedPerson}
            globalSub={globalSub}
            navCustomization={navCustomization}
          />
        </div>

        {/* Page content — overflow-x:clip instead of hidden so CSS sticky works inside */}
        <main ref={mainRef} className={`flex-1 overflow-y-auto overflow-x-clip overscroll-y-contain min-w-0 transition-[padding] duration-200 ease-in-out${userMenuOpen ? " sm:pr-72" : ""}`}>
          {children}
        </main>
      </div>

      {/* Phone navigation. A sibling of the scroll container, not inside it,
          so it stays put while a long transaction list scrolls under it. More
          opens the same drawer the hamburger used to, which is why every other
          page in the app is still reachable without being re-homed. */}
      <BottomTabs side={switcherMode} onMore={() => setOpen(true)} />

      <AskClaudePanel open={askOpen} onClose={() => setAskOpen(false)} profile={askProfile} />
      <UndoToast />
      <UndoHistoryButton />
    </div>
    </NavProgressProvider>
    </UndoProvider>
  );
}

type BellNotification = {
  id: string;
  kind: NotificationKind;
  title: string;
  body: string | null;
  link_url: string | null;
  created_at: string;
};

function bellTimeAgo(iso: string): string {
  const diff = Date.now() - new Date(iso).getTime();
  const m = Math.floor(diff / 60000);
  if (m < 1) return "just now";
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  const d = Math.floor(h / 24);
  if (d < 7) return `${d}d ago`;
  return new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

function NotificationBell() {
  const router = useRouter();
  const pathname = usePathname();
  const [count, setCount] = useState(0);
  const [open, setOpen] = useState(false);
  const [notifications, setNotifications] = useState<BellNotification[]>([]);
  // Where the app icon's red number comes from (overdue starred to-dos, not these
  // alerts), read with the list each time the panel opens.
  const [appBadge, setAppBadge] = useState<AppBadgeData | null>(null);
  const [billReminder, setBillReminder] = useState<PendingBillReminder | null>(null);
  const [loading, setLoading] = useState(false);
  const bellRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const [, startTransition] = useTransition();

  // Re-read now when told an alert changed (the sidebar's badge read takes down
  // a finished month's Bill Pay alert) instead of on the next poll.
  const [refreshTick, setRefreshTick] = useState(0);
  useEffect(() => {
    const bump = () => setRefreshTick((n) => n + 1);
    window.addEventListener("notifications:refresh", bump);
    return () => window.removeEventListener("notifications:refresh", bump);
  }, []);

  // Poll badge count every 60s while the tab is in front — see useVisiblePoll
  // for why this must not run in a backgrounded tab.
  useVisiblePoll(
    useCallback(async () => {
      try {
        const res = await fetch("/api/notifications/unread-count", { cache: "no-store" });
        if (!res.ok) return;
        const j = await res.json();
        setCount(j.count ?? 0);
        setBillReminder(j.billReminder ?? null);
      } catch {}
    }, []),
    60_000,
    [pathname, refreshTick],
  );

  // Close on outside click or Escape — check both the bell button and the portaled panel
  useEffect(() => {
    if (!open) return;
    function onMouse(e: MouseEvent) {
      const t = e.target as Node;
      if (
        bellRef.current && !bellRef.current.contains(t) &&
        panelRef.current && !panelRef.current.contains(t)
      ) {
        setOpen(false);
      }
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") setOpen(false);
    }
    document.addEventListener("mousedown", onMouse);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onMouse);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  async function handleToggle() {
    if (open) { setOpen(false); return; }
    setOpen(true);
    setLoading(true);
    try {
      const res = await fetch("/api/notifications/recent", { cache: "no-store" });
      if (res.ok) {
        const j = await res.json();
        setNotifications(j.notifications ?? []);
        setAppBadge(j.appBadge ?? null);
      }
    } catch {}
    setLoading(false);
  }

  // Reading the reminder is what stops it popping again, so the optimistic
  // clear and the badge decrement have to happen even if the write is slow.
  function handleReminderDismiss(id: string) {
    setBillReminder(null);
    setCount(prev => Math.max(0, prev - 1));
    startTransition(() => markRead(id));
  }

  function handleDismiss(id: string) {
    setNotifications(prev => prev.filter(n => n.id !== id));
    setCount(prev => Math.max(0, prev - 1));
    startTransition(() => dismiss(id));
  }

  function handleClearAll() {
    const n = notifications.length;
    setNotifications([]);
    setCount(prev => Math.max(0, prev - n));
    startTransition(() => dismissAll("all"));
  }

  const badge = count > 99 ? "99+" : count > 0 ? String(count) : null;

  return (
    <div ref={bellRef} className="relative">
      <button
        type="button"
        onClick={handleToggle}
        title="Notifications"
        aria-label="Notifications"
        aria-haspopup="true"
        aria-expanded={open}
        className={`relative p-2 rounded-md transition-colors hover:bg-surface ${open ? "bg-surface" : ""}`}
        style={{ color: "var(--sidebar-muted)" }}
      >
        <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
            d="M15 17h5l-1.405-1.405A2.032 2.032 0 0118 14.158V11a6.002 6.002 0 00-4-5.659V5a2 2 0 10-4 0v.341C7.67 6.165 6 8.388 6 11v3.159c0 .538-.214 1.055-.595 1.436L4 17h5m6 0v1a3 3 0 11-6 0v-1m6 0H9" />
        </svg>
        {badge && (
          <span className="absolute -top-0.5 -right-0.5 min-w-[16px] h-[16px] px-1 rounded-full bg-rose-500 text-white text-[10px] font-bold flex items-center justify-center">
            {badge}
          </span>
        )}
      </button>

      {open && createPortal(
        <>
          {/* Mobile backdrop — dims content and taps-to-close */}
          <div
            className="fixed inset-0 z-[199] bg-black/50 sm:hidden"
            onClick={() => setOpen(false)}
            aria-hidden="true"
          />
          {/* Panel rendered at document.body — escapes ALL ancestor stacking contexts */}
          <div
            ref={panelRef}
            role="dialog"
            aria-label="Notifications"
            className={[
              "fixed flex flex-col z-[200] rounded-xl shadow-2xl overflow-hidden",
              // Mobile: full-width inset below top bar
              "left-2 right-2 top-[60px] max-h-[calc(100dvh-72px)]",
              // Desktop: right-anchored panel
              "sm:left-auto sm:right-4 sm:top-[68px] sm:w-80 sm:max-h-[calc(100dvh-80px)]",
            ].join(" ")}
            style={{ background: "var(--sidebar-bg)", border: "1px solid var(--sidebar-border)" }}
          >
            {/* Header */}
            <div className="flex items-center justify-between pl-4 pr-1.5 py-1.5 shrink-0">
              <p className="text-sm font-bold" style={{ color: "var(--sidebar-text)" }}>Notifications</p>
              {/* Tap targets are ≥44px tall (Apple HIG) so they're easy to hit with a finger */}
              <div className="flex items-center gap-1">
                {notifications.length > 0 && (
                  <button
                    type="button"
                    onClick={handleClearAll}
                    className="min-h-[44px] px-3 rounded-lg text-[13px] font-semibold text-neg hover:text-neg hover:bg-black/5 active:bg-black/10 transition-colors"
                  >
                    Clear all
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => { setOpen(false); router.push("/notifications"); }}
                  className="min-h-[44px] px-3 rounded-lg text-[13px] font-semibold hover:bg-black/5 active:bg-black/10 transition-colors"
                  style={{ color: "var(--sidebar-muted)" }}
                >
                  View all
                </button>
                <button
                  type="button"
                  onClick={() => setOpen(false)}
                  className="w-11 h-11 flex items-center justify-center rounded-lg text-2xl leading-none hover:bg-black/5 active:bg-black/10 transition-colors"
                  style={{ color: "var(--sidebar-muted)" }}
                  aria-label="Close notifications"
                >
                  ×
                </button>
              </div>
            </div>

            {/* Divider */}
            <div className="shrink-0" style={{ borderTop: "1px solid var(--sidebar-border)" }} />

            {/* Body — scrolls within the drawer on mobile when content overflows */}
            <div className="flex-1 overflow-y-auto">
              {loading ? (
                <div className="px-4 py-8 text-center text-xs" style={{ color: "var(--sidebar-muted)" }}>
                  Loading…
                </div>
              ) : (
                <>
                {hasAppBadgeInfo(appBadge) && (
                  <div style={{ borderBottom: "1px solid var(--sidebar-border)" }}>
                    <AppBadgeSummary summary={appBadge} variant="panel" onNavigate={() => setOpen(false)} />
                  </div>
                )}
                {notifications.length === 0 ? (
                  hasAppBadgeInfo(appBadge) ? (
                    <p className="px-4 py-4 text-center text-[11px]" style={{ color: "var(--sidebar-muted)" }}>No unread notifications</p>
                  ) : (
                    <div className="px-4 py-8 text-center">
                      <p className="text-xl mb-1">🔔</p>
                      <p className="text-xs font-semibold" style={{ color: "var(--sidebar-text)" }}>All caught up</p>
                      <p className="text-[11px] mt-0.5" style={{ color: "var(--sidebar-muted)" }}>No unread notifications</p>
                    </div>
                  )
                ) : (
                <ul>
                  {notifications.map((n, i) => (
                    <li key={n.id} style={i > 0 ? { borderTop: "1px solid var(--sidebar-border)" } : undefined}>
                      <SwipeRow onDismiss={() => handleDismiss(n.id)}>
                        {/* Swipe only works on a touch screen — the X gives
                            mouse users a way to clear one row too. It sits
                            beside the row button, not inside it, so a tap
                            on it can't also open the notification. */}
                        <div className="flex items-start hover:bg-surface transition-colors" style={{ background: "var(--sidebar-bg)" }}>
                        <button
                          type="button"
                          className="flex-1 min-w-0 flex items-start gap-3 pl-4 pr-1 py-3 text-left"
                          onClick={() => {
                            setOpen(false);
                            router.push(notificationHref(n) ?? "/notifications");
                          }}
                        >
                          <span className="text-base shrink-0 mt-0.5">{KIND_ICON[n.kind]}</span>
                          <div className="flex-1 min-w-0">
                            <p className="text-xs font-semibold leading-snug" style={{ color: "var(--sidebar-text)" }}>
                              {n.title}
                            </p>
                            {n.body && (
                              <p className="text-[11px] mt-0.5 leading-snug line-clamp-2" style={{ color: "var(--sidebar-muted)" }}>
                                {n.body}
                              </p>
                            )}
                          </div>
                          <span className="text-[10px] shrink-0 mt-0.5 whitespace-nowrap" style={{ color: "var(--sidebar-muted)" }}>
                            {bellTimeAgo(n.created_at)}
                          </span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDismiss(n.id)}
                          aria-label="Dismiss notification"
                          title="Dismiss"
                          className="shrink-0 mt-2 mr-2 p-1.5 rounded-md opacity-60 hover:opacity-100 transition-opacity"
                          style={{ color: "var(--sidebar-muted)" }}
                        >
                          <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                          </svg>
                        </button>
                        </div>
                      </SwipeRow>
                    </li>
                  ))}
                </ul>
                )}
                </>
              )}
            </div>

            {/* Footer */}
            <div className="shrink-0" style={{ borderTop: "1px solid var(--sidebar-border)" }}>
              <button
                type="button"
                onClick={() => { setOpen(false); router.push("/notifications"); }}
                className="w-full text-center text-[11px] font-semibold py-2.5 hover:bg-surface transition-colors"
                style={{ color: "var(--sidebar-muted)" }}
              >
                See all notifications →
              </button>
            </div>
          </div>
        </>,
        document.body
      )}

      <BillReminderPopup reminder={billReminder} onDismiss={handleReminderDismiss} />
    </div>
  );
}

const HELP_LINKS: { label: string; href: string; description: string }[] = [
  { label: "Upload transactions", href: "/personal/upload", description: "Import CSV files from your bank" },
  { label: "Reconcile", href: "/personal/reconcile", description: "Match transactions to your bank statement" },
  { label: "Recurring transactions", href: "/settings/recurring", description: "Manage subscriptions & bills" },
  { label: "Rules", href: "/settings/rules", description: "Auto-categorize transactions" },
  { label: "Categories", href: "/settings/categories", description: "Customize how spending is grouped" },
];


const SETTINGS_MENU: { label: string; href: string; icon: React.ReactNode }[] = [
  {
    label: "General",
    href: "/settings/general",
    icon: (
      <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
          d="M16 7a4 4 0 11-8 0 4 4 0 018 0zM12 14a7 7 0 00-7 7h14a7 7 0 00-7-7z" />
      </svg>
    ),
  },
  {
    label: "Accounts",
    href: "/settings/accounts",
    icon: (
      <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
          d="M3 21h18M5 21V10l7-5 7 5v11M9 21v-6h6v6" />
      </svg>
    ),
  },
  {
    label: "Categories",
    href: "/settings/categories",
    icon: (
      <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
          d="M7 7a2 2 0 11-4 0 2 2 0 014 0zm14 0a2 2 0 11-4 0 2 2 0 014 0zM7 17a2 2 0 11-4 0 2 2 0 014 0zm14 0a2 2 0 11-4 0 2 2 0 014 0zM7 7l10 10M17 7L7 17" />
      </svg>
    ),
  },
  {
    label: "Notifications",
    href: "/settings/notifications",
    icon: (
      <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
          d="M15 17h5l-1.405-1.405A2.032 2.032 0 0118 14.158V11a6.002 6.002 0 00-4-5.659V5a2 2 0 10-4 0v.341C7.67 6.165 6 8.388 6 11v3.159c0 .538-.214 1.055-.595 1.436L4 17h5m6 0v1a3 3 0 11-6 0v-1m6 0H9" />
      </svg>
    ),
  },
  {
    label: "All recurring",
    href: "/settings/recurring",
    icon: (
      <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
          d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9M20 20v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
      </svg>
    ),
  },
  {
    label: "Rules",
    href: "/settings/rules",
    icon: (
      <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
          d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2m-6 9h6m-6 4h4" />
      </svg>
    ),
  },
  {
    label: "Upload transactions",
    href: "/personal/upload",
    icon: (
      <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
          d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-8l-4-4m0 0L8 8m4-4v12" />
      </svg>
    ),
  },
];

// JM avatar — hover or click opens a dropdown with Quick Links + Settings
function UserMenu({ onOpenChange }: { onOpenChange?: (open: boolean) => void }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const router = useRouter();
  const pathname = usePathname();
  const closeTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  useEffect(() => {
    if (!open) return;
    function handleKey(e: KeyboardEvent) {
      if (e.key === "Escape") { setOpen(false); onOpenChange?.(false); }
    }
    document.addEventListener("keydown", handleKey);
    return () => document.removeEventListener("keydown", handleKey);
  }, [open, onOpenChange]);

  function handleMouseEnter() {
    clearTimeout(closeTimerRef.current);
    setOpen(true);
    onOpenChange?.(true);
  }

  function handleMouseLeave() {
    closeTimerRef.current = setTimeout(() => { setOpen(false); onOpenChange?.(false); }, 150);
  }

  function navigate(href: string) {
    setOpen(false);
    onOpenChange?.(false);
    router.push(href);
  }

  return (
    <div
      ref={ref}
      className="relative ml-1"
      onMouseEnter={handleMouseEnter}
      onMouseLeave={handleMouseLeave}
    >
      <Link
        href="/settings/general"
        aria-label="Account settings"
        className="w-8 h-8 rounded-full bg-green-600 hover:bg-green-500 transition-colors flex items-center justify-center text-white font-bold text-xs ring-2 ring-border"
      >
        JM
      </Link>

      {open && (
        // pt-2 bridges the gap between the button and the panel so the mouse
        // never leaves the container while moving between them
        <div className="absolute right-0 top-full pt-2 z-50" style={{ minWidth: "18rem" }}>
          <div
            role="menu"
            className="rounded-xl shadow-2xl overflow-y-auto max-h-[80dvh]"
            style={{ background: "var(--sidebar-bg)", border: "1px solid var(--sidebar-border)" }}
          >
            {/* Quick Links section */}
            <div className="px-4 pt-4 pb-1">
              <p className="text-[11px] font-bold uppercase tracking-wider" style={{ color: "var(--sidebar-muted)" }}>
                Quick Links
              </p>
            </div>
            <nav className="px-2 pb-2" style={{ borderBottom: "1px solid var(--sidebar-border)" }}>
              {HELP_LINKS.map((item) => {
                const active = pathname === item.href || pathname.startsWith(item.href + "/");
                return (
                  <button
                    key={item.href}
                    type="button"
                    role="menuitem"
                    onClick={() => navigate(item.href)}
                    className={`w-full flex flex-col px-3 py-2 rounded-lg text-left transition-colors ${
                      active ? "" : "hover:bg-surface"
                    }`}
                    style={{ background: active ? "var(--sidebar-active)" : undefined }}
                  >
                    <span className="text-sm font-medium" style={{ color: active ? "white" : "var(--sidebar-text)" }}>
                      {item.label}
                    </span>
                    <span className="text-xs" style={{ color: active ? "rgba(255,255,255,0.7)" : "var(--sidebar-muted)" }}>
                      {item.description}
                    </span>
                  </button>
                );
              })}
            </nav>

            {/* Settings section */}
            <div className="px-4 pt-3 pb-1">
              <p className="text-[11px] font-bold uppercase tracking-wider" style={{ color: "var(--sidebar-muted)" }}>
                Settings
              </p>
            </div>
            <nav className="px-2 pb-2">
              {SETTINGS_MENU.map((item) => {
                const active = pathname === item.href || pathname.startsWith(item.href + "/");
                return (
                  <button
                    key={item.href}
                    type="button"
                    role="menuitem"
                    onClick={() => navigate(item.href)}
                    className={`w-full flex items-center gap-3 px-3 py-2 rounded-lg text-sm font-medium text-left transition-colors ${
                      active ? "" : "hover:bg-surface"
                    }`}
                    style={{
                      background: active ? "var(--sidebar-active)" : undefined,
                      color: active ? "white" : "var(--sidebar-muted)",
                    }}
                  >
                    <span style={{ opacity: active ? 1 : 0.85 }}>{item.icon}</span>
                    {item.label}
                  </button>
                );
              })}
            </nav>
          </div>
        </div>
      )}
    </div>
  );
}




