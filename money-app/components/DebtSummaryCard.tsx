"use client";

import { useState, useRef, useEffect } from "react";
import {
  DEBT_TYPE_COLOR,
  fmtMoney,
  fmtApr,
  type DebtAccount,
} from "@/lib/debt";

type Tone = "rose" | "amber" | "indigo";
type BreakdownField = "balance" | "min_monthly_payment" | "interest_rate";

export type InterestBreakdownItem = { id: string; name: string; type: DebtAccount["type"]; value: number };

export function DebtSummaryCard({
  label,
  value,
  tone,
  hint,
  breakdown,
  breakdownField,
  breakdownLabel,
  customBreakdown,
  variant = "tile",
}: {
  label: string;
  value: string;
  tone: Tone;
  hint?: string;
  breakdown?: DebtAccount[];
  breakdownField?: BreakdownField;
  breakdownLabel?: string;
  customBreakdown?: InterestBreakdownItem[];
  /**
   * "hero" promotes one card to a filled band so the page has a headline.
   *
   * The band is --inverted, not red. Every other band in the app colours by
   * outcome — green ahead, red behind — but a debt balance has no outcome to
   * report: owing money is a fact, not bad news, and a permanently red
   * headline would shout the same thing every day until it stopped meaning
   * anything. White on --inverted measures 14.3:1.
   */
  variant?: "tile" | "hero";
}) {
  const [open, setOpen] = useState(false);
  const cardRef = useRef<HTMLDivElement>(null);
  const field = breakdownField ?? "balance";
  const canExpand = (!!breakdown && breakdown.length > 0) || (!!customBreakdown && customBreakdown.length > 0);
  const hero = variant === "hero";
  // The hero sits on the dark inverted band, so its open list needs light
  // text — text-foreground there was dark-on-dark and unreadable.
  const strongText = hero ? "text-white" : "text-foreground";
  const toneClass = hero
    ? "text-white"
    : tone === "rose" ? "text-neg" : tone === "amber" ? "text-warn" : "text-accent";

  useEffect(() => {
    if (!open) return;
    function handleOutside(e: MouseEvent) {
      if (cardRef.current && !cardRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    }
    document.addEventListener("mousedown", handleOutside);
    return () => document.removeEventListener("mousedown", handleOutside);
  }, [open]);

  function formatField(account: DebtAccount): string {
    const v = account[field] ?? 0;
    if (field === "interest_rate") return fmtApr(Number(v));
    return fmtMoney(Number(v), { decimals: 0 });
  }

  return (
    <div
      ref={cardRef}
      className={`relative rounded-2xl ${hero ? "" : "bg-card border border-border shadow-sm"}`}
      style={hero ? { background: "var(--inverted)", color: "#fff" } : undefined}
    >
      <div
        role={canExpand ? "button" : undefined}
        tabIndex={canExpand ? 0 : undefined}
        onClick={() => canExpand && setOpen((o) => !o)}
        onKeyDown={(e) => {
          if (!canExpand) return;
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            setOpen((o) => !o);
          }
        }}
        className={`${hero ? "px-5 sm:px-7 py-5 sm:py-6" : "p-4 sm:p-5"} ${
          canExpand ? `cursor-pointer transition-colors select-none rounded-2xl${hero ? "" : " hover:bg-surface"}` : ""
        }`}
      >
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            {/* The figure leads. The label used to sit on top in small caps,
                so every card announced its category before its number. */}
            {hero ? (
              <>
                <p className="text-[11px] font-bold uppercase tracking-[0.14em]" style={{ color: "rgba(255,255,255,0.85)" }}>
                  {label}
                </p>
                <p className="text-[2.5rem] sm:text-5xl leading-[1.05] font-extrabold tabular-nums tracking-[-0.03em] break-words mt-2.5">
                  {value}
                </p>
                {hint && (
                  <p className="text-[12px] mt-2" style={{ color: "rgba(255,255,255,0.85)" }}>{hint}</p>
                )}
              </>
            ) : (
              <>
                <p className={`text-2xl sm:text-3xl font-extrabold tabular-nums tracking-[-0.02em] whitespace-nowrap ${toneClass}`}>
                  {value}
                </p>
                <p className="text-[13px] font-bold text-foreground mt-1.5">{label}</p>
                {hint && <p className="text-xs text-faint mt-0.5">{hint}</p>}
              </>
            )}
          </div>
          {canExpand && (
            <svg
              className={`w-3.5 h-3.5 shrink-0 mt-1 transition-transform duration-200 ${hero ? "" : "text-faint"} ${open ? "rotate-180" : ""}`}
              style={hero ? { color: "rgba(255,255,255,0.85)" } : undefined}
              fill="none"
              stroke="currentColor"
              viewBox="0 0 24 24"
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth={2}
                d="M19 9l-7 7-7-7"
              />
            </svg>
          )}
        </div>
      </div>

      {open && canExpand && (
        <div
          className={`border-t px-4 sm:px-5 pb-3 pt-2 max-h-80 overflow-y-auto ${hero ? "" : "border-border"}`}
          style={hero ? { borderColor: "rgba(255,255,255,0.18)" } : undefined}
        >
          <p
            className={`text-[10px] font-semibold uppercase tracking-wider mb-1.5 ${hero ? "" : "text-faint"}`}
            style={hero ? { color: "rgba(255,255,255,0.6)" } : undefined}
          >
            {breakdownLabel ?? `Breakdown (${customBreakdown ? customBreakdown.length : breakdown!.length})`}
          </p>
          <div className={`divide-y ${hero ? "divide-white/10" : "divide-border"}`}>
            {customBreakdown
              ? customBreakdown.map((item) => (
                  <div
                    key={item.id}
                    className="flex items-center justify-between py-1.5 gap-3 text-sm"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${DEBT_TYPE_COLOR[item.type]}`} />
                      <span className={`${strongText} truncate`}>{item.name}</span>
                    </div>
                    <span className={`${strongText} tabular-nums font-medium`}>
                      {fmtMoney(item.value, { decimals: 0 })}
                    </span>
                  </div>
                ))
              : breakdown!
                  .slice()
                  .sort((a, b) => {
                    const av = Number(a[field] ?? 0);
                    const bv = Number(b[field] ?? 0);
                    return bv - av;
                  })
                  .map((a) => (
                    <div
                      key={a.id}
                      className="flex items-center justify-between py-1.5 gap-3 text-sm"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <span
                          className={`w-1.5 h-1.5 rounded-full shrink-0 ${DEBT_TYPE_COLOR[a.type]}`}
                        />
                        <span className={`${strongText} truncate`}>{a.name}</span>
                      </div>
                      <div className="flex items-center gap-3 shrink-0">
                        {field === "interest_rate" && (
                          <span className={`${hero ? "text-white/60" : "text-faint"} tabular-nums text-xs`}>
                            {fmtMoney(Number(a.balance ?? 0), { decimals: 0 })}
                          </span>
                        )}
                        <span className={`${strongText} tabular-nums font-medium`}>
                          {formatField(a)}
                        </span>
                      </div>
                    </div>
                  ))}
          </div>
        </div>
      )}
    </div>
  );
}