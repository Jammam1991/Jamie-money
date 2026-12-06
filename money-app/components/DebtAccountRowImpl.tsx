"use client";

import { useState } from "react";
import {
  AreaChart,
  Area,
  XAxis,
  YAxis,
  Tooltip,
  ResponsiveContainer,
} from "recharts";
import {
  DEBT_TYPE_COLOR,
  DEBT_TYPE_LABEL,
  fmtApr,
  fmtMoney,
  isIntroActive,
  type DebtAccount,
} from "@/lib/debt";
import { ArchiveDebtIconButton } from "@/components/DebtListRowActions";
import { fmtLocalDate } from "@/lib/date-utils";
import { DebtSummarySheet } from "@/components/DebtSummarySheet";

type HistoryPoint = { date: string; balance: number };

const MONTH_LABELS = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];

function fmtMonthLabel(iso: string) {
  const [y, m] = iso.split("-");
  return `${MONTH_LABELS[(parseInt(m ?? "1") - 1)]} '${(y ?? "").slice(2)}`;
}

/** Full dollars — no "$147k"/"$1.2M" shorthand. Axis width is sized to fit. */
function fmt$(v: number) {
  return `$${Math.abs(v).toLocaleString("en-US", { maximumFractionDigits: 0 })}`;
}

function dedupeByMonth(rows: HistoryPoint[]): HistoryPoint[] {
  const byMonth: Record<string, HistoryPoint> = {};
  for (const r of rows) {
    const month = r.date.slice(0, 7);
    const cur = byMonth[month];
    if (!cur || r.date > cur.date) byMonth[month] = r;
  }
  return Object.values(byMonth).sort((a, b) => a.date.localeCompare(b.date));
}

function AccountMiniChart({ history }: { history: HistoryPoint[] }) {
  const data = dedupeByMonth(history).map((h) => ({
    label: fmtMonthLabel(h.date),
    balance: h.balance,
  }));
  if (data.length < 2) return null;

  return (
    <ResponsiveContainer width="100%" height={110}>
      <AreaChart data={data} margin={{ top: 6, right: 4, bottom: 0, left: 0 }}>
        <defs>
          <linearGradient id="miniDebtGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="5%"  stopColor="#f43f5e" stopOpacity={0.12} />
            <stop offset="95%" stopColor="#f43f5e" stopOpacity={0} />
          </linearGradient>
        </defs>
        <XAxis
          dataKey="label"
          tick={{ fontSize: 9, fill: "#94a3b8" }}
          axisLine={false}
          tickLine={false}
          interval="preserveStartEnd"
          minTickGap={28}
        />
        <YAxis
          tickFormatter={fmt$}
          tick={{ fontSize: 9, fill: "#94a3b8" }}
          axisLine={false}
          tickLine={false}
          width={58}
          domain={["auto", "auto"]}
        />
        <Tooltip
          content={({ active, payload, label }) => {
            if (!active || !payload?.length) return null;
            return (
              <div className="bg-card border border-border rounded-lg shadow-sm px-2.5 py-1.5 text-xs">
                <p className="text-faint mb-0.5">{label}</p>
                <p className="font-bold text-foreground tabular-nums">
                  {fmtMoney(payload[0]?.value as number, { decimals: 0 })}
                </p>
              </div>
            );
          }}
        />
        <Area
          type="monotone"
          dataKey="balance"
          stroke="#f43f5e"
          strokeWidth={1.5}
          fill="url(#miniDebtGrad)"
          dot={false}
          activeDot={{ r: 3, fill: "#f43f5e", strokeWidth: 0 }}
        />
      </AreaChart>
    </ResponsiveContainer>
  );
}

export function DebtAccountRow({
  account,
  baseHref,
  history = [],
}: {
  account: DebtAccount;
  baseHref: string;
  history?: HistoryPoint[];
}) {
  const [open, setOpen] = useState(false);
  const [histOpen, setHistOpen] = useState(false);
  const a = account;
  const detailHref = `${baseHref}/${encodeURIComponent(a.id)}`;

  const introActive = isIntroActive(a); // calendar days, not a day early
  const displayRate = introActive ? a.intro_rate! : a.interest_rate;
  const expiresLabel =
    introActive && a.intro_rate_expires
      ? fmtLocalDate(a.intro_rate_expires, {
          month: "short",
          year: "numeric",
        })
      : null;

  const hasHistory = dedupeByMonth(history).length >= 2;

  return (
    <>
      <li className="group/row flex items-center hover:bg-surface transition-colors divide-y-0">
        <button
          type="button"
          onClick={() => setOpen(true)}
          aria-label={`View ${a.name} summary`}
          className="flex-1 flex items-center gap-3 px-4 sm:px-5 py-3.5 min-w-0 text-left"
        >
          <span
            className={`inline-block w-2.5 h-2.5 rounded-full shrink-0 ${DEBT_TYPE_COLOR[a.type]}`}
            aria-hidden
          />
          <div className="flex-1 min-w-0">
            <p className="text-sm font-semibold text-foreground truncate flex items-center gap-1.5">
              <span className="truncate">{a.name}</span>
              {a.legalOnly && (
                <span className="shrink-0 px-1.5 py-0 rounded text-[9px] font-bold bg-amber-500/15 text-amber-800 border border-amber-500/30 uppercase tracking-wide">
                  Co-signed
                </span>
              )}
            </p>
            <p className="text-[11px] text-muted truncate">
              {DEBT_TYPE_LABEL[a.type]}
              {" · "}
              {introActive ? (
                <>
                  <span className="text-pos font-semibold">
                    {fmtApr(displayRate)}
                  </span>
                  <span className="inline-flex items-center ml-1 px-1 py-0 rounded text-[9px] font-bold bg-warn/10 text-warn uppercase tracking-wide">
                    PROMO
                  </span>
                  <span className="text-faint">
                    {" "}
                    → {fmtApr(a.interest_rate)} {expiresLabel}
                  </span>
                </>
              ) : (
                <>{fmtApr(a.interest_rate)} APR</>
              )}
              {" · "}min {fmtMoney(a.min_monthly_payment, { decimals: 0 })}/mo
            </p>
          </div>
          <div className="text-right shrink-0">
            <p className="text-sm font-bold text-foreground tabular-nums">
              {fmtMoney(a.balance, { decimals: 0 })}
            </p>
            <p className="text-[10px] text-faint">balance</p>
          </div>
        </button>

        {/* Right-side controls */}
        <div className="pr-3 sm:pr-4 flex items-center gap-1 shrink-0">
          {/* History toggle — visible when we have data */}
          {hasHistory && (
            <button
              type="button"
              onClick={() => setHistOpen((v) => !v)}
              title={histOpen ? "Hide history" : "Balance history"}
              className={`p-1 rounded-md transition-colors ${
                histOpen
                  ? "text-accent bg-accent/10"
                  : "text-faint hover:text-muted hover:bg-surface opacity-0 group-hover/row:opacity-100"
              }`}
            >
              <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
                  d="M7 12l3-3 3 3 4-4M8 21l4-4 4 4M3 4h18M4 4h16v12a1 1 0 01-1 1H5a1 1 0 01-1-1V4z" />
              </svg>
            </button>
          )}
          {/* Chevron / archive */}
          <svg
            className="w-4 h-4 text-faint group-hover/row:hidden"
            fill="none"
            stroke="currentColor"
            viewBox="0 0 24 24"
            aria-hidden
          >
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
          </svg>
          <ArchiveDebtIconButton accountId={a.id} />
        </div>
      </li>

      {/* Inline balance history chart */}
      {histOpen && hasHistory && (
        <li className="px-4 sm:px-5 pb-3 pt-1 bg-surface border-t border-border list-none">
          <p className="text-[10px] font-semibold uppercase tracking-wider text-faint mb-1">
            Balance history
          </p>
          <AccountMiniChart history={history} />
        </li>
      )}

      <DebtSummarySheet
        account={account}
        detailHref={detailHref}
        open={open}
        onClose={() => setOpen(false)}
      />
    </>
  );
}