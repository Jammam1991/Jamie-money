"use client";

/**
 * The Tax Center planner.
 *
 * Every input starts from the books (see `defaultInputsFromActuals`). Editing a
 * field marks it as an override and it stops tracking the ledger; everything
 * untouched keeps re-reading, so newly categorized transactions show up on the
 * next visit without wiping the numbers Chris typed in by hand.
 */

import { useMemo, useState, useTransition } from "react";
import {
  calculateTaxPlan,
  projectForward,
  type DeductionMode,
  type TaxPlanInputs,
  type TaxPlanResult,
} from "@/lib/tax-engine";
import { FILING_STATUSES, type FilingStatus } from "@/lib/tax-rates";
import {
  annualize,
  defaultInputsFromActuals,
  type TaxActuals,
} from "@/lib/tax-actuals";
import { resetTaxPlan, saveTaxPlan } from "@/lib/tax-center-actions";
import type { TaxSide } from "@/lib/tax-center-types";

type PriorYear = {
  year: number;
  agi: number;
  federalTax: number;
  stateTax: number;
  fromTranscript: boolean;
} | null;

type Props = {
  side: TaxSide;
  year: number;
  years: number[];
  /** Year-to-date figures exactly as posted. */
  actuals: TaxActuals;
  /** The same figures grossed up to a full year, for a year still in progress. */
  annualized: TaxActuals;
  savedInputs: Partial<TaxPlanInputs> | null;
  savedOverrides: string[];
  savedAt: string | null;
  priorYear: PriorYear;
  /** The active lens as a link fragment, so the year buttons keep it. */
  lensQs?: string;
  /** ISO date, passed from the server so SSR and the client agree. */
  today: string;
};

const money = (n: number, dp = 0) =>
  (n < 0 ? "-$" : "$") +
  Math.abs(n).toLocaleString("en-US", { minimumFractionDigits: dp, maximumFractionDigits: dp });

const pct = (n: number, dp = 1) => `${(n * 100).toFixed(dp)}%`;

const fmtDate = (iso: string) => {
  const [y, m, d] = iso.split("-");
  return `${m}/${d}/${y}`;
};

export function TaxPlanner({
  side,
  year,
  years,
  actuals,
  annualized,
  savedInputs,
  savedOverrides,
  savedAt,
  priorYear,
  today,
  lensQs = "",
}: Props) {
  const asOf = useMemo(() => new Date(`${today}T12:00:00Z`), [today]);

  // Books-derived baseline. A year in progress plans off the annualized figures
  // — planning a year on eight months of income would understate every number.
  const baseline = useMemo(
    () =>
      defaultInputsFromActuals(annualized, {
        priorYearFederalTax: priorYear?.federalTax ?? 0,
        priorYearStateTax: priorYear?.stateTax ?? 0,
        priorYearAgi: priorYear?.agi ?? 0,
      }),
    [annualized, priorYear]
  );

  const [overrides, setOverrides] = useState<Set<string>>(new Set(savedOverrides));
  const [inputs, setInputs] = useState<TaxPlanInputs>(() =>
    mergeSaved(baseline, savedInputs, savedOverrides)
  );
  const [dirty, setDirty] = useState(false);
  const [saving, startSave] = useTransition();
  const [savedNote, setSavedNote] = useState<string | null>(
    savedAt ? `Saved ${fmtDate(savedAt.slice(0, 10))}` : null
  );

  // What-if deltas layered on top without touching the saved plan.
  const [whatIfBusiness, setWhatIfBusiness] = useState(0);
  const [whatIfWages, setWhatIfWages] = useState(0);
  const [whatIfRetirement, setWhatIfRetirement] = useState(0);

  const [growth, setGrowth] = useState({ wage: 0.03, business: 0.05, rental: 0.02 });
  const [quarterMode, setQuarterMode] = useState<"safe" | "full">("safe");

  const result = useMemo(() => calculateTaxPlan(inputs, asOf), [inputs, asOf]);

  const whatIfActive = whatIfBusiness !== 0 || whatIfWages !== 0 || whatIfRetirement !== 0;
  const whatIfResult = useMemo(() => {
    if (!whatIfActive) return null;
    return calculateTaxPlan(
      {
        ...inputs,
        businessNetProfit: inputs.businessNetProfit + whatIfBusiness,
        w2Wages: Math.max(0, inputs.w2Wages + whatIfWages),
        // A pre-tax retirement contribution comes straight out of box 1 wages.
        traditionalIra: inputs.traditionalIra + Math.max(0, whatIfRetirement),
      },
      asOf
    );
  }, [inputs, whatIfBusiness, whatIfWages, whatIfRetirement, whatIfActive, asOf]);

  const outlook = useMemo(() => projectForward(inputs, 4, growth), [inputs, growth]);

  function set<K extends keyof TaxPlanInputs>(key: K, value: TaxPlanInputs[K]) {
    setInputs((p) => ({ ...p, [key]: value }));
    setOverrides((p) => new Set(p).add(key as string));
    setDirty(true);
    setSavedNote(null);
  }

  function clearOverride(key: keyof TaxPlanInputs) {
    setInputs((p) => ({ ...p, [key]: baseline[key] }));
    setOverrides((p) => {
      const next = new Set(p);
      next.delete(key as string);
      return next;
    });
    setDirty(true);
    setSavedNote(null);
  }

  function onSave() {
    startSave(async () => {
      const res = await saveTaxPlan(side, year, inputs, [...overrides]);
      if (res.error) setSavedNote(`Couldn't save: ${res.error}`);
      else {
        setDirty(false);
        setSavedNote("Saved");
      }
    });
  }

  function onReset() {
    startSave(async () => {
      await resetTaxPlan(side, year);
      setInputs(baseline);
      setOverrides(new Set());
      setDirty(false);
      setSavedNote("Reset to your books");
    });
  }

  const owes = result.combinedBalance > 0;
  const isFuture = year > Number(today.slice(0, 4));

  return (
    <div className="space-y-5">
      {/* ── Headline ─────────────────────────────────────────────────────── */}
      <div
        className={`rounded-2xl border p-5 ${
          owes ? "bg-neg/10 border-neg/30" : "bg-pos/10 border-pos/30"
        }`}
      >
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <p className={`text-xs font-semibold uppercase tracking-wider ${owes ? "text-neg" : "text-pos"}`}>
              {isFuture ? `Projected for ${year}` : `Estimated for ${year}`}
            </p>
            <p className={`text-3xl sm:text-4xl font-bold mt-1 ${owes ? "text-neg" : "text-pos"}`}>
              {money(Math.abs(result.combinedBalance))}
            </p>
            <p className={`text-sm font-medium mt-0.5 ${owes ? "text-neg" : "text-pos"}`}>
              {owes ? "you'll still owe when you file" : "coming back as a refund"}
            </p>
          </div>
          <div className="grid grid-cols-2 gap-x-6 gap-y-2 text-right">
            <Stat label="Total tax" value={money(result.combinedTax)} />
            <Stat label="Already paid" value={money(result.combinedPayments)} />
            <Stat label="Effective rate" value={pct(result.effectiveRate)} />
            <Stat label="Next dollar costs" value={pct(result.combinedMarginalRate, 0)} />
          </div>
        </div>
      </div>

      <DataQualityBanner
        result={result}
        actuals={actuals}
        year={year}
        isFuture={isFuture}
      />

      {/* ── Toolbar ──────────────────────────────────────────────────────── */}
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs font-medium text-muted">Tax year:</span>
        {years.map((y) => (
          <a
            key={y}
            href={`${side === "business" ? "/business" : "/personal"}/tax?tab=planner&year=${y}${lensQs}`}
            className={`px-2.5 py-1 rounded-lg text-xs font-medium transition-colors ${
              y === year ? "bg-emerald-600 text-white" : "bg-surface text-muted hover:text-foreground"
            }`}
          >
            {y}
          </a>
        ))}

        <div className="flex-1" />
        {savedNote && <span className="text-xs text-faint">{savedNote}</span>}
        <button
          onClick={onReset}
          disabled={saving}
          className="px-3 py-1.5 rounded-lg text-xs font-medium bg-surface text-muted hover:text-foreground disabled:opacity-50"
        >
          Reset to my books
        </button>
        <button
          onClick={onSave}
          disabled={saving || !dirty}
          className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-emerald-600 text-white hover:bg-emerald-700 disabled:opacity-40"
        >
          {saving ? "Saving…" : dirty ? "Save plan" : "Saved"}
        </button>
      </div>

      {/* ── Who's filing ─────────────────────────────────────────────────── */}
      <Card title="Who's filing">
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 p-4">
          <Field label="Filing status">
            <select
              value={inputs.filingStatus}
              onChange={(e) => set("filingStatus", e.target.value as FilingStatus)}
              className="w-full text-sm px-2 py-1.5 rounded-lg bg-surface border border-border text-foreground"
            >
              {FILING_STATUSES.map((f) => (
                <option key={f.value} value={f.value}>
                  {f.label}
                </option>
              ))}
            </select>
          </Field>
          <NumberField
            label="Kids under 17"
            value={inputs.dependentsUnder17}
            onChange={(v) => set("dependentsUnder17", v)}
            step={1}
            plain
          />
          <NumberField
            label="Other dependents"
            value={inputs.otherDependents}
            onChange={(v) => set("otherDependents", v)}
            step={1}
            plain
          />
        </div>
      </Card>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* ── Income ─────────────────────────────────────────────────────── */}
        <Card title="Income" subtitle="What the year brings in">
          <div className="p-4 space-y-3">
            <MoneyRow
              label="W-2 wages (box 1)"
              field="w2Wages"
              inputs={inputs}
              baseline={baseline}
              overrides={overrides}
              set={set}
              clear={clearOverride}
              hint={sourceHint(actuals, annualized, "w2Wages", "paychecks posted")}
            />
            <MoneyRow
              label="Spouse W-2 wages"
              field="spouseW2Wages"
              inputs={inputs}
              baseline={baseline}
              overrides={overrides}
              set={set}
              clear={clearOverride}
              hint="Not tracked in the books — enter if it applies"
            />
            <MoneyRow
              label="Business net profit (Schedule C)"
              field="businessNetProfit"
              inputs={inputs}
              baseline={baseline}
              overrides={overrides}
              set={set}
              clear={clearOverride}
              hint={`${money(annualized.businessIncome)} income − ${money(
                annualized.businessExpenses + annualized.businessCogs
              )} expenses`}
            />
            <MoneyRow
              label="Rental net income (Schedule E)"
              field="rentalNetIncome"
              inputs={inputs}
              baseline={baseline}
              overrides={overrides}
              set={set}
              clear={clearOverride}
              hint="Pulled as GROSS rent — subtract your rental expenses"
              warn={!overrides.has("rentalNetIncome") && inputs.rentalNetIncome > 0}
            />
            <MoneyRow
              label="Interest & dividends"
              field="interestDividends"
              inputs={inputs}
              baseline={baseline}
              overrides={overrides}
              set={set}
              clear={clearOverride}
            />
            <MoneyRow
              label="Long-term capital gains"
              field="longTermCapitalGains"
              inputs={inputs}
              baseline={baseline}
              overrides={overrides}
              set={set}
              clear={clearOverride}
              hint="Taxed at 0/15/20% on top of your other income"
            />
            <MoneyRow
              label="Other income"
              field="otherIncome"
              inputs={inputs}
              baseline={baseline}
              overrides={overrides}
              set={set}
              clear={clearOverride}
            />
            <Total label="Total income" value={result.totalIncome} />
          </div>
        </Card>

        {/* ── Deductions ─────────────────────────────────────────────────── */}
        <Card title="Deductions & adjustments" subtitle="What comes back off the top">
          <div className="p-4 space-y-3">
            <MoneyRow
              label="HSA contributions"
              field="hsaContribution"
              inputs={inputs}
              baseline={baseline}
              overrides={overrides}
              set={set}
              clear={clearOverride}
              hint="Federal only — California still taxes this"
            />
            <MoneyRow
              label="Traditional IRA / SEP"
              field="traditionalIra"
              inputs={inputs}
              baseline={baseline}
              overrides={overrides}
              set={set}
              clear={clearOverride}
            />
            <MoneyRow
              label="Self-employed health insurance"
              field="selfEmployedHealthInsurance"
              inputs={inputs}
              baseline={baseline}
              overrides={overrides}
              set={set}
              clear={clearOverride}
            />
            <MoneyRow
              label="Student loan interest"
              field="studentLoanInterest"
              inputs={inputs}
              baseline={baseline}
              overrides={overrides}
              set={set}
              clear={clearOverride}
              hint="Capped at $2,500"
            />

            <div className="pt-2 border-t border-border">
              <Field label="Deduction method">
                <select
                  value={inputs.deductionMode}
                  onChange={(e) => set("deductionMode", e.target.value as DeductionMode)}
                  className="w-full text-sm px-2 py-1.5 rounded-lg bg-surface border border-border text-foreground"
                >
                  <option value="auto">Whichever saves more (recommended)</option>
                  <option value="standard">Standard deduction</option>
                  <option value="itemized">Itemize</option>
                </select>
              </Field>
            </div>

            <MoneyRow
              label="Mortgage interest"
              field="mortgageInterest"
              inputs={inputs}
              baseline={baseline}
              overrides={overrides}
              set={set}
              clear={clearOverride}
              hint={
                actuals.mortgageInterestCandidates.length
                  ? `Interest on the books: ${actuals.mortgageInterestCandidates
                      .map((c) => `${c.category.split(":").pop()} ${money(c.amount)}`)
                      .join(", ")} — only the mortgage part counts`
                  : undefined
              }
            />
            <MoneyRow
              label="Property taxes"
              field="propertyTaxes"
              inputs={inputs}
              baseline={baseline}
              overrides={overrides}
              set={set}
              clear={clearOverride}
            />
            <MoneyRow
              label="Charitable gifts"
              field="charitableGifts"
              inputs={inputs}
              baseline={baseline}
              overrides={overrides}
              set={set}
              clear={clearOverride}
            />
            <MoneyRow
              label="Medical expenses"
              field="medicalExpenses"
              inputs={inputs}
              baseline={baseline}
              overrides={overrides}
              set={set}
              clear={clearOverride}
              hint="Only the part above 7.5% of your income counts"
            />
            <MoneyRow
              label="Other itemized"
              field="otherItemized"
              inputs={inputs}
              baseline={baseline}
              overrides={overrides}
              set={set}
              clear={clearOverride}
            />

            <div className="rounded-xl bg-surface p-3 text-xs space-y-1">
              <Line label="Standard deduction" value={money(result.standardDeduction)} />
              <Line label="If you itemize" value={money(result.itemizedTotal)} />
              <Line
                label="Using"
                value={`${result.usedItemized ? "Itemized" : "Standard"} — ${money(result.deductionUsed)}`}
                strong
              />
            </div>
          </div>
        </Card>
      </div>

      {/* ── Extra 2025–2028 deductions ───────────────────────────────────── */}
      {year >= 2025 && year <= 2028 && (
        <Card
          title="Temporary deductions (2025–2028)"
          subtitle="New rules you can take even with the standard deduction"
        >
          <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 p-4">
            <NumberField label="Tip income" value={inputs.tipIncome} onChange={(v) => set("tipIncome", v)} />
            <NumberField
              label="Overtime pay"
              value={inputs.overtimeIncome}
              onChange={(v) => set("overtimeIncome", v)}
            />
            <NumberField
              label="Car loan interest"
              value={inputs.carLoanInterest}
              onChange={(v) => set("carLoanInterest", v)}
            />
            <NumberField
              label="Filers age 65+"
              value={inputs.seniorCount}
              onChange={(v) => set("seniorCount", v)}
              step={1}
              plain
            />
          </div>
          {result.extraDeductionTotal > 0 && (
            <div className="px-4 pb-4 text-xs text-pos font-medium">
              Knocking {money(result.extraDeductionTotal)} off your taxable income.
            </div>
          )}
        </Card>
      )}

      {/* ── Payments ─────────────────────────────────────────────────────── */}
      <Card title="What you've already paid" subtitle="Withholding and estimated payments">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 p-4">
          <MoneyRow
            label="Federal withheld"
            field="federalWithheld"
            inputs={inputs}
            baseline={baseline}
            overrides={overrides}
            set={set}
            clear={clearOverride}
            hint={sourceHint(actuals, annualized, "federalWithheld", "paychecks")}
            stacked
          />
          <MoneyRow
            label="California withheld"
            field="stateWithheld"
            inputs={inputs}
            baseline={baseline}
            overrides={overrides}
            set={set}
            clear={clearOverride}
            hint={sourceHint(actuals, annualized, "stateWithheld", "paychecks")}
            stacked
          />
          <MoneyRow
            label="Federal estimates paid"
            field="federalEstimatedPaid"
            inputs={inputs}
            baseline={baseline}
            overrides={overrides}
            set={set}
            clear={clearOverride}
            stacked
          />
          <MoneyRow
            label="California estimates paid"
            field="stateEstimatedPaid"
            inputs={inputs}
            baseline={baseline}
            overrides={overrides}
            set={set}
            clear={clearOverride}
            stacked
          />
        </div>
        {actuals.estimatedPaymentCandidates.length > 0 && (
          <div className="px-4 pb-4">
            <p className="text-[11px] font-semibold text-muted mb-1">
              Direct tax payments found in your books
            </p>
            <div className="space-y-0.5">
              {actuals.estimatedPaymentCandidates.map((p) => (
                <p key={p.id} className="text-[11px] text-faint truncate">
                  {fmtDate(p.date)} · {money(p.amount)} · {p.payee}
                </p>
              ))}
            </div>
          </div>
        )}
      </Card>

      {/* ── The breakdown ────────────────────────────────────────────────── */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <Card title="Federal" subtitle={`Form 1040 · ${money(result.totalFederalTax)}`}>
          <div className="p-4 text-sm space-y-1.5">
            <Line label="Total income" value={money(result.totalIncome)} />
            <Line label="Adjustments" value={`− ${money(result.adjustments)}`} />
            <Line label="Adjusted gross income" value={money(result.agi)} strong />
            <Line
              label={`${result.usedItemized ? "Itemized" : "Standard"} deduction`}
              value={`− ${money(result.deductionUsed)}`}
            />
            {result.extraDeductionTotal > 0 && (
              <Line label="Temporary deductions" value={`− ${money(result.extraDeductionTotal)}`} />
            )}
            {result.qbiDeduction > 0 && (
              <Line label="Business income deduction (QBI)" value={`− ${money(result.qbiDeduction)}`} />
            )}
            <Line label="Taxable income" value={money(result.taxableIncome)} strong />
            <div className="h-px bg-border my-2" />
            <Line label="Income tax" value={money(result.ordinaryTax)} />
            {result.capitalGainsTax > 0 && (
              <Line label="Capital gains tax" value={money(result.capitalGainsTax)} />
            )}
            {result.selfEmploymentTax > 0 && (
              <Line
                label="Self-employment tax"
                value={money(result.selfEmploymentTax)}
                note="15.3% on business profit — the big one people forget"
              />
            )}
            {result.additionalMedicareTax > 0 && (
              <Line label="Extra Medicare tax" value={money(result.additionalMedicareTax)} />
            )}
            {result.netInvestmentIncomeTax > 0 && (
              <Line label="Investment income tax" value={money(result.netInvestmentIncomeTax)} />
            )}
            {result.federalCredits > 0 && (
              <Line label="Credits" value={`− ${money(result.federalCredits)}`} />
            )}
            <Line label="Total federal tax" value={money(result.totalFederalTax)} strong />
            <Line label="Paid in" value={`− ${money(result.federalPayments)}`} />
            <Line
              label={result.federalBalance > 0 ? "Federal balance due" : "Federal refund"}
              value={money(Math.abs(result.federalBalance))}
              tone={result.federalBalance > 0 ? "neg" : "pos"}
              strong
            />
          </div>
        </Card>

        <Card title="California" subtitle={`Form 540 · ${money(result.totalStateTax)}`}>
          <div className="p-4 text-sm space-y-1.5">
            <Line label="California AGI" value={money(result.caAgi)} />
            <Line
              label={`${result.caUsedItemized ? "Itemized" : "Standard"} deduction`}
              value={`− ${money(result.caDeductionUsed)}`}
            />
            <Line label="Taxable income" value={money(result.caTaxableIncome)} strong />
            <div className="h-px bg-border my-2" />
            <Line label="Tax before credits" value={money(result.caTaxBeforeCredits)} />
            <Line label="Exemption credits" value={`− ${money(result.caExemptionCredits)}`} />
            {result.caMentalHealthTax > 0 && (
              <Line label="Mental Health Services tax" value={money(result.caMentalHealthTax)} />
            )}
            <Line label="Total California tax" value={money(result.totalStateTax)} strong />
            <Line label="Paid in" value={`− ${money(result.statePayments)}`} />
            <Line
              label={result.stateBalance > 0 ? "California balance due" : "California refund"}
              value={money(Math.abs(result.stateBalance))}
              tone={result.stateBalance > 0 ? "neg" : "pos"}
              strong
            />
            <p className="text-[11px] text-faint pt-2 leading-relaxed">
              California doesn&apos;t give you the business-income (QBI) deduction, taxes capital gains
              like regular income, and counts HSA contributions as income. That&apos;s why this number
              can look higher than you&apos;d expect.
            </p>
          </div>
        </Card>
      </div>

      {/* ── Quarterly estimates ──────────────────────────────────────────── */}
      <Card
        title="Quarterly estimated payments"
        subtitle="When to send money in so April isn't a surprise"
      >
        <div className="p-4 space-y-3">
          <div className="flex gap-1 bg-surface rounded-xl p-1 w-fit">
            {[
              { key: "safe" as const, label: "Just avoid the penalty" },
              { key: "full" as const, label: "Owe nothing in April" },
            ].map((m) => (
              <button
                key={m.key}
                onClick={() => setQuarterMode(m.key)}
                className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors ${
                  quarterMode === m.key
                    ? "bg-card text-foreground shadow-sm"
                    : "text-muted hover:text-foreground"
                }`}
              >
                {m.label}
              </button>
            ))}
          </div>

          <p className="text-xs text-faint leading-relaxed">
            {quarterMode === "safe" ? (
              <>
                The smallest payments that keep the IRS from charging you a penalty
                {priorYear ? (
                  <>
                    {" "}
                    — {pct(result.safeHarbor.federalPercentOfPriorYear, 0)} of your {priorYear.year} tax
                  </>
                ) : null}
                . You may still owe a chunk in April.
              </>
            ) : (
              <>Payments sized to cover the whole projected bill, so filing lands at roughly zero.</>
            )}
          </p>

          <div className="overflow-x-auto">
            <table className="w-full text-sm min-w-[420px]">
              <thead>
                <tr className="text-left text-xs text-muted border-b border-border">
                  <th className="py-2 pr-3 font-semibold">Due</th>
                  <th className="py-2 pr-3 font-semibold">Covers</th>
                  <th className="py-2 pr-3 font-semibold text-right">Federal</th>
                  <th className="py-2 pr-3 font-semibold text-right">California</th>
                  <th className="py-2 font-semibold text-right">Total</th>
                </tr>
              </thead>
              <tbody>
                {(quarterMode === "safe" ? result.quarters : result.quartersFullBalance).map((q) => (
                  <tr
                    key={q.label}
                    className={`border-b border-border ${q.past ? "opacity-45" : ""}`}
                  >
                    <td className="py-2 pr-3 whitespace-nowrap">
                      <span className="font-semibold text-foreground">{q.label}</span>{" "}
                      <span className="text-xs text-muted">{fmtDate(q.dueDate)}</span>
                      {q.past && <span className="text-[10px] text-faint ml-1">(passed)</span>}
                    </td>
                    <td className="py-2 pr-3 text-xs text-faint whitespace-nowrap">{q.covers}</td>
                    <td className="py-2 pr-3 text-right tabular-nums text-foreground">
                      {money(q.federal)}
                    </td>
                    <td className="py-2 pr-3 text-right tabular-nums text-foreground">
                      {q.state > 0 ? money(q.state) : "—"}
                    </td>
                    <td className="py-2 text-right tabular-nums font-semibold text-foreground">
                      {money(q.total)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="text-[11px] text-faint">
            California wants its money front-loaded — 30% in Q1, 40% in Q2, nothing in Q3, 30% in Q4.
            That&apos;s not a bug in the table. Once a due date passes, what&apos;s still owed moves onto the
            quarters left.
          </p>
        </div>
      </Card>

      {/* ── What if ──────────────────────────────────────────────────────── */}
      <Card title="What if" subtitle="Move a number and watch the tax move">
        <div className="p-4 space-y-4">
          <Slider
            label="Business profit"
            value={whatIfBusiness}
            onChange={setWhatIfBusiness}
            min={-50_000}
            max={100_000}
            step={2_500}
          />
          <Slider
            label="W-2 wages"
            value={whatIfWages}
            onChange={setWhatIfWages}
            min={-50_000}
            max={100_000}
            step={2_500}
          />
          <Slider
            label="Extra retirement contribution"
            value={whatIfRetirement}
            onChange={setWhatIfRetirement}
            min={0}
            max={30_000}
            step={1_000}
          />

          {whatIfResult ? (
            <div className="rounded-xl bg-surface p-3 space-y-1.5 text-sm">
              <Line label="Total tax" value={money(whatIfResult.combinedTax)} />
              <Line
                label="Change"
                value={`${whatIfResult.combinedTax - result.combinedTax >= 0 ? "+" : ""}${money(
                  whatIfResult.combinedTax - result.combinedTax
                )}`}
                tone={whatIfResult.combinedTax > result.combinedTax ? "neg" : "pos"}
                strong
              />
              <Line
                label={whatIfResult.combinedBalance > 0 ? "Would owe in April" : "Would get back"}
                value={money(Math.abs(whatIfResult.combinedBalance))}
                tone={whatIfResult.combinedBalance > 0 ? "neg" : "pos"}
              />
            </div>
          ) : (
            <p className="text-xs text-faint">
              Drag a slider to see what it does. Nothing here changes your saved plan.
            </p>
          )}
          {whatIfActive && (
            <button
              onClick={() => {
                setWhatIfBusiness(0);
                setWhatIfWages(0);
                setWhatIfRetirement(0);
              }}
              className="text-xs font-medium text-muted hover:text-foreground underline"
            >
              Clear
            </button>
          )}
        </div>
      </Card>

      {/* ── Multi-year outlook ───────────────────────────────────────────── */}
      <Card title="The next few years" subtitle="Same plan, grown forward through future brackets">
        <div className="p-4 space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <Slider
              label="Wage growth / year"
              value={growth.wage}
              onChange={(v) => setGrowth((g) => ({ ...g, wage: v }))}
              min={-0.1}
              max={0.2}
              step={0.005}
              percent
            />
            <Slider
              label="Business growth / year"
              value={growth.business}
              onChange={(v) => setGrowth((g) => ({ ...g, business: v }))}
              min={-0.3}
              max={0.5}
              step={0.01}
              percent
            />
            <Slider
              label="Rental growth / year"
              value={growth.rental}
              onChange={(v) => setGrowth((g) => ({ ...g, rental: v }))}
              min={-0.1}
              max={0.2}
              step={0.005}
              percent
            />
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-sm min-w-[560px]">
              <thead>
                <tr className="text-left text-xs text-muted border-b border-border">
                  <th className="py-2 pr-3 font-semibold">Year</th>
                  <th className="py-2 pr-3 font-semibold text-right">Total income</th>
                  <th className="py-2 pr-3 font-semibold text-right">Federal</th>
                  <th className="py-2 pr-3 font-semibold text-right">California</th>
                  <th className="py-2 pr-3 font-semibold text-right">Total tax</th>
                  <th className="py-2 font-semibold text-right">Effective</th>
                </tr>
              </thead>
              <tbody>
                <tr className="border-b border-border bg-surface">
                  <td className="py-2 pr-3 font-semibold text-foreground">{result.year}</td>
                  <td className="py-2 pr-3 text-right tabular-nums">{money(result.totalIncome)}</td>
                  <td className="py-2 pr-3 text-right tabular-nums">{money(result.totalFederalTax)}</td>
                  <td className="py-2 pr-3 text-right tabular-nums">{money(result.totalStateTax)}</td>
                  <td className="py-2 pr-3 text-right tabular-nums font-semibold">
                    {money(result.combinedTax)}
                  </td>
                  <td className="py-2 text-right tabular-nums">{pct(result.effectiveRate)}</td>
                </tr>
                {outlook.map((r) => (
                  <tr key={r.year} className="border-b border-border">
                    <td className="py-2 pr-3 text-foreground">
                      {r.year}
                      {!r.federalTableVerified && (
                        <span className="text-[10px] text-faint ml-1">est. brackets</span>
                      )}
                    </td>
                    <td className="py-2 pr-3 text-right tabular-nums">{money(r.totalIncome)}</td>
                    <td className="py-2 pr-3 text-right tabular-nums">{money(r.totalFederalTax)}</td>
                    <td className="py-2 pr-3 text-right tabular-nums">{money(r.totalStateTax)}</td>
                    <td className="py-2 pr-3 text-right tabular-nums font-semibold">
                      {money(r.combinedTax)}
                    </td>
                    <td className="py-2 text-right tabular-nums">{pct(r.effectiveRate)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="text-[11px] text-faint">
            Future years assume today&apos;s deductions and withholding grow with wages. Bracket
            cutoffs past the last published year are inflation-estimated, so treat later rows as a
            direction, not a number to budget to the dollar.
          </p>
        </div>
      </Card>

      <p className="text-xs text-faint italic leading-relaxed">
        This is a planning estimate, not a tax return. It skips AMT, passive-loss limits, multi-state
        income, and plenty else. Use it to decide how much to set aside and what to ask your CPA —
        then let your CPA do the filing.
      </p>
    </div>
  );
}

// ─── Banner ───────────────────────────────────────────────────────────────────

function DataQualityBanner({
  result,
  actuals,
  year,
  isFuture,
}: {
  result: TaxPlanResult;
  actuals: TaxActuals;
  year: number;
  isFuture: boolean;
}) {
  const notes: string[] = [];

  if (isFuture) {
    notes.push(
      actuals.projectedFromYear
        ? `${year} hasn't started — this is ${actuals.projectedFromYear}'s books so far, scaled up to a full year.`
        : `${year} hasn't started, and there are no books yet to build it from.`
    );
  } else if (actuals.isPartialYear) {
    notes.push(
      `Your books cover about ${Math.round(actuals.fractionOfYear * 100)}% of ${year}${
        actuals.throughDate ? ` (through ${fmtDate(actuals.throughDate)})` : ""
      }, so the income and withholding lines are scaled up to a full year.`
    );
  }
  const unposted = actuals.unpostedPaychecks;
  if (unposted.count > 0) {
    const shown = unposted.dates.slice(0, 4).map(fmtDate).join(", ");
    const more = unposted.dates.length > 4 ? ` and ${unposted.dates.length - 4} more` : "";
    notes.push(
      `Paychecks on ${shown}${more} have no posted pay stub, so wages count their take-home pay instead of gross and their tax withheld is missing. Post those stubs on Pay & Income to fix both.`
    );
  }
  if (!result.federalTableVerified) {
    notes.push(`The IRS hasn't published ${year} brackets yet — they're inflation-estimated here.`);
  }
  if (!result.stateTableVerified) {
    notes.push("California brackets are inflation-estimated; the rates themselves are exact.");
  }

  if (!notes.length) return null;

  return (
    <div className="rounded-2xl bg-warn/10 border border-warn/30 p-3.5">
      <p className="text-xs font-semibold text-warn mb-1">Worth knowing about these numbers</p>
      <ul className="text-xs text-warn space-y-0.5 list-disc list-inside">
        {notes.map((n) => (
          <li key={n}>{n}</li>
        ))}
      </ul>
    </div>
  );
}

// ─── Small pieces ─────────────────────────────────────────────────────────────

function Card({
  title,
  subtitle,
  children,
}: {
  title: string;
  subtitle?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="bg-card rounded-2xl border border-border shadow-sm overflow-hidden">
      <div className="px-4 py-2.5 bg-surface border-b border-border">
        <h2 className="text-sm font-semibold text-foreground">{title}</h2>
        {subtitle && <p className="text-[11px] text-faint mt-0.5">{subtitle}</p>}
      </div>
      {children}
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <p className="text-[10px] font-semibold uppercase tracking-wider text-faint">{label}</p>
      <p className="text-sm font-bold text-foreground tabular-nums">{value}</p>
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="block text-[11px] font-medium text-muted mb-1">{label}</span>
      {children}
    </label>
  );
}

function Line({
  label,
  value,
  strong,
  tone,
  note,
}: {
  label: string;
  value: string;
  strong?: boolean;
  tone?: "pos" | "neg";
  note?: string;
}) {
  const color = tone === "pos" ? "text-pos" : tone === "neg" ? "text-neg" : "text-foreground";
  return (
    <div>
      <div className="flex items-baseline justify-between gap-3">
        <span className={`${strong ? "font-semibold" : ""} ${strong ? color : "text-muted"} text-sm`}>
          {label}
        </span>
        <span className={`tabular-nums text-sm ${strong ? `font-semibold ${color}` : color}`}>
          {value}
        </span>
      </div>
      {note && <p className="text-[11px] text-faint">{note}</p>}
    </div>
  );
}

function Total({ label, value }: { label: string; value: number }) {
  return (
    <div className="flex items-baseline justify-between pt-2 border-t border-border">
      <span className="text-sm font-semibold text-foreground">{label}</span>
      <span className="text-sm font-bold text-foreground tabular-nums">{money(value)}</span>
    </div>
  );
}

/** An editable money line that remembers whether it's still tracking the books. */
function MoneyRow({
  label,
  field,
  inputs,
  baseline,
  overrides,
  set,
  clear,
  hint,
  warn,
  stacked,
}: {
  label: string;
  field: keyof TaxPlanInputs;
  inputs: TaxPlanInputs;
  baseline: TaxPlanInputs;
  overrides: Set<string>;
  set: <K extends keyof TaxPlanInputs>(k: K, v: TaxPlanInputs[K]) => void;
  clear: (k: keyof TaxPlanInputs) => void;
  hint?: string;
  warn?: boolean;
  stacked?: boolean;
}) {
  const overridden = overrides.has(field as string);
  const value = Number(inputs[field] ?? 0);
  const bookValue = Number(baseline[field] ?? 0);

  return (
    <div className={stacked ? "" : "space-y-1"}>
      <div
        className={
          stacked ? "space-y-1" : "flex items-center justify-between gap-3 flex-wrap sm:flex-nowrap"
        }
      >
        <div className="min-w-0">
          <span className="text-sm text-foreground">{label}</span>
          {overridden && (
            <button
              onClick={() => clear(field)}
              title={`Back to ${money(bookValue)} from your books`}
              className="ml-1.5 text-[10px] font-medium text-emerald-700 hover:underline"
            >
              edited · undo
            </button>
          )}
        </div>
        <div className="flex items-center gap-1 shrink-0">
          <span className="text-muted text-sm">$</span>
          <input
            type="number"
            inputMode="decimal"
            value={Number.isFinite(value) ? Math.round(value) : 0}
            onChange={(e) => set(field, Number(e.target.value) as TaxPlanInputs[typeof field])}
            className={`w-32 text-sm text-right px-2 py-1 rounded-lg bg-surface border tabular-nums text-foreground ${
              overridden ? "border-emerald-500/60" : "border-border"
            }`}
          />
        </div>
      </div>
      {hint && (
        <p className={`text-[11px] ${warn ? "text-warn" : "text-faint"} leading-snug`}>{hint}</p>
      )}
    </div>
  );
}

function NumberField({
  label,
  value,
  onChange,
  step = 100,
  plain,
}: {
  label: string;
  value: number;
  onChange: (v: number) => void;
  step?: number;
  plain?: boolean;
}) {
  return (
    <Field label={label}>
      <div className="flex items-center gap-1">
        {!plain && <span className="text-muted text-sm">$</span>}
        <input
          type="number"
          inputMode="decimal"
          step={step}
          value={Math.round(value)}
          onChange={(e) => onChange(Number(e.target.value))}
          className="w-full text-sm px-2 py-1.5 rounded-lg bg-surface border border-border text-foreground tabular-nums"
        />
      </div>
    </Field>
  );
}

function Slider({
  label,
  value,
  onChange,
  min,
  max,
  step,
  percent,
}: {
  label: string;
  value: number;
  onChange: (v: number) => void;
  min: number;
  max: number;
  step: number;
  percent?: boolean;
}) {
  return (
    <div>
      <div className="flex items-baseline justify-between mb-1">
        <span className="text-[11px] font-medium text-muted">{label}</span>
        <span className="text-xs font-semibold text-foreground tabular-nums">
          {percent ? pct(value) : `${value >= 0 ? "+" : ""}${money(value)}`}
        </span>
      </div>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        className="w-full accent-emerald-600"
      />
    </div>
  );
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

/** Layer the saved plan over the books-derived baseline, override by override. */
function mergeSaved(
  baseline: TaxPlanInputs,
  saved: Partial<TaxPlanInputs> | null,
  overrides: string[]
): TaxPlanInputs {
  if (!saved) return baseline;
  const merged: TaxPlanInputs = { ...baseline };

  // Settings aren't ledger-derived, so they always come from the saved plan —
  // filing status shouldn't snap back to the default just because the user
  // never "overrode" a number.
  const alwaysRestore: (keyof TaxPlanInputs)[] = [
    "filingStatus",
    "dependentsUnder17",
    "otherDependents",
    "deductionMode",
    "qbiEligible",
    "rentalQualifiesForQbi",
    "inflationRate",
    "seniorCount",
  ];
  for (const k of alwaysRestore) {
    if (saved[k] !== undefined) (merged[k] as unknown) = saved[k];
  }
  for (const k of overrides) {
    const key = k as keyof TaxPlanInputs;
    if (saved[key] !== undefined) (merged[key] as unknown) = saved[key];
  }
  // Hand-entered lines the ledger never fills stay put even without an explicit
  // override flag, so a saved value can't silently reset to zero.
  const manualOnly: (keyof TaxPlanInputs)[] = [
    "spouseW2Wages",
    "longTermCapitalGains",
    "otherIncome",
    "traditionalIra",
    "selfEmployedHealthInsurance",
    "studentLoanInterest",
    "otherAdjustments",
    "mortgageInterest",
    "medicalExpenses",
    "otherItemized",
    "tipIncome",
    "overtimeIncome",
    "carLoanInterest",
    "otherFederalCredits",
  ];
  for (const k of manualOnly) {
    if (saved[k] !== undefined) (merged[k] as unknown) = saved[k];
  }
  return merged;
}

/** "$47,712 so far, scaled to $73,000" — shows the annualizing in plain sight. */
function sourceHint(
  actuals: TaxActuals,
  annualized: TaxActuals,
  key: keyof TaxActuals,
  source: string
): string | undefined {
  const raw = Number(actuals[key] ?? 0);
  if (!raw) return undefined;
  if (!actuals.isPartialYear) return `${money(raw)} from ${source}`;
  const full = Number(annualized[key] ?? annualize(raw, actuals.fractionOfYear));
  return `${money(raw)} from ${source} so far · scaled to ${money(full)} for the year`;
}
