"use client";

import Link from "next/link";
import { hasAppBadgeInfo, type AppBadgeSummary as Summary } from "@/lib/app-badge";

/** "Your app icon: 1 starred to-do past due" — the to-dos behind the red
 *  number on the iPhone app icon, by side, each opening that side's Starred
 *  list. Under it, "30 to-dos past due in all", with a link to each side's
 *  Overdue list, so the quiet late ones can be cleared while the starred alert
 *  stays (Chris, 12/02/2026). Used in the bell's dropdown ("panel", sidebar
 *  colours) and on the Notifications page ("card"). Renders nothing when
 *  nothing is late. */
export function AppBadgeSummary({
  summary,
  variant,
  onNavigate,
}: {
  summary: Summary;
  variant: "panel" | "card";
  onNavigate?: () => void;
}) {
  if (!hasAppBadgeInfo(summary)) return null;
  const pastDue = summary.pastDue ?? { total: 0, groups: [] };
  const panel = variant === "panel";
  const text = panel ? { color: "var(--sidebar-text)" } : undefined;
  const muted = panel ? { color: "var(--sidebar-muted)" } : undefined;
  const line = panel ? { borderTop: "1px solid var(--sidebar-border)" } : undefined;
  const titleCls = panel ? "text-xs font-semibold leading-snug" : "text-sm font-semibold text-foreground";
  const noteCls = panel ? "text-[11px] mt-0.5 leading-snug" : "text-xs text-muted mt-0.5";
  const s = (n: number) => (n === 1 ? "" : "s");

  return (
    <section
      aria-label="Past-due to-dos and your app icon number"
      className={panel ? "" : "bg-card rounded-2xl border border-border shadow-sm overflow-hidden"}
    >
      {summary.total > 0 && (
        <>
          <div className={`flex items-start gap-3 ${panel ? "pl-4 pr-3 pt-3 pb-2" : "px-4 pt-4 pb-3"}`}>
            {/* Looks like the badge on the icon, so the two read as the same number. */}
            <span className="shrink-0 min-w-[22px] h-[22px] px-1.5 rounded-full bg-rose-500 text-white text-[11px] font-bold flex items-center justify-center mt-0.5">
              {summary.total > 99 ? "99+" : summary.total}
            </span>
            <div className="flex-1 min-w-0">
              <p className={titleCls} style={text}>
                Your app icon: {summary.total} starred to-do{s(summary.total)} past due
              </p>
              <p className={noteCls} style={muted}>
                The red number counts only starred (★) to-dos that are past due. Here&apos;s where they are:
              </p>
            </div>
          </div>
          <ul>
            {summary.groups.map((g) => (
              <li key={g.key} style={line} className={panel ? "" : "border-t border-border"}>
                <Link
                  href={g.href}
                  onClick={onNavigate}
                  className={`flex items-center gap-3 hover:bg-surface transition-colors ${panel ? "pl-4 pr-3 py-2.5" : "px-4 py-3"}`}
                >
                  <div className="flex-1 min-w-0">
                    <p className={panel ? "text-xs font-semibold" : "text-sm font-semibold text-foreground"} style={text}>
                      {g.label}
                      <span className="ml-2 text-[11px] font-bold px-1.5 py-0.5 rounded-full bg-neg/10 text-neg">
                        {g.count} late
                      </span>
                    </p>
                    <p className={`truncate ${panel ? "text-[11px] mt-1" : "text-xs text-muted mt-1"}`} style={muted}>
                      {g.titles.join(" · ")}
                      {g.count > g.titles.length && ` · +${g.count - g.titles.length} more`}
                    </p>
                  </div>
                  <svg className="w-4 h-4 shrink-0 opacity-60" fill="none" stroke="currentColor" viewBox="0 0 24 24" style={muted} aria-hidden="true">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
                  </svg>
                </Link>
              </li>
            ))}
          </ul>
        </>
      )}

      {/* Every late to-do, starred or not: a plain count (not red — these
          don't buzz or badge the icon) and a link to each side's Overdue list. */}
      {pastDue.total > 0 && (
        <div
          style={summary.total > 0 ? line : undefined}
          className={`flex items-start gap-3 ${summary.total > 0 && !panel ? "border-t border-border" : ""} ${panel ? "pl-4 pr-3 py-3" : "px-4 py-3"}`}
        >
          <span
            className={`shrink-0 min-w-[22px] h-[22px] px-1.5 rounded-full border text-[11px] font-bold flex items-center justify-center mt-0.5 ${panel ? "" : "border-border text-foreground"}`}
            style={panel ? { color: "var(--sidebar-text)", borderColor: "var(--sidebar-muted)" } : undefined}
          >
            {pastDue.total > 99 ? "99+" : pastDue.total}
          </span>
          <div className="flex-1 min-w-0">
            <p className={titleCls} style={text}>
              {pastDue.total} to-do{s(pastDue.total)} past due in all
            </p>
            <p className={noteCls} style={muted}>
              {summary.total > 0 ? `That includes the ${summary.total} starred one${s(summary.total)}. ` : ""}
              The others don&apos;t pop up or count on the app icon. Clear them from the Overdue list:
            </p>
            <div className="flex flex-wrap gap-1.5 mt-2">
              {pastDue.groups.map((g) => (
                <Link
                  key={g.key}
                  href={g.href}
                  onClick={onNavigate}
                  className={`inline-flex items-center gap-1 min-h-[36px] px-3 rounded-full border text-[11px] font-semibold hover:bg-surface transition-colors ${panel ? "" : "border-border text-foreground"}`}
                  style={panel ? { color: "var(--sidebar-text)", borderColor: "var(--sidebar-border)" } : undefined}
                >
                  {g.label} · {g.count}
                  <svg className="w-3 h-3 opacity-60" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
                  </svg>
                </Link>
              ))}
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
