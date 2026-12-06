"use client";

import { useEffect, useState } from "react";
import { getPaycheckSummary, getWeeklyCoverage, type PaycheckSummary as Summary, type CoverageResult } from "./actions";

const money = (n: number) => n.toLocaleString("en-US", { style: "currency", currency: "USD" });
const pct = (part: number, whole: number) => (whole > 0 ? `${((part / whole) * 100).toFixed(1)}%` : "—");
const iso = (d: Date) => d.toISOString().slice(0, 10);

type Preset = "month" | "ytd" | "lastyear" | "all" | "custom";

function presetRange(p: Exclude<Preset, "custom">): { start: string; end: string } {
  const now = new Date();
  const y = now.getFullYear();
  switch (p) {
    case "month":
      return { start: iso(new Date(y, now.getMonth(), 1)), end: iso(new Date(y, now.getMonth() + 1, 0)) };
    case "ytd":
      return { start: `${y}-01-01`, end: `${y}-12-31` };
    case "lastyear":
      return { start: `${y - 1}-01-01`, end: `${y - 1}-12-31` };
    case "all":
      return { start: "2000-01-01", end: "2100-12-31" };
  }
}

const PRESETS: { key: Exclude<Preset, "custom">; label: string }[] = [
  { key: "month", label: "This month" },
  { key: "ytd", label: "This year" },
  { key: "lastyear", label: "Last year" },
  { key: "all", label: "All time" },
];

export function PaycheckSummary() {
  const [preset, setPreset] = useState<Preset>("ytd");
  const [custom, setCustom] = useState(() => presetRange("ytd"));
  const [data, setData] = useState<Summary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const range = preset === "custom" ? custom : presetRange(preset);

  useEffect(() => {
    let live = true;
    const run = async () => {
      setLoading(true);
      setError(null);
      const out = await getPaycheckSummary(range.start, range.end);
      if (!live) return;
      if (out.error) setError(out.error);
      setData(out.data);
      setLoading(false);
    };
    void run();
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [preset, custom.start, custom.end]);

  return (
    <div className="space-y-4">
      {/* Filters */}
      <div className="flex flex-wrap items-center gap-2">
        {PRESETS.map((p) => (
          <button
            key={p.key}
            type="button"
            onClick={() => setPreset(p.key)}
            className={`rounded-lg px-3 py-1.5 text-sm font-semibold transition ${
              preset === p.key ? "bg-pos/90 text-background" : "bg-surface text-muted hover:text-foreground"
            }`}
          >
            {p.label}
          </button>
        ))}
        <div className="flex items-center gap-1.5">
          <input
            type="date"
            value={range.start}
            onChange={(e) => {
              setPreset("custom");
              setCustom((c) => ({ ...c, start: e.target.value }));
            }}
            className="rounded-md border border-border/60 bg-background px-2 py-1 text-xs text-foreground"
          />
          <span className="text-faint">→</span>
          <input
            type="date"
            value={range.end}
            onChange={(e) => {
              setPreset("custom");
              setCustom((c) => ({ ...c, end: e.target.value }));
            }}
            className="rounded-md border border-border/60 bg-background px-2 py-1 text-xs text-foreground"
          />
        </div>
      </div>

      {loading && <div className="rounded-lg bg-card px-4 py-6 text-center text-sm text-muted">Loading…</div>}
      {error && <div className="rounded-lg border border-neg/40 bg-neg/10 px-4 py-3 text-sm text-neg">{error}</div>}

      {!loading && !error && data && data.count === 0 && (
        <div className="rounded-lg border border-border/60 bg-surface/40 px-4 py-6 text-center text-sm text-muted">
          No posted paychecks in this range. Post some from the Upload tab and they’ll show up here.
        </div>
      )}

      {!loading && !error && data && data.count > 0 && (
        <>
          {/* Tiles */}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <Tile label="Payments" value={String(data.count)} plain />
            <Tile label="Total income" value={money(data.gross)} tone="pos" />
            <Tile label="Taxes" value={money(data.taxes)} tone="neg" sub={pct(data.taxes, data.gross)} />
            <Tile label="Take-home" value={money(data.net)} tone="pos" sub={pct(data.net, data.gross)} />
          </div>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <Tile label="From paychecks" value={money(data.paycheckGross)} plain />
            <Tile label="From disability" value={money(data.disabilityGross)} plain />
            <Tile label="Deductions" value={money(data.deductions)} tone="neg" sub={pct(data.deductions, data.gross)} />
            <Tile label="Effective tax rate" value={pct(data.taxes, data.gross)} plain />
          </div>

          {/* Breakdowns */}
          <div className="grid gap-3 md:grid-cols-2">
            <Breakdown title="Taxes" rows={data.taxRows} total={data.taxes} gross={data.gross} />
            <Breakdown title="Deductions" rows={data.deductionRows} total={data.deductions} gross={data.gross} />
          </div>

          {/* Weekly completeness — flags any week with no paycheck or disability */}
          <WeeklyCoverage />

          {/* Coverage — which months have paychecks, which look short */}
          <Coverage dates={data.paychecks.map((p) => p.date)} />

          {/* Per-payment */}
          <div className="rounded-lg bg-card">
            <div className="border-b border-border/50 px-4 py-2 text-xs font-semibold uppercase tracking-wide text-faint">
              Each payment
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-xs text-faint">
                    <th className="px-4 py-2 text-left font-medium">Date</th>
                    <th className="px-4 py-2 text-left font-medium">Source</th>
                    <th className="px-4 py-2 text-right font-medium">Income</th>
                    <th className="px-4 py-2 text-right font-medium">Taxes</th>
                    <th className="px-4 py-2 text-right font-medium">Deductions</th>
                    <th className="px-4 py-2 text-right font-medium">Take-home</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/30">
                  {data.paychecks.map((p, i) => (
                    <tr key={i} className="text-foreground">
                      <td className="px-4 py-2">{p.date}</td>
                      <td className="px-4 py-2">
                        <span className={`rounded-full px-2 py-0.5 text-xs ${p.source === "disability" ? "bg-amber-500/15 text-amber-800" : "bg-surface text-muted"}`}>
                          {p.source === "disability" ? "Disability" : "Paycheck"}
                        </span>
                      </td>
                      <td className="px-4 py-2 text-right tabular-nums text-pos">{money(p.gross)}</td>
                      <td className="px-4 py-2 text-right tabular-nums text-neg">{money(-p.taxes)}</td>
                      <td className="px-4 py-2 text-right tabular-nums text-neg">{money(-p.deductions)}</td>
                      <td className="px-4 py-2 text-right tabular-nums font-semibold">{money(p.net)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}
    </div>
  );
}

// Month-by-month coverage. Walks every month from the first posted paycheck to
// the last, counts how many landed each month, and flags months that look short
// (0 = none, 1 = maybe missing one for a biweekly schedule).
const usDate = (isoStr: string) => {
  const [y, m, d] = isoStr.split("-");
  return `${m}/${d}/${y}`;
};

// Week-by-week completeness check: flags any week not covered by a paycheck pay
// period or a disability benefit period, so a missing statement is easy to spot.
function WeeklyCoverage() {
  const [data, setData] = useState<CoverageResult | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let live = true;
    const run = async () => {
      const today = new Date().toISOString().slice(0, 10);
      const out = await getWeeklyCoverage(today);
      if (!live) return;
      setData(out.data);
      setLoading(false);
    };
    void run();
    return () => {
      live = false;
    };
  }, []);

  if (loading || !data || data.totalWeeks === 0) return null;
  const allCovered = data.gaps.length === 0;

  return (
    <div className="rounded-lg bg-card">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/50 px-4 py-2">
        <span className="text-xs font-semibold uppercase tracking-wide text-faint">Weekly coverage</span>
        <span className={`text-xs font-semibold ${allCovered ? "text-pos" : "text-neg"}`}>
          {data.coveredWeeks}/{data.totalWeeks} weeks covered
          {allCovered ? " · ✓ every week accounted for" : ` · ${data.gaps.length} gap${data.gaps.length === 1 ? "" : "s"}`}
        </span>
      </div>
      {allCovered ? (
        <div className="px-4 py-3 text-sm text-muted">
          Every week from {usDate(data.firstWeek!)} to now is covered by a paycheck or a disability payment.
        </div>
      ) : (
        <div className="divide-y divide-border/30">
          <div className="px-4 py-2 text-xs text-muted">
            These weeks have no paycheck or disability payment on file — download those statements and upload them:
          </div>
          {data.gaps.map((g, i) => (
            <div key={i} className="flex items-center justify-between px-4 py-2 text-sm">
              <span className="text-neg">
                Week{g.weeks > 1 ? "s" : ""} of {usDate(g.start)}
                {g.weeks > 1 ? ` → ${usDate(g.end)}` : ""}
              </span>
              <span className="text-xs text-faint">{g.weeks} week{g.weeks === 1 ? "" : "s"} missing</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function Coverage({ dates }: { dates: string[] }) {
  if (!dates.length) return null;
  const counts = new Map<string, number>(); // "YYYY-MM" -> count
  for (const d of dates) counts.set(d.slice(0, 7), (counts.get(d.slice(0, 7)) ?? 0) + 1);
  const sorted = [...dates].sort();
  const [sy, sm] = sorted[0].slice(0, 7).split("-").map(Number);
  const [ey, em] = sorted[sorted.length - 1].slice(0, 7).split("-").map(Number);

  const cells: { key: string; label: string; n: number }[] = [];
  for (let y = sy, m = sm; y < ey || (y === ey && m <= em); m === 12 ? ((y += 1), (m = 1)) : (m += 1)) {
    const key = `${y}-${String(m).padStart(2, "0")}`;
    cells.push({ key, label: new Date(y, m - 1, 1).toLocaleString("en-US", { month: "short", year: "2-digit" }), n: counts.get(key) ?? 0 });
  }
  const missing = cells.filter((c) => c.n === 0).length;

  return (
    <div className="rounded-lg bg-card">
      <div className="flex items-center justify-between border-b border-border/50 px-4 py-2">
        <span className="text-xs font-semibold uppercase tracking-wide text-faint">Coverage by month</span>
        <span className="text-xs text-muted">{missing > 0 ? `${missing} month(s) with none` : "every month covered"}</span>
      </div>
      <div className="flex flex-wrap gap-2 p-4">
        {cells.map((c) => (
          <div
            key={c.key}
            title={`${c.label}: ${c.n} paycheck${c.n === 1 ? "" : "s"}`}
            className={`flex w-16 flex-col items-center rounded-md py-1.5 text-xs ${
              c.n === 0 ? "bg-neg/15 text-neg" : c.n === 1 ? "bg-amber-500/15 text-amber-800" : "bg-pos/15 text-pos"
            }`}
          >
            <span className="font-semibold">{c.label}</span>
            <span className="tabular-nums">{c.n}</span>
          </div>
        ))}
      </div>
      <div className="border-t border-border/40 px-4 py-2 text-xs text-muted">
        Red = no paycheck that month (e.g. a leave period). Amber = only one. Green = two or more.
      </div>
    </div>
  );
}

function Tile({ label, value, tone, sub, plain }: { label: string; value: string; tone?: "pos" | "neg"; sub?: string; plain?: boolean }) {
  return (
    <div className="rounded-lg bg-card px-4 py-3">
      <div className="text-xs text-faint">{label}</div>
      <div className={`mt-0.5 text-lg font-bold tabular-nums ${plain ? "text-foreground" : tone === "pos" ? "text-pos" : "text-neg"}`}>
        {value}
      </div>
      {sub && <div className="text-xs text-muted">{sub} of gross</div>}
    </div>
  );
}

function Breakdown({ title, rows, total, gross }: { title: string; rows: { category: string; amount: number }[]; total: number; gross: number }) {
  return (
    <div className="rounded-lg bg-card">
      <div className="flex items-center justify-between border-b border-border/50 px-4 py-2">
        <span className="text-xs font-semibold uppercase tracking-wide text-faint">{title}</span>
        <span className="tabular-nums text-sm font-semibold text-neg">{money(-total)}</span>
      </div>
      {rows.length === 0 ? (
        <div className="px-4 py-3 text-xs text-muted">None in this range.</div>
      ) : (
        <div className="divide-y divide-border/30">
          {rows.map((r) => (
            <div key={r.category} className="flex items-center justify-between px-4 py-2 text-sm">
              <span className="text-foreground">{r.category}</span>
              <span className="flex items-center gap-3">
                <span className="text-xs text-faint">{pct(r.amount, gross)}</span>
                <span className="w-24 text-right tabular-nums text-neg">{money(-r.amount)}</span>
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
