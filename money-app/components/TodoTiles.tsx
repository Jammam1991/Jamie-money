import Link from "next/link";

// Soft summary tiles — big number, small caption — shared by the To-Dos
// card on the overviews and the Projects board. Tints are mixed from the app's
// own tokens at low strength so they read as a hint of colour, not a banner.
const tint = (v: string, pct: number) => `color-mix(in srgb, var(${v}) ${pct}%, var(--card))`;

export type TileKey = "overdue" | "today" | "week" | "open";

function Tile({ label, value, note, tone, href, active, onClick }: {
  label: string; value: number; note: string; tone: string; href?: string; active?: boolean; onClick?: () => void;
}) {
  const body = (
    <div
      className="relative overflow-hidden rounded-2xl p-4 h-full"
      style={{
        background: `linear-gradient(135deg, ${tint(tone, 15)}, ${tint(tone, 4)})`,
        border: `1px solid ${active ? `var(${tone})` : tint(tone, 22)}`,
      }}
    >
      <p className="text-[11px] font-semibold uppercase tracking-wide" style={{ color: `var(${tone})` }}>{label}</p>
      <p className="text-3xl font-bold text-foreground leading-tight mt-1">{value}</p>
      <p className="text-xs text-muted-foreground mt-0.5">{note}</p>
    </div>
  );
  if (onClick) {
    return (
      <button type="button" aria-expanded={!!active} onClick={onClick} className="block w-full text-left hover:opacity-90 transition cursor-pointer">
        {body}
      </button>
    );
  }
  return href ? <Link href={href} className="block hover:opacity-90 transition">{body}</Link> : body;
}

export function TodoTiles({ open, overdue, today, week, href, selected, onSelect, compact }: {
  open: number; overdue: number; week: number; href?: string;
  /** when given, a "Today" tile sits next to Overdue */
  today?: number;
  /** with onSelect, the tiles are buttons that open a detail list */
  selected?: TileKey | null; onSelect?: (k: TileKey) => void;
  /** one slim strip of numbers instead of the big tiles */
  compact?: boolean;
}) {
  if (compact) return <TodoStrip open={open} overdue={overdue} today={today} week={week} selected={selected} onSelect={onSelect} />;
  const pick = (k: TileKey) => (onSelect ? { active: selected === k, onClick: () => onSelect(k) } : {});
  return (
    <div className={`grid gap-2.5 sm:gap-3 ${today === undefined ? "grid-cols-3" : "grid-cols-2 sm:grid-cols-4"}`}>
      <Tile label="Overdue" value={overdue} note={overdue === 0 ? "all caught up" : "need attention"} tone="--neg" href={href} {...pick("overdue")} />
      {today !== undefined && (
        <Tile label="Today" value={today} note={today === 0 ? "nothing due" : "due today"} tone="--warn" href={href} {...pick("today")} />
      )}
      <Tile label="Next 7 days" value={week} note="coming due" tone={today === undefined ? "--warn" : "--muted"} href={href} {...pick("week")} />
      <Tile label="Open" value={open} note="to-dos in total" tone="--accent" href={href} {...pick("open")} />
    </div>
  );
}

// The slim version: four numbers in one white card, divided by hairlines.
// Only Overdue and Today take a colour, and only when they're not zero.
function TodoStrip({ open, overdue, today, week, selected, onSelect }: {
  open: number; overdue: number; today?: number; week: number; selected?: TileKey | null; onSelect?: (k: TileKey) => void;
}) {
  const cells: { k: TileKey; label: string; value: number; tone?: string }[] = [
    { k: "overdue", label: "Overdue", value: overdue, tone: overdue ? "var(--neg)" : undefined },
    ...(today === undefined ? [] : [{ k: "today" as const, label: "Today", value: today, tone: today ? "var(--warn)" : undefined }]),
    { k: "week", label: "Next 7 days", value: week },
    { k: "open", label: "Open", value: open },
  ];
  return (
    <div className={`grid ${cells.length === 4 ? "grid-cols-4" : "grid-cols-3"} divide-x divide-border rounded-2xl bg-card border border-card-border shadow-[0_1px_2px_rgba(60,40,20,0.05)] overflow-hidden`}>
      {cells.map((c) => {
        const on = selected === c.k;
        return (
          <button
            key={c.k}
            type="button"
            aria-expanded={on}
            onClick={() => onSelect?.(c.k)}
            className={`relative px-2 py-3 text-center transition cursor-pointer ${on ? "bg-surface-2" : "hover:bg-surface-2"}`}
          >
            <span className="block text-2xl font-bold leading-none tabular-nums" style={{ color: c.tone ?? "var(--foreground)" }}>{c.value}</span>
            <span className="block mt-1.5 text-[11px] font-medium text-muted-foreground whitespace-nowrap">{c.label}</span>
            {on && <span className="absolute inset-x-4 bottom-0 h-0.5 rounded-full bg-accent" aria-hidden="true" />}
          </button>
        );
      })}
    </div>
  );
}
