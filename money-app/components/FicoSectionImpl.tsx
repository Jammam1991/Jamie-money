"use client";

import { useRef, useState, useTransition } from "react";
import {
  AreaChart,
  Area,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  ReferenceLine,
} from "recharts";
import { logFicoScore, deleteFicoEntry } from "@/lib/fico-actions";
import { ficoColor, ficoLabel, type FicoEntry } from "@/lib/debt";

const INPUT =
  "w-full bg-card border border-border rounded-lg px-3 py-2 text-sm text-foreground focus:outline-none focus:ring-1 focus:ring-indigo-400";
const LABEL = "text-xs font-medium text-muted mb-1 block";

const MONTH_LABELS = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];

function todayISO(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function fmtDate(iso: string) {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(y, (m ?? 1) - 1, d ?? 1).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

function fmtMonthLabel(iso: string) {
  const [y, m] = iso.split("-");
  return `${MONTH_LABELS[(parseInt(m ?? "1") - 1)]} '${(y ?? "").slice(2)}`;
}

// FICO band thresholds
const BANDS = [
  { min: 800, label: "Exceptional", color: "#22c55e" },
  { min: 740, label: "Very Good",   color: "#6366f1" },
  { min: 670, label: "Good",        color: "#f59e0b" },
  { min: 580, label: "Fair",        color: "#f97316" },
  { min: 300, label: "Poor",        color: "#f43f5e" },
];

function bandForScore(score: number) {
  return BANDS.find((b) => score >= b.min) ?? BANDS[BANDS.length - 1]!;
}

function FicoScoreChart({ history }: { history: FicoEntry[] }) {
  if (history.length < 2) return null;

  // history is newest-first — reverse for the chart. The x-axis keys off the
  // full ISO date (unique per entry) — month labels repeat when several scores
  // land in the same month, which made recharts resolve hovers to the wrong point.
  const data = [...history]
    .reverse()
    .map((h) => ({ score: h.score, date: h.date }));

  const minScore = Math.min(...data.map((d) => d.score));
  const maxScore = Math.max(...data.map((d) => d.score));
  const yMin = Math.max(300, minScore - 30);
  const yMax = Math.min(850, maxScore + 30);

  // Visible band thresholds inside [yMin, yMax]
  const visibleBands = [740, 670, 580].filter((t) => t > yMin && t < yMax);

  return (
    <div className="mt-1 mb-3">
      <ResponsiveContainer width="100%" height={140}>
        <AreaChart data={data} margin={{ top: 6, right: 4, bottom: 0, left: 0 }}>
          <defs>
            <linearGradient id="ficoGrad" x1="0" y1="0" x2="0" y2="1">
              <stop offset="5%"  stopColor="#6366f1" stopOpacity={0.18} />
              <stop offset="95%" stopColor="#6366f1" stopOpacity={0} />
            </linearGradient>
          </defs>
          <CartesianGrid strokeDasharray="3 3" stroke="#232c39" vertical={false} />
          <XAxis
            dataKey="date"
            tickFormatter={fmtMonthLabel}
            tick={{ fontSize: 10, fill: "#94a3b8" }}
            axisLine={false}
            tickLine={false}
            interval="preserveStartEnd"
            minTickGap={32}
          />
          <YAxis
            domain={[yMin, yMax]}
            tick={{ fontSize: 10, fill: "#94a3b8" }}
            axisLine={false}
            tickLine={false}
            width={30}
          />
          <Tooltip
            content={({ active, payload, label }) => {
              if (!active || !payload?.length) return null;
              const score = payload[0]?.value as number;
              const band = bandForScore(score);
              return (
                <div className="bg-card border border-border rounded-lg shadow px-3 py-2 text-xs">
                  <p className="text-muted mb-1">{fmtDate(String(label))}</p>
                  <p className={`font-bold text-lg`} style={{ color: band.color }}>{score}</p>
                  <p className="text-faint">{band.label}</p>
                </div>
              );
            }}
          />
          {visibleBands.map((t) => {
            const band = bandForScore(t);
            return (
              <ReferenceLine
                key={t}
                y={t}
                stroke={band.color}
                strokeDasharray="3 3"
                strokeOpacity={0.4}
              />
            );
          })}
          <Area
            type="monotone"
            dataKey="score"
            stroke="#6366f1"
            strokeWidth={2}
            fill="url(#ficoGrad)"
            dot={{ r: 3, fill: "#6366f1", strokeWidth: 0 }}
            activeDot={{ r: 5, fill: "#6366f1", strokeWidth: 0 }}
          />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}

export function FicoSection({
  person,
  history,
  readOnly = false,
}: {
  person: "chris" | "jamie";
  history: FicoEntry[];
  /** Hide "Log score" and the delete buttons — a lawyer's view. */
  readOnly?: boolean;
}) {
  const [showForm, setShowForm] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const [isPending, startTransition] = useTransition();
  const formRef = useRef<HTMLFormElement>(null);

  const latest = history[0] ?? null;
  const previous = history[1] ?? null;
  const delta = latest && previous ? latest.score - previous.score : null;

  function handleSubmit(formData: FormData) {
    startTransition(async () => {
      await logFicoScore(formData);
      formRef.current?.reset();
      setShowForm(false);
      // A score logged for this month clears the Credit Report badge.
      window.dispatchEvent(new Event("money-alerts:refresh"));
    });
  }

  return (
    <div className="bg-card rounded-2xl border border-border shadow-sm p-4 sm:p-5">
      <div className="flex items-center justify-between mb-4">
        <p className="text-[10px] font-semibold uppercase tracking-wider text-faint">
          FICO Score — {person === "jamie" ? "Jamie" : "Chris"}
        </p>
        <div className="flex items-center gap-2">
          {history.length >= 2 && (
            <button
              onClick={() => setShowHistory((v) => !v)}
              className="text-xs font-semibold px-3 py-1.5 rounded-lg border border-border bg-card text-foreground hover:bg-surface transition-colors shadow-sm"
            >
              {showHistory ? "Hide history" : "History"}
            </button>
          )}
          {!readOnly && (
            <button
              onClick={() => setShowForm((v) => !v)}
              className="text-xs font-semibold px-3 py-1.5 rounded-lg border border-border bg-card text-foreground hover:bg-surface transition-colors shadow-sm"
            >
              {showForm ? "Cancel" : "Log score"}
            </button>
          )}
        </div>
      </div>

      {/* Current score + trend */}
      {latest ? (
        <div className="flex items-end gap-4 mb-2">
          <div>
            <p className={`text-5xl font-bold tabular-nums ${ficoColor(latest.score)}`}>
              {latest.score}
            </p>
            <p className="text-xs text-faint mt-1">
              {ficoLabel(latest.score)} · as of {fmtDate(latest.date)}
            </p>
          </div>
          {delta !== null && (
            <div className={`pb-1 text-sm font-semibold ${delta > 0 ? "text-pos" : delta < 0 ? "text-neg" : "text-faint"}`}>
              {delta > 0 ? `+${delta}` : delta < 0 ? `${delta}` : "No change"}
              <span className="text-[10px] font-normal text-faint ml-1">vs prev</span>
            </div>
          )}
        </div>
      ) : (
        <p className="text-sm text-faint mb-4">No scores logged yet.</p>
      )}

      {/* FICO chart — shown when history is toggled */}
      {showHistory && <FicoScoreChart history={history} />}

      {/* Log score form */}
      {showForm && (
        <form ref={formRef} action={handleSubmit} className="space-y-3 mb-4 p-4 bg-surface rounded-xl border border-border">
          <input type="hidden" name="person" value={person} />
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className={LABEL}>Date *</label>
              <input name="date" type="date" required defaultValue={todayISO()} className={INPUT} />
            </div>
            <div>
              <label className={LABEL}>Score (300–850) *</label>
              <input
                name="score"
                type="number"
                min="300"
                max="850"
                required
                placeholder="e.g. 720"
                className={INPUT}
              />
            </div>
          </div>
          <div>
            <label className={LABEL}>Note</label>
            <input name="note" type="text" placeholder="Optional" className={INPUT} />
          </div>
          <button
            type="submit"
            disabled={isPending}
            className="w-full py-2 text-sm font-semibold bg-indigo-600 text-white rounded-lg hover:bg-indigo-700 disabled:opacity-50 transition-colors"
          >
            {isPending ? "Saving…" : "Save score"}
          </button>
        </form>
      )}

      {/* History list — shown when toggled */}
      {showHistory && history.length > 0 && (
        <div className="divide-y divide-border mt-1">
          {history.map((entry, i) => (
            <FicoRow key={entry.id} entry={entry} isLatest={i === 0} readOnly={readOnly} />
          ))}
        </div>
      )}
    </div>
  );
}

function FicoRow({ entry, isLatest, readOnly }: { entry: FicoEntry; isLatest: boolean; readOnly: boolean }) {
  const [isDeleting, startDelete] = useTransition();
  function onDelete() {
    if (!confirm("Delete this FICO entry?")) return;
    startDelete(async () => {
      await deleteFicoEntry(entry.id);
      window.dispatchEvent(new Event("money-alerts:refresh"));
    });
  }
  return (
    <div className="flex items-center justify-between py-2 text-sm">
      <span className="text-muted text-xs">{fmtDate(entry.date)}</span>
      <div className="flex items-center gap-2">
        {isLatest && (
          <span className="text-[10px] font-semibold uppercase tracking-wider text-accent bg-accent/10 px-1.5 py-0.5 rounded">
            Latest
          </span>
        )}
        <span className={`font-bold tabular-nums ${ficoColor(entry.score)}`}>{entry.score}</span>
        <span className="text-[11px] text-faint">{ficoLabel(entry.score)}</span>
      </div>
      {entry.note && <span className="text-xs text-faint truncate max-w-[120px]">{entry.note}</span>}
      {!readOnly && (
        <button
          onClick={onDelete}
          disabled={isDeleting}
          className="text-faint hover:text-neg text-xs disabled:opacity-50 ml-2"
          title="Delete"
        >
          ✕
        </button>
      )}
    </div>
  );
}