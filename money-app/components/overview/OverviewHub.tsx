// The card Overview: one big "how's the month going" card, then small coloured
// cards that each answer one question. Tapping a card opens its details in a
// panel that slides up over the page; swiping back (or ×) closes it.
//
// How opening works, and why it needs no JavaScript to start: every card is a
// plain link to `#ov-<id>`, and every panel is `hidden target:flex` — the
// browser shows the panel whose id matches the address's #hash. On an iPhone
// the overview takes seconds to hydrate, and a tap on a JS button in that
// window is silently dropped (see project memory "iOS taps need links"). A link
// works the moment the HTML is on screen.
//
// What does need JavaScript is the panel's CONTENT: the detailed sections are
// heavy (charts, long lists) and used to mount only as they scrolled near the
// screen (DeferredMount). Each panel body (OverviewSheetBody) mounts its
// sections the first time its panel opens, then keeps them.
//
// This is a server component. The only client pieces are OverviewSheetBody and
// OverviewHubKeys (Escape key, and closing with Back so history stays clean).
//
// Pop-ups inside a panel: the panel sits at z-[62] — above the top bar and tab
// bar (z-40), the page's sticky header (z-30) and the laptop sidebar (z-[60]),
// below every app pop-up (transaction detail z-[70], tile sheets z-[65]), so
// those still open on top.
// Nothing on the panel itself may use transform, filter or backdrop-filter
// once it is open: any of those would trap a nested `position: fixed` pop-up
// inside the panel's box. (The slide-in animation's transform ends, with no
// fill, after 0.22s.)

import Link from "next/link";
import { Fragment, type ReactNode } from "react";
import { SeveranceStale } from "@/components/SeveranceView";
import {
  ovMoney,
  type OverviewAlerts,
  type OverviewCard,
  type OverviewGroup,
  type OverviewHero,
  type OverviewIcon,
  type OverviewSection,
  type OverviewTone,
  type OverviewVisual,
} from "@/lib/overview-hub";
import { OverviewHubKeys, OverviewSheetBody } from "./OverviewHubClient";

// Literal class strings so Tailwind sees every one of them.
const TONES: Record<
  OverviewTone,
  { card: string; chip: string; label: string; bar: string; soft: string; blob: string; head: string }
> = {
  mint: {
    card: "from-emerald-50 to-white border-emerald-200/80",
    chip: "bg-emerald-500",
    label: "text-emerald-700",
    bar: "bg-emerald-400",
    soft: "bg-emerald-100",
    blob: "bg-emerald-200/50",
    head: "from-emerald-600 to-teal-700",
  },
  coral: {
    card: "from-rose-50 to-white border-rose-200/80",
    chip: "bg-rose-500",
    label: "text-rose-700",
    bar: "bg-rose-400",
    soft: "bg-rose-100",
    blob: "bg-rose-200/50",
    head: "from-rose-600 to-red-700",
  },
  grape: {
    card: "from-violet-50 to-white border-violet-200/80",
    chip: "bg-violet-500",
    label: "text-violet-700",
    bar: "bg-violet-400",
    soft: "bg-violet-100",
    blob: "bg-violet-200/50",
    head: "from-violet-600 to-purple-800",
  },
  sky: {
    card: "from-sky-50 to-white border-sky-200/80",
    chip: "bg-sky-500",
    label: "text-sky-700",
    bar: "bg-sky-400",
    soft: "bg-sky-100",
    blob: "bg-sky-200/50",
    head: "from-sky-600 to-blue-700",
  },
  sun: {
    card: "from-amber-50 to-white border-amber-200/80",
    chip: "bg-amber-500",
    label: "text-amber-700",
    bar: "bg-amber-400",
    soft: "bg-amber-100",
    blob: "bg-amber-200/60",
    head: "from-amber-600 to-orange-700",
  },
  tangerine: {
    card: "from-orange-50 to-white border-orange-200/80",
    chip: "bg-orange-500",
    label: "text-orange-700",
    bar: "bg-orange-400",
    soft: "bg-orange-100",
    blob: "bg-orange-200/50",
    head: "from-orange-600 to-red-700",
  },
  ocean: {
    card: "from-blue-50 to-white border-blue-200/80",
    chip: "bg-blue-600",
    label: "text-blue-700",
    bar: "bg-blue-400",
    soft: "bg-blue-100",
    blob: "bg-blue-200/50",
    head: "from-blue-600 to-indigo-800",
  },
  pink: {
    card: "from-pink-50 to-white border-pink-200/80",
    chip: "bg-pink-500",
    label: "text-pink-700",
    bar: "bg-pink-400",
    soft: "bg-pink-100",
    blob: "bg-pink-200/50",
    head: "from-pink-600 to-fuchsia-700",
  },
  lime: {
    card: "from-lime-50 to-white border-lime-200/80",
    chip: "bg-lime-600",
    label: "text-lime-800",
    bar: "bg-lime-500",
    soft: "bg-lime-100",
    blob: "bg-lime-200/60",
    head: "from-lime-600 to-green-700",
  },
  teal: {
    card: "from-teal-50 to-white border-teal-200/80",
    chip: "bg-teal-500",
    label: "text-teal-700",
    bar: "bg-teal-400",
    soft: "bg-teal-100",
    blob: "bg-teal-200/50",
    head: "from-teal-600 to-cyan-800",
  },
  indigo: {
    card: "from-indigo-50 to-white border-indigo-200/80",
    chip: "bg-indigo-500",
    label: "text-indigo-700",
    bar: "bg-indigo-400",
    soft: "bg-indigo-100",
    blob: "bg-indigo-200/50",
    head: "from-indigo-600 to-violet-800",
  },
  stone: {
    card: "from-stone-100 to-white border-stone-200",
    chip: "bg-stone-600",
    label: "text-stone-700",
    bar: "bg-stone-400",
    soft: "bg-stone-200/70",
    blob: "bg-stone-200/60",
    head: "from-stone-600 to-stone-800",
  },
};

// Heroicons-style outline paths, 24×24.
const ICON_PATHS: Record<OverviewIcon, string> = {
  bell: "M14.857 17.082a23.848 23.848 0 005.454-1.31A8.967 8.967 0 0118 9.75V9A6 6 0 006 9v.75a8.967 8.967 0 01-2.312 6.022c1.733.64 3.56 1.085 5.455 1.31m5.714 0a24.255 24.255 0 01-5.714 0m5.714 0a3 3 0 11-5.714 0",
  card: "M2.25 8.25h19.5M2.25 9h19.5m-16.5 5.25h6m-6 2.25h3m-3.75 3h15a2.25 2.25 0 002.25-2.25V6.75A2.25 2.25 0 0019.5 4.5h-15a2.25 2.25 0 00-2.25 2.25v10.5A2.25 2.25 0 004.5 19.5z",
  bag: "M15.75 10.5V6a3.75 3.75 0 10-7.5 0v4.5m11.356-1.993l1.263 12c.07.665-.45 1.243-1.119 1.243H4.25a1.125 1.125 0 01-1.12-1.243l1.264-12A1.125 1.125 0 015.513 7.5h12.974c.576 0 1.059.435 1.119 1.007z",
  calendar: "M6.75 3v2.25M17.25 3v2.25M3 18.75V7.5a2.25 2.25 0 012.25-2.25h13.5A2.25 2.25 0 0121 7.5v11.25m-18 0A2.25 2.25 0 005.25 21h13.5A2.25 2.25 0 0021 18.75m-18 0v-7.5A2.25 2.25 0 015.25 9h13.5A2.25 2.25 0 0121 11.25v7.5",
  chart: "M3 13.125C3 12.504 3.504 12 4.125 12h2.25c.621 0 1.125.504 1.125 1.125v6.75C7.5 20.496 6.996 21 6.375 21h-2.25A1.125 1.125 0 013 19.875v-6.75zM9.75 8.625c0-.621.504-1.125 1.125-1.125h2.25c.621 0 1.125.504 1.125 1.125v11.25c0 .621-.504 1.125-1.125 1.125h-2.25a1.125 1.125 0 01-1.125-1.125V8.625zM16.5 4.125c0-.621.504-1.125 1.125-1.125h2.25C20.496 3 21 3.504 21 4.125v15.75c0 .621-.504 1.125-1.125 1.125h-2.25a1.125 1.125 0 01-1.125-1.125V4.125z",
  trend: "M2.25 18L9 11.25l4.306 4.307a11.95 11.95 0 015.814-5.519l2.74-1.22m0 0l-5.94-2.28m5.94 2.28l-2.28 5.941",
  scale: "M12 3v17.25m0 0c-1.472 0-2.882.265-4.185.75M12 20.25c1.472 0 2.882.265 4.185.75M18.75 4.97A48.416 48.416 0 0012 4.5c-2.291 0-4.545.16-6.75.47m13.5 0c1.01.143 2.01.317 3 .52m-3-.52l2.62 10.726c.122.499-.106 1.028-.589 1.202a5.988 5.988 0 01-2.031.352 5.988 5.988 0 01-2.031-.352c-.483-.174-.711-.703-.59-1.202L18.75 4.971zm-16.5.52c.99-.203 1.99-.377 3-.52m0 0l2.62 10.726c.122.499-.106 1.028-.589 1.202a5.989 5.989 0 01-2.031.352 5.989 5.989 0 01-2.031-.352c-.483-.174-.711-.703-.59-1.202L5.25 4.971z",
  home: "M2.25 12l8.954-8.955c.44-.439 1.152-.439 1.591 0L21.75 12M4.5 9.75v10.125c0 .621.504 1.125 1.125 1.125H9.75v-4.875c0-.621.504-1.125 1.125-1.125h2.25c.621 0 1.125.504 1.125 1.125V21h4.125c.621 0 1.125-.504 1.125-1.125V9.75M8.25 21h8.25",
  users: "M15 19.128a9.38 9.38 0 002.625.372 9.337 9.337 0 004.121-.952 4.125 4.125 0 00-7.533-2.493M15 19.128v-.003c0-1.113-.285-2.16-.786-3.07M15 19.128v.106A12.318 12.318 0 018.624 21c-2.331 0-4.512-.645-6.374-1.766l-.001-.109a6.375 6.375 0 0111.964-3.07M12 6.375a3.375 3.375 0 11-6.75 0 3.375 3.375 0 016.75 0zm8.25 2.25a2.625 2.625 0 11-5.25 0 2.625 2.625 0 015.25 0z",
  bolt: "M3.75 13.5l10.5-11.25L12 10.5h8.25L9.75 21.75 12 13.5H3.75z",
  cash: "M2.25 18.75a60.07 60.07 0 0115.797 2.101c.727.198 1.453-.342 1.453-1.096V18.75M3.75 4.5v.75A.75.75 0 013 6h-.75m0 0v-.375c0-.621.504-1.125 1.125-1.125H20.25M2.25 6v9m18-10.5v.75c0 .414.336.75.75.75h.75m-1.5-1.5h.375c.621 0 1.125.504 1.125 1.125v9.75c0 .621-.504 1.125-1.125 1.125h-.375m1.5-1.5H21a.75.75 0 00-.75.75v.75m0 0H3.75m0 0h-.375a1.125 1.125 0 01-1.125-1.125V15m1.5 1.5v-.75A.75.75 0 003 15h-.75M15 10.5a3 3 0 11-6 0 3 3 0 016 0z",
  list: "M3.75 12h16.5m-16.5 3.75h16.5M3.75 19.5h16.5M5.625 4.5h12.75a1.875 1.875 0 010 3.75H5.625a1.875 1.875 0 010-3.75z",
  grid: "M3.75 6A2.25 2.25 0 016 3.75h2.25A2.25 2.25 0 0110.5 6v2.25a2.25 2.25 0 01-2.25 2.25H6a2.25 2.25 0 01-2.25-2.25V6zM3.75 15.75A2.25 2.25 0 016 13.5h2.25a2.25 2.25 0 012.25 2.25V18a2.25 2.25 0 01-2.25 2.25H6A2.25 2.25 0 013.75 18v-2.25zM13.5 6a2.25 2.25 0 012.25-2.25H18A2.25 2.25 0 0120.25 6v2.25A2.25 2.25 0 0118 10.5h-2.25a2.25 2.25 0 01-2.25-2.25V6zM13.5 15.75a2.25 2.25 0 012.25-2.25H18a2.25 2.25 0 012.25 2.25V18A2.25 2.25 0 0118 20.25h-2.25A2.25 2.25 0 0113.5 18v-2.25z",
  star: "M11.48 3.499a.562.562 0 011.04 0l2.125 5.111a.563.563 0 00.475.345l5.518.442c.499.04.701.663.321.988l-4.204 3.602a.563.563 0 00-.182.557l1.285 5.385a.562.562 0 01-.84.61l-4.725-2.885a.563.563 0 00-.586 0L6.982 20.54a.562.562 0 01-.84-.61l1.285-5.386a.562.562 0 00-.182-.557l-4.204-3.602a.563.563 0 01.321-.988l5.518-.442a.563.563 0 00.475-.345L11.48 3.5z",
  building: "M2.25 21h19.5m-18-18v18m10.5-18v18m6-13.5V21M6.75 6.75h.75m-.75 3h.75m-.75 3h.75m3-6h.75m-.75 3h.75m-.75 3h.75M6.75 21v-3.375c0-.621.504-1.125 1.125-1.125h2.25c.621 0 1.125.504 1.125 1.125V21M3 3h12m-.75 4.5H21",
  pie: "M10.5 6a7.5 7.5 0 107.5 7.5h-7.5V6zM13.5 10.5H21A7.5 7.5 0 0013.5 3v7.5z",
  doc: "M19.5 14.25v-2.625a3.375 3.375 0 00-3.375-3.375h-1.5A1.125 1.125 0 0113.5 7.125v-1.5a3.375 3.375 0 00-3.375-3.375H8.25m0 12.75h7.5m-7.5 3H12M10.5 2.25H5.625c-.621 0-1.125.504-1.125 1.125v17.25c0 .621.504 1.125 1.125 1.125h12.75c.621 0 1.125-.504 1.125-1.125V11.25a9 9 0 00-9-9z",
  link: "M13.19 8.688a4.5 4.5 0 011.242 7.244l-4.5 4.5a4.5 4.5 0 01-6.364-6.364l1.757-1.757m13.35-.622l1.757-1.757a4.5 4.5 0 00-6.364-6.364l-4.5 4.5a4.5 4.5 0 001.242 7.244",
  wallet: "M21 12a2.25 2.25 0 00-2.25-2.25H15a3 3 0 11-6 0H5.25A2.25 2.25 0 003 12m18 0v6a2.25 2.25 0 01-2.25 2.25H5.25A2.25 2.25 0 013 18v-6m18 0V9M3 12V9m18 0a2.25 2.25 0 00-2.25-2.25H5.25A2.25 2.25 0 003 9m18 0V6a2.25 2.25 0 00-2.25-2.25H5.25A2.25 2.25 0 003 6v3",
  swap: "M7.5 21L3 16.5m0 0L7.5 12M3 16.5h13.5m0-13.5L21 7.5m0 0L16.5 12M21 7.5H7.5",
  heart: "M21 8.25c0-2.485-2.099-4.5-4.688-4.5-1.935 0-3.597 1.126-4.312 2.733-.715-1.607-2.377-2.733-4.313-2.733C5.1 3.75 3 5.765 3 8.25c0 7.22 9 12 9 12s9-4.78 9-12z",
  check: "M9 12.75L11.25 15 15 9.75M21 12a9 9 0 11-18 0 9 9 0 0118 0z",
  receipt: "M19.5 4.757V21.75l-3.75-1.5-3.75 1.5-3.75-1.5-3.75 1.5V4.757c0-1.108.806-2.057 1.907-2.185a48.507 48.507 0 0111.186 0c1.1.128 1.907 1.077 1.907 2.185zM8.25 8.25h7.5M8.25 12h7.5M8.25 15.75h4.5",
  bookmark: "M17.593 3.322c1.1.128 1.907 1.077 1.907 2.185V21L12 17.25 4.5 21V5.507c0-1.108.806-2.057 1.907-2.185a48.507 48.507 0 0111.186 0z",
  folder: "M2.25 12.75V12A2.25 2.25 0 014.5 9.75h15A2.25 2.25 0 0121.75 12v.75m-8.69-6.44l-2.12-2.12a1.5 1.5 0 00-1.061-.44H4.5A2.25 2.25 0 002.25 6v12a2.25 2.25 0 002.25 2.25h15A2.25 2.25 0 0021.75 18V9a2.25 2.25 0 00-2.25-2.25h-5.379a1.5 1.5 0 01-1.06-.44z",
};

function Icon({ name, className = "h-5 w-5" }: { name: OverviewIcon; className?: string }) {
  return (
    <svg className={className} fill="none" stroke="currentColor" strokeWidth={1.8} viewBox="0 0 24 24" aria-hidden>
      <path strokeLinecap="round" strokeLinejoin="round" d={ICON_PATHS[name]} />
    </svg>
  );
}

function Chevron({ className = "" }: { className?: string }) {
  return (
    <svg className={`h-4 w-4 ${className}`} fill="none" stroke="currentColor" strokeWidth={2.2} viewBox="0 0 24 24" aria-hidden>
      <path strokeLinecap="round" strokeLinejoin="round" d="M9 5l7 7-7 7" />
    </svg>
  );
}

const VALUE_COLOR = { pos: "text-pos", neg: "text-neg", plain: "text-foreground" } as const;

// Colours for the initials dots — a cheerful mix, picked by the name so the
// same payee keeps its colour.
const DOT_COLORS = ["bg-rose-400", "bg-amber-400", "bg-emerald-400", "bg-sky-400", "bg-violet-400", "bg-pink-400", "bg-teal-400"];
function dotColor(name: string) {
  let h = 0;
  for (const ch of name) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return DOT_COLORS[h % DOT_COLORS.length];
}

function Visual({ v, tone, wide }: { v: OverviewVisual; tone: OverviewTone; wide?: boolean }) {
  const t = TONES[tone];
  if (v.kind === "meter") {
    const pct = Math.max(0, Math.min(100, v.pct));
    return (
      <div>
        <div className="h-2 overflow-hidden rounded-full bg-black/[0.06]">
          <div className={`h-full rounded-full ${t.bar}`} style={{ width: `${pct}%` }} />
        </div>
        {v.caption && <p className="mt-1 text-[11px] text-faint">{v.caption}</p>}
      </div>
    );
  }
  if (v.kind === "rows") {
    return (
      <div className="space-y-1">
        {v.rows.slice(0, 3).map((r) => (
          <div key={r.label} className="relative overflow-hidden rounded-md">
            <div className={`absolute inset-y-0 left-0 ${t.soft}`} style={{ width: `${Math.max(6, Math.min(100, r.pct))}%` }} />
            <div className="relative flex items-baseline justify-between gap-2 px-1.5 py-0.5 text-[11px]">
              <span className="truncate text-foreground">{r.label}</span>
              <span className="shrink-0 font-semibold tabular-nums text-muted">{r.value}</span>
            </div>
          </div>
        ))}
      </div>
    );
  }
  if (v.kind === "list") {
    // A grid, so the "when" column is as wide as its longest entry. On a phone
    // a half-width tile has no room for it: it drops, and a late row's label
    // turns red instead.
    const items = v.items.slice(0, 4);
    const hasWhen = items.some((it) => it.when != null);
    const narrow = hasWhen && !wide;
    const cols = !hasWhen
      ? "grid-cols-[minmax(0,1fr)_auto]"
      : narrow
        ? "grid-cols-[minmax(0,1fr)_auto] sm:grid-cols-[auto_minmax(0,1fr)_auto]"
        : "grid-cols-[auto_minmax(0,1fr)_auto]";
    return (
      <div>
        <div className={`grid items-center gap-x-2 gap-y-1 text-[12px] leading-tight ${cols}`}>
          {items.map((it, i) => {
            const dim = it.tone === "dim" ? "opacity-50" : "";
            const neg = it.tone === "neg";
            return (
              <Fragment key={i}>
                {hasWhen && (
                  <span
                    className={`truncate text-[11px] font-bold tabular-nums ${neg ? "text-neg" : t.label} ${dim} ${narrow ? "max-sm:hidden" : ""}`}
                  >
                    {it.when ?? ""}
                  </span>
                )}
                <span className={`flex min-w-0 items-center gap-1.5 ${dim}`}>
                  {it.dot && <span aria-hidden className="h-1.5 w-1.5 shrink-0 rounded-full" style={{ background: it.dot }} />}
                  <span className={`truncate text-foreground ${neg && narrow ? "max-sm:font-semibold max-sm:text-neg" : ""}`}>{it.label}</span>
                </span>
                <span className={`shrink-0 font-semibold tabular-nums ${neg && !hasWhen ? "text-neg" : "text-muted"} ${dim}`}>{it.end ?? ""}</span>
              </Fragment>
            );
          })}
        </div>
        {v.more && <p className="pt-1 text-[11px] text-faint">{v.more}</p>}
      </div>
    );
  }
  if (v.kind === "dots") {
    return (
      <div className="flex items-center gap-2">
        <div className="flex -space-x-1.5">
          {v.names.slice(0, 4).map((n, i) => (
            <span
              key={`${n}-${i}`}
              className={`inline-flex h-6 w-6 items-center justify-center rounded-full text-[10px] font-bold text-white ring-2 ring-white ${dotColor(n)}`}
            >
              {(n.trim().charAt(0) || "?").toUpperCase()}
            </span>
          ))}
        </div>
        {v.caption && <span className="truncate text-[11px] text-faint">{v.caption}</span>}
      </div>
    );
  }
  // bars — sized in pixels: a percentage height inside a flex column doesn't
  // reliably resolve, and the bars came out a fraction of their size.
  const vals = v.values;
  if (vals.length === 0) return null;
  const max = Math.max(1, ...vals.map((x) => Math.abs(x)));
  const anyNeg = vals.some((x) => x < 0);
  const half = anyNeg ? 20 : 36;
  const px = (x: number) => (x === 0 ? 0 : Math.max(3, Math.round((Math.abs(x) / max) * half)));
  return (
    <div>
      <div className="flex gap-1">
        {vals.map((x, i) => (
          <div key={i} className="min-w-0 flex-1" title={v.labels?.[i]}>
            <div className="flex items-end" style={{ height: half }}>
              <div className={`w-full rounded-t-[3px] ${t.bar}`} style={{ height: x > 0 ? px(x) : 0 }} />
            </div>
            {anyNeg && (
              <>
                <div className="h-px bg-black/10" />
                <div className="flex items-start" style={{ height: half }}>
                  <div className="w-full rounded-b-[3px] bg-rose-400" style={{ height: x < 0 ? px(x) : 0 }} />
                </div>
              </>
            )}
          </div>
        ))}
      </div>
      {v.labels && (
        <div className="mt-0.5 flex gap-1">
          {v.labels.map((l, i) => (
            <span key={i} className="min-w-0 flex-1 truncate text-center text-[9px] font-medium text-faint">
              {l.charAt(0)}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

function Card({ c, direct, fill = true, compact = false, span }: { c: OverviewCard; direct?: boolean; fill?: boolean; compact?: boolean; span?: string }) {
  const t = TONES[c.tone];
  // No icon on the card (Chris, 12/05/2026: "I don't need the icons on each
  // box"): the coloured title line and its arrow lead. compact: on a phone the
  // tile is tighter and drops its minimum height.
  // A card with no details of its own goes straight to its page.
  const Tag = direct && c.href ? Link : "a";
  return (
    <Tag
      href={direct && c.href ? c.href : `#ov-${c.id}`}
      {...(direct ? {} : { "data-ov-open": c.id })}
      className={`group relative flex min-h-[7.5rem] flex-col overflow-hidden rounded-[1.375rem] border bg-gradient-to-br p-3.5 shadow-sm transition duration-150 hover:-translate-y-0.5 hover:shadow-md active:scale-[0.98] sm:p-4 ${t.card} ${
        c.wide ? "col-span-2" : span ?? (fill ? "max-lg:last:odd:col-span-2" : "")
      } ${compact ? "max-sm:min-h-0 max-sm:p-3" : ""}`}
    >
      <span aria-hidden className={`pointer-events-none absolute -right-8 -top-8 h-24 w-24 rounded-full ${t.blob}`} />
      <p className={`relative flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-[0.1em] ${t.label}`}>
        <span className="min-w-0 truncate">{c.title}</span>
        <Chevron className="ml-auto shrink-0 text-faint transition-transform group-hover:translate-x-0.5" />
      </p>
      <div
        className={`relative mt-0.5 text-[22px] font-extrabold leading-tight tracking-tight tabular-nums sm:text-2xl ${
          VALUE_COLOR[c.valueTone ?? "plain"]
        }`}
      >
        {c.value}
      </div>
      {c.sub && <div className="relative mt-0.5 line-clamp-2 text-[12px] leading-snug text-muted">{c.sub}</div>}
      {c.visual && (
        <div className={`relative mt-auto pt-3 ${compact ? "max-sm:pt-2" : ""}`}>
          <Visual v={c.visual} tone={c.tone} wide={c.wide} />
        </div>
      )}
    </Tag>
  );
}

function Hero({ h }: { h: OverviewHero }) {
  const ahead = h.value >= 0;
  const daysText =
    h.daysLeft == null ? null : h.daysLeft === 0 ? "last day" : `${h.daysLeft} day${h.daysLeft === 1 ? "" : "s"} left`;
  const top = Math.max(1, h.income, h.out);
  const trend = h.trend ?? [];
  const trendMax = Math.max(1, ...trend.map((p) => Math.abs(p.value)));
  return (
    <a
      href="#ov-hero"
      data-ov-open="hero"
      className={`group relative block overflow-hidden rounded-[1.6rem] bg-gradient-to-br p-5 text-white shadow-md transition-transform duration-150 active:scale-[0.99] sm:p-6 ${
        ahead ? "from-emerald-600 via-teal-700 to-cyan-800" : "from-orange-600 via-rose-600 to-fuchsia-800"
      }`}
    >
      <span aria-hidden className="pointer-events-none absolute -right-12 -top-16 h-52 w-52 rounded-full bg-white/10" />
      <span aria-hidden className="pointer-events-none absolute -bottom-24 right-24 h-44 w-44 rounded-full bg-white/10" />
      <span aria-hidden className="pointer-events-none absolute -left-10 bottom-6 h-16 w-16 rounded-full bg-white/5" />

      <div className="relative flex flex-col gap-5 lg:flex-row lg:items-end lg:justify-between">
        <div className="min-w-0">
          <p className="text-[11px] font-bold uppercase tracking-[0.16em] text-white/85">
            {h.periodLabel}
            {daysText && ` · ${daysText}`}
          </p>
          <p className="mt-1 text-[40px] font-extrabold leading-none tracking-tight tabular-nums sm:text-5xl">
            {ovMoney(h.value, { signed: true })}
          </p>
          <p className="mt-2 text-[15px] font-semibold text-white/95">
            {ahead
              ? h.aheadSentence ?? "Left over after everything. Nice."
              : h.behindSentence ?? "Short this period: more went out than came in."}
          </p>
        </div>

        {trend.length > 1 && (
          <div className="hidden shrink-0 lg:block">
            <div className="flex gap-1.5">
              {trend.map((p, i) => {
                const px = p.value === 0 ? 0 : Math.max(3, Math.round((Math.abs(p.value) / trendMax) * 30));
                return (
                  <div key={i} className="w-5" title={`${p.label}: ${ovMoney(p.value, { signed: true })}`}>
                    <div className="flex h-[30px] items-end">
                      <div className="w-full rounded-t-[3px] bg-white/85" style={{ height: p.value > 0 ? px : 0 }} />
                    </div>
                    <div className="h-px bg-white/40" />
                    <div className="flex h-[30px] items-start">
                      <div className="w-full rounded-b-[3px] bg-white/45" style={{ height: p.value < 0 ? px : 0 }} />
                    </div>
                  </div>
                );
              })}
            </div>
            <div className="mt-1 flex gap-1.5">
              {trend.map((p, i) => (
                <span key={i} className="w-5 text-center text-[9px] font-semibold text-white/75">
                  {p.label.charAt(0)}
                </span>
              ))}
            </div>
            {h.trendCaption && <p className="mt-1 text-right text-[10px] font-medium text-white/75">{h.trendCaption}</p>}
          </div>
        )}
      </div>

      <div className="relative mt-5 grid grid-cols-2 gap-2.5 sm:gap-3 lg:max-w-xl">
        {[
          { label: h.incomeLabel ?? "Money in", amount: h.income, bar: "bg-white" },
          { label: h.outLabel ?? "Money out", amount: h.out, bar: "bg-white/60" },
        ].map((s) => (
          <div key={s.label} className="rounded-2xl bg-white/15 px-3 py-2.5">
            <p className="text-[10px] font-bold uppercase tracking-[0.12em] text-white/85">{s.label}</p>
            <p className="mt-0.5 text-lg font-bold tabular-nums leading-tight sm:text-xl">{ovMoney(s.amount)}</p>
            <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-white/20">
              <div className={`h-full rounded-full ${s.bar}`} style={{ width: `${Math.max(0, Math.min(100, (s.amount / top) * 100))}%` }} />
            </div>
          </div>
        ))}
      </div>

      <p className="relative mt-4 flex items-center gap-1 text-[12px] font-semibold text-white/90">
        See where it all went
        <Chevron className="transition-transform group-hover:translate-x-0.5" />
      </p>
    </a>
  );
}

function AlertsBanner({ a }: { a: OverviewAlerts }) {
  return (
    <a
      href="#ov-alerts"
      data-ov-open="alerts"
      className="group flex items-center gap-3 rounded-2xl border border-amber-200 bg-gradient-to-r from-amber-50 via-orange-50 to-rose-50 px-3.5 py-3 shadow-sm transition-transform duration-150 active:scale-[0.99] sm:px-4"
    >
      <span className="relative inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-amber-500 text-white shadow-sm">
        <Icon name="bell" />
        <span className="absolute -right-1.5 -top-1.5 inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-rose-600 px-1 text-[11px] font-bold text-white ring-2 ring-white">
          {a.count}
        </span>
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-sm font-bold text-amber-900">
          {a.count === 1 ? "1 thing needs you" : `${a.count} things need you`}
        </p>
        <p className="truncate text-[12px] text-amber-900/75">{a.titles.join(" · ")}</p>
      </div>
      <Chevron className="shrink-0 text-amber-700 transition-transform group-hover:translate-x-0.5" />
    </a>
  );
}

function SheetSections({ sections }: { sections: OverviewSection[] }) {
  if (sections.length === 1) return <>{sections[0].node}</>;
  return (
    <>
      {sections.map((s) => (
        <section key={s.id} className="space-y-2">
          <h3 className="px-1 text-[11px] font-bold uppercase tracking-[0.14em] text-faint">{s.label}</h3>
          {s.node}
        </section>
      ))}
    </>
  );
}

function Sheet({
  id,
  title,
  head,
  icon,
  value,
  sub,
  children,
  href,
  hrefLabel,
}: {
  id: string;
  title: string;
  /** Gradient classes for the panel's header. */
  head: string;
  icon: OverviewIcon;
  value?: ReactNode;
  sub?: ReactNode;
  children: ReactNode;
  href?: string;
  hrefLabel?: string;
}) {
  return (
    <div
      id={`ov-${id}`}
      data-ov-panel={id}
      role="dialog"
      aria-modal="true"
      aria-label={title}
      className="fixed inset-0 z-[62] hidden items-end justify-center target:flex data-[open=true]:flex sm:items-center sm:p-6"
    >
      <a href="#_" data-ov-close aria-label="Close" className="absolute inset-0 touch-none bg-[rgba(36,31,26,0.55)]" />
      <div className="ov-sheet-panel relative flex max-h-[94dvh] w-full flex-col overflow-hidden rounded-t-[1.6rem] bg-background shadow-2xl sm:max-h-[90dvh] sm:max-w-5xl sm:rounded-[1.6rem]">
        <header className={`relative shrink-0 touch-none overflow-hidden bg-gradient-to-br px-4 pb-4 pt-2.5 text-white sm:px-6 sm:pt-4 ${head}`}>
          <span aria-hidden className="pointer-events-none absolute -right-10 -top-14 h-40 w-40 rounded-full bg-white/10" />
          <div aria-hidden className="mx-auto mb-2.5 h-1 w-10 rounded-full bg-white/50 sm:hidden" />
          <div className="relative flex items-start justify-between gap-3">
            <div className="flex min-w-0 items-center gap-3">
              <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-white/20">
                <Icon name={icon} />
              </span>
              <div className="min-w-0">
                <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-white/85">{title}</p>
                {value != null && (
                  <div className="text-2xl font-extrabold leading-tight tracking-tight tabular-nums">{value}</div>
                )}
              </div>
            </div>
            <a
              href="#_"
              data-ov-close
              aria-label="Close"
              className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-white/20 transition-colors hover:bg-white/30"
            >
              <svg className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth={2.4} viewBox="0 0 24 24" aria-hidden>
                <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
              </svg>
            </a>
          </div>
          {sub && <div className="relative mt-2 text-[13px] leading-snug text-white/90">{sub}</div>}
        </header>
        <div className="min-h-0 flex-1 space-y-5 overflow-y-auto overscroll-contain px-3 pb-[max(1.25rem,env(safe-area-inset-bottom))] pt-4 sm:px-6 sm:pt-6">
          <OverviewSheetBody id={id}>{children}</OverviewSheetBody>
          {href && (
            <Link
              href={href}
              className="flex items-center justify-center gap-1 rounded-2xl border border-border bg-card px-4 py-3 text-sm font-semibold text-foreground transition-colors hover:bg-surface"
            >
              {hrefLabel ?? "Open the full page"}
              <Chevron />
            </Link>
          )}
        </div>
      </div>
    </div>
  );
}

export function OverviewHub({
  hero,
  alerts,
  cards,
  groups,
  sections,
  moreLabel = "Everything else",
}: {
  hero: OverviewHero;
  alerts?: OverviewAlerts | null;
  cards: OverviewCard[];
  /** Headings, top to bottom. Cards whose group isn't listed go last. */
  groups: OverviewGroup[];
  /** Every detailed section the page built. Any no card claims lands in an
   *  "Everything else" card, so nothing the page used to show goes missing. */
  sections: OverviewSection[];
  moreLabel?: string;
}) {
  const byId = new Map(sections.map((s) => [s.id, s]));
  const claimed = new Set<string>();
  const pick = (ids: string[] | undefined): OverviewSection[] => {
    const out: OverviewSection[] = [];
    for (const id of ids ?? []) {
      const s = byId.get(id);
      if (s) {
        out.push(s);
        claimed.add(id);
      }
    }
    return out;
  };

  const heroSections = pick(hero.show);
  const alertSections = alerts && alerts.count > 0 ? pick(alerts.show) : [];
  const cardSections = new Map(cards.map((c) => [c.id, pick(c.show)]));
  const leftovers = sections.filter((s) => !claimed.has(s.id));

  const allCards: OverviewCard[] = [...cards];
  if (leftovers.length > 0) {
    allCards.push({
      id: "more",
      title: moreLabel,
      tone: "stone",
      icon: "grid",
      value: `${leftovers.length} more`,
      sub: leftovers.map((s) => s.label).join(" · "),
      group: groups[groups.length - 1]?.id ?? "more",
    });
    cardSections.set("more", leftovers);
  }

  // Cards whose sections weren't built this time (a range or profile without
  // them) and have nothing else to open: a page link if they have one,
  // otherwise left out rather than opening an empty panel.
  const opens = (c: OverviewCard) => (cardSections.get(c.id)?.length ?? 0) > 0 || c.detail != null;
  const shownCards = allCards.filter((c) => opens(c) || c.href);

  const known = new Set(groups.map((g) => g.id));
  const orderedGroups: OverviewGroup[] = [
    ...groups,
    ...[...new Set(shownCards.map((c) => c.group))].filter((g) => !known.has(g)).map((g) => ({ id: g, label: "" })),
  ];

  return (
    <>
      <OverviewHubKeys />
      <SeveranceStale>
        <div className="space-y-8">
          <div className="space-y-3">
            <Hero h={hero} />
            {alerts && alerts.count > 0 && <AlertsBanner a={alerts} />}
          </div>

          {orderedGroups.map((g) => {
            const inGroup = shownCards.filter((c) => c.group === g.id);
            if (inGroup.length === 0) return null;
            return (
              <section key={g.id} aria-label={g.label || undefined}>
                {g.label && (
                  // A real heading: coloured badge, bold name, one line on what's under it.
                  <h2 className="mb-3 flex items-center gap-3 px-1">
                    {g.icon && (
                      <span
                        aria-hidden
                        className={`inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-white shadow-sm ring-4 ring-white/70 ${TONES[g.tone ?? "stone"].chip}`}
                      >
                        <Icon name={g.icon} className="h-[18px] w-[18px]" />
                      </span>
                    )}
                    <span className="min-w-0">
                      <span className="block text-[17px] font-extrabold leading-tight tracking-tight text-foreground sm:text-lg">{g.label}</span>
                      {g.hint && <span className="block text-[12px] font-medium leading-snug text-muted">{g.hint}</span>}
                    </span>
                    <span aria-hidden className="ml-1 hidden h-px flex-1 bg-border sm:block" />
                  </h2>
                )}
                <div className="grid grid-cols-2 gap-3 lg:grid-cols-3 xl:grid-cols-4">
                  {inGroup.map((c) => (
                    <Card key={c.id} c={c} direct={!opens(c)} />
                  ))}
                </div>
              </section>
            );
          })}
        </div>
      </SeveranceStale>

      {/* The panels. Outside SeveranceStale on purpose: its dimming sets
          opacity, which would trap these fixed panels under the top bar. */}
      <Sheet
        id="hero"
        title={hero.periodLabel}
        head={hero.value >= 0 ? "from-emerald-600 via-teal-700 to-cyan-800" : "from-orange-600 via-rose-600 to-fuchsia-800"}
        icon="wallet"
        value={ovMoney(hero.value, { signed: true })}
        sub={`${hero.incomeLabel ?? "Money in"} ${ovMoney(hero.income)} · ${hero.outLabel ?? "Money out"} ${ovMoney(hero.out)}`}
        href={hero.href}
        hrefLabel={hero.hrefLabel}
      >
        {hero.detail}
        <SheetSections sections={heroSections} />
      </Sheet>

      {alerts && alerts.count > 0 && (
        <Sheet
          id="alerts"
          title="Needs you"
          head="from-amber-500 via-orange-600 to-rose-600"
          icon="bell"
          value={alerts.count === 1 ? "1 thing" : `${alerts.count} things`}
        >
          {alerts.detail}
          <SheetSections sections={alertSections} />
        </Sheet>
      )}

      {shownCards.filter(opens).map((c) => (
        <Sheet
          key={c.id}
          id={c.id}
          title={c.title}
          head={TONES[c.tone].head}
          icon={c.icon}
          value={c.value}
          sub={c.sub}
          href={c.href}
          hrefLabel={c.hrefLabel}
        >
          {c.detail}
          <SheetSections sections={cardSections.get(c.id) ?? []} />
        </Sheet>
      ))}
    </>
  );
}


// ── For other card grids (the Today strip above the overview) ──────────────
// Same tiles and panels, so the whole Today tab reads as one design. Any page
// that shows these renders <OverviewHubKeys /> (OverviewHubClient) too; it's
// shared, so two on one page (Today strip + overview) still act as one.

/** One coloured tile. `fill`: a lone last tile on a phone stretches across
 *  (the overview's default); turn it off when the grid places tiles itself.
 *  `compact`: shorter on a phone (tighter padding, no minimum height).
 *  `span`: the tile's grid column classes, in place of the usual ones. */
export function OverviewTile({ c, direct, fill, compact, span }: { c: OverviewCard; direct?: boolean; fill?: boolean; compact?: boolean; span?: string }) {
  return <Card c={c} direct={direct} fill={fill} compact={compact} span={span} />;
}

/** The panel a tile opens (`#ov-<c.id>`). `sub` replaces the tile's sub line
 *  in the panel's coloured header, for a tile whose sub uses coloured text. */
export function OverviewCardSheet({ c, sub, children }: { c: OverviewCard; sub?: ReactNode; children: ReactNode }) {
  return (
    <Sheet
      id={c.id}
      title={c.title}
      head={TONES[c.tone].head}
      icon={c.icon}
      value={c.value}
      sub={sub ?? c.sub}
      href={c.href}
      hrefLabel={c.hrefLabel}
    >
      {children}
    </Sheet>
  );
}

/** A slim full-width strip that opens a panel, like the alerts banner. */
export function OverviewBanner({
  id,
  tone,
  icon,
  title,
  sub,
  count,
}: {
  id: string;
  tone: OverviewTone;
  icon: OverviewIcon;
  title: string;
  sub?: ReactNode;
  count?: number;
}) {
  const t = TONES[tone];
  return (
    <a
      href={`#ov-${id}`}
      data-ov-open={id}
      className={`group flex items-center gap-3 rounded-2xl border bg-gradient-to-r px-3.5 py-3 shadow-sm transition-transform duration-150 active:scale-[0.99] sm:px-4 ${t.card}`}
    >
      <span className={`relative inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-white shadow-sm ${t.chip}`}>
        <Icon name={icon} />
        {count != null && count > 0 && (
          <span className="absolute -right-1.5 -top-1.5 inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-foreground px-1 text-[11px] font-bold text-background ring-2 ring-white">
            {count}
          </span>
        )}
      </span>
      <div className="min-w-0 flex-1">
        <p className={`text-sm font-bold ${t.label}`}>{title}</p>
        {sub && <p className="truncate text-[12px] text-muted">{sub}</p>}
      </div>
      <Chevron className={`shrink-0 transition-transform group-hover:translate-x-0.5 ${t.label}`} />
    </a>
  );
}

