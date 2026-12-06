"use client";

import { useMemo, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { KIND_ICON, KIND_LABEL, notificationHref, type Notification } from "@/lib/notifications";
import { markRead, markAllRead, dismiss, dismissAll } from "./actions";
import { SwipeRow } from "@/components/SwipeRow";
import { AppBadgeSummary } from "@/components/AppBadgeSummary";
import type { AppBadgeSummary as AppBadgeData } from "@/lib/app-badge";

type Tab = "personal" | "business";

const SEVERITY_ACCENT: Record<Notification["severity"], string> = {
  info: "bg-blue-400",
  warning: "bg-amber-400",
  danger: "bg-red-500",
};

const SEVERITY_BADGE: Record<Notification["severity"], string> = {
  info: "bg-accent/10 text-accent border-accent/30",
  warning: "bg-warn/10 text-warn border-warn/30",
  danger: "bg-neg/10 text-neg border-neg/30",
};

function timeAgo(iso: string): string {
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

export function NotificationsClient({
  initial,
  initialTab,
  appBadge,
}: {
  initial: Notification[];
  initialTab: Tab;
  appBadge: AppBadgeData;
}) {
  const [tab, setTab] = useState<Tab>(initialTab);
  const [isPending, startTransition] = useTransition();
  const [generating, setGenerating] = useState(false);
  const router = useRouter();

  const filtered = useMemo(() => initial.filter((n) => n.scope === tab), [initial, tab]);
  const unreadByScope = useMemo(() => {
    const out = { personal: 0, business: 0 };
    for (const n of initial) {
      if (!n.read_at && !n.dismissed_at) out[n.scope] += 1;
    }
    return out;
  }, [initial]);

  async function refresh() {
    setGenerating(true);
    try {
      await fetch("/api/notifications/generate", { method: "POST" });
      router.refresh();
    } finally {
      setGenerating(false);
    }
  }

  return (
    <div className="p-4 sm:p-6 space-y-5 max-w-3xl mx-auto">
      {/* Header */}
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-foreground">Notifications</h1>
          <p className="text-xs text-muted mt-0.5">Alerts and reminders across your finances</p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={refresh}
            disabled={generating}
            className="text-xs font-semibold px-3 py-1.5 rounded-md border border-border bg-card text-foreground hover:bg-surface disabled:opacity-50"
          >
            {generating ? "Refreshing…" : "Refresh"}
          </button>
          <button
            type="button"
            disabled={isPending || filtered.every((n) => n.read_at)}
            onClick={() => startTransition(() => markAllRead(tab))}
            className="text-xs font-semibold px-3 py-1.5 rounded-md border border-border bg-card text-foreground hover:bg-surface disabled:opacity-50"
          >
            Mark all read
          </button>
          <button
            type="button"
            disabled={isPending || filtered.length === 0}
            onClick={() => startTransition(() => dismissAll(tab))}
            className="text-xs font-semibold px-3 py-1.5 rounded-md border border-neg/30 bg-card text-neg hover:bg-neg/10 disabled:opacity-50"
          >
            Dismiss all
          </button>
        </div>
      </div>

      {/* The app icon's number is overdue to-dos, not these alerts — say where they are. */}
      <AppBadgeSummary summary={appBadge} variant="card" />

      {/* Tab bar — matches Personal/Business toggle pattern */}
      <div className="bg-card rounded-2xl border border-border shadow-sm overflow-hidden flex">
        <TabButton
          label="Personal"
          active={tab === "personal"}
          accent="emerald"
          unread={unreadByScope.personal}
          onClick={() => setTab("personal")}
        />
        <TabButton
          label="Business"
          active={tab === "business"}
          accent="blue"
          unread={unreadByScope.business}
          onClick={() => setTab("business")}
        />
      </div>

      {/* List */}
      {filtered.length === 0 ? (
        <div className="bg-card rounded-2xl border border-border shadow-sm p-10 text-center">
          <p className="text-3xl mb-2">🔔</p>
          <p className="text-sm text-muted font-semibold">You&apos;re all caught up</p>
          <p className="text-xs text-faint mt-1">
            No {tab} alerts right now. Tap Refresh to scan for new ones.
          </p>
        </div>
      ) : (
        <ul className="space-y-2">
          {filtered.map((n) => (
            <NotificationRow key={n.id} n={n} />
          ))}
        </ul>
      )}
    </div>
  );
}

function TabButton({
  label,
  active,
  accent,
  unread,
  onClick,
}: {
  label: string;
  active: boolean;
  accent: "emerald" | "blue";
  unread: number;
  onClick: () => void;
}) {
  const activeClass =
    accent === "emerald"
      ? "bg-pos/10 text-pos border-emerald-500"
      : "bg-accent/10 text-accent border-blue-500";
  return (
    <button
      type="button"
      onClick={onClick}
      className={`flex-1 flex items-center justify-center gap-2 py-3 text-sm font-semibold border-b-2 transition-colors ${
        active ? activeClass : "border-transparent text-muted hover:bg-surface"
      }`}
    >
      {label}
      {unread > 0 && (
        <span
          className={`inline-flex items-center justify-center min-w-[20px] h-[20px] px-1.5 text-[10px] font-bold rounded-full ${
            active
              ? accent === "emerald"
                ? "bg-emerald-600 text-white"
                : "bg-blue-600 text-white"
              : "bg-rose-500 text-white"
          }`}
        >
          {unread}
        </span>
      )}
    </button>
  );
}

function NotificationRow({ n }: { n: Notification }) {
  const [, startTransition] = useTransition();
  const unread = !n.read_at;

  const handleClick = () => {
    if (unread) startTransition(() => markRead(n.id));
  };

  const href = notificationHref(n);
  const body = (
    <div className="flex items-stretch text-left">
      <div className={`w-1 shrink-0 ${SEVERITY_ACCENT[n.severity]}`} />
      <div className="flex-1 px-4 py-3.5">
        <div className="flex items-start justify-between gap-3">
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-2 flex-wrap mb-1">
              <span className="text-base">{KIND_ICON[n.kind]}</span>
              <span
                className={`text-[10px] font-semibold uppercase tracking-wider px-1.5 py-0.5 rounded-full border ${SEVERITY_BADGE[n.severity]}`}
              >
                {KIND_LABEL[n.kind]}
              </span>
              {unread && (
                <span className="w-1.5 h-1.5 rounded-full bg-rose-500" aria-label="unread" />
              )}
              <span className="text-[11px] text-faint ml-auto">{timeAgo(n.created_at)}</span>
            </div>
            <p className={`text-sm ${unread ? "font-semibold text-foreground" : "text-foreground"}`}>
              {n.title}
            </p>
            {n.body && <p className="text-xs text-muted mt-1 whitespace-pre-line">{n.body}</p>}
          </div>
        </div>
      </div>
    </div>
  );

  return (
    <li className={`bg-card rounded-2xl border shadow-sm overflow-hidden ${unread ? "border-ring" : "border-border"}`}>
      <SwipeRow onDismiss={() => startTransition(() => dismiss(n.id))}>
        {href ? (
          <Link href={href} onClick={handleClick} className="block hover:bg-surface bg-card">
            {body}
          </Link>
        ) : (
          <button type="button" onClick={handleClick} className="w-full block hover:bg-surface bg-card">
            {body}
          </button>
        )}
        <div className="flex justify-end gap-3 px-4 py-2 border-t border-border bg-surface/60">
          {unread && (
            <button
              type="button"
              onClick={() => startTransition(() => markRead(n.id))}
              className="text-[11px] font-semibold text-muted hover:text-foreground"
            >
              Mark read
            </button>
          )}
          <button
            type="button"
            onClick={() => startTransition(() => dismiss(n.id))}
            className="text-[11px] font-semibold text-faint hover:text-neg"
          >
            Dismiss
          </button>
        </div>
      </SwipeRow>
    </li>
  );
}