"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import Link from "next/link";

// The board's shared look: each section is a header sitting on the page
// (title, one quiet line of counts, actions, a chevron) above plain white
// cards. No tinted panels inside tinted panels.

/** A plain white card. */
export const cardCls = "rounded-2xl bg-card border border-card-border shadow-[0_1px_2px_rgba(60,40,20,0.05)]";

/** Each section's colour and icon — shared by its header and the page switcher. */
export type SectionKey = "calendar" | "todos" | "projects" | "boxingrx";
export const SECTIONS: Record<SectionKey, { label: string; color: string; icon: ReactNode }> = {
  calendar: {
    label: "Calendar",
    color: "#b7791f",
    icon: <path strokeLinecap="round" strokeLinejoin="round" d="M8 3v3M16 3v3M4 9h16M5 5h14a1 1 0 011 1v13a1 1 0 01-1 1H5a1 1 0 01-1-1V6a1 1 0 011-1z" />,
  },
  todos: {
    label: "Tasks",
    color: "#2f6f4e",
    icon: <path strokeLinecap="round" strokeLinejoin="round" d="M9 6h11M9 12h11M9 18h11M4 6l1 1 2-2M4 12l1 1 2-2M4 18l1 1 2-2" />,
  },
  projects: {
    label: "Projects",
    color: "#6b3fa0",
    icon: <path strokeLinecap="round" strokeLinejoin="round" d="M4 5h6v14H4zM14 5h6v8h-6z" />,
  },
  boxingrx: {
    label: "BoxingRX",
    color: "#1f5fa8",
    icon: <path strokeLinecap="round" strokeLinejoin="round" d="M6.5 7v10M17.5 7v10M3.5 10v4M20.5 10v4M6.5 12h11" />,
  },
};
export const sectionId = (k: SectionKey) => `section-${k}`;

export function SectionIcon({ k, size = "md" }: { k: SectionKey; size?: "sm" | "md" }) {
  const { color, icon } = SECTIONS[k];
  return (
    <span
      className={`shrink-0 flex items-center justify-center ${size === "md" ? "h-10 w-10 rounded-xl" : "h-6 w-6 rounded-lg"}`}
      style={{ background: `color-mix(in srgb, ${color} 14%, var(--card))`, color }}
      aria-hidden="true"
    >
      <svg className={size === "md" ? "w-5 h-5" : "w-3.5 h-3.5"} fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24">{icon}</svg>
    </span>
  );
}

/** A section's header: small coloured icon, title with a count, one quiet
 *  line underneath, actions, and a chevron to fold it. Kept small — the page
 *  title above already says where you are. */
export function SectionHead({ k, count, sub, open, onToggle, right }: {
  k: SectionKey; count?: number; sub?: ReactNode; open: boolean; onToggle: () => void; right?: ReactNode;
}) {
  const { label } = SECTIONS[k];
  return (
    <div id={sectionId(k)} className="scroll-mt-[var(--projects-top,4rem)] flex items-center gap-2.5 mb-2.5 pt-1">
      <button type="button" onClick={onToggle} aria-expanded={open} className="flex-1 min-w-0 flex items-center gap-2.5 text-left cursor-pointer">
        <SectionIcon k={k} size="sm" />
        <span className="min-w-0">
          <span className="flex items-baseline gap-1.5">
            <span className="text-base font-semibold text-foreground">{label}</span>
            {count !== undefined && <span className="text-sm text-muted-foreground tabular-nums">{count}</span>}
          </span>
          {sub && <span className="block text-xs text-muted-foreground">{sub}</span>}
        </span>
      </button>
      {right}
      <button
        type="button"
        onClick={onToggle}
        aria-label={open ? `Collapse ${label}` : `Expand ${label}`}
        className="h-8 w-8 shrink-0 rounded-full flex items-center justify-center text-muted-foreground hover:bg-surface-2 cursor-pointer"
      >
        <svg className={`w-4 h-4 transition-transform ${open ? "" : "-rotate-90"}`} fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M19 9l-7 7-7-7" />
        </svg>
      </button>
    </div>
  );
}

/** Fired to open a folded section (the calendar keeps its own open state). */
export const OPEN_SECTION_EVENT = "projects:open-section";

/** Round "+" next to a section title. */
export function AddCircle({ label, active, onClick }: { label: string; active?: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={onClick}
      className="h-8 w-8 shrink-0 rounded-full bg-accent text-white flex items-center justify-center hover:bg-accent-hover transition cursor-pointer"
    >
      <svg className={`w-4 h-4 transition-transform ${active ? "rotate-45" : ""}`} fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
        <path strokeLinecap="round" strokeWidth={2.5} d="M12 5v14M5 12h14" />
      </svg>
    </button>
  );
}

/** A rounded "type to find" box with a clear button, matching the chips. */
export function SearchBox({ value, onChange, placeholder = "Search to-dos" }: {
  value: string; onChange: (v: string) => void; placeholder?: string;
}) {
  return (
    <span className="relative flex w-full">
      <svg className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-muted-foreground" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
        <circle cx="11" cy="11" r="7" strokeWidth={2.2} /><path strokeLinecap="round" strokeWidth={2.2} d="M20 20l-3.5-3.5" />
      </svg>
      <input
        type="search"
        aria-label={placeholder}
        placeholder={placeholder}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => { if (e.key === "Escape") onChange(""); }}
        // 16px on phones so iOS doesn't zoom in when it gets focus
        className="w-full rounded-full border border-card-border bg-card pl-8 pr-8 py-1.5 text-base sm:text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-accent/40 [&::-webkit-search-cancel-button]:hidden"
      />
      {value && (
        <button type="button" aria-label="Clear search" onClick={() => onChange("")} className="absolute right-1.5 top-1/2 -translate-y-1/2 h-6 w-6 rounded-full flex items-center justify-center text-muted-foreground hover:bg-surface-2 cursor-pointer">
          <svg className="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true"><path strokeLinecap="round" strokeWidth={2.5} d="M6 6l12 12M18 6L6 18" /></svg>
        </button>
      )}
    </span>
  );
}

/** A section's colour mixed into a surface — very faint, just enough to tell
 *  Calendar, Tasks and Projects apart at a glance. */
export const tintOf = (k: SectionKey, pct: number, base = "var(--background)") =>
  `color-mix(in srgb, ${SECTIONS[k].color} ${pct}%, ${base})`;

const Chevron = ({ className = "w-3 h-3" }: { className?: string }) => (
  <svg className={`${className} shrink-0`} fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M19 9l-7 7-7-7" />
  </svg>
);

/** A button that opens a small menu under it. Closes on a pick, a tap
 *  outside, or Escape. `children` gets `close` for its items. */
export function Dropdown({ label, button, buttonClass, align = "left", children }: {
  label: string; button: ReactNode; buttonClass: string; align?: "left" | "right";
  children: (close: () => void) => ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("pointerdown", away);
    document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("pointerdown", away); document.removeEventListener("keydown", esc); };
  }, [open]);
  return (
    <div ref={ref} className="relative">
      <button type="button" aria-label={label} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((v) => !v)} className={buttonClass}>
        {button}
      </button>
      {open && (
        <div role="menu" className={`absolute z-40 mt-1.5 min-w-[13rem] rounded-xl border border-card-border bg-card py-1 shadow-[0_8px_24px_rgba(60,40,20,0.14)] ${align === "right" ? "right-0" : "left-0"}`}>
          {children(() => setOpen(false))}
        </div>
      )}
    </div>
  );
}

const menuItemCls = "w-full flex items-center gap-2.5 px-3 py-2.5 text-left text-sm text-foreground hover:bg-surface-2 cursor-pointer";
const Check = ({ on }: { on: boolean }) => (
  <svg className={`w-4 h-4 shrink-0 ml-auto text-accent ${on ? "" : "invisible"}`} fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M5 13l4 4L19 7" />
  </svg>
);

/** A menu row that goes to another page (a link, so iPhone taps always land). */
export function MenuLink({ href, on, children }: { href: string; on?: boolean; children: ReactNode }) {
  return <Link role="menuitem" href={href} aria-current={on ? "page" : undefined} className={menuItemCls}>{children}<Check on={!!on} /></Link>;
}

/** A menu row that does something here; `on` shows a tick. */
export function MenuButton({ onClick, on, children }: { onClick: () => void; on?: boolean; children: ReactNode }) {
  return <button type="button" role={on === undefined ? "menuitem" : "menuitemcheckbox"} aria-checked={on} onClick={onClick} className={menuItemCls}>{children}{on !== undefined && <Check on={on} />}</button>;
}

/** Overdue / Today / Next 7 days / All: one quiet segmented row. Only a
 *  non-zero Overdue or Today takes a colour. */
export type QuickKey = "all" | "overdue" | "today" | "week";
export function QuickFilters({ value, onChange, counts, tint }: {
  value: QuickKey; onChange: (k: QuickKey) => void; counts: Record<QuickKey, number>; tint: SectionKey;
}) {
  const cells: { k: QuickKey; label: string; tone?: string }[] = [
    { k: "all", label: "All" },
    { k: "overdue", label: "Overdue", tone: counts.overdue ? "var(--neg)" : undefined },
    { k: "today", label: "Today", tone: counts.today ? "var(--warn)" : undefined },
    { k: "week", label: "7 days" },
  ];
  return (
    <div role="tablist" aria-label="Which to-dos" className="grid grid-cols-4 gap-1 rounded-xl p-1" style={{ background: tintOf(tint, 8, "var(--surface-2)") }}>
      {cells.map((c) => {
        const on = value === c.k;
        return (
          <button
            key={c.k}
            type="button"
            role="tab"
            aria-selected={on}
            onClick={() => onChange(c.k)}
            className={`min-w-0 rounded-lg px-1 py-1.5 text-center transition cursor-pointer ${on ? "bg-card shadow-[0_1px_3px_rgba(60,40,20,0.12)]" : "hover:bg-card/60"}`}
          >
            <span className="block text-[15px] font-bold leading-tight tabular-nums" style={{ color: c.tone ?? "var(--foreground)" }}>{counts[c.k]}</span>
            <span className={`block text-[11px] leading-tight ${on ? "font-semibold text-foreground" : "font-medium text-muted-foreground"}`}>{c.label}</span>
          </button>
        );
      })}
    </div>
  );
}

/** Search on the left, one Filter button on the right; the filter's choices
 *  (labelled dropdowns) fold out underneath only when asked for. */
export function FilterBar({ query, onQuery, placeholder, active, onReset, children }: {
  query: string; onQuery: (v: string) => void; placeholder?: string;
  /** how many choices differ from the default — shown on the button */
  active: number; onReset?: () => void; children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return (
    <div className="mb-3">
      <div className="flex items-stretch gap-2">
        <div className="min-w-0 flex-1"><SearchBox value={query} onChange={onQuery} placeholder={placeholder} /></div>
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen((v) => !v)}
          className={`shrink-0 inline-flex items-center gap-1.5 rounded-full border px-3 text-xs font-medium cursor-pointer transition ${open || active ? "border-accent/40 bg-accent-soft text-accent" : "border-card-border bg-card text-foreground hover:bg-surface-2"}`}
        >
          <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.2} d="M4 6h16M7 12h10M10 18h4" />
          </svg>
          Filter
          {active > 0 && <span className="rounded-full bg-accent text-white text-[10px] font-bold leading-none px-1.5 py-0.5 tabular-nums">{active}</span>}
        </button>
      </div>
      {open && (
        <div className={`${cardCls} mt-2 px-3 py-1 divide-y divide-border`}>
          {children}
          {active > 0 && onReset && (
            <div className="py-2 text-right">
              <button type="button" onClick={onReset} className="text-xs font-medium text-accent hover:underline cursor-pointer">Reset</button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/** One labelled dropdown inside the Filter panel (a native select, so the
 *  iPhone shows its own picker). */
export function FilterField({ label, value, onChange, children }: {
  label: string; value: string; onChange: (v: string) => void; children: ReactNode;
}) {
  return (
    <label className="flex items-center justify-between gap-3 py-2">
      <span className="text-sm text-muted-foreground">{label}</span>
      <span className="relative inline-flex min-w-0">
        <select
          value={value}
          onChange={(e) => onChange(e.target.value)}
          // 16px on phones so iOS doesn't zoom in
          className="appearance-none max-w-[13rem] truncate rounded-lg bg-surface-2 pl-3 pr-7 py-1.5 text-base sm:text-sm font-medium text-foreground focus:outline-none focus:ring-2 focus:ring-accent/40 cursor-pointer"
        >
          {children}
        </select>
        <span className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground"><Chevron /></span>
      </span>
    </label>
  );
}

export { Chevron };

/** A smart-list tile on the Tasks home, like a phone's reminders app: a
 *  coloured round icon, a big count, the name underneath. Faintly tinted. */
export function SmartTile({ label, color, icon, count, onClick, wide }: {
  label: string; color: string; icon: ReactNode; count?: number; onClick: () => void; wide?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`${wide ? "col-span-2" : ""} rounded-2xl border px-3.5 pt-3 pb-2.5 text-left shadow-[0_1px_2px_rgba(60,40,20,0.05)] active:scale-[0.98] transition cursor-pointer`}
      style={{ background: `color-mix(in srgb, ${color} 9%, var(--card))`, borderColor: `color-mix(in srgb, ${color} 20%, var(--card-border))` }}
    >
      <span className="flex items-start justify-between">
        <span className="h-8 w-8 rounded-full flex items-center justify-center text-white" style={{ background: color }} aria-hidden="true">
          <svg className="w-[18px] h-[18px]" fill="none" stroke="currentColor" strokeWidth={2.2} viewBox="0 0 24 24">{icon}</svg>
        </span>
        {count !== undefined && <span className="text-[26px] leading-none font-bold tabular-nums text-foreground">{count}</span>}
      </span>
      <span className="block mt-2.5 text-[15px] font-semibold text-foreground/80">{label}</span>
    </button>
  );
}

/** One row in a grouped list (a Reminders list or a project): round icon,
 *  name, count, chevron. */
export function ListRow({ label, color, icon, count, onClick }: {
  label: string; color: string; icon: ReactNode; count: number; onClick: () => void;
}) {
  return (
    <li>
      <button type="button" onClick={onClick} className="w-full flex items-center gap-3 pl-3.5 pr-3 py-2.5 text-left hover:bg-surface-2 cursor-pointer">
        <span className="h-8 w-8 shrink-0 rounded-full flex items-center justify-center text-white" style={{ background: color }} aria-hidden="true">
          <svg className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth={2.2} viewBox="0 0 24 24">{icon}</svg>
        </span>
        <span className="min-w-0 flex-1 truncate text-[15px] text-foreground">{label}</span>
        <span className="shrink-0 text-[15px] text-muted-foreground tabular-nums">{count}</span>
        <svg className="w-4 h-4 shrink-0 text-muted-foreground/60" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M9 5l7 7-7 7" /></svg>
      </button>
    </li>
  );
}
