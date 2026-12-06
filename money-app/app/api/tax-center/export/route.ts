import { NextRequest, NextResponse } from "next/server";
import { authenticateRequest } from "@/lib/api-auth";
import { jsonError, resolveUserId } from "@/lib/api-helpers";
import { compareFilingOptions, type GlobalTaxInputs, type TaxpayerInputs } from "@/lib/tax-filing-compare";
import type { TaxPlanResult } from "@/lib/tax-engine";
import { annualizeActuals, transcriptFederalTax } from "@/lib/tax-actuals";
import { loadTaxActuals } from "@/lib/tax-actuals-server";
import { seedFromBooks } from "@/lib/tax-seed-from-books";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// GET /api/tax-center/export
//
// Read-only export of a tax year's whole story — how it was filed, where the
// income came from, what was deducted, what the tax worked out to, and what
// came back as a refund — for external apps (jamie-money's Tax Center) to
// read via API key. Mirrors the session/api-key dual auth used by
// /api/debt/export.
//
// The "Filed" tab on /global/tax supplies the hand-entered record — taxes
// paid, Jamie's income, and the refunds with their splits. The breakdown
// around it comes from the best source that year has, in this order, reported
// back as `breakdown.source`:
//
//   1. "transcript" — the IRS transcript Chris uploaded for that year. Real
//      filed figures and the real filing status, straight off the return the
//      IRS processed. Federal only; California never appears on one.
//   2. "baseline" — that year's saved Filing-strategy scenario, run back
//      through the tax engine. Chris's real numbers, frozen when he saved
//      them, so a closed year doesn't drift because a transaction got
//      recategorized in 2026.
//   3. "books" — built from the ledger for that year the same way the Global
//      Tax Center seeds a new baseline. Covers years Chris never opened that
//      page for, which would otherwise export with nothing but a refund.
//
// Only (1) is real. (2) and (3) set `breakdown.estimated`, and in both cases
// Jamie's side carries only her income — no deductions or withholding of her
// own are on file — so the household figures lean on Chris's return shape.
// `filedAs.certain` is true only for (1); otherwise it follows the baseline's
// married-on-December-31 box, which is the test the IRS keys status off.
//
// Response shape is additive-only: `refundAmount` / `refundUsedFor` are the
// original flattened scalars and stay for any consumer still reading them,
// alongside the structured `refunds` array that supersedes them.
export async function GET(req: NextRequest) {
  const auth = await authenticateRequest(req);
  if (!auth.ok) return auth.response;

  const userId = await resolveUserId(auth, req);
  if (userId instanceof NextResponse) return userId;

  const [resultsRes, refundsRes, scenariosRes, transcriptsRes] = await Promise.all([
    auth.supabase
      .from("tax_filing_results")
      .select("tax_year, taxes_paid, jamie_income, updated_at")
      .eq("user_id", userId)
      .order("tax_year", { ascending: false }),
    auth.supabase
      .from("tax_filing_refunds")
      .select("id, tax_year, refund_type, amount, sort_order, tax_filing_refund_allocations(amount, destination, description, sort_order)")
      .eq("user_id", userId)
      .order("sort_order"),
    auth.supabase
      .from("tax_scenarios")
      .select("tax_year, inputs")
      .eq("user_id", userId)
      .eq("is_baseline", true),
    auth.supabase
      .from("tax_transcripts")
      .select("tax_year, data")
      .eq("user_id", userId),
  ]);

  if (resultsRes.error) return jsonError(resultsRes.error.message, 500);

  // A saved baseline per year. Missing for a year Chris never opened the
  // Filing strategy tab for — that year's breakdown is skipped rather than
  // failing the export.
  const baselineByYear = new Map<number, GlobalTaxInputs>();
  if (!scenariosRes.error) {
    for (const row of scenariosRes.data ?? []) {
      baselineByYear.set(row.tax_year as number, row.inputs as unknown as GlobalTaxInputs);
    }
  }

  // Refund tables may not exist yet on a fresh database (run
  // supabase/tax_filing_refunds.sql) — degrade to no refund data rather than
  // failing the whole export.
  const refundsByYear = new Map<number, ExportRefund[]>();
  if (!refundsRes.error) {
    for (const row of refundsRes.data ?? []) {
      const list = refundsByYear.get(row.tax_year) ?? [];
      list.push({
        type: row.refund_type,
        amount: Number(row.amount),
        allocations: (row.tax_filing_refund_allocations ?? [])
          .slice()
          .sort((a, b) => a.sort_order - b.sort_order)
          .map((a) => ({
            amount: Number(a.amount),
            destination: a.destination,
            description: a.description ?? null,
          })),
      });
      refundsByYear.set(row.tax_year, list);
    }
  }

  // Transcripts are keyed loose (the reader stores whatever it parsed off the
  // PDF), so every field is pulled through `num()` rather than trusted.
  const transcriptByYear = new Map<number, Record<string, unknown>>();
  if (!transcriptsRes.error) {
    for (const row of transcriptsRes.data ?? []) {
      if (row.data) transcriptByYear.set(row.tax_year as number, row.data as Record<string, unknown>);
    }
  }

  const rows = resultsRes.data ?? [];
  const rowByYear = new Map(rows.map((r) => [r.tax_year as number, r]));

  // A year appears in the export the moment ANY source has something to say
  // about it — a Filed record, a saved baseline, a transcript — plus a
  // forward-looking window so an unfiled future year still shows a projection
  // instead of not existing until Chris fills something in. Same 6-year span
  // (last year through 4 ahead) the Global Tax page itself plans across.
  const today = new Date();
  const currentYear = today.getUTCFullYear();
  const forwardYears = Array.from({ length: 6 }, (_, i) => currentYear - 1 + i);
  const allYears = new Set<number>([
    ...rowByYear.keys(),
    ...baselineByYear.keys(),
    ...transcriptByYear.keys(),
    ...forwardYears,
  ]);

  // The ledger fallback runs one year at a time and pages every transaction in
  // that year, so it only runs for years that actually need it — a year with a
  // transcript or a saved baseline never touches it. A future year nobody has
  // touched yet just comes back empty rather than erroring.
  const needBooks = [...allYears].filter((y) => !transcriptByYear.has(y) && !baselineByYear.has(y));

  const booksByYear = new Map<number, GlobalTaxInputs>();
  await Promise.all(
    needBooks.map(async (year) => {
      try {
        // The real date, not Dec 31 of `year`: passing Dec 31 made the current
        // year look 99.7% done, so nine months of books went out as a full
        // year, and a future year read as started with nothing in it.
        const actuals = await loadTaxActuals(year, today, {
          as: { supabase: auth.supabase, userId },
        });
        // Prior-year figures only drive safe-harbor, which this endpoint
        // doesn't expose — so they're left at zero rather than paying for a
        // second full year of ledger reads to fill them in.
        booksByYear.set(
          year,
          seedFromBooks(year, annualizeActuals(actuals), { federalTax: 0, stateTax: 0, agi: 0 })
        );
      } catch {
        // A year the ledger can't answer for just falls through to no
        // breakdown, rather than failing the whole export.
      }
    })
  );

  return NextResponse.json({
    results: [...allYears].sort((a, b) => b - a).map((year) => {
      const r = rowByYear.get(year) ?? null;
      const refunds = refundsByYear.get(year) ?? [];
      const jamieIncome = r?.jamie_income != null ? Number(r.jamie_income) : null;

      const transcript = transcriptByYear.get(year);
      const inputs = baselineByYear.get(year) ?? booksByYear.get(year);

      // The comparison always comes from the modelled inputs — a transcript is
      // one filed return and can't say what the other shape would have cost.
      const story = inputs ? buildStory(inputs, jamieIncome, year) : null;
      const fromTranscript = transcript ? buildFromTranscript(transcript, jamieIncome) : null;

      // The old flattened pair, still sent so nothing that reads it breaks.
      const refundTotal = refunds.reduce((sum, x) => sum + x.amount, 0);
      const allocationParts = refunds.flatMap((x) =>
        x.allocations.map((a) => `${a.destination} (${fmtMoney(a.amount)})`)
      );

      return {
        year,
        // A year with no Filed record at all (a pure projection) has never
        // been hand-entered — false, not just null, so a consumer can tell
        // "not filed yet" apart from "filed with a $0 figure."
        filed: r != null,
        taxesPaid: r?.taxes_paid != null ? Number(r.taxes_paid) : null,
        refundAmount: refunds.length ? refundTotal : null,
        refundUsedFor: allocationParts.length ? allocationParts.join(", ") : null,
        refunds,
        jamieIncome,
        chrisIncome: fromTranscript?.chrisIncome ?? story?.chrisIncome ?? null,
        mfjTax: story?.mfjTax ?? null,
        singleTax: story?.singleTax ?? null,
        filedAs: fromTranscript?.filedAs ?? story?.filedAs ?? null,
        breakdown:
          fromTranscript?.breakdown ??
          (story?.breakdown
            ? {
                ...story.breakdown,
                source: baselineByYear.has(year) ? ("baseline" as const) : ("books" as const),
              }
            : null),
        updatedAt: r?.updated_at ?? null,
      };
    }),
  });
}

type ExportRefund = {
  type: string;
  amount: number;
  allocations: Array<{ amount: number; destination: string; description: string | null }>;
};

type Line = { label: string; amount: number; note?: string };

function sumIncome(t: TaxpayerInputs): number {
  return (
    Number(t.w2Wages ?? 0) +
    Number(t.businessNetProfit ?? 0) +
    Number(t.rentalNetIncome ?? 0) +
    Number(t.interestDividends ?? 0) +
    Number(t.longTermCapitalGains ?? 0) +
    Number(t.otherIncome ?? 0)
  );
}

/** Only the income lines that actually carry money, in plain words. */
function incomeLines(t: TaxpayerInputs): Line[] {
  return (
    [
      { label: "Business profit", amount: Number(t.businessNetProfit ?? 0) },
      { label: "Wages", amount: Number(t.w2Wages ?? 0) },
      { label: "Rental income", amount: Number(t.rentalNetIncome ?? 0) },
      { label: "Interest & dividends", amount: Number(t.interestDividends ?? 0) },
      { label: "Investment gains", amount: Number(t.longTermCapitalGains ?? 0) },
      { label: "Other income", amount: Number(t.otherIncome ?? 0) },
    ] satisfies Line[]
  ).filter((l) => l.amount !== 0);
}

/** Above-the-line adjustments, which come off before AGI. */
function adjustmentLines(t: TaxpayerInputs): Line[] {
  return (
    [
      { label: "Retirement contributions", amount: Number(t.retirementContribution ?? 0) },
      { label: "HSA contributions", amount: Number(t.hsaContribution ?? 0) },
      {
        label: "Self-employed health insurance",
        amount: Number(t.selfEmployedHealthInsurance ?? 0),
      },
      { label: "Student loan interest", amount: Number(t.studentLoanInterest ?? 0) },
    ] satisfies Line[]
  ).filter((l) => l.amount !== 0);
}

/**
 * Add up a filing option's returns into one set of figures. "Married filing
 * jointly" is a single return and passes straight through; the two-single
 * shape has one per person, and the year's story wants the household total.
 */
function totalReturns(results: TaxPlanResult[]): TaxPlanResult | null {
  if (results.length === 0) return null;
  if (results.length === 1) return results[0];

  const base = { ...results[0] };
  const add = (pick: (r: TaxPlanResult) => number) => results.reduce((s, r) => s + pick(r), 0);

  base.totalIncome = add((r) => r.totalIncome);
  base.adjustments = add((r) => r.adjustments);
  base.agi = add((r) => r.agi);
  base.deductionUsed = add((r) => r.deductionUsed);
  base.qbiDeduction = add((r) => r.qbiDeduction);
  base.taxableIncome = add((r) => r.taxableIncome);
  base.ordinaryTax = add((r) => r.ordinaryTax);
  base.capitalGainsTax = add((r) => r.capitalGainsTax);
  base.selfEmploymentTax = add((r) => r.selfEmploymentTax);
  base.additionalMedicareTax = add((r) => r.additionalMedicareTax);
  base.netInvestmentIncomeTax = add((r) => r.netInvestmentIncomeTax);
  base.federalCredits = add((r) => r.federalCredits);
  base.totalFederalTax = add((r) => r.totalFederalTax);
  base.totalStateTax = add((r) => r.totalStateTax);
  base.combinedTax = add((r) => r.combinedTax);
  base.combinedPayments = add((r) => r.combinedPayments);
  base.combinedBalance = add((r) => r.combinedBalance);
  base.itemizedBreakdown = results.flatMap((r) => r.itemizedBreakdown);
  base.extraDeductions = results.flatMap((r) => r.extraDeductions);
  base.usedItemized = results.some((r) => r.usedItemized);
  base.effectiveRate = base.totalIncome > 0 ? base.combinedTax / base.totalIncome : 0;

  return base;
}

/**
 * A year's whole story, rebuilt from its saved baseline: how it was filed,
 * what came in, what came off, and what the tax worked out to — plus the
 * married-vs-single comparison the page has always shown.
 *
 * Everything here is an estimate. The baseline holds Chris's real numbers for
 * the year, but Jamie's side carries only her income (no deductions or
 * withholding of her own are on file), so the household totals lean on
 * Chris's return shape.
 */
function buildStory(baseline: GlobalTaxInputs, jamieIncome: number | null, year: number) {
  const jamie: TaxpayerInputs = { ...baseline.b, w2Wages: jamieIncome ?? Number(baseline.b.w2Wages ?? 0) };
  const withJamie: GlobalTaxInputs = { ...baseline, b: jamie };
  const asOf = new Date(Date.UTC(year, 11, 31));

  const mfj = compareFilingOptions({ ...withJamie, marriedAtYearEnd: true }, asOf).find((o) => o.key === "mfj");
  const single = compareFilingOptions({ ...withJamie, marriedAtYearEnd: false }, asOf).find((o) => o.key === "single");

  // How the return was actually filed isn't recorded anywhere, so this follows
  // the baseline's "married on December 31" box — the same thing the IRS keys
  // filing status off. `certain: false` says so, and the page words it as
  // Money App's reading rather than a fact from the return itself.
  const married = baseline.marriedAtYearEnd !== false;
  const filedOption = married ? mfj : single;

  const chosen = filedOption ? totalReturns(filedOption.returns.map((r) => r.result)) : null;

  const chrisIncome = sumIncome(baseline.a);
  const jamieTotal = sumIncome(jamie);

  return {
    chrisIncome,
    mfjTax: mfj?.totalTax ?? null,
    singleTax: single?.totalTax ?? null,
    filedAs: filedOption
      ? {
          key: filedOption.key,
          label: filedOption.label,
          blurb: filedOption.blurb,
          married,
          certain: false,
        }
      : null,
    breakdown: chosen
      ? {
          estimated: true,
          income: {
            chris: incomeLines(baseline.a),
            jamie: incomeLines(jamie),
            chrisTotal: chrisIncome,
            jamieTotal,
            total: chrisIncome + jamieTotal,
          },
          adjustments: {
            lines: [...adjustmentLines(baseline.a), ...adjustmentLines(jamie)],
            total: chosen.adjustments,
          },
          agi: chosen.agi,
          deduction: {
            used: chosen.deductionUsed,
            usedItemized: chosen.usedItemized,
            lines: chosen.usedItemized
              ? chosen.itemizedBreakdown.filter((l) => l.amount !== 0)
              : [{ label: "Standard deduction", amount: chosen.deductionUsed }],
            extras: chosen.extraDeductions.filter((l) => l.amount !== 0),
            qbi: chosen.qbiDeduction,
          },
          taxableIncome: chosen.taxableIncome,
          tax: {
            lines: (
              [
                { label: "Federal income tax", amount: chosen.ordinaryTax },
                { label: "Tax on investment gains", amount: chosen.capitalGainsTax },
                { label: "Self-employment tax", amount: chosen.selfEmploymentTax },
                { label: "Extra Medicare tax", amount: chosen.additionalMedicareTax },
                { label: "Investment income tax", amount: chosen.netInvestmentIncomeTax },
                { label: "California tax", amount: chosen.totalStateTax },
              ] satisfies Line[]
            ).filter((l) => l.amount !== 0),
            credits: chosen.federalCredits,
            federal: chosen.totalFederalTax,
            state: chosen.totalStateTax,
            total: chosen.combinedTax,
          },
          paidIn: chosen.combinedPayments,
          /** Positive = still owed. Negative = refund. */
          balance: chosen.combinedBalance,
          effectiveRate: chosen.effectiveRate,
        }
      : null,
  };
}

/** What each filing status means, in the same voice as the engine's blurbs. */
const STATUS_BLURBS: Array<[RegExp, string, boolean]> = [
  [/jointly/i, "One return covering both of you — the widest brackets, and every credit stays available.", true],
  [/separately/i, "Two returns, each of you responsible only for your own tax.", true],
  [/household/i, "Head of household — better brackets for whoever keeps up a home for a child.", false],
  [/widow|surviving/i, "Surviving spouse — joint-return brackets kept on for a time after a death.", true],
  [/single/i, "One return each, filed separately as unmarried people.", false],
];

/**
 * A year straight off the IRS transcript Chris uploaded — the return as it was
 * actually processed, rather than anything this app worked out.
 *
 * Transcripts are federal only: California tax never appears on one, so the
 * state line is left at zero rather than guessed at. The transcript is also a
 * household document with no per-person split, so Chris's income is inferred
 * as whatever is left after Jamie's hand-entered figure.
 */
function buildFromTranscript(data: Record<string, unknown>, jamieIncome: number | null) {
  const num = (k: string): number => {
    const v = data[k];
    return typeof v === "number" ? v : typeof v === "string" ? Number(v) || 0 : 0;
  };
  const has = (k: string) => data[k] != null && data[k] !== "";

  const totalTax = transcriptFederalTax(data);
  // When the total IS the transcript's "Tax per return", SE tax is already
  // inside it, so the income-tax line is what's left once SE is taken out.
  const incomeTaxOnly =
    totalTax === num("incomeTax") ? num("incomeTax") - num("selfEmploymentTax") : num("incomeTax");
  const totalIncome = num("totalIncome") || num("agi");
  // Nothing usable on this transcript — fall back to the modelled sources.
  if (!totalTax && !totalIncome) return null;

  const status = typeof data.filingStatus === "string" ? data.filingStatus.trim() : "";
  const matched = STATUS_BLURBS.find(([re]) => re.test(status));

  const jamieTotal = jamieIncome ?? 0;
  const chrisTotal = Math.max(totalIncome - jamieTotal, 0);

  const payments =
    num("totalPayments") || num("federalWithheld") + num("estimatedTaxPayments");
  const balance = num("refundAmount") ? -num("refundAmount") : num("amountOwed");

  return {
    chrisIncome: chrisTotal,
    filedAs: status
      ? {
          key: "transcript",
          label: status,
          blurb: matched?.[1] ?? "The filing status the IRS has on record for this year.",
          married: matched?.[2] ?? /married|jointly|separately|widow|surviving/i.test(status),
          certain: true,
        }
      : null,
    breakdown: {
      source: "transcript" as const,
      estimated: false,
      federalOnly: true,
      income: {
        chris: chrisTotal > 0 ? [{ label: "Everything else on the return", amount: chrisTotal }] : [],
        jamie: jamieTotal > 0 ? [{ label: "Wages", amount: jamieTotal }] : [],
        chrisTotal,
        jamieTotal,
        total: totalIncome,
      },
      adjustments: {
        lines: has("adjustments")
          ? [{ label: "Adjustments to income", amount: num("adjustments") }]
          : [],
        total: num("adjustments"),
      },
      agi: num("agi"),
      deduction: {
        used: num("deductions"),
        usedItemized: false,
        lines: has("deductions") ? [{ label: "Deduction taken", amount: num("deductions") }] : [],
        extras: [],
        qbi: num("qualifiedBusinessDeduction"),
      },
      taxableIncome: num("taxableIncome"),
      tax: {
        lines: (
          [
            { label: "Federal income tax", amount: incomeTaxOnly },
            { label: "Self-employment tax", amount: num("selfEmploymentTax") },
            { label: "Alternative minimum tax", amount: num("alternativeMinimumTax") },
            { label: "Other tax", amount: num("additionalTax") },
          ] satisfies Line[]
        ).filter((l) => l.amount !== 0),
        credits: num("credits"),
        federal: totalTax,
        state: 0,
        total: totalTax,
      },
      paidIn: payments,
      balance,
      effectiveRate: totalIncome > 0 ? totalTax / totalIncome : 0,
    },
  };
}

function fmtMoney(n: number): string {
  return n.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });
}
