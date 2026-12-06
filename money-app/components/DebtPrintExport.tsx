"use client";

import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { isRealEstateDebt, type DebtAccount, type DebtScope } from "@/lib/debt";
import { fmtLocalDate, todayLocalISO } from "@/lib/date-utils";
import {
  monthlyInterest,
  visibleDebtGroups,
  weightedAvgApr,
  type DebtGroupView,
} from "@/components/DebtGroupCards";

// Print / export for the debt pages, with a picker: which debts go in, and
// which sections (summary, group totals, account list) and columns print.
//
// Accounts are bucketed by the SAME groups as the coloured cards on the page
// (visibleDebtGroups), so a printout's "Personal Credit Cards" subtotal is the
// number on screen, not a second copy of the rule.
//
// The picks are remembered in this browser only (localStorage). Unticked
// accounts are stored — not ticked ones — so a debt added later still starts
// out included.

type Options = {
  summary: boolean;
  groups: boolean;
  accounts: boolean;
  owner: boolean;
  opened: boolean;
  notes: boolean;
};

const DEFAULT_OPTIONS: Options = {
  summary: true,
  groups: true,
  accounts: true,
  owner: true,
  opened: false,
  notes: false,
};

const STORAGE_KEY = "debt-print-export-v1";

const OWNER_LABEL: Record<DebtScope, string> = {
  chris: "Chris",
  jamie: "Jamie",
  joint: "Joint",
  business: "Business",
  lennon: "Lennon Ct",
};

type Bucket = { key: string; label: string; accounts: DebtAccount[] };

const money = (n: number) =>
  new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 }).format(n);
const money2 = (n: number) =>
  new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 2 }).format(n);
const pct = (n: number) => `${n.toFixed(2)}%`;

function promoActive(a: DebtAccount, today: string): boolean {
  return a.intro_rate !== null && !!a.intro_rate_expires && a.intro_rate_expires >= today;
}

function rateText(a: DebtAccount, today: string): string {
  if (!promoActive(a, today)) return pct(a.interest_rate);
  const until = fmtLocalDate(a.intro_rate_expires!, { month: "short", day: "numeric", year: "numeric" });
  return `${pct(a.intro_rate!)} promo to ${until} (then ${pct(a.interest_rate)})`;
}

function acctInterest(a: DebtAccount, today: string): number {
  const rate = promoActive(a, today) ? a.intro_rate! : a.interest_rate;
  return (a.balance * (rate / 100)) / 12;
}

function totals(list: DebtAccount[]) {
  return {
    count: list.length,
    balance: list.reduce((s, a) => s + a.balance, 0),
    apr: weightedAvgApr(list),
    min: list.reduce((s, a) => s + (a.min_monthly_payment ?? 0), 0),
    interest: monthlyInterest(list),
  };
}

// Same CSV rules as the Budget export: quote everything, defuse formula starts.
function csvCell(v: string | number): string {
  const s = String(v ?? "");
  const safe = /^[=+\-@]/.test(s) ? `'${s}` : s;
  return `"${safe.replace(/"/g, '""')}"`;
}

function download(name: string, body: string) {
  const blob = new Blob([body], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
}

function slug(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "debt";
}

function Check({
  checked,
  indeterminate = false,
  onChange,
  label,
}: {
  checked: boolean;
  indeterminate?: boolean;
  onChange: () => void;
  label: string;
}) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (ref.current) ref.current.indeterminate = indeterminate;
  }, [indeterminate]);
  return (
    <input
      ref={ref}
      type="checkbox"
      checked={checked}
      onChange={onChange}
      aria-label={label}
      className="h-4 w-4 shrink-0 accent-indigo-600 cursor-pointer"
    />
  );
}

export function DebtPrintExport({
  accounts,
  view = {},
  title: defaultTitle,
  subtitle,
}: {
  /** Active (balance > 0) accounts as the page shows them. */
  accounts: DebtAccount[];
  view?: DebtGroupView;
  title: string;
  /** e.g. "all people & business" — printed under the title. */
  subtitle?: string;
}) {
  const [open, setOpen] = useState(false);
  const [printing, setPrinting] = useState(false);
  const [title, setTitle] = useState(defaultTitle);
  const [opts, setOpts] = useState<Options>(DEFAULT_OPTIONS);
  const [excluded, setExcluded] = useState<Set<string>>(new Set());
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const today = todayLocalISO();

  // Restore last picks the first time the picker opens. Storage can be
  // blocked (private window) — then the defaults stand. Saving waits until
  // after that restore, or the first render would overwrite the saved picks
  // with the defaults.
  const restored = useRef(false);
  const openPicker = () => {
    if (!restored.current) {
      restored.current = true;
      try {
        const raw = localStorage.getItem(STORAGE_KEY);
        const saved = raw ? (JSON.parse(raw) as { opts?: Partial<Options>; excluded?: string[] }) : null;
        if (saved?.opts) setOpts({ ...DEFAULT_OPTIONS, ...saved.opts });
        if (Array.isArray(saved?.excluded)) setExcluded(new Set(saved.excluded));
      } catch {}
    }
    setOpen(true);
  };

  useEffect(() => {
    if (!restored.current) return;
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({ opts, excluded: [...excluded] }));
    } catch {}
  }, [opts, excluded]);

  // Bucket every account into the first card group that claims it. Anything
  // no group claims lands in "Other" so it can't silently fall off a printout.
  const buckets = useMemo<Bucket[]>(() => {
    const claimed = new Set<string>();
    const out: Bucket[] = [];
    for (const g of visibleDebtGroups(view)) {
      const list = accounts
        .filter((a) => !claimed.has(a.id) && g.filter(a))
        .sort((a, b) => b.balance - a.balance);
      list.forEach((a) => claimed.add(a.id));
      if (list.length > 0) out.push({ key: g.key, label: g.label, accounts: list });
    }
    const rest = accounts.filter((a) => !claimed.has(a.id)).sort((a, b) => b.balance - a.balance);
    if (rest.length > 0) out.push({ key: "__other", label: "Other", accounts: rest });
    return out;
  }, [accounts, view.person, view.businessOnly]); // eslint-disable-line react-hooks/exhaustive-deps

  const picked = useMemo(
    () =>
      buckets
        .map((b) => ({ ...b, accounts: b.accounts.filter((a) => !excluded.has(a.id)) }))
        .filter((b) => b.accounts.length > 0),
    [buckets, excluded],
  );
  const pickedAccounts = picked.flatMap((b) => b.accounts);
  const all = totals(pickedAccounts);
  const nonRe = pickedAccounts.filter((a) => !isRealEstateDebt(a));
  const showNonRe = nonRe.length > 0 && nonRe.length < pickedAccounts.length;
  const owners = [...new Set(accounts.map((a) => a.scope))];

  const setMany = (ids: string[], include: boolean) =>
    setExcluded((cur) => {
      const next = new Set(cur);
      ids.forEach((id) => (include ? next.delete(id) : next.add(id)));
      return next;
    });
  const onlyWhere = (keep: (a: DebtAccount) => boolean) =>
    setExcluded(new Set(accounts.filter((a) => !keep(a)).map((a) => a.id)));
  const toggleOpt = (k: keyof Options) => setOpts((o) => ({ ...o, [k]: !o[k] }));

  // Print via the browser's own print-to-PDF, same as the Budget export: mount
  // the sheet, print, unmount on `afterprint` (print() doesn't block
  // everywhere, and unmounting early prints a blank page).
  useEffect(() => {
    if (!printing) return;
    const done = () => setPrinting(false);
    window.addEventListener("afterprint", done);
    const frame = requestAnimationFrame(() => requestAnimationFrame(() => window.print()));
    return () => {
      window.removeEventListener("afterprint", done);
      cancelAnimationFrame(frame);
    };
  }, [printing]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  const asOf = fmtLocalDate(today, { month: "long", day: "numeric", year: "numeric" });
  const nothing = pickedAccounts.length === 0;
  const noSections = !opts.summary && !opts.groups && !opts.accounts;

  const exportCsv = () => {
    const rows: Array<Array<string | number>> = [
      [title],
      ...(subtitle ? [[subtitle]] : []),
      ["As of", asOf],
      ["Debts included", all.count],
      [],
    ];
    if (opts.summary) {
      rows.push(
        ["Summary", "Balance", "Weighted APR", "Min / Mo", "Interest / Mo"],
        ["Total debt", all.balance.toFixed(2), all.apr.toFixed(2), all.min.toFixed(2), all.interest.toFixed(2)],
      );
      if (showNonRe) {
        const t = totals(nonRe);
        rows.push(["Non real estate", t.balance.toFixed(2), t.apr.toFixed(2), t.min.toFixed(2), t.interest.toFixed(2)]);
      }
      rows.push([]);
    }
    if (opts.groups) {
      rows.push(["Group", "Accounts", "Balance", "% of total", "Weighted APR", "Min / Mo", "Interest / Mo"]);
      for (const b of picked) {
        const t = totals(b.accounts);
        rows.push([
          b.label,
          t.count,
          t.balance.toFixed(2),
          all.balance > 0 ? ((t.balance / all.balance) * 100).toFixed(1) : "0",
          t.apr.toFixed(2),
          t.min.toFixed(2),
          t.interest.toFixed(2),
        ]);
      }
      rows.push([]);
    }
    if (opts.accounts) {
      rows.push([
        "Group",
        "Account",
        ...(opts.owner ? ["Owner"] : []),
        "Balance",
        "APR",
        "Promo APR",
        "Promo ends",
        "Min / Mo",
        "Interest / Mo",
        ...(opts.opened ? ["Opened"] : []),
        ...(opts.notes ? ["Notes"] : []),
      ]);
      for (const b of picked) {
        for (const a of b.accounts) {
          const promo = promoActive(a, today);
          rows.push([
            b.label,
            a.name,
            ...(opts.owner ? [OWNER_LABEL[a.scope]] : []),
            a.balance.toFixed(2),
            a.interest_rate.toFixed(2),
            promo ? a.intro_rate!.toFixed(2) : "",
            promo ? a.intro_rate_expires! : "",
            (a.min_monthly_payment ?? 0).toFixed(2),
            acctInterest(a, today).toFixed(2),
            ...(opts.opened ? [a.opened_date ?? ""] : []),
            ...(opts.notes ? [a.notes ?? ""] : []),
          ]);
        }
      }
    }
    download(`${slug(title)}-${today}.csv`, rows.map((r) => r.map(csvCell).join(",")).join("\r\n"));
  };

  const acctCols = 5 + (opts.owner ? 1 : 0) + (opts.opened ? 1 : 0) + (opts.notes ? 1 : 0);

  return (
    <>
      <button
        type="button"
        onClick={openPicker}
        className="flex items-center gap-1.5 text-sm font-semibold px-4 py-2 rounded-lg border border-border bg-card text-foreground hover:bg-surface transition-colors shadow-sm shrink-0"
      >
        <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden>
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M17 17h2a2 2 0 002-2v-4a2 2 0 00-2-2H5a2 2 0 00-2 2v4a2 2 0 002 2h2m2 4h6a2 2 0 002-2v-4a2 2 0 00-2-2H9a2 2 0 00-2 2v4a2 2 0 002 2zm8-12V5a2 2 0 00-2-2H9a2 2 0 00-2 2v4" />
        </svg>
        Print / Export
      </button>

      {open &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            className="fixed inset-0 bg-black/50 z-[70] flex items-center justify-center p-4"
            onClick={() => setOpen(false)}
          >
            <div
              role="dialog"
              aria-label="Print or export debts"
              onClick={(e) => e.stopPropagation()}
              className="bg-card border border-border rounded-xl w-full max-w-2xl shadow-xl max-h-[90dvh] flex flex-col"
            >
              <div className="px-5 pt-4 pb-3 border-b border-border flex items-start justify-between gap-3">
                <div>
                  <h2 className="text-base font-bold text-foreground">Print / Export</h2>
                  <p className="text-xs text-muted mt-0.5">Pick the debts and what to show. Your picks are remembered.</p>
                </div>
                <button
                  type="button"
                  onClick={() => setOpen(false)}
                  aria-label="Close"
                  className="text-muted hover:text-foreground text-xl leading-none px-1"
                >
                  ×
                </button>
              </div>

              <div className="overflow-y-auto px-5 py-4 space-y-5">
                <label className="block">
                  <span className="text-[10px] font-bold uppercase tracking-widest text-faint">Title</span>
                  <input
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-border bg-surface px-3 py-2 text-sm text-foreground"
                  />
                </label>

                <div>
                  <p className="text-[10px] font-bold uppercase tracking-widest text-faint mb-2">Show</p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-2 text-sm">
                    {(
                      [
                        ["summary", "Summary totals", "Balance, avg APR, min & interest per month"],
                        ["groups", "Totals by group", "One line per group, e.g. Credit Cards"],
                        ["accounts", "Account list", "Every debt with its balance and rate"],
                      ] as const
                    ).map(([k, label, hint]) => (
                      <label key={k} className="flex items-start gap-2 cursor-pointer">
                        <span className="pt-0.5"><Check checked={opts[k]} onChange={() => toggleOpt(k)} label={label} /></span>
                        <span>
                          <span className="font-medium text-foreground">{label}</span>
                          <span className="block text-[11px] text-muted">{hint}</span>
                        </span>
                      </label>
                    ))}
                  </div>
                  {opts.accounts && (
                    <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-muted">
                      <span className="text-[10px] font-bold uppercase tracking-widest text-faint">Extra columns</span>
                      {(
                        [
                          ["owner", "Owner"],
                          ["opened", "Opened date"],
                          ["notes", "Notes"],
                        ] as const
                      ).map(([k, label]) => (
                        <label key={k} className="flex items-center gap-1.5 cursor-pointer">
                          <Check checked={opts[k]} onChange={() => toggleOpt(k)} label={label} />
                          <span className="text-foreground">{label}</span>
                        </label>
                      ))}
                    </div>
                  )}
                </div>

                <div>
                  <p className="text-[10px] font-bold uppercase tracking-widest text-faint mb-2">Which debts</p>
                  <div className="flex flex-wrap gap-1.5 mb-3">
                    {[
                      { label: "All", run: () => setExcluded(new Set()) },
                      { label: "None", run: () => onlyWhere(() => false) },
                      { label: "No real estate", run: () => onlyWhere((a) => !isRealEstateDebt(a)) },
                      ...(owners.length > 1
                        ? owners.map((s) => ({ label: `Only ${OWNER_LABEL[s]}`, run: () => onlyWhere((a) => a.scope === s) }))
                        : []),
                    ].map((q) => (
                      <button
                        key={q.label}
                        type="button"
                        onClick={q.run}
                        className="text-xs font-medium px-2.5 py-1 rounded-full border border-border bg-surface text-foreground hover:bg-card"
                      >
                        {q.label}
                      </button>
                    ))}
                  </div>

                  <div className="rounded-lg border border-border divide-y divide-border">
                    {buckets.map((b) => {
                      const ids = b.accounts.map((a) => a.id);
                      const inCount = ids.filter((id) => !excluded.has(id)).length;
                      const isOpen = expanded.has(b.key);
                      const inBal = b.accounts.filter((a) => !excluded.has(a.id)).reduce((s, a) => s + a.balance, 0);
                      return (
                        <div key={b.key}>
                          <div className="flex items-center gap-2.5 px-3 py-2">
                            <Check
                              checked={inCount === ids.length}
                              indeterminate={inCount > 0 && inCount < ids.length}
                              onChange={() => setMany(ids, inCount < ids.length)}
                              label={b.label}
                            />
                            <button
                              type="button"
                              onClick={() =>
                                setExpanded((cur) => {
                                  const next = new Set(cur);
                                  if (next.has(b.key)) next.delete(b.key);
                                  else next.add(b.key);
                                  return next;
                                })
                              }
                              className="flex-1 flex items-center justify-between gap-2 text-left min-w-0"
                            >
                              <span className="text-sm font-medium text-foreground truncate">
                                {b.label}
                                <span className="ml-1.5 text-xs font-normal text-muted">
                                  {inCount}/{ids.length}
                                </span>
                              </span>
                              <span className="flex items-center gap-2 shrink-0">
                                <span className="text-sm tabular-nums text-muted">{money(inBal)}</span>
                                <svg className={`w-3.5 h-3.5 text-faint transition-transform ${isOpen ? "rotate-180" : ""}`} fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden>
                                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
                                </svg>
                              </span>
                            </button>
                          </div>
                          {isOpen && (
                            <div className="pb-1.5">
                              {b.accounts.map((a) => (
                                <label key={a.id} className="flex items-center gap-2.5 pl-9 pr-3 py-1.5 cursor-pointer hover:bg-surface">
                                  <Check
                                    checked={!excluded.has(a.id)}
                                    onChange={() => setMany([a.id], excluded.has(a.id))}
                                    label={a.name}
                                  />
                                  <span className="flex-1 text-sm text-foreground truncate">
                                    {a.name}
                                    <span className="ml-1.5 text-[11px] text-faint">{OWNER_LABEL[a.scope]}</span>
                                  </span>
                                  <span className="text-sm tabular-nums text-muted">{money(a.balance)}</span>
                                </label>
                              ))}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>

              <div className="px-5 py-3 border-t border-border flex items-center justify-between gap-3 flex-wrap">
                <p className="text-xs text-muted">
                  <span className="font-semibold text-foreground">{all.count}</span> debt{all.count === 1 ? "" : "s"} ·{" "}
                  <span className="font-semibold text-neg tabular-nums">{money(all.balance)}</span>
                </p>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={exportCsv}
                    disabled={nothing || noSections}
                    className="text-sm font-medium px-3 py-2 rounded-lg border border-border bg-card text-foreground hover:bg-surface disabled:opacity-40"
                  >
                    Download CSV
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setOpen(false);
                      setPrinting(true);
                    }}
                    disabled={nothing || noSections}
                    className="text-sm font-semibold px-4 py-2 rounded-lg bg-indigo-600 text-white hover:bg-indigo-700 disabled:opacity-40"
                  >
                    Print / Save PDF
                  </button>
                </div>
              </div>
            </div>
          </div>,
          document.body,
        )}

      {/* Print sheet — portalled to <body> and mounted only while printing, so
          its blackout rule can't reach any other page's print. Same pattern as
          BudgetExport's .budget-print-sheet. */}
      {printing &&
        typeof document !== "undefined" &&
        createPortal(
          <div className="debt-print-sheet">
            <style>{`
              @media print {
                body > *:not(.debt-print-sheet) { display: none !important; }
                .debt-print-sheet {
                  display: block !important; position: static !important;
                  background: #fff; color: #000; padding: 0;
                  font-family: ui-sans-serif, system-ui, sans-serif;
                }
                .debt-print-sheet h1 { font-size: 20px; font-weight: 700; margin: 0; }
                .debt-print-sheet .sub { font-size: 11px; color: #555; margin: 2px 0 16px; }
                .debt-print-sheet h2 {
                  font-size: 11px; font-weight: 700; text-transform: uppercase;
                  letter-spacing: .08em; color: #444; margin: 18px 0 6px;
                }
                .debt-print-sheet .stats { display: flex; gap: 0; border: 1px solid #d4d4d8; border-radius: 6px; }
                .debt-print-sheet .stat { flex: 1; padding: 8px 12px; border-right: 1px solid #d4d4d8; }
                .debt-print-sheet .stat:last-child { border-right: 0; }
                .debt-print-sheet .stat .k { font-size: 9px; font-weight: 700; text-transform: uppercase; letter-spacing: .08em; color: #666; }
                .debt-print-sheet .stat .v { font-size: 18px; font-weight: 700; font-variant-numeric: tabular-nums; }
                .debt-print-sheet .stat .v.neg { color: #b91c1c; }
                .debt-print-sheet .nonre { font-size: 11px; color: #333; margin-top: 6px; }
                .debt-print-sheet table { width: 100%; border-collapse: collapse; }
                .debt-print-sheet th, .debt-print-sheet td {
                  padding: 4px 6px; font-size: 10.5px; text-align: right;
                  border-bottom: 1px solid #e5e5e5; font-variant-numeric: tabular-nums;
                  vertical-align: top;
                }
                .debt-print-sheet th {
                  font-size: 9px; text-transform: uppercase; letter-spacing: .06em;
                  color: #555; border-bottom: 1px solid #999;
                }
                .debt-print-sheet .l { text-align: left; }
                .debt-print-sheet tr.grp td { font-weight: 700; background: #f4f4f5; border-top: 1px solid #bbb; }
                .debt-print-sheet tr.tot td { font-weight: 700; border-top: 1.5px solid #000; border-bottom: 0; }
                .debt-print-sheet td.note { font-size: 9.5px; color: #444; max-width: 220px; white-space: pre-wrap; }
                .debt-print-sheet tr { break-inside: avoid; }
                .debt-print-sheet thead { display: table-header-group; }
              }
              .debt-print-sheet { display: none; }
            `}</style>

            <h1>{title}</h1>
            <p className="sub">
              As of {asOf}
              {subtitle ? ` · ${subtitle}` : ""} · {all.count} debt{all.count === 1 ? "" : "s"}
            </p>

            {opts.summary && (
              <>
                <h2>Summary</h2>
                <div className="stats">
                  <div className="stat"><div className="k">Total balance</div><div className="v neg">{money2(all.balance)}</div></div>
                  <div className="stat"><div className="k">Weighted avg APR</div><div className="v">{pct(all.apr)}</div></div>
                  <div className="stat"><div className="k">Total min / mo</div><div className="v">{money2(all.min)}</div></div>
                  <div className="stat"><div className="k">Interest / mo</div><div className="v">{money2(all.interest)}</div></div>
                </div>
                {showNonRe && (() => {
                  const t = totals(nonRe);
                  return (
                    <p className="nonre">
                      Without real estate: <b>{money2(t.balance)}</b> across {t.count} debt{t.count === 1 ? "" : "s"} ·{" "}
                      {pct(t.apr)} avg APR · {money2(t.min)} min / mo · {money2(t.interest)} interest / mo
                    </p>
                  );
                })()}
              </>
            )}

            {opts.groups && (
              <>
                <h2>Totals by group</h2>
                <table>
                  <thead>
                    <tr>
                      <th className="l">Group</th>
                      <th>Debts</th>
                      <th>Balance</th>
                      <th>% of total</th>
                      <th>Avg APR</th>
                      <th>Min / mo</th>
                      <th>Interest / mo</th>
                    </tr>
                  </thead>
                  <tbody>
                    {picked.map((b) => {
                      const t = totals(b.accounts);
                      return (
                        <tr key={b.key}>
                          <td className="l">{b.label}</td>
                          <td>{t.count}</td>
                          <td>{money2(t.balance)}</td>
                          <td>{all.balance > 0 ? ((t.balance / all.balance) * 100).toFixed(1) : "0.0"}%</td>
                          <td>{pct(t.apr)}</td>
                          <td>{money2(t.min)}</td>
                          <td>{money2(t.interest)}</td>
                        </tr>
                      );
                    })}
                    <tr className="tot">
                      <td className="l">Total</td>
                      <td>{all.count}</td>
                      <td>{money2(all.balance)}</td>
                      <td>100%</td>
                      <td>{pct(all.apr)}</td>
                      <td>{money2(all.min)}</td>
                      <td>{money2(all.interest)}</td>
                    </tr>
                  </tbody>
                </table>
              </>
            )}

            {opts.accounts && (
              <>
                <h2>Accounts</h2>
                <table>
                  <thead>
                    <tr>
                      <th className="l">Account</th>
                      {opts.owner && <th className="l">Owner</th>}
                      <th>Balance</th>
                      <th>APR</th>
                      <th>Min / mo</th>
                      <th>Interest / mo</th>
                      {opts.opened && <th>Opened</th>}
                      {opts.notes && <th className="l">Notes</th>}
                    </tr>
                  </thead>
                  <tbody>
                    {picked.map((b) => {
                      const t = totals(b.accounts);
                      return (
                        <Fragment key={b.key}>
                          <tr className="grp">
                            <td className="l" colSpan={opts.owner ? 2 : 1}>{b.label}</td>
                            <td>{money2(t.balance)}</td>
                            <td>{pct(t.apr)}</td>
                            <td>{money2(t.min)}</td>
                            <td>{money2(t.interest)}</td>
                            {opts.opened && <td />}
                            {opts.notes && <td />}
                          </tr>
                          {b.accounts.map((a) => (
                            <tr key={a.id}>
                              <td className="l">{a.name}</td>
                              {opts.owner && <td className="l">{OWNER_LABEL[a.scope]}</td>}
                              <td>{money2(a.balance)}</td>
                              <td>{rateText(a, today)}</td>
                              <td>{a.min_monthly_payment > 0 ? money2(a.min_monthly_payment) : "—"}</td>
                              <td>{money2(acctInterest(a, today))}</td>
                              {opts.opened && (
                                <td>{a.opened_date ? fmtLocalDate(a.opened_date, { month: "short", year: "numeric" }) : "—"}</td>
                              )}
                              {opts.notes && <td className="l note">{a.notes ?? ""}</td>}
                            </tr>
                          ))}
                        </Fragment>
                      );
                    })}
                    <tr className="tot">
                      <td className="l" colSpan={opts.owner ? 2 : 1}>Total</td>
                      <td>{money2(all.balance)}</td>
                      <td>{pct(all.apr)}</td>
                      <td>{money2(all.min)}</td>
                      <td>{money2(all.interest)}</td>
                      {acctCols > 5 + (opts.owner ? 1 : 0) && (
                        <td colSpan={acctCols - 5 - (opts.owner ? 1 : 0)} />
                      )}
                    </tr>
                  </tbody>
                </table>
              </>
            )}
          </div>,
          document.body,
        )}
    </>
  );
}
