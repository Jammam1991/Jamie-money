// ── Cards that open into pop-ups ─────────────────────────────────────────────
// The pieces of the card pages (Home, Future Plan): a big gradient hero, small
// coloured cards that each answer one question, and the panel each card opens.
// Ported from Money App's card Overview so the two apps feel like one family.
//
// How opening works, and why it needs no JavaScript to start: every card is a
// plain link to `#hub-<id>`, and every panel is `hidden target:flex` — the
// browser shows the panel whose id matches the address's #hash. On an iPhone a
// page can take seconds to hydrate, and a tap on a JS button in that window is
// silently dropped. A link works the moment the HTML is on screen. Once the page
// is interactive HubKeys (HubClient.tsx) takes over, so Back closes a panel.
//
// Server components. A card's detail can be anything — a server list, or a
// client card like the to-do list — and it mounts the first time its panel
// opens (HubSheetBody).
//
// Stacking: the panel sits at z-[62] — above the sticky top (z-40), the bottom
// tab bar (z-50) and the slide-out menu (z-[60]). Nothing on the panel may keep
// a transform, filter or backdrop-filter once open: any of those would trap a
// `position: fixed` child inside the panel's box. (The slide-in animation's
// transform ends, with no fill, after 0.24s.)

import Link from "next/link";
import type { ReactNode } from "react";
import { ChevronRight, X, type LucideIcon } from "lucide-react";
import { TONES, type HubTone, type HubVisual } from "@/lib/hub";
import { HubKeys, HubSheetBody } from "./HubClient";

export { HubKeys };

const VALUE_COLOR = { pos: "text-pos", neg: "text-neg", plain: "text-text" } as const;

// Colours for the initials dots — a cheerful mix, picked by the name so the
// same thing keeps its colour.
const DOT_COLORS = ["bg-rose-400", "bg-amber-400", "bg-emerald-400", "bg-sky-400", "bg-violet-400", "bg-pink-400", "bg-teal-400"];
function dotColor(name: string) {
  let h = 0;
  for (const ch of name) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return DOT_COLORS[h % DOT_COLORS.length];
}

// An emoji goes in whole (flags and "⚖️" are more than one code point); a word
// shows its first letter.
function dotText(name: string): { text: string; emoji: boolean } {
  const t = name.trim();
  if (!t) return { text: "?", emoji: false };
  const first = [...new Intl.Segmenter("en", { granularity: "grapheme" }).segment(t)][0]?.segment ?? t.charAt(0);
  return /\p{Extended_Pictographic}/u.test(first) ? { text: first, emoji: true } : { text: first.toUpperCase(), emoji: false };
}

function Visual({ v, tone }: { v: HubVisual; tone: HubTone }) {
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
              <span className="truncate text-text">{r.label}</span>
              <span className="shrink-0 font-semibold tabular-nums text-muted">{r.value}</span>
            </div>
          </div>
        ))}
      </div>
    );
  }
  return (
    <div className="flex items-center gap-2">
      <div className="flex -space-x-1.5">
        {v.names.slice(0, 4).map((n, i) => {
          const { text, emoji } = dotText(n);
          return (
            <span
              key={`${n}-${i}`}
              className={`inline-flex h-6 w-6 items-center justify-center rounded-full ring-2 ring-white ${
                emoji ? "bg-white text-[13px] text-text" : `text-[10px] font-bold text-white ${dotColor(n)}`
              }`}
            >
              {text}
            </span>
          );
        })}
      </div>
      {v.caption && <span className="truncate text-[11px] text-faint">{v.caption}</span>}
    </div>
  );
}

export type HubCardSpec = {
  /** Also the hash its panel opens under: `#hub-<id>`. */
  id: string;
  title: string;
  tone: HubTone;
  Icon: LucideIcon;
  /** The big line, already formatted. */
  value: ReactNode;
  valueTone?: "pos" | "neg" | "plain";
  /** One short line under the value, in plain words. */
  sub?: ReactNode;
  visual?: HubVisual;
  /** A little tag in the corner — "Late", "Example". */
  badge?: string;
  /** What the panel shows. Without it the card goes straight to `href`. */
  detail?: ReactNode;
  /** The full page for this topic, linked at the bottom of the panel. */
  href?: string;
  hrefLabel?: string;
  /** The panel header's big line, when it should differ from the card's. */
  sheetValue?: ReactNode;
  sheetSub?: ReactNode;
  /** Takes the full row — everywhere, or only on a phone. */
  wide?: boolean | "phone";
};

export function HubCard({ c }: { c: HubCardSpec }) {
  const t = TONES[c.tone];
  const opens = c.detail != null;
  const cls = `group relative flex min-h-[9.5rem] flex-col overflow-hidden rounded-[1.375rem] border bg-gradient-to-br p-3.5 shadow-sm transition duration-150 hover:-translate-y-0.5 hover:shadow-md active:scale-[0.98] sm:p-4 ${t.card} ${
    c.wide === true ? "col-span-2" : c.wide === "phone" ? "max-md:col-span-2" : "max-md:last:odd:col-span-2"
  }`;
  const body = (
    <>
      <span aria-hidden className={`pointer-events-none absolute -right-8 -top-8 h-24 w-24 rounded-full ${t.blob}`} />
      <div className="relative flex items-center justify-between">
        <span className={`inline-flex h-9 w-9 items-center justify-center rounded-xl text-white shadow-sm ${t.chip}`}>
          <c.Icon size={19} strokeWidth={2} />
        </span>
        {c.badge ? (
          <span className="rounded-full bg-white/80 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-neg ring-1 ring-rose-200">
            {c.badge}
          </span>
        ) : (
          <ChevronRight size={16} strokeWidth={2.2} className="text-faint transition-transform group-hover:translate-x-0.5" />
        )}
      </div>
      <p className={`relative mt-3 text-[11px] font-bold uppercase tracking-[0.1em] ${t.label}`}>{c.title}</p>
      <div
        className={`relative mt-0.5 text-[22px] font-extrabold leading-tight tracking-tight tabular-nums sm:text-2xl ${
          VALUE_COLOR[c.valueTone ?? "plain"]
        }`}
      >
        {c.value}
      </div>
      {c.sub && <div className="relative mt-0.5 line-clamp-2 text-[12px] leading-snug text-muted">{c.sub}</div>}
      {c.visual && (
        <div className="relative mt-auto pt-3">
          <Visual v={c.visual} tone={c.tone} />
        </div>
      )}
    </>
  );
  if (!opens && c.href) {
    return (
      <Link href={c.href} className={cls}>
        {body}
      </Link>
    );
  }
  return (
    <a href={`#hub-${c.id}`} data-hub-open={c.id} className={cls}>
      {body}
    </a>
  );
}

/** A heading and a grid of cards. Two across on a phone; on a wider screen
 *  three, or two when that's what the count divides into (four cards make a
 *  neat 2×2 instead of three and an orphan). */
export function HubGroup({ label, count, children }: { label?: string; count?: number; children: ReactNode }) {
  const wideCols = count === 2 || count === 4 ? "md:grid-cols-2" : "md:grid-cols-3";
  return (
    <section>
      {label && (
        <h2 className="mb-2.5 flex items-center gap-2 px-1 text-[11px] font-bold uppercase tracking-[0.16em] text-faint">
          <span aria-hidden className="h-1.5 w-1.5 rounded-full bg-current" />
          {label}
        </h2>
      )}
      <div className={`grid grid-cols-2 gap-3 ${wideCols}`}>{children}</div>
    </section>
  );
}

/** The big gradient card at the top of a page. */
export function HubHero({ gradient, children }: { gradient: string; children: ReactNode }) {
  return (
    <section className={`relative overflow-hidden rounded-[1.6rem] bg-gradient-to-br p-5 text-white shadow-md sm:p-6 ${gradient}`}>
      <span aria-hidden className="pointer-events-none absolute -right-12 -top-16 h-52 w-52 rounded-full bg-white/10" />
      <span aria-hidden className="pointer-events-none absolute -bottom-24 right-24 h-44 w-44 rounded-full bg-white/10" />
      <span aria-hidden className="pointer-events-none absolute -left-10 bottom-6 h-16 w-16 rounded-full bg-white/5" />
      <div className="relative">{children}</div>
    </section>
  );
}

/** A frosted tile inside the hero. Opens a panel when given `open`. */
export function HeroTile({
  label,
  value,
  pct,
  note,
  open,
  href,
}: {
  label: string;
  value: ReactNode;
  pct?: number;
  note?: ReactNode;
  open?: string;
  href?: string;
}) {
  const body = (
    <>
      <p className="flex items-center justify-between gap-1 text-[10px] font-bold uppercase tracking-[0.12em] text-white/85">
        <span className="truncate">{label}</span>
        {(open || href) && <ChevronRight size={13} strokeWidth={2.4} className="shrink-0 opacity-80" />}
      </p>
      <p className="mt-0.5 truncate text-lg font-bold tabular-nums leading-tight sm:text-xl">{value}</p>
      {pct != null && (
        <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-white/20">
          <div className="h-full rounded-full bg-white" style={{ width: `${Math.max(0, Math.min(100, pct))}%` }} />
        </div>
      )}
      {note && <p className="mt-1 truncate text-[11px] font-medium text-white/80">{note}</p>}
    </>
  );
  const cls = "block min-w-0 rounded-2xl bg-white/15 px-3 py-2.5 transition-colors hover:bg-white/25 active:scale-[0.98]";
  if (open) {
    return (
      <a href={`#hub-${open}`} data-hub-open={open} className={cls}>
        {body}
      </a>
    );
  }
  if (href) {
    return (
      <Link href={href} className={cls}>
        {body}
      </Link>
    );
  }
  return <div className="min-w-0 rounded-2xl bg-white/15 px-3 py-2.5">{body}</div>;
}

/** "N things need you" — opens the panel that lists them. */
export function HubAlert({ id = "alerts", count, titles }: { id?: string; count: number; titles: string[] }) {
  if (count <= 0) return null;
  return (
    <a
      href={`#hub-${id}`}
      data-hub-open={id}
      className="group flex items-center gap-3 rounded-2xl border border-amber-200 bg-gradient-to-r from-amber-50 via-orange-50 to-rose-50 px-3.5 py-3 shadow-sm transition-transform duration-150 active:scale-[0.99] sm:px-4"
    >
      <span className="relative inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-amber-500 text-white shadow-sm">
        <BellIcon />
        <span className="absolute -right-1.5 -top-1.5 inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-rose-600 px-1 text-[11px] font-bold text-white ring-2 ring-white">
          {count}
        </span>
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-sm font-bold text-amber-900">{count === 1 ? "1 thing needs you" : `${count} things need you`}</p>
        <p className="truncate text-[12px] text-amber-900/75">{titles.join(" · ")}</p>
      </div>
      <ChevronRight size={16} strokeWidth={2.2} className="shrink-0 text-amber-700 transition-transform group-hover:translate-x-0.5" />
    </a>
  );
}

function BellIcon() {
  return (
    <svg className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth={1.8} viewBox="0 0 24 24" aria-hidden>
      <path
        strokeLinecap="round"
        strokeLinejoin="round"
        d="M14.857 17.082a23.848 23.848 0 005.454-1.31A8.967 8.967 0 0118 9.75V9A6 6 0 006 9v.75a8.967 8.967 0 01-2.312 6.022c1.733.64 3.56 1.085 5.455 1.31m5.714 0a24.255 24.255 0 01-5.714 0m5.714 0a3 3 0 11-5.714 0"
      />
    </svg>
  );
}

/** The pop-up. Render it outside anything with a transform or opacity — and
 *  outside a `space-y-*` stack, whose margin would shorten it (m-0 guards). */
export function HubSheet({
  id,
  title,
  head,
  Icon,
  value,
  sub,
  children,
  href,
  hrefLabel,
}: {
  id: string;
  title: string;
  /** Gradient classes for the header — a tone's `head`. */
  head: string;
  Icon: LucideIcon;
  value?: ReactNode;
  sub?: ReactNode;
  children: ReactNode;
  href?: string;
  hrefLabel?: string;
}) {
  return (
    <div
      id={`hub-${id}`}
      data-hub-panel={id}
      role="dialog"
      aria-modal="true"
      aria-label={title}
      className="fixed inset-0 z-[62] m-0 hidden items-end justify-center target:flex data-[open=false]:hidden data-[open=true]:flex sm:items-center sm:p-6"
    >
      <a href="#_" data-hub-close aria-label="Close" className="hub-scrim absolute inset-0 touch-none bg-[rgba(36,31,26,0.55)]" />
      <div className="hub-sheet-panel relative flex max-h-[92dvh] w-full flex-col overflow-hidden rounded-t-[1.6rem] bg-bg shadow-2xl sm:max-h-[88dvh] sm:max-w-xl sm:rounded-[1.6rem]">
        <header className={`relative shrink-0 touch-none overflow-hidden bg-gradient-to-br px-4 pb-4 pt-2.5 text-white sm:px-6 sm:pt-4 ${head}`}>
          <span aria-hidden className="pointer-events-none absolute -right-10 -top-14 h-40 w-40 rounded-full bg-white/10" />
          <div aria-hidden className="mx-auto mb-2.5 h-1 w-10 rounded-full bg-white/50 sm:hidden" />
          <div className="relative flex items-start justify-between gap-3">
            <div className="flex min-w-0 items-center gap-3">
              <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-white/20">
                <Icon size={20} strokeWidth={2} />
              </span>
              <div className="min-w-0">
                <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-white/85">{title}</p>
                {value != null && <div className="truncate text-2xl font-extrabold leading-tight tracking-tight tabular-nums">{value}</div>}
              </div>
            </div>
            <a
              href="#_"
              data-hub-close
              aria-label="Close"
              className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-white/20 transition-colors hover:bg-white/30"
            >
              <X size={16} strokeWidth={2.6} />
            </a>
          </div>
          {sub && <div className="relative mt-2 text-[13px] leading-snug text-white/90">{sub}</div>}
        </header>
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain px-3 pb-[max(1.25rem,env(safe-area-inset-bottom))] pt-4 sm:px-5 sm:pt-5">
          <HubSheetBody id={id}>{children}</HubSheetBody>
          {href && (
            <Link
              href={href}
              className="flex items-center justify-center gap-1 rounded-2xl border border-border bg-card px-4 py-3 text-sm font-semibold text-text transition-colors hover:bg-tint"
            >
              {hrefLabel ?? "Open the full page"}
              <ChevronRight size={16} strokeWidth={2.2} />
            </Link>
          )}
        </div>
      </div>
    </div>
  );
}

/** The panels for a list of cards — only the ones that open. */
export function HubSheets({ cards }: { cards: HubCardSpec[] }) {
  return (
    <>
      {cards
        .filter((c) => c.detail != null)
        .map((c) => (
          <HubSheet
            key={c.id}
            id={c.id}
            title={c.title}
            head={TONES[c.tone].head}
            Icon={c.Icon}
            value={c.sheetValue ?? c.value}
            sub={c.sheetSub ?? c.sub}
            href={c.href}
            hrefLabel={c.hrefLabel}
          >
            {c.detail}
          </HubSheet>
        ))}
    </>
  );
}

// ── Bits for inside a panel ──────────────────────────────────────────────────

/** A white rounded box that holds a panel's rows. */
export function SheetBox({ title, children, className = "" }: { title?: string; children: ReactNode; className?: string }) {
  return (
    <section className={className}>
      {title && <h3 className="mb-1.5 px-1 text-[11px] font-bold uppercase tracking-[0.14em] text-faint">{title}</h3>}
      <div className="overflow-hidden rounded-2xl border border-border bg-card">{children}</div>
    </section>
  );
}

/** One line in a SheetBox: a name on the left, a figure on the right. */
export function SheetRow({
  lead,
  label,
  note,
  value,
  valueClass = "",
  href,
}: {
  lead?: ReactNode;
  label: ReactNode;
  note?: ReactNode;
  value?: ReactNode;
  valueClass?: string;
  href?: string;
}) {
  const body = (
    <>
      {lead && <span className="flex w-7 shrink-0 justify-center text-[17px]">{lead}</span>}
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[14px] font-medium">{label}</span>
        {note && <span className="block truncate text-[12px] text-muted">{note}</span>}
      </span>
      {value != null && <span className={`shrink-0 text-right text-[14px] font-semibold tabular-nums ${valueClass}`}>{value}</span>}
      {href && <ChevronRight size={15} className="shrink-0 text-faint" />}
    </>
  );
  const cls = "flex items-center gap-3 border-b border-border px-3.5 py-2.5 last:border-b-0";
  if (href) {
    const internal = href.startsWith("/") || href.startsWith("#");
    if (href.startsWith("#hub-")) {
      return (
        <a href={href} data-hub-open={href.slice(5)} className={`${cls} transition-colors hover:bg-tint`}>
          {body}
        </a>
      );
    }
    return internal ? (
      <Link href={href} className={`${cls} transition-colors hover:bg-tint`}>
        {body}
      </Link>
    ) : (
      <a href={href} target="_blank" rel="noreferrer" className={`${cls} transition-colors hover:bg-tint`}>
        {body}
      </a>
    );
  }
  return <div className={cls}>{body}</div>;
}
