"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { ChevronDown, Pencil, Plus, Settings } from "lucide-react";
import { money } from "@/lib/data";
import { saveAssets } from "@/lib/actions";
import { ASSET_ROWS, type AssetKey, type Assets } from "@/lib/assets";

// What Jamie owns. Tap a number to change it; it saves on Enter or when you
// tap away. The IRA comes from Chris's 401k deal and isn't typed here — it's
// marked "Future" and left out of the total until the money actually moves.
//
// Chris, 2026-12-05: "Don't show this. They could be like a little gear icon
// or settings if I wanna add, but I don't wanna see it out like this if
// there's no real estate or something." So only assets with a number show.
// The empty ones wait behind the gear in the corner; picking one opens it
// ready to type, and clearing a number tucks the row back behind the gear.
//
// Chris, 2026-12-05: "When you click it should expand to show details." The
// card starts as just the total; tapping it opens the rows (and the gear).
//
// Chris, 2026-12-05: the IRA row shows what it's worth now and, big, what it
// grows to by 65 — "show 30,000 now… in 65 years… put the big amount more
// pronounced".

export default function AssetsCard({
  initial,
  ira,
  iraLater,
}: {
  initial: Assets;
  ira: number | null;
  /** The IRA grown to `age` at `returnPct` a year, nothing added. Null when there's no plan. */
  iraLater: { age: number; value: number; returnPct: number } | null;
}) {
  const [values, setValues] = useState<Assets>(initial);
  const [editing, setEditing] = useState<AssetKey | null>(null);
  const [draft, setDraft] = useState("");
  const [open, setOpen] = useState(false);
  const [picking, setPicking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [, startTransition] = useTransition();

  const total = ASSET_ROWS.reduce((s, r) => s + (values[r.key] ?? 0), 0);

  // A row shows when it has something in it, or while it's being typed into.
  const shown = (key: AssetKey) => (values[key] ?? 0) > 0 || editing === key;
  const hidden = ASSET_ROWS.filter((r) => !shown(r.key));
  const showIra = ira !== null && ira > 0;

  function start(key: AssetKey) {
    setEditing(key);
    setDraft(values[key] === null ? "" : String(values[key]));
    setError(null);
  }

  function add(key: AssetKey) {
    setPicking(false);
    start(key);
  }

  function commit() {
    if (!editing) return;
    const n = Number(draft.replace(/[^0-9.]/g, ""));
    const next = { ...values, [editing]: draft.trim() === "" ? null : Number.isFinite(n) ? Math.round(n) : values[editing] };
    const before = values;
    setValues(next);
    setEditing(null);
    startTransition(async () => {
      const res = await saveAssets(next);
      if (!res.ok) {
        setValues(before);
        setError(res.error ?? "Not saved. Try again.");
      }
    });
  }

  // Chris's order: Jewelry, IRA, Real estate, Stocks, Life insurance.
  const [jewelry, ...rest] = ASSET_ROWS;
  const anyRows = showIra || ASSET_ROWS.some((r) => shown(r.key));

  return (
    <div className="relative overflow-hidden rounded-[1.6rem] border border-emerald-200/80 bg-gradient-to-br from-emerald-50 to-white p-5 shadow-sm">
      {open && hidden.length > 0 && (
        <button
          type="button"
          onClick={() => setPicking((p) => !p)}
          aria-label="Add an asset"
          aria-expanded={picking}
          className={`absolute right-4 top-4 rounded-full p-1.5 transition-colors hover:text-text ${picking ? "bg-tint text-text" : "text-muted"}`}
        >
          <Settings size={16} />
        </button>
      )}

      <button
        type="button"
        onClick={() => {
          setOpen((o) => !o);
          setPicking(false);
        }}
        aria-expanded={open}
        className="block w-full text-center"
      >
        <span className="block text-[12px] text-muted">You own</span>
        <span className="block text-[34px] font-black leading-none tracking-tight tabular-nums" style={{ color: "var(--good)" }}>
          {money(total)}
        </span>
        <span className="mt-1.5 flex items-center justify-center gap-1 text-[12px] text-muted">
          {open ? "Hide details" : "See details"}
          <ChevronDown size={14} className={`transition-transform ${open ? "rotate-180" : ""}`} />
        </span>
      </button>

      {open && picking && hidden.length > 0 && (
        <div className="mt-4 flex flex-wrap justify-center gap-2">
          {hidden.map((r) => (
            <button
              key={r.key}
              type="button"
              onClick={() => add(r.key)}
              className="flex items-center gap-1.5 rounded-full bg-tint px-3 py-1.5 text-[13px] font-medium hover:text-text"
            >
              <Plus size={13} className="text-muted" />
              <span aria-hidden="true">{r.emoji}</span>
              {r.label}
            </button>
          ))}
        </div>
      )}

      {open && anyRows && (
        <ul className="mt-4 divide-y divide-border">
          {shown(jewelry.key) && (
            <Row row={jewelry} value={values[jewelry.key]} editing={editing === jewelry.key} draft={draft} setDraft={setDraft} onEdit={start} onDone={commit} />
          )}
          {showIra && (
            <li className="py-3">
              <Link href="/retirement" className="flex items-center gap-3 hover:[&_.ira-name]:underline">
                <span className="text-[20px]" aria-hidden="true">🏦</span>
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-1.5 text-[15px] font-medium">
                    <span className="ira-name">IRA</span>
                    <span className="rounded-full px-1.5 text-[10px] font-semibold uppercase" style={{ color: "var(--warn)", background: "var(--warn-bg)" }}>
                      Future
                    </span>
                  </span>
                  <span className="block truncate text-[12px] text-muted">From Chris&apos;s 401k, not counted yet</span>
                </span>
                {!iraLater && <span className="text-[16px] font-semibold tabular-nums text-muted">{money(ira)}</span>}
              </Link>
              {iraLater && (
                <div className="mt-2.5 grid grid-cols-[auto_1fr] items-end gap-3 rounded-2xl border border-emerald-200/70 bg-white/70 px-4 py-3">
                  <div>
                    <div className="text-[11px] font-semibold uppercase tracking-wide text-muted">Now</div>
                    <div className="text-[17px] font-semibold tabular-nums text-muted">{money(ira)}</div>
                  </div>
                  <div className="text-right">
                    <div className="text-[11px] font-bold uppercase tracking-wide text-emerald-700">At {iraLater.age}</div>
                    <div className="text-[30px] font-black leading-none tracking-tight tabular-nums" style={{ color: "var(--good)" }}>
                      {money(iraLater.value)}
                    </div>
                  </div>
                  <p className="col-span-2 text-[11px] text-muted">
                    Growing {iraLater.returnPct}% a year with nothing added — the Retirement plan&apos;s guess.
                  </p>
                </div>
              )}
            </li>
          )}
          {rest
            .filter((r) => shown(r.key))
            .map((r) => (
              <Row key={r.key} row={r} value={values[r.key]} editing={editing === r.key} draft={draft} setDraft={setDraft} onEdit={start} onDone={commit} />
            ))}
        </ul>
      )}
      {error && <p className="mt-2 text-[13px] text-neg">{error}</p>}
    </div>
  );
}

function Row({
  row,
  value,
  editing,
  draft,
  setDraft,
  onEdit,
  onDone,
}: {
  row: (typeof ASSET_ROWS)[number];
  value: number | null;
  editing: boolean;
  draft: string;
  setDraft: (v: string) => void;
  onEdit: (key: AssetKey) => void;
  onDone: () => void;
}) {
  return (
    <li className="flex items-center gap-3 py-3">
      <span className="text-[20px]" aria-hidden="true">{row.emoji}</span>
      <span className="min-w-0 flex-1">
        <span className="block text-[15px] font-medium">{row.label}</span>
        <span className="block truncate text-[12px] text-muted">{row.hint}</span>
      </span>
      {editing ? (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            onDone();
          }}
          className="flex items-center rounded-xl border border-border bg-bg px-2"
        >
          <span className="text-muted">$</span>
          <input
            autoFocus
            inputMode="numeric"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={onDone}
            className="w-24 bg-transparent py-1.5 text-right tabular-nums outline-none"
            aria-label={row.label}
          />
        </form>
      ) : (
        <button type="button" onClick={() => onEdit(row.key)} className="flex items-center gap-1.5 text-[16px] font-semibold tabular-nums">
          {money(value ?? 0)}
          <Pencil size={13} className="text-muted" />
        </button>
      )}
    </li>
  );
}
