"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

/**
 * Phone navigation. Replaces the hamburger as the primary way around.
 *
 * Four destinations plus More, which opens the existing sidebar drawer — so
 * every one of the app's other pages stays exactly where it was and nothing
 * had to be re-homed to ship this.
 *
 * The four are plain <Link>s on purpose, for the same reason the profile tabs
 * are: a link navigates the moment the HTML paints, while an onClick waits for
 * React to hydrate, and on the heavier pages that wait was long enough on an
 * iPhone to swallow taps entirely.
 *
 * Height: 56px of button, flush to the bottom of the screen — no safe-area
 * cushion under it. The inset was tried (PR #3107, #3108) and read as a big
 * empty band below the labels once the app went full-screen, so the room goes
 * into 28px icons instead. The buttons run to the very bottom edge themselves,
 * which is what keeps a low thumb landing on a tab rather than on the iPhone's
 * own bar: the hit area is what matters, not the padding under it.
 */

type Side = "personal" | "business" | "global";

const ICONS = {
  today: (
    <path strokeLinecap="round" strokeLinejoin="round" d="M3 10.5 12 3l9 7.5M5 9.5V20a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V9.5" />
  ),
  money: (
    <path strokeLinecap="round" strokeLinejoin="round" d="M4 7h16M4 12h16M4 17h10" />
  ),
  plan: (
    <path strokeLinecap="round" strokeLinejoin="round" d="M8 3v3m8-3v3M4 9h16M5 5h14a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1Z" />
  ),
  debt: (
    <path strokeLinecap="round" strokeLinejoin="round" d="M3 10h18M3 7a1 1 0 0 1 1-1h16a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V7Zm4 8h4" />
  ),
  more: (
    <path strokeLinecap="round" strokeLinejoin="round" d="M5 12h.01M12 12h.01M19 12h.01" />
  ),
} as const;

function Icon({ d }: { d: React.ReactNode }) {
  return (
    <svg viewBox="0 0 24 24" className="w-7 h-7" fill="none" stroke="currentColor" strokeWidth={1.9} aria-hidden>
      {d}
    </svg>
  );
}

export function BottomTabs({ side, onMore }: { side: Side; onMore: () => void }) {
  const pathname = usePathname();
  const base = `/${side}`;

  const tabs = [
    { key: "today", label: "Today", href: base, icon: ICONS.today },
    { key: "money", label: "Money", href: `${base}/transactions`, icon: ICONS.money },
    { key: "plan", label: "Plan", href: `${base}/cashflow`, icon: ICONS.plan },
    { key: "debt", label: "Debt", href: `${base}/debt`, icon: ICONS.debt },
  ];

  // "Today" is only current on the section root itself; the others match their
  // own subtree so a transaction detail page still highlights Money.
  const isActive = (href: string) =>
    href === base ? pathname === base : pathname === href || pathname.startsWith(href + "/");

  const anyTabActive = tabs.some((t) => isActive(t.href));

  return (
    <nav
      aria-label="Main"
      data-bottom-tabs
      className="shrink-0 z-40 lg:hidden grid grid-cols-5"
      style={{
        background: "var(--sidebar-bg)",
        borderTop: "1px solid var(--sidebar-border)",
      }}
    >
      {tabs.map((t) => {
        const active = isActive(t.href);
        return (
          <Link
            key={t.key}
            href={t.href}
            aria-current={active ? "page" : undefined}
            className="min-h-[56px] flex flex-col items-center justify-center gap-1 py-1.5 transition-colors"
            style={{ color: active ? "var(--accent)" : "var(--sidebar-muted)" }}
          >
            <Icon d={t.icon} />
            <span className="text-[11px] font-bold leading-none">{t.label}</span>
          </Link>
        );
      })}
      <button
        type="button"
        onClick={onMore}
        aria-label="More"
        className="min-h-[56px] flex flex-col items-center justify-center gap-1 py-1.5 transition-colors"
        style={{ color: anyTabActive ? "var(--sidebar-muted)" : "var(--accent)" }}
      >
        <Icon d={ICONS.more} />
        <span className="text-[11px] font-bold leading-none">More</span>
      </button>
    </nav>
  );
}
