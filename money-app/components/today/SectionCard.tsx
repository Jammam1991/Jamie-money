"use client";

import { createContext, useContext, useState, type CSSProperties, type ReactNode } from "react";

// One card on the Today tab. Each kind of thing (schedule, tasks, bills) gets
// its own colour, icon and tinted header band, so the cards read as separate
// sections at a glance instead of one long white column. Tapping the title
// folds a section down to its header (counts still showing) and back. The
// Today tab starts them all folded every time it opens.
//
// The look is deliberately playful ("fun, bubbly"): pill-round corners, a
// soft glow in the card's own colour, a glossy icon bubble that squishes when
// tapped, and the count in a filled bubble. Folded, a card is one round pill.

export type SectionTone = "schedule" | "tasks" | "bills" | "reading";

// Inside a Today tile's panel the panel's own coloured header already says
// what it is, so the card drops its icon band and fold: just a slim bar with
// its counts and buttons (select, undo, + New, Bill Pay…), then the list.
const PlainCtx = createContext(false);

/** Shows the SectionCards under it in their plain, always-open form. */
export function SectionCardPlain({ children }: { children: ReactNode }) {
  return <PlainCtx.Provider value={true}>{children}</PlainCtx.Provider>;
}

// color: the tone itself. light: the top of the icon bubble's gradient.
// rgb: the tone as "r,g,b" so the tint, border and glow can share it.
const TONES: Record<SectionTone, { color: string; light: string; rgb: string; icon: ReactNode }> = {
  schedule: {
    color: "#6b3fa0",
    light: "#a47ddb",
    rgb: "107,63,160",
    icon: <path strokeLinecap="round" strokeLinejoin="round" d="M8 3v3m8-3v3M4 9h16M5 5h14a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1Z" />,
  },
  tasks: {
    color: "#2f6f4e",
    light: "#5fb487",
    rgb: "47,111,78",
    icon: <path strokeLinecap="round" strokeLinejoin="round" d="m4 7 2 2 3-3M4 15l2 2 3-3M12 8h8M12 16h8" />,
  },
  bills: {
    color: "#b23a2f",
    light: "#e9786b",
    rgb: "178,58,47",
    icon: <path strokeLinecap="round" strokeLinejoin="round" d="M6 3h12v18l-3-2-3 2-3-2-3 2V3Zm3 5h6m-6 4h6m-6 4h3" />,
  },
  reading: {
    color: "#1f7a8c",
    light: "#5cb8c9",
    rgb: "31,122,140",
    icon: <path strokeLinecap="round" strokeLinejoin="round" d="M6 3h12v18l-6-4-6 4V3Z" />,
  },
};

export function SectionCard({
  tone,
  title,
  meta,
  actions,
  defaultCollapsed = false,
  children,
}: {
  tone: SectionTone;
  title: string;
  /** Small things beside the title: a count, a "2 late" pill, a total. */
  meta?: ReactNode;
  /** Links on the right of the header. */
  actions?: ReactNode;
  /** Start folded (the Today tab folds every card when it opens). */
  defaultCollapsed?: boolean;
  children: ReactNode;
}) {
  const t = TONES[tone];
  const plain = useContext(PlainCtx);
  const [collapsed, setCollapsed] = useState(defaultCollapsed);

  if (plain) {
    return (
      <section
        className="overflow-hidden rounded-[1.375rem] border border-border bg-card shadow-sm"
        style={{ "--tone": t.color } as CSSProperties}
        aria-label={title}
      >
        {(meta || actions) && (
          <header
            className="flex items-center justify-between gap-2 border-b border-border px-4 py-2.5"
            style={{ background: `rgba(${t.rgb},0.06)` }}
          >
            <div className="flex min-w-0 flex-wrap items-center gap-1.5">{meta}</div>
            <div className="flex shrink-0 items-center gap-3">{actions}</div>
          </header>
        )}
        {children}
      </section>
    );
  }

  function toggle() {
    setCollapsed((c) => !c);
  }

  return (
    <section
      className="overflow-hidden rounded-[1.75rem] bg-card"
      style={
        {
          // Lets the count bubble (and anything else inside) pick up the tone.
          "--tone": t.color,
          border: `1.5px solid rgba(${t.rgb},0.22)`,
          boxShadow: `0 10px 24px -14px rgba(${t.rgb},0.6), 0 2px 6px -2px rgba(60,40,20,0.08)`,
        } as CSSProperties
      }
    >
      <header
        className="flex items-center justify-between gap-2 pl-2.5 pr-3 py-2.5"
        style={{
          background: `linear-gradient(120deg, rgba(${t.rgb},0.20) 0%, rgba(${t.rgb},0.08) 55%, rgba(${t.rgb},0.03) 100%)`,
          borderBottom: collapsed ? "none" : `1.5px solid rgba(${t.rgb},0.16)`,
        }}
      >
        <button
          type="button"
          onClick={toggle}
          aria-expanded={!collapsed}
          aria-label={`${collapsed ? "Show" : "Hide"} ${title}`}
          className="group flex items-center gap-2.5 min-w-0 flex-1 text-left"
        >
          <span
            className="relative w-10 h-10 rounded-full flex items-center justify-center shrink-0 transition-transform duration-150 ease-out group-active:scale-90"
            style={{
              background: `linear-gradient(145deg, ${t.light}, ${t.color})`,
              boxShadow: `0 0 0 3px rgba(255,255,255,0.9), 0 5px 12px -3px rgba(${t.rgb},0.65), inset 0 1.5px 0 rgba(255,255,255,0.35)`,
            }}
            aria-hidden
          >
            {/* A little shine, so it reads as a bubble rather than a flat dot. */}
            <span className="absolute top-[5px] left-[9px] w-3 h-1.5 rounded-full bg-white/45 -rotate-[25deg]" />
            <svg viewBox="0 0 24 24" className="relative w-5 h-5" fill="none" stroke="white" strokeWidth={2.2}>
              {t.icon}
            </svg>
          </span>
          <h2 className="text-base font-extrabold tracking-tight text-foreground truncate">{title}</h2>
          {meta}
        </button>
        <div className="flex items-center gap-3 shrink-0">
          {!collapsed && actions}
          <button
            type="button"
            onClick={toggle}
            aria-hidden
            tabIndex={-1}
            className="w-7 h-7 rounded-full bg-card flex items-center justify-center shadow-sm transition-transform duration-150 active:scale-90"
            style={{ color: t.color }}
          >
            <svg viewBox="0 0 24 24" className={`w-4 h-4 transition-transform duration-200 ${collapsed ? "-rotate-90" : ""}`} fill="none" stroke="currentColor" strokeWidth={2.6}>
              <path strokeLinecap="round" strokeLinejoin="round" d="m6 9 6 6 6-6" />
            </svg>
          </button>
        </div>
      </header>
      {!collapsed && children}
    </section>
  );
}

/** A count bubble for a section header. */
export function CountPill({ n }: { n: number }) {
  return (
    <span
      className="min-w-[22px] text-center text-[11px] font-extrabold tabular-nums px-2 py-0.5 rounded-full text-white shadow-sm"
      style={{ background: "var(--tone, #6b6258)" }}
    >
      {n}
    </span>
  );
}
