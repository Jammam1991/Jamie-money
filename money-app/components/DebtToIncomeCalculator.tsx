"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { fmtMoney } from "@/lib/debt";
import {
  isAuthorizedUser,
  reportAccountKey,
  type ReportAccount,
} from "@/lib/credit-score-factors";

type CustomDebt = { id: string; name: string; amount: number };

type StoredState = {
  income: string;
  newPayment: string;
  threshold: number;
  excluded: string[];
  custom: CustomDebt[];
};

type Tone = "good" | "warn" | "bad" | "neutral";

const TONE_TEXT: Record<Tone, string> = {
  good: "text-pos",
  warn: "text-warn",
  bad: "text-neg",
  neutral: "text-foreground",
};

const DEFAULT_THRESHOLD = 45;
const THRESHOLD_PRESETS = [36, 43, 45, 50];

const INPUT =
  "w-full bg-surface border border-border rounded-lg px-3 py-2 text-sm text-foreground focus:outline-none focus:ring-1 focus:ring-indigo-400";

function parseNum(s: string): number {
  const v = parseFloat(s.replace(/[^0-9.]/g, ""));
  return isNaN(v) ? 0 : v;
}

/**
 * Saved exclusions carried forward to the current keys. Keys used to be
 * `${name}-${position}`, and positions shift whenever a report drops an
 * account or one is marked authorized-user — so an old key is matched by
 * name (or, for a repeated name, its old position if that still fits).
 */
function currentExclusions(saved: unknown, items: { key: string; name: string }[]): string[] {
  if (!Array.isArray(saved)) return [];
  const out = new Set<string>();
  for (const raw of saved) {
    const k = String(raw);
    if (k.includes("|")) {
      out.add(k);
      continue;
    }
    const m = /^(.*)-(\d+)$/.exec(k);
    if (!m) continue;
    const named = items.filter((d) => d.name === m[1]);
    if (named.length === 1) out.add(named[0].key);
    else if (items[Number(m[2])]?.name === m[1]) out.add(items[Number(m[2])].key);
  }
  return [...out];
}

function fmtPct(n: number): string {
  return `${n.toFixed(1)}%`;
}

let idCounter = 0;
function nextId(): string {
  idCounter += 1;
  return `custom-${idCounter}-${Math.random().toString(36).slice(2, 7)}`;
}

function ResultTile({
  label,
  value,
  sub,
  tone = "neutral",
}: {
  label: string;
  value: string;
  sub?: string;
  tone?: Tone;
}) {
  return (
    <div className="rounded-xl border border-border bg-surface px-3 py-2.5">
      <p className="text-[10px] font-semibold uppercase tracking-wider text-faint">{label}</p>
      <p className={`text-lg font-bold tabular-nums mt-0.5 ${TONE_TEXT[tone]}`}>{value}</p>
      {sub && <p className="text-[10px] text-faint mt-0.5 leading-tight">{sub}</p>}
    </div>
  );
}

export function DebtToIncomeCalculator({
  reportAccounts,
  storageKey,
}: {
  reportAccounts: ReportAccount[];
  storageKey: string;
}) {
  // Business loans ride on the personal report but aren't personal FICO debt,
  // so default them out of DTI too — the checkbox still lets the user opt one
  // back in if a lender is counting a personal guarantee.
  const debtItems = useMemo(() => {
    // Keyed by name + open date, which survive from one report to the next;
    // a list position doesn't. `#n` only separates exact repeats.
    const seen = new Map<string, number>();
    return reportAccounts
      .filter((a) => a.open && (a.monthlyPayment ?? 0) > 0 && !isAuthorizedUser(a))
      .map((a) => {
        const base = reportAccountKey(a);
        const n = (seen.get(base) ?? 0) + 1;
        seen.set(base, n);
        return {
          key: n === 1 ? base : `${base}#${n}`,
          name: a.name,
          amount: a.monthlyPayment ?? 0,
          isBusiness: a.group === "business",
        };
      });
  }, [reportAccounts]);

  // Authorized-user accounts are somebody else's payment. They never enter the
  // math — the account is marked on the report tiles above, and unmarking it
  // there is what brings it back.
  const authorized = useMemo(
    () =>
      reportAccounts.filter(
        (a) => a.open && (a.monthlyPayment ?? 0) > 0 && isAuthorizedUser(a),
      ),
    [reportAccounts],
  );
  const authorizedTotal = authorized.reduce((s, a) => s + (a.monthlyPayment ?? 0), 0);

  // One state object so restoring the saved calculator is a single update.
  const [state, setState] = useState<StoredState>({
    income: "",
    newPayment: "",
    threshold: DEFAULT_THRESHOLD,
    excluded: [],
    custom: [],
  });
  const { income, newPayment, threshold, custom } = state;
  const excluded = useMemo(() => new Set(state.excluded), [state.excluded]);
  const loadedRef = useRef(false);

  const setIncome = (v: string) => setState((s) => ({ ...s, income: v }));
  const setNewPayment = (v: string) => setState((s) => ({ ...s, newPayment: v }));
  const setThreshold = (v: number) => setState((s) => ({ ...s, threshold: v }));
  const setCustom = (u: CustomDebt[] | ((prev: CustomDebt[]) => CustomDebt[])) =>
    setState((s) => ({ ...s, custom: typeof u === "function" ? u(s.custom) : u }));

  const [newDebtName, setNewDebtName] = useState("");
  const [newDebtAmount, setNewDebtAmount] = useState("");

  // Read the saved calculator after mount (not in a lazy initializer) so the
  // server and first client render agree — no hydration mismatch. This is
  // scratch work the user comes back to repeatedly, so it's kept sticky per
  // person via localStorage rather than a DB table.
  useEffect(() => {
    let restored: StoredState | null = null;
    try {
      const raw = window.localStorage.getItem(storageKey);
      if (raw) restored = JSON.parse(raw);
    } catch {
      // corrupt or unavailable storage — fall through to defaults
    }

    // eslint-disable-next-line react-hooks/set-state-in-effect -- localStorage is an external store; reading it post-mount is the hydration-safe pattern used elsewhere in this app.
    setState(
      restored
        ? { ...restored, excluded: currentExclusions(restored.excluded, debtItems) }
        : {
            income: "",
            newPayment: "",
            threshold: DEFAULT_THRESHOLD,
            excluded: debtItems.filter((d) => d.isBusiness).map((d) => d.key),
            custom: [],
          },
    );
    loadedRef.current = true;
    // Only re-run for a different person; debtItems changing shouldn't wipe
    // an already-loaded, user-edited exclusion set.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [storageKey]);

  useEffect(() => {
    if (!loadedRef.current) return;
    try {
      window.localStorage.setItem(storageKey, JSON.stringify(state));
    } catch {
      // storage full/unavailable — calculator still works for this session
    }
  }, [storageKey, state]);

  function toggleExcluded(key: string) {
    setState((s) => {
      const next = new Set(s.excluded);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return { ...s, excluded: [...next] };
    });
  }

  function addCustomDebt() {
    const amount = parseNum(newDebtAmount);
    if (!newDebtName.trim() || amount <= 0) return;
    setCustom((prev) => [...prev, { id: nextId(), name: newDebtName.trim(), amount }]);
    setNewDebtName("");
    setNewDebtAmount("");
  }

  function removeCustomDebt(id: string) {
    setCustom((prev) => prev.filter((d) => d.id !== id));
  }

  const includedReportTotal = debtItems
    .filter((d) => !excluded.has(d.key))
    .reduce((s, d) => s + d.amount, 0);
  const customTotal = custom.reduce((s, d) => s + d.amount, 0);
  const baseDebt = includedReportTotal + customTotal;

  const newPaymentNum = parseNum(newPayment);
  const withNewLoan = baseDebt + newPaymentNum;

  const incomeNum = parseNum(income);
  const currentDti = incomeNum > 0 ? (baseDebt / incomeNum) * 100 : null;
  const dtiWithNew = incomeNum > 0 ? (withNewLoan / incomeNum) * 100 : null;

  const maxDebtAtThreshold = incomeNum > 0 ? (incomeNum * threshold) / 100 : null;
  const headroom = maxDebtAtThreshold != null ? maxDebtAtThreshold - baseDebt : null;

  const requiredIncomeForNew = newPaymentNum > 0 ? withNewLoan / (threshold / 100) : null;

  function dtiTone(dti: number | null): Tone {
    if (dti == null) return "neutral";
    if (dti <= threshold - 5) return "good";
    if (dti <= threshold) return "warn";
    return "bad";
  }

  // Only exclusions that match an item on this report count against it.
  const excludedCount = debtItems.filter((d) => excluded.has(d.key)).length;
  const includedCount = debtItems.length - excludedCount + custom.length;
  const totalCount = debtItems.length + custom.length;

  return (
    <div className="bg-card rounded-2xl border border-border shadow-sm p-4 sm:p-5">
      <p className="text-[10px] font-semibold uppercase tracking-wider text-faint mb-1">
        Debt-to-income
      </p>
      <p className="text-[11px] text-faint mb-3 leading-tight">
        Lenders compare monthly debt payments to monthly income — most cap it around 43–45%,
        some go to 50% for strong credit.
      </p>

      {/* Target DTI */}
      <div className="flex items-center gap-2 flex-wrap mb-4">
        <label className="text-xs font-medium text-muted">Target DTI</label>
        {THRESHOLD_PRESETS.map((t) => (
          <button
            key={t}
            type="button"
            onClick={() => setThreshold(t)}
            className={`text-xs font-semibold px-2.5 py-1 rounded-lg border transition-colors ${
              threshold === t
                ? "bg-indigo-600 border-indigo-600 text-white"
                : "border-border bg-surface text-muted hover:bg-card"
            }`}
          >
            {t}%
          </button>
        ))}
        <div className="flex items-center gap-1">
          <input
            type="number"
            min={1}
            max={100}
            value={threshold}
            onChange={(e) =>
              setThreshold(Math.max(1, Math.min(100, parseInt(e.target.value, 10) || 0)))
            }
            className="w-16 bg-surface border border-border rounded-lg px-2 py-1 text-xs text-foreground focus:outline-none focus:ring-1 focus:ring-indigo-400"
          />
          <span className="text-xs text-faint">% custom</span>
        </div>
      </div>

      {/* Inputs */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mb-4">
        <div>
          <label className="text-xs font-medium text-muted mb-1 block">Monthly income</label>
          <input
            type="text"
            inputMode="decimal"
            placeholder="e.g. 9,500"
            value={income}
            onChange={(e) => setIncome(e.target.value)}
            className={INPUT}
          />
        </div>
        <div>
          <label className="text-xs font-medium text-muted mb-1 block">
            New loan payment you&apos;re considering
          </label>
          <input
            type="text"
            inputMode="decimal"
            placeholder="e.g. 650"
            value={newPayment}
            onChange={(e) => setNewPayment(e.target.value)}
            className={INPUT}
          />
        </div>
      </div>

      {/* Results */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 mb-4">
        <ResultTile
          label="Monthly debt"
          value={fmtMoney(baseDebt, { decimals: 0 })}
          sub={`${includedCount} of ${totalCount} items included`}
        />
        <ResultTile
          label="Current DTI"
          value={currentDti != null ? fmtPct(currentDti) : "—"}
          sub={currentDti != null ? `vs ${threshold}% target` : "Enter income above"}
          tone={dtiTone(currentDti)}
        />
        <ResultTile
          label="DTI with new loan"
          value={dtiWithNew != null ? fmtPct(dtiWithNew) : "—"}
          sub={
            newPaymentNum > 0
              ? `+${fmtMoney(newPaymentNum, { decimals: 0 })}/mo`
              : "No new payment entered"
          }
          tone={dtiTone(dtiWithNew)}
        />
        {newPaymentNum > 0 ? (
          <ResultTile
            label="Income needed"
            value={fmtMoney(requiredIncomeForNew ?? 0, { decimals: 0 })}
            sub={`/mo to stay at ${threshold}%`}
          />
        ) : (
          <ResultTile
            label="Room for new debt"
            value={headroom != null ? fmtMoney(Math.abs(headroom), { decimals: 0 }) : "—"}
            sub={
              headroom == null
                ? "Enter income above"
                : headroom >= 0
                  ? `more debt fits at ${threshold}%`
                  : `over ${threshold}% already`
            }
            tone={headroom == null ? "neutral" : headroom >= 0 ? "good" : "bad"}
          />
        )}
      </div>

      {/* Itemized debts — toggle report items out, remove custom ones entirely */}
      <div className="space-y-1 mb-3">
        <p className="text-[10px] font-semibold uppercase tracking-wider text-faint mb-1.5">
          Included in this calculation
        </p>
        {debtItems.length === 0 && custom.length === 0 && (
          <p className="text-xs text-faint py-1">No monthly debts yet — add one below.</p>
        )}
        {debtItems.map((d) => (
          <label
            key={d.key}
            className={`flex items-center gap-2 text-xs rounded-lg px-2.5 py-1.5 hover:bg-surface transition-colors ${
              excluded.has(d.key) ? "opacity-40" : ""
            }`}
          >
            <input
              type="checkbox"
              checked={!excluded.has(d.key)}
              onChange={() => toggleExcluded(d.key)}
              className="w-3.5 h-3.5 accent-indigo-600 shrink-0"
            />
            <span className="flex-1 text-foreground truncate">{d.name}</span>
            {d.isBusiness && (
              <span className="text-[9px] font-semibold px-1.5 py-0.5 rounded bg-accent/10 text-accent shrink-0">
                BUSINESS
              </span>
            )}
            <span className="text-muted tabular-nums shrink-0">
              {fmtMoney(d.amount, { decimals: 0 })}/mo
            </span>
          </label>
        ))}
        {authorized.length > 0 && (
          <p className="text-[10px] text-faint pt-1.5 leading-tight">
            Leaving out {authorized.length} authorized-user account
            {authorized.length === 1 ? "" : "s"} ({fmtMoney(authorizedTotal, { decimals: 0 })}/mo) —{" "}
            {authorized.map((a) => a.name).join(", ")}. Unmark one on the report tiles above to
            count it.
          </p>
        )}
        {custom.map((d) => (
          <div key={d.id} className="flex items-center gap-2 text-xs rounded-lg px-2.5 py-1.5">
            <span className="w-3.5 h-3.5 rounded-full bg-accent/20 shrink-0" />
            <span className="flex-1 text-foreground truncate">{d.name}</span>
            <span className="text-muted tabular-nums shrink-0">
              {fmtMoney(d.amount, { decimals: 0 })}/mo
            </span>
            <button
              type="button"
              onClick={() => removeCustomDebt(d.id)}
              className="text-faint hover:text-neg shrink-0"
              aria-label={`Remove ${d.name}`}
            >
              ✕
            </button>
          </div>
        ))}
      </div>

      {/* Add a debt not on the credit report */}
      <div className="flex items-end gap-2 pt-3 border-t border-border">
        <div className="flex-1">
          <label className="text-[10px] text-faint block mb-1">Debt not on the report</label>
          <input
            type="text"
            placeholder="e.g. Child support"
            value={newDebtName}
            onChange={(e) => setNewDebtName(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && addCustomDebt()}
            className="w-full bg-surface border border-border rounded-lg px-2.5 py-1.5 text-xs text-foreground focus:outline-none focus:ring-1 focus:ring-indigo-400"
          />
        </div>
        <div className="w-28 shrink-0">
          <label className="text-[10px] text-faint block mb-1">$/mo</label>
          <input
            type="text"
            inputMode="decimal"
            placeholder="0"
            value={newDebtAmount}
            onChange={(e) => setNewDebtAmount(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && addCustomDebt()}
            className="w-full bg-surface border border-border rounded-lg px-2.5 py-1.5 text-xs text-foreground focus:outline-none focus:ring-1 focus:ring-indigo-400"
          />
        </div>
        <button
          type="button"
          onClick={addCustomDebt}
          className="text-xs font-semibold px-3 py-1.5 rounded-lg bg-indigo-600 text-white hover:bg-indigo-700 transition-colors shrink-0"
        >
          Add
        </button>
      </div>
    </div>
  );
}
