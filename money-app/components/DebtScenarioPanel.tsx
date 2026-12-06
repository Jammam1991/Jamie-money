"use client";

import { useState, useMemo } from "react";
import {
  effectiveApr,
  fmtMoney,
  fmtApr,
  fmtPayoff,
  projectedPayoffMonths,
  projectedTotalInterest,
  type DebtAccount,
} from "@/lib/debt";
import { loanPayment } from "@/lib/refinance";

type Tab = "refi" | "extra";

const RATE_PRESETS = [0, 7.99, 12.99];

/** Terms you can hold constant instead of the current payoff date. */
const TERM_PRESETS = [12, 24, 36, 48, 60, 72, 84, 120, 180, 240, 360];

/** Used when the current payment never clears the balance, so there's no
 *  "current payoff date" to hold. */
const FALLBACK_TERM = 60;

type Scenario = {
  label: string;
  rate: number;
  /** False when the rate isn't an improvement — the card goes neutral instead
   *  of green so a worse "what if" never reads as a win. */
  isBetter: boolean;
  /** First-month interest on the refinanced balance at this rate. */
  monthlyInterest: number;

  // ── Headline: hold the TERM, the payment moves. This is what refinancing
  //    actually does to your monthly bill, so it leads the card.
  newPayment: number;
  /** Interest paid waiting for the refi date PLUS interest on the new loan —
   *  otherwise a delayed refi looks cheaper than it is. */
  newTotalInterest: number;
  /** Debt-free date measured from TODAY, so it lines up with the card above. */
  newPayoffMonths: number;
  /** Signed: positive = the payment goes DOWN. */
  paymentDelta: number;
  /** Signed: positive = less interest than staying put. */
  newInterestDelta: number;

  // ── Alternative: hold the PAYMENT, the payoff date moves.
  samePaymentMonths: number | null;
  samePaymentInterest: number;
  /** Signed: positive = clears sooner than staying put. */
  monthsDelta: number;
  samePaymentInterestDelta: number;
};

type ScenarioInput = {
  /** Balance at the refi date, not today's. */
  balance: number;
  rate: number;
  label: string;
  payment: number;
  currentApr: number;
  currentMonths: number | null;
  currentTotalInterest: number;
  termMonths: number;
  /** Months from today until the refi date (0 = refinance now). */
  startMonths: number;
  /** Interest accrued at today's rate while waiting for that date. */
  startInterest: number;
};

function buildScenario(i: ScenarioInput): Scenario {
  const samePaymentMonths = projectedPayoffMonths(i.balance, i.rate, i.payment);
  const samePaymentInterest = i.startInterest + projectedTotalInterest(i.balance, i.rate, i.payment);
  const newPayment = loanPayment(i.balance, i.rate, i.termMonths);
  const newTotalInterest = i.startInterest + (newPayment * i.termMonths - i.balance);
  const finite = Number.isFinite(i.currentTotalInterest);
  return {
    label: i.label,
    rate: i.rate,
    isBetter: i.rate < i.currentApr,
    monthlyInterest: (i.balance * (i.rate / 100)) / 12,

    newPayment,
    newTotalInterest,
    newPayoffMonths: i.startMonths + i.termMonths,
    paymentDelta: i.payment - newPayment,
    newInterestDelta: finite ? i.currentTotalInterest - newTotalInterest : 0,

    samePaymentMonths:
      samePaymentMonths != null && Number.isFinite(samePaymentMonths)
        ? i.startMonths + samePaymentMonths
        : null,
    samePaymentInterest,
    samePaymentInterestDelta: finite ? i.currentTotalInterest - samePaymentInterest : 0,
    monthsDelta:
      i.currentMonths != null &&
      samePaymentMonths != null &&
      Number.isFinite(i.currentMonths) &&
      Number.isFinite(samePaymentMonths)
        ? i.currentMonths - (i.startMonths + samePaymentMonths)
        : 0,
  };
}

export function DebtScenarioPanel({ account }: { account: DebtAccount }) {
  const [tab, setTab] = useState<Tab>("refi");
  const [customRateStr, setCustomRateStr] = useState("");
  const [termStr, setTermStr] = useState(""); // "" = hold the current payoff date
  const [refiDateStr, setRefiDateStr] = useState(""); // "" = refinance today
  const [extraPaymentStr, setExtraPaymentStr] = useState("");

  const today = useMemo(() => new Date(), []);
  // Pulled apart up front: reading these off the Date further down makes the
  // React Compiler treat `today` as possibly mutated and bail on the memos
  // below it.
  const { todayYear, todayMonth, todayIso } = useMemo(() => {
    const y = today.getFullYear();
    const m = today.getMonth();
    return {
      todayYear: y,
      todayMonth: m,
      todayIso: `${y}-${String(m + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`,
    };
  }, [today]);
  const currentApr = effectiveApr(account, today);
  const payment =
    account.min_monthly_payment > 0 ? account.min_monthly_payment : account.balance * 0.02;
  const paymentIsEst = account.min_monthly_payment <= 0;

  const currentMonthlyInterest = (account.balance * (currentApr / 100)) / 12;
  const currentMonths = projectedPayoffMonths(account.balance, currentApr, payment);
  const currentTotalInterest = projectedTotalInterest(account.balance, currentApr, payment);

  // Not `|| null` — that swallows a typed 0, which is the most interesting
  // rate to model on a balance-transfer offer.
  const parsedCustom = parseFloat(customRateStr);
  const customRate = Number.isFinite(parsedCustom) ? parsedCustom : null;

  // Refinancing later means refinancing a smaller balance — roll it forward at
  // today's rate and payment, and remember the interest that costs on the way.
  // Left un-memoized on purpose: the React Compiler handles it, and a manual
  // useMemo here makes it bail on every memo below.
  const start = ((): {
    months: number;
    balance: number;
    interest: number;
    clearedFirst: boolean;
  } => {
    // Split the string rather than new Date(str): a plain YYYY-MM-DD parses as
    // UTC and lands a day early in a negative-offset timezone.
    const [y, m] = refiDateStr.split("-").map((p) => parseInt(p, 10));
    const months =
      Number.isFinite(y) && Number.isFinite(m)
        ? // Capped at 40 years so a fat-fingered year can't spin the loop.
          Math.min(480, Math.max(0, (y - todayYear) * 12 + (m - 1 - todayMonth)))
        : 0;
    if (months === 0) {
      return { months: 0, balance: account.balance, interest: 0, clearedFirst: false };
    }
    const rate = currentApr / 100 / 12;
    let balance = account.balance;
    let interest = 0;
    for (let i = 0; i < months && balance > 0.005; i++) {
      const accrued = balance * rate;
      balance = Math.max(0, balance - (Math.min(payment, balance + accrued) - accrued));
      interest += accrued;
    }
    return { months, balance, interest, clearedFirst: balance <= 0.005 };
  })();

  const refiDateLabel = useMemo(() => {
    const [y, m, d] = refiDateStr.split("-").map((p) => parseInt(p, 10));
    if (!Number.isFinite(y) || !Number.isFinite(m) || !Number.isFinite(d)) return "";
    return `${m}/${d}/${y}`;
  }, [refiDateStr]);

  // The term to hold constant: whatever you pick, else today's payoff window.
  const parsedTerm = parseInt(termStr, 10);
  const customTermMonths = Number.isFinite(parsedTerm) && parsedTerm > 0 ? parsedTerm : null;
  // "Same payoff date" means the ORIGINAL date, so a refi that starts later
  // gets a correspondingly shorter loan — otherwise it silently slips.
  const baseTermMonths =
    currentMonths != null && Number.isFinite(currentMonths) && currentMonths - start.months > 0
      ? currentMonths - start.months
      : null;
  const termMonths = customTermMonths ?? baseTermMonths ?? FALLBACK_TERM;

  // What today's rate would cost over the term you picked — the honest
  // comparison for every scenario's "hold the term" line. Memoized so the
  // React Compiler doesn't treat the loanPayment() call as a possible mutation
  // of the values the scenario memos below depend on.
  const currentTerm = useMemo(() => {
    if (customTermMonths == null) return null;
    const p = loanPayment(start.balance, currentApr, customTermMonths);
    return {
      payment: p,
      interest: start.interest + (p * customTermMonths - start.balance),
    };
  }, [start, currentApr, customTermMonths]);

  const scenarios: Scenario[] = useMemo(() => {
    const shared = {
      balance: start.balance,
      payment,
      currentApr,
      currentMonths: currentMonths ?? null,
      currentTotalInterest,
      termMonths,
      startMonths: start.months,
      startInterest: start.interest,
    };
    const rates = RATE_PRESETS.filter((r) => r < currentApr);
    const result: Scenario[] = rates.map((r) =>
      buildScenario({ ...shared, rate: r, label: r === 0 ? "0% promo" : fmtApr(r) }),
    );
    // Any rate is allowed here, including one above today's — typing a worse
    // rate used to silently render nothing, which read as a broken input.
    if (customRate !== null && customRate >= 0 && !rates.includes(customRate)) {
      result.push(
        buildScenario({ ...shared, rate: customRate, label: `${fmtApr(customRate)} (custom)` }),
      );
    }
    return result;
  }, [start, currentApr, payment, customRate, currentMonths, currentTotalInterest, termMonths]);

  const extraPayment = parseFloat(extraPaymentStr.replace(/,/g, "")) || 0;

  const extraResult = useMemo(() => {
    if (extraPayment <= 0) return null;
    const newPayment = payment + extraPayment;
    const newMonths = projectedPayoffMonths(account.balance, currentApr, newPayment);
    const newTotalInterest = projectedTotalInterest(account.balance, currentApr, newPayment);
    const monthsSaved =
      currentMonths != null &&
      newMonths != null &&
      Number.isFinite(currentMonths) &&
      Number.isFinite(newMonths)
        ? Math.max(0, currentMonths - newMonths)
        : null;
    return {
      newMonths,
      totalInterest: newTotalInterest,
      // projectedTotalInterest is Infinity for a payment that never clears the
      // balance — there is no finite saving to quote against that.
      interestSaved:
        Number.isFinite(currentTotalInterest) && Number.isFinite(newTotalInterest)
          ? Math.max(0, currentTotalInterest - newTotalInterest)
          : 0,
      monthsSaved,
    };
  }, [account, currentApr, payment, extraPayment, currentMonths, currentTotalInterest]);

  if (account.balance <= 0 || currentApr <= 0) return null;

  return (
    <div className="bg-card rounded-2xl border border-border shadow-sm overflow-hidden">
      {/* Header */}
      <div className="px-5 py-4 border-b border-border">
        <h2 className="text-sm font-bold text-foreground">Scenarios</h2>
        <p className="text-xs text-faint mt-0.5">
          Model what a lower rate or extra payments would do to this debt.
        </p>
      </div>

      {/* Tabs */}
      <div className="flex border-b border-border">
        <button
          onClick={() => setTab("refi")}
          className={`flex-1 px-5 py-3 text-xs font-semibold transition-colors ${
            tab === "refi"
              ? "text-accent border-b-2 border-indigo-500 bg-accent/10"
              : "text-muted hover:text-foreground"
          }`}
        >
          Refinance at lower rate
        </button>
        <button
          onClick={() => setTab("extra")}
          className={`flex-1 px-5 py-3 text-xs font-semibold transition-colors ${
            tab === "extra"
              ? "text-accent border-b-2 border-indigo-500 bg-accent/10"
              : "text-muted hover:text-foreground"
          }`}
        >
          Pay extra each month
        </button>
      </div>

      {/* ── Refi tab ── */}
      {tab === "refi" && (
        <div className="px-5 py-5 space-y-4">
          {/* Current baseline */}
          <div className="rounded-xl bg-surface border border-border px-4 py-3">
            <div className="text-[10px] font-semibold uppercase tracking-wider text-faint mb-2">
              Current — {fmtApr(currentApr)}
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-center">
              <div>
                <div className="text-sm font-bold tabular-nums text-foreground">
                  {fmtMoney(payment, { decimals: 0 })}/mo
                </div>
                <div className="text-[10px] text-faint mt-0.5">
                  payment{paymentIsEst ? " (est.)" : ""}
                </div>
              </div>
              <div>
                <div className="text-sm font-bold tabular-nums text-neg">
                  {fmtMoney(currentMonthlyInterest, { decimals: 0 })}/mo
                </div>
                <div className="text-[10px] text-faint mt-0.5">interest</div>
              </div>
              <div>
                <div className="text-sm font-bold tabular-nums text-foreground">
                  {Number.isFinite(currentMonths) ? fmtPayoff(currentMonths) : "N/A"}
                </div>
                <div className="text-[10px] text-faint mt-0.5">payoff</div>
              </div>
              <div>
                <div className="text-sm font-bold tabular-nums text-foreground">
                  {Number.isFinite(currentTotalInterest)
                    ? fmtMoney(currentTotalInterest, { decimals: 0 })
                    : "N/A"}
                </div>
                <div className="text-[10px] text-faint mt-0.5">total interest</div>
              </div>
            </div>
            {start.months > 0 && !start.clearedFirst && (
              <div className="mt-2 pt-2 border-t border-border text-[11px] text-muted">
                Keeping this up until {refiDateLabel} pays it down to{" "}
                <span className="font-bold text-foreground tabular-nums">
                  {fmtMoney(start.balance, { decimals: 0 })}
                </span>{" "}
                — that&apos;s the balance you&apos;d refinance, and it costs{" "}
                <span className="font-bold text-neg tabular-nums">
                  {fmtMoney(start.interest, { decimals: 0 })}
                </span>{" "}
                in interest to get there.
              </div>
            )}
            {currentTerm != null && !start.clearedFirst && (
              <div className="mt-2 pt-2 border-t border-border text-[11px] text-muted">
                Staying at this rate but stretching to {fmtPayoff(customTermMonths)}: the payment
                would be{" "}
                <span className="font-bold text-foreground tabular-nums">
                  {fmtMoney(currentTerm.payment, { decimals: 0 })}/mo
                </span>{" "}
                and the interest{" "}
                <span className="font-bold text-foreground tabular-nums">
                  {fmtMoney(currentTerm.interest, { decimals: 0 })}
                </span>
                .
              </div>
            )}
          </div>

          {/* Scenario rows */}
          {start.clearedFirst ? (
            <p className="text-xs text-faint">
              At {fmtMoney(payment, { decimals: 0 })}/mo this is projected to be paid off before{" "}
              {refiDateLabel} — there&apos;d be nothing left to refinance. Pick an earlier date.
            </p>
          ) : scenarios.length > 0 ? (
            <div className="space-y-2">
              {scenarios.map((s) => {
                const value = s.isBetter ? "text-pos" : "text-foreground";
                const divider = s.isBetter ? "border-pos/30" : "border-border";
                // Total interest is judged on its own, not on the rate: a good
                // rate stretched over a longer term still costs MORE interest,
                // and printing that in green was the lie.
                const interestTone = s.newInterestDelta >= 0 ? value : "text-neg";
                const paymentTone = s.paymentDelta >= 0 ? "text-pos" : "text-neg";
                return (
                <div
                  key={s.rate}
                  className={`rounded-xl px-4 py-3 border ${
                    s.isBetter ? "bg-pos/10 border-pos/30" : "bg-surface border-border"
                  }`}
                >
                  <div className="flex items-center justify-between mb-2">
                    <span className={`text-xs font-bold ${value}`}>{s.label}</span>
                    <span className={`text-xs font-semibold ${paymentTone}`}>
                      {fmtMoney(Math.abs(s.paymentDelta), { decimals: 0 })}/mo{" "}
                      {s.paymentDelta >= 0 ? "lower" : "higher"} payment
                    </span>
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-center">
                    <div>
                      <div className={`text-sm font-bold tabular-nums ${paymentTone}`}>
                        {fmtMoney(s.newPayment, { decimals: 0 })}/mo
                      </div>
                      <div className="text-[10px] text-muted mt-0.5">new payment</div>
                    </div>
                    <div>
                      <div className={`text-sm font-bold tabular-nums ${value}`}>
                        {fmtMoney(s.monthlyInterest, { decimals: 0 })}/mo
                      </div>
                      <div className="text-[10px] text-muted mt-0.5">interest</div>
                    </div>
                    <div>
                      <div className={`text-sm font-bold tabular-nums ${value}`}>
                        {fmtPayoff(s.newPayoffMonths)}
                      </div>
                      <div className="text-[10px] text-muted mt-0.5">
                        {start.months > 0 ? "payoff (from today)" : "payoff"}
                      </div>
                    </div>
                    <div>
                      <div className={`text-sm font-bold tabular-nums ${interestTone}`}>
                        {fmtMoney(s.newTotalInterest, { decimals: 0 })}
                      </div>
                      <div className="text-[10px] text-muted mt-0.5">total interest</div>
                    </div>
                  </div>
                  {Math.round(s.newInterestDelta) !== 0 && (
                    <div className={`mt-2 pt-2 border-t ${divider}`}>
                      <span className={`text-[11px] font-semibold ${interestTone}`}>
                        ~{fmtMoney(Math.abs(s.newInterestDelta), { decimals: 0 })}{" "}
                        {s.newInterestDelta > 0 ? "less" : "more"} interest than today over the
                        whole payoff
                      </span>
                    </div>
                  )}
                  {/* The row above fixes the term and lets the payment move.
                      This is the other half of the trade: keep paying what you
                      pay now and finish early instead. */}
                  {s.samePaymentMonths != null &&
                    Number.isFinite(s.samePaymentMonths) &&
                    s.paymentDelta > 0.5 && (
                      <div className={`mt-2 pt-2 border-t ${divider} text-[11px] text-muted`}>
                        Or keep paying{" "}
                        <span className="font-bold text-foreground tabular-nums">
                          {fmtMoney(payment, { decimals: 0 })}/mo
                        </span>{" "}
                        and it&apos;s gone in{" "}
                        <span className={`font-bold tabular-nums ${value}`}>
                          {fmtPayoff(s.samePaymentMonths)}
                        </span>
                        {s.monthsDelta > 0 && (
                          <span className="font-semibold text-pos">
                            {" "}
                            ({Math.abs(s.monthsDelta) >= 12
                              ? `${+(Math.abs(s.monthsDelta) / 12).toFixed(1)} yr`
                              : `${Math.round(Math.abs(s.monthsDelta))} mo`}{" "}
                            sooner)
                          </span>
                        )}
                        {Number.isFinite(s.samePaymentInterest) && (
                          <>
                            , total interest{" "}
                            <span
                              className={`font-bold tabular-nums ${
                                s.samePaymentInterestDelta >= 0 ? value : "text-neg"
                              }`}
                            >
                              {fmtMoney(s.samePaymentInterest, { decimals: 0 })}
                            </span>
                          </>
                        )}
                        .
                      </div>
                    )}
                </div>
                );
              })}
            </div>
          ) : (
            <p className="text-xs text-faint">
              This account is already at a low rate — no standard refinance target would improve it.
            </p>
          )}

          {/* Custom rate + term inputs */}
          <div className="flex flex-wrap gap-4">
            <div>
              <label className="block text-xs font-semibold uppercase tracking-wider text-faint mb-1.5">
                Try a custom rate
              </label>
              <div className="relative w-[10rem]">
                <input
                  type="number"
                  min="0"
                  max="50"
                  step="0.25"
                  value={customRateStr}
                  onChange={(e) => setCustomRateStr(e.target.value)}
                  placeholder="e.g. 5.99"
                  className="w-full rounded-xl border border-border bg-surface pr-8 px-3 py-2.5 text-sm font-semibold focus:outline-none focus:ring-2 focus:ring-indigo-400 focus:bg-card transition"
                />
                <span className="absolute right-3 top-1/2 -translate-y-1/2 text-faint text-sm">
                  %
                </span>
              </div>
            </div>
            <div>
              <label className="block text-xs font-semibold uppercase tracking-wider text-faint mb-1.5">
                Paid off over
              </label>
              <select
                value={termStr}
                onChange={(e) => setTermStr(e.target.value)}
                className="w-[13rem] rounded-xl border border-border bg-surface px-3 py-2.5 text-sm font-semibold focus:outline-none focus:ring-2 focus:ring-indigo-400 focus:bg-card transition"
              >
                <option value="">
                  {baseTermMonths != null
                    ? `Same payoff date (${fmtPayoff(baseTermMonths)})`
                    : "Same payoff date"}
                </option>
                {TERM_PRESETS.map((m) => (
                  <option key={m} value={m}>
                    {fmtPayoff(m)}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold uppercase tracking-wider text-faint mb-1.5">
                Refinancing on
              </label>
              <input
                type="date"
                min={todayIso}
                value={refiDateStr}
                onChange={(e) => setRefiDateStr(e.target.value)}
                className="w-[11rem] rounded-xl border border-border bg-surface px-3 py-2.5 text-sm font-semibold tabular-nums focus:outline-none focus:ring-2 focus:ring-indigo-400 focus:bg-card transition"
              />
            </div>
          </div>

          <p className="text-xs text-faint">
            Each card is a new loan of {fmtMoney(start.balance, { decimals: 0 })} at that rate,
            paid off over {fmtPayoff(termMonths)}
            {customTermMonths == null && baseTermMonths != null
              ? " — the same finish date you're on now"
              : ""}
            . Change the term above and the payment moves with it: a longer term means a smaller
            payment but more interest overall. The line underneath is the other choice — keep
            paying today&apos;s {fmtMoney(payment, { decimals: 0 })}
            {paymentIsEst ? " (est. at 2% of balance)" : ""} and finish early instead.
            {start.months > 0 && (
              <>
                {" "}
                Because you&apos;re refinancing on {refiDateLabel}, that&apos;s the balance
                you&apos;re projected to owe by then (counted in whole months), and the{" "}
                {fmtMoney(start.interest, { decimals: 0 })} of interest you pay getting there is
                included in every total interest figure.
              </>
            )}
          </p>
        </div>
      )}

      {/* ── Extra payment tab ── */}
      {tab === "extra" && (
        <div className="px-5 py-5 space-y-5">
          <div>
            <label className="block text-xs font-semibold uppercase tracking-wider text-faint mb-1.5">
              Extra amount per month
            </label>
            <div className="relative max-w-[12rem]">
              <span className="absolute left-3 top-1/2 -translate-y-1/2 text-faint text-sm">
                $
              </span>
              <input
                type="number"
                min="0"
                step="50"
                value={extraPaymentStr}
                onChange={(e) => setExtraPaymentStr(e.target.value)}
                placeholder="200"
                className="w-full rounded-xl border border-border bg-surface pl-7 pr-3 py-2.5 text-sm font-semibold tabular-nums focus:outline-none focus:ring-2 focus:ring-indigo-400 focus:bg-card transition"
              />
            </div>
          </div>

          {/* Current baseline */}
          <div className="rounded-xl bg-surface border border-border px-4 py-3">
            <div className="text-[10px] font-semibold uppercase tracking-wider text-faint mb-2">
              At {fmtMoney(payment, { decimals: 0 })}/mo{paymentIsEst ? " (est.)" : ""}
            </div>
            <div className="grid grid-cols-2 gap-4 text-center">
              <div>
                <div className="text-sm font-bold tabular-nums text-foreground">
                  {Number.isFinite(currentMonths) ? fmtPayoff(currentMonths) : "Never (min < interest)"}
                </div>
                <div className="text-[10px] text-faint mt-0.5">payoff</div>
              </div>
              <div>
                <div className="text-sm font-bold tabular-nums text-neg">
                  {Number.isFinite(currentTotalInterest)
                    ? fmtMoney(currentTotalInterest, { decimals: 0 })
                    : "N/A"}
                </div>
                <div className="text-[10px] text-faint mt-0.5">total interest</div>
              </div>
            </div>
          </div>

          {extraResult && (
            <div className="rounded-xl bg-pos/10 border border-pos/30 px-4 py-3">
              <div className="text-[10px] font-semibold uppercase tracking-wider text-pos mb-2">
                With +{fmtMoney(extraPayment, { decimals: 0 })}/mo extra &middot;{" "}
                {fmtMoney(payment + extraPayment, { decimals: 0 })}/mo total
              </div>
              <div className="grid grid-cols-2 gap-4 text-center mb-3">
                <div>
                  <div className="text-sm font-bold tabular-nums text-pos">
                    {extraResult.newMonths != null && Number.isFinite(extraResult.newMonths)
                      ? fmtPayoff(extraResult.newMonths)
                      : "N/A"}
                  </div>
                  <div className="text-[10px] text-muted mt-0.5">new payoff</div>
                </div>
                <div>
                  <div className="text-sm font-bold tabular-nums text-pos">
                    {Number.isFinite(extraResult.totalInterest)
                      ? fmtMoney(extraResult.totalInterest, { decimals: 0 })
                      : "N/A"}
                  </div>
                  <div className="text-[10px] text-muted mt-0.5">total interest</div>
                </div>
              </div>
              <div className="pt-3 border-t border-pos/30 flex flex-wrap gap-x-4 gap-y-1 justify-center">
                {extraResult.monthsSaved !== null && extraResult.monthsSaved > 0 && (
                  <span className="text-sm font-bold text-pos">
                    {extraResult.monthsSaved >= 12
                      ? `${+(extraResult.monthsSaved / 12).toFixed(1)} yr sooner`
                      : `${Math.round(extraResult.monthsSaved)} mo sooner`}
                  </span>
                )}
                {extraResult.interestSaved > 0 && (
                  <span className="text-sm font-bold text-pos">
                    ~{fmtMoney(extraResult.interestSaved, { decimals: 0 })} saved in interest
                  </span>
                )}
              </div>
            </div>
          )}

          {extraPayment <= 0 && (
            <p className="text-xs text-faint">
              Enter an extra amount above to see how much faster you&apos;d pay this off and how
              much interest you&apos;d save.
            </p>
          )}

          <p className="text-xs text-faint">
            Based on {fmtMoney(account.balance, { decimals: 0 })} at {fmtApr(currentApr)}.
            Assumes you add the extra amount every month without fail.
          </p>
        </div>
      )}
    </div>
  );
}