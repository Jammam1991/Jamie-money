import { Suspense } from "react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { BackButton } from "@/components/BackButton";
import { TaxTranscriptReader } from "@/components/TaxTranscriptReader";
import { CpaPrep } from "@/components/tax/CpaPrep";
import { TaxLensBar } from "@/components/tax/TaxLensBar";
import { TaxPlanner } from "@/components/tax/TaxPlanner";
import { readTaxLens, taxLensQuery, type PnlLens } from "@/lib/pnl-lens";
import { annualizeActuals, defaultCpaYear, defaultInputsFromActuals } from "@/lib/tax-actuals";
import { loadPriorYearFromTranscript, loadTaxActuals } from "@/lib/tax-actuals-server";
import { calculateTaxPlan } from "@/lib/tax-engine";
import {
  listTaxDocuments,
  listTaxFilingResults,
  listTaxNotes,
  loadTaxPlan,
} from "@/lib/tax-center-actions";
import { nowPacific, todayLocalISO } from "@/lib/date-utils";

type SearchParams = {
  year?: string;
  tab?: string;
  /** The three P&L lenses. FED is ON unless `fed=show` — see `readTaxLens`. */
  fed?: string;
  mistakes?: string;
  trim?: string;
};

type TaxTx = {
  id: string;
  date: string;
  payee: string | null;
  category: string | null;
  amount: number;
  account: string | null;
  notes: string | null;
};

const TABS = [
  { key: "planner", label: "Planner" },
  { key: "cpa", label: "CPA Prep" },
  { key: "flagged", label: "Flagged" },
  { key: "history", label: "Transcripts" },
] as const;

async function getTaxTransactions(year?: number): Promise<TaxTx[]> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return [];
  let qb = supabase
    .from("transactions")
    .select("id, date, payee, category, amount, account, notes")
    .eq("user_id", user.id)
    .eq("tax_flagged", true)
    .order("date", { ascending: false });
  if (year) {
    qb = qb.gte("date", `${year}-01-01`).lte("date", `${year}-12-31`);
  }
  const { data } = await qb;
  return (data ?? []) as TaxTx[];
}

async function getFlaggedYears(): Promise<number[]> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return [];
  const { data } = await supabase
    .from("transactions")
    .select("date")
    .eq("user_id", user.id)
    .eq("tax_flagged", true)
    .order("date", { ascending: false });
  const years = [...new Set((data ?? []).map((r) => Number((r.date as string).slice(0, 4))))];
  return years.sort((a, b) => b - a);
}

function fmt(n: number) {
  return n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function fmtSign(n: number) {
  return (n < 0 ? "-$" : "$") + fmt(Math.abs(n));
}

/** The lens as `loadTaxActuals` wants it. Mirrors the Global page's helper. */
function lensOpts(lens: PnlLens) {
  return { hideFed: lens.noFed, noMistakes: lens.noMistakes, slim: lens.slim };
}

export default async function PersonalTaxPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  const sp = await searchParams;
  const tab = TABS.some((t) => t.key === sp.tab) ? sp.tab! : "planner";
  // The planner adds the gym's profit to the personal picture, so it makes the
  // same three cuts the P&L does — FED already on, since that is the cut the
  // return is filed against.
  const lens = readTaxLens(sp);
  const lensQs = taxLensQuery(lens);

  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  // California's clock, as Business Tax already used. On UTC, the evening of
  // a quarterly due date counted that payment as already past, and Dec 31
  // evening jumped the default year ahead.
  const today = nowPacific();
  const currentYear = today.getFullYear();
  const yearParam = sp.year ? parseInt(sp.year) : undefined;
  // Planning is forward-looking, so the year list runs two back through four
  // ahead. `undefined` on the flagged tab still means "all years".
  const planYears = Array.from({ length: 7 }, (_, i) => currentYear - 2 + i);
  const filedResults = await listTaxFilingResults();
  const filedYears = new Set(filedResults.map((r) => r.tax_year));
  const planYear = yearParam && planYears.includes(yearParam) ? yearParam : defaultCpaYear(today, filedYears);

  return (
    <div className="p-4 sm:p-6 space-y-5 max-w-5xl">
      <div>
        <BackButton />
        <h1 className="text-xl sm:text-2xl font-bold text-foreground">Tax Center</h1>
        <p className="text-xs text-faint mt-0.5">
          See what you&apos;ll owe before it&apos;s due, and keep everything your CPA will ask for in
          one place.
        </p>
      </div>

      <div className="flex gap-1 bg-surface rounded-xl p-1 w-fit overflow-x-auto">
        {TABS.map(({ key, label }) => (
          <Link
            key={key}
            href={`/personal/tax?tab=${key}${yearParam ? `&year=${yearParam}` : ""}`}
            className={`px-3.5 py-1.5 rounded-lg text-sm font-medium transition-colors whitespace-nowrap ${
              tab === key ? "bg-card text-foreground shadow-sm" : "text-muted hover:text-foreground"
            }`}
          >
            {label}
          </Link>
        ))}
      </div>

      {/* Only the planner is priced off the books; the other tabs are lists. */}
      {tab === "planner" && <TaxLensBar />}

      {tab === "planner" && (
        <Suspense
          key={`${planYear}-${lensQs}`}
          fallback={<p className="text-sm text-faint">Crunching the numbers…</p>}
        >
          <PlannerTab year={planYear} years={planYears} today={today} lens={lens} lensQs={lensQs} />
        </Suspense>
      )}

      {tab === "cpa" && (
        <Suspense fallback={<p className="text-sm text-faint">Loading…</p>}>
          <CpaTab year={planYear} years={planYears} />
        </Suspense>
      )}

      {tab === "flagged" && <FlaggedTab year={yearParam} />}

      {tab === "history" && (
        <Suspense fallback={<p className="text-sm text-faint">Loading…</p>}>
          <TaxTranscriptReader />
        </Suspense>
      )}
    </div>
  );
}

// ─── Planner ──────────────────────────────────────────────────────────────────

async function PlannerTab({
  year,
  years,
  today,
  lens,
  lensQs,
}: {
  year: number;
  years: number[];
  today: Date;
  lens: PnlLens;
  lensQs: string;
}) {
  // Last year's books are read either way — a transcript still only carries the
  // federal figure, so the CA number is always derived from them.
  const [actuals, saved, priorTranscript, prevActuals] = await Promise.all([
    loadTaxActuals(year, today, lensOpts(lens)),
    loadTaxPlan("personal", year),
    loadPriorYearFromTranscript(year - 1),
    loadTaxActuals(year - 1, today, lensOpts(lens)),
  ]);
  const annualized = annualizeActuals(actuals);

  // Safe harbor needs last year's tax. A filed IRS transcript is the real
  // number; without one, fall back to running the planner over last year's
  // books so the floor isn't just zero.
  let priorYear = priorTranscript;
  if (!priorYear || !priorYear.federalTax) {
    const prev = calculateTaxPlan(defaultInputsFromActuals(prevActuals), today);
    priorYear = {
      year: year - 1,
      agi: priorTranscript?.agi || prev.agi,
      federalTax: priorTranscript?.federalTax || prev.totalFederalTax,
      stateTax: prev.totalStateTax,
      fromTranscript: false,
    };
  } else {
    // Transcripts are federal-only, so derive the CA figure the same way.
    const prev = calculateTaxPlan(defaultInputsFromActuals(prevActuals), today);
    priorYear = { ...priorYear, stateTax: prev.totalStateTax };
  }

  return (
    <TaxPlanner
      side="personal"
      year={year}
      years={years}
      actuals={actuals}
      annualized={annualized}
      savedInputs={saved?.inputs ?? null}
      savedOverrides={saved?.overrides ?? []}
      savedAt={saved?.updatedAt ?? null}
      priorYear={priorYear}
      lensQs={lensQs}
      today={todayLocalISO()}
    />
  );
}

// ─── CPA prep ─────────────────────────────────────────────────────────────────

async function CpaTab({ year, years }: { year: number; years: number[] }) {
  const [notes, documents] = await Promise.all([
    listTaxNotes("personal", year),
    listTaxDocuments("personal", year),
  ]);

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2 flex-wrap">
        <span className="text-xs font-medium text-muted">Tax year:</span>
        {years.map((y) => (
          <Link
            key={y}
            href={`/personal/tax?tab=cpa&year=${y}`}
            className={`px-2.5 py-1 rounded-lg text-xs font-medium transition-colors ${
              y === year ? "bg-emerald-600 text-white" : "bg-surface text-muted hover:text-foreground"
            }`}
          >
            {y}
          </Link>
        ))}
      </div>
      <CpaPrep side="personal" year={year} notes={notes} documents={documents} />
    </div>
  );
}

// ─── Flagged transactions ─────────────────────────────────────────────────────

async function FlaggedTab({ year }: { year?: number }) {
  const [txs, years] = await Promise.all([getTaxTransactions(year), getFlaggedYears()]);

  const totalDebit = txs.filter((t) => t.amount < 0).reduce((s, t) => s + t.amount, 0);
  const totalCredit = txs.filter((t) => t.amount > 0).reduce((s, t) => s + t.amount, 0);

  return (
    <>
      <div className="flex items-center gap-2 flex-wrap">
        <span className="text-xs font-medium text-muted">Year:</span>
        <Link
          href="/personal/tax?tab=flagged"
          className={`px-2.5 py-1 rounded-lg text-xs font-medium transition-colors ${
            !year ? "bg-emerald-600 text-white" : "bg-surface text-muted hover:text-foreground"
          }`}
        >
          All
        </Link>
        {years.map((y) => (
          <Link
            key={y}
            href={`/personal/tax?tab=flagged&year=${y}`}
            className={`px-2.5 py-1 rounded-lg text-xs font-medium transition-colors ${
              year === y ? "bg-emerald-600 text-white" : "bg-surface text-muted hover:text-foreground"
            }`}
          >
            {y}
          </Link>
        ))}
      </div>

      {txs.length > 0 && (
        <div className="grid grid-cols-3 gap-3 mt-4">
          <div className="bg-surface rounded-xl p-3">
            <p className="text-[10px] font-medium text-faint uppercase tracking-wide">Total Flagged</p>
            <p className="text-lg font-bold text-foreground mt-0.5">{txs.length}</p>
            <p className="text-xs text-faint">transactions</p>
          </div>
          <div className="bg-neg/10 rounded-xl p-3">
            <p className="text-[10px] font-medium text-neg uppercase tracking-wide">Expenses</p>
            <p className="text-lg font-bold text-neg mt-0.5">{fmtSign(totalDebit)}</p>
            <p className="text-xs text-neg">debit total</p>
          </div>
          <div className="bg-pos/10 rounded-xl p-3">
            <p className="text-[10px] font-medium text-pos uppercase tracking-wide">Income / Credits</p>
            <p className="text-lg font-bold text-pos mt-0.5">{fmtSign(totalCredit)}</p>
            <p className="text-xs text-pos">credit total</p>
          </div>
        </div>
      )}

      {txs.length === 0 ? (
        <div className="text-center py-16 text-faint">
          <svg className="w-10 h-10 mx-auto mb-3 text-faint" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5}
              d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
          </svg>
          <p className="text-sm font-medium">No tax-flagged transactions</p>
          <p className="text-xs mt-1">
            {year
              ? `None flagged for ${year}.`
              : "Tap the green ⊕ icon on any transaction to flag it for CPA review."}
          </p>
        </div>
      ) : (
        <div className="bg-card rounded-xl border border-border overflow-hidden mt-4">
          <table className="w-full text-sm">
            <thead>
              <tr className="bg-surface border-b border-border">
                <th className="text-left px-4 py-2.5 text-xs font-semibold text-muted">Date</th>
                <th className="text-left px-4 py-2.5 text-xs font-semibold text-muted">Payee</th>
                <th className="text-left px-4 py-2.5 text-xs font-semibold text-muted hidden sm:table-cell">Category</th>
                <th className="text-left px-4 py-2.5 text-xs font-semibold text-muted hidden md:table-cell">Account</th>
                <th className="text-right px-4 py-2.5 text-xs font-semibold text-muted">Amount</th>
              </tr>
            </thead>
            <tbody>
              {txs.map((t) => (
                <tr key={t.id} className="border-b border-border hover:bg-surface transition-colors">
                  <td className="px-4 py-2.5 text-muted text-xs whitespace-nowrap">{t.date}</td>
                  <td className="px-4 py-2.5 font-medium text-foreground max-w-[180px] truncate">
                    {t.payee ?? "—"}
                    {t.notes && (
                      <p className="text-[10px] text-faint font-normal truncate">{t.notes}</p>
                    )}
                  </td>
                  <td className="px-4 py-2.5 text-muted text-xs hidden sm:table-cell max-w-[140px] truncate">
                    {t.category ? t.category.split(":").pop() : "—"}
                  </td>
                  <td className="px-4 py-2.5 text-faint text-xs hidden md:table-cell max-w-[120px] truncate">
                    {t.account ?? "—"}
                  </td>
                  <td className={`px-4 py-2.5 text-right font-semibold whitespace-nowrap ${
                    t.amount < 0 ? "text-foreground" : "text-pos"
                  }`}>
                    {t.amount < 0 ? "-" : "+"}${fmt(Math.abs(t.amount))}
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="bg-surface border-t border-border">
                <td colSpan={4} className="px-4 py-2.5 text-xs font-semibold text-muted">
                  Net ({txs.length} transactions)
                </td>
                <td className={`px-4 py-2.5 text-right font-bold ${
                  totalDebit + totalCredit < 0 ? "text-neg" : "text-pos"
                }`}>
                  {fmtSign(totalDebit + totalCredit)}
                </td>
              </tr>
            </tfoot>
          </table>
        </div>
      )}

      <p className="text-xs text-faint mt-3">
        To flag a transaction: open Transactions, find the row, and tap the green{" "}
        <span className="inline-block w-3.5 h-3.5 rounded-full bg-pos/10 text-pos text-center font-bold leading-3.5">+</span>{" "}
        icon next to the flag.
      </p>
    </>
  );
}
