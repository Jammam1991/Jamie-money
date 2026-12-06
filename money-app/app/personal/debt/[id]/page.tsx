import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import {
  DEBT_TYPE_LABEL,
  accountInterestTiles,
  fmtApr,
  fmtMoney,
  fmtPayoff,
  isDebtScope,
  isDebtType,
  payoffDateString,
  projectedPayoffMonths,
  projectedTotalInterest,
  effectiveApr,
  introTerms,
  YTD_SNAPSHOT_NOTE,
  lastStatementDate,
  type DebtAccount,
  type DebtHistoryEntry,
} from "@/lib/debt";
import { loadCsvDebtInterest } from "@/lib/debt-csv-interest";
import { AccountEditToggle } from "@/components/AccountEditToggle";
import { getUserDebtSections } from "@/lib/debt-section-actions";
import { LogPaymentModal } from "@/components/LogPaymentModal";
import { CreditReportModal } from "@/components/CreditReportModal";
import { MarkPaidOffButton } from "@/components/MarkPaidOffButton";
import { CloseDebtButton, ReopenDebtButton } from "@/components/CloseDebtButton";
import { DebtHistoryChart } from "@/components/DebtHistoryChart";
import { DebtHistoryTable } from "@/components/DebtHistoryTable";
import { DebtAmortizationTable } from "@/components/DebtAmortizationTable";
import { JointToggle } from "@/components/JointToggle";
import { DebtStatements } from "@/components/DebtStatements";
import { LocalStatementScanner } from "@/components/LocalStatementScanner";
import { getSelectedPerson } from "@/lib/person";
import { DebtRatePanel } from "@/components/DebtRatePanel";
import { DebtRateTiersEditor } from "@/components/DebtRateTiersEditor";
import { DebtScenarioPanel } from "@/components/DebtScenarioPanel";
import { DebtDocuments, loadDebtDocs } from "@/components/DebtDocuments";
import { getRateTiers } from "@/lib/debt-rate-tier-actions";
import { fmtLocalDate, nowPacific, todayLocalISO } from "@/lib/date-utils";

export default async function PersonalDebtDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const { data: acctRow } = await supabase
    .from("debt_accounts")
    .select(
      "id, scope, name, type, balance, interest_rate, rate_type, intro_rate, intro_rate_expires, min_monthly_payment, opened_date, notes, plaid_account_id, section, credit_report_day, term_months, closed_at, rate_tiers",
    )
    .eq("id", id)
    .eq("user_id", user.id)
    .single();

  if (!acctRow) notFound();
  if (!isDebtScope(acctRow.scope) || !isDebtType(acctRow.type)) notFound();
  if (acctRow.scope === "business") {
    redirect(`/business/debt/${encodeURIComponent(id)}`);
  }

  const account: DebtAccount = {
    id: String(acctRow.id),
    scope: acctRow.scope,
    type: acctRow.type,
    name: String(acctRow.name ?? ""),
    balance: Number(acctRow.balance ?? 0),
    interest_rate: Number(acctRow.interest_rate ?? 0),
    rate_type: acctRow.rate_type === "variable" ? "variable" : "fixed",
    intro_rate: acctRow.intro_rate != null ? Number(acctRow.intro_rate) : null,
    intro_rate_expires: (acctRow.intro_rate_expires as string | null) ?? null,
    min_monthly_payment: Number(acctRow.min_monthly_payment ?? 0),
    opened_date: (acctRow.opened_date as string | null) ?? null,
    notes: (acctRow.notes as string | null) ?? null,
    plaid_account_id: (acctRow.plaid_account_id as string | null) ?? null,
    section: (acctRow.section as string | null) ?? null,
    credit_report_day: acctRow.credit_report_day != null ? Number(acctRow.credit_report_day) : null,
    term_months: acctRow.term_months != null ? Number(acctRow.term_months) : null,
    closed_at: (acctRow.closed_at as string | null) ?? null,
    rate_tiers: Array.isArray(acctRow.rate_tiers) ? (acctRow.rate_tiers as { label: string; apr: number; balance: number }[]) : null,
  };

  const [{ data: histData }, sections, selectedPerson, tiers, { data: otherDebtsRaw }, csvInterest, docs] =
    await Promise.all([
      supabase
        .from("debt_history")
        .select("id, account_id, date, balance, payment_made, interest_charged, note, missed_payment, created_at")
        .eq("account_id", id)
        .eq("user_id", user.id)
        .order("date", { ascending: false }),
      getUserDebtSections(),
      getSelectedPerson(),
      getRateTiers(id),
      // Candidate funding sources for a refinance — every other open debt.
      supabase
        .from("debt_accounts")
        .select("id, name")
        .eq("user_id", user.id)
        .is("closed_at", null)
        .neq("id", id)
        .order("name"),
      loadCsvDebtInterest(supabase, user.id, [account]),
      // Papers filed on the Contracts page in a folder named like this debt.
      loadDebtDocs(supabase, user.id, account.name),
    ]);

  const payoffSources = ((otherDebtsRaw ?? []) as Array<Record<string, unknown>>).map((r) => ({
    id: String(r.id ?? ""),
    name: String(r.name ?? "Account"),
  }));

  const history: DebtHistoryEntry[] = (histData ?? []).map((r) => ({
    id: String(r.id),
    account_id: String(r.account_id),
    date: String(r.date),
    balance: Number(r.balance ?? 0),
    payment_made: Number(r.payment_made ?? 0),
    interest_charged: Number(r.interest_charged ?? 0),
    note: (r.note as string | null) ?? null,
    missed_payment: Boolean(r.missed_payment),
    created_at: (r.created_at as string | null) ?? null,
  }));

  const now = nowPacific();
  // Same sources and de-duplication as the debt list's interest tiles: history
  // rows, the statement's year-to-date figure, and interest transactions.
  const tiles = accountInterestTiles(account, history, csvInterest, now);
  const hasInterestData = tiles.hasData;
  // A statement's year-to-date row is a running total, and its balance is the
  // statement's balance dated Jan 1 — it is never a point on a balance chart.
  const balanceHistory = history.filter((h) => h.note !== YTD_SNAPSHOT_NOTE);
  const statementDate = lastStatementDate(history);
  // Count real history (exclude internal YTD snapshot entries from the "has history" check)
  const hasHistory = balanceHistory.length > 0;
  // For projection, use the stored payment or fall back to 2% of balance (typical card minimum)
  const projectionPayment = account.min_monthly_payment > 0
    ? account.min_monthly_payment
    : Math.max(25, account.balance * 0.02);
  // With nothing on record, YTD is estimated from today's balance and rate, and
  // the second tile answers "what will it cost from here" under its own name.
  // A running intro (promo) rate is what accrues now; the regular rate takes
  // over when it ends. Rate tiers carry their own promo split inside the stored
  // blended rate, so they skip this.
  const intro = tiers.length === 0 ? introTerms(account, now) : undefined;
  const interestToPayoff = hasInterestData ? 0 : projectedTotalInterest(account.balance, account.interest_rate, projectionPayment, intro);
  const projectionIsEstimate = !hasInterestData && account.min_monthly_payment === 0 && account.interest_rate > 0;
  const introActive =
    account.intro_rate != null &&
    account.intro_rate_expires != null &&
    account.intro_rate_expires.slice(0, 10) > todayLocalISO();
  const introExpired =
    account.intro_rate != null &&
    account.intro_rate_expires != null &&
    account.intro_rate_expires.slice(0, 10) <= todayLocalISO();

  // Promo alert — warn 60 days before any tier or account-level promo expires
  const PROMO_ALERT_DAYS = 60;
  function daysUntil(dateStr: string): number {
    return Math.ceil(
      (new Date(dateStr + "T12:00:00").getTime() - now.getTime()) / (1000 * 60 * 60 * 24),
    );
  }
  function fmtAlertDate(dateStr: string): string {
    return fmtLocalDate(dateStr, {
      month: "short", day: "numeric", year: "numeric",
    });
  }
  const expiringTiers = tiers.filter(
    (t) => t.is_promo && t.promo_expires && daysUntil(t.promo_expires) > 0 && daysUntil(t.promo_expires) <= PROMO_ALERT_DAYS,
  );
  const introExpiringSoon =
    account.intro_rate != null &&
    account.intro_rate_expires != null &&
    daysUntil(account.intro_rate_expires) > 0 &&
    daysUntil(account.intro_rate_expires) <= PROMO_ALERT_DAYS;
  const hasPromoAlert = expiringTiers.length > 0 || introExpiringSoon;
  const months = projectedPayoffMonths(
    account.balance,
    account.interest_rate,
    account.min_monthly_payment,
    intro,
  );
  const payoffDate = months !== null && months > 0 ? payoffDateString(months, now) : null;

  // APR stat card — the stored rate. A statement import writes it together
  // with the tiers, as the interest-weighted blend; the tiers' own balances are
  // that statement's, so re-blending them here would disagree with the list.
  // While an intro rate runs, the rate that accrues now (as the list shows).
  const displayApr = intro ? effectiveApr(account, now) : account.interest_rate;
  const aprSub = tiers.length > 0
    ? `${tiers.length} rate tiers`
    : introActive && account.intro_rate != null
      ? `intro — ${fmtApr(account.interest_rate)} after`
      : account.rate_type === "variable" ? "variable" : "fixed";

  // Payment breakdown — what does each monthly payment actually buy you?
  // If no min payment is set AND APR is 0%, this is a deferred/interest-free account — don't estimate
  // The regular rate: a 0% intro card is not a deferred loan.
  const isDeferred = account.min_monthly_payment === 0 && account.interest_rate === 0;
  const paymentIsEstimated = !isDeferred && account.min_monthly_payment === 0;
  const effectivePayment = isDeferred
    ? 0
    : account.min_monthly_payment > 0
      ? account.min_monthly_payment
      : Math.max(25, account.balance * 0.02);
  const monthlyRate = (displayApr / 100) / 12;
  const monthlyInterestAmt = account.balance * monthlyRate;
  const monthlyPrincipal = Math.max(0, effectivePayment - monthlyInterestAmt);
  const interestPct = effectivePayment > 0
    ? Math.min(100, (monthlyInterestAmt / effectivePayment) * 100)
    : 0;

  return (
    <div className="p-4 sm:p-6 space-y-5">

      {hasPromoAlert && (
        <div className="bg-neg/10 border-2 border-neg/30 rounded-2xl px-4 py-4 sm:px-5">
          <div className="flex items-start gap-3">
            <div className="w-9 h-9 rounded-xl bg-neg/10 flex items-center justify-center shrink-0 mt-0.5">
              <svg className="w-5 h-5 text-neg" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
                  d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
              </svg>
            </div>
            <div className="flex-1 min-w-0 space-y-1.5">
              <p className="text-sm font-bold text-neg">Promo rate expiring soon</p>
              {expiringTiers.map((tier) => {
                const days = daysUntil(tier.promo_expires!);
                return (
                  <p key={tier.id} className="text-sm text-neg">
                    <strong>{tier.label}</strong> — {fmtApr(tier.apr)} promo expires in{" "}
                    <strong>{days} day{days !== 1 ? "s" : ""}</strong> ({fmtAlertDate(tier.promo_expires!)}).{" "}
                    {fmtMoney(tier.balance)} will reset to the standard rate.
                  </p>
                );
              })}
              {introExpiringSoon && account.intro_rate_expires && (
                <p className="text-sm text-neg">
                  <strong>Intro rate {fmtApr(account.intro_rate!)}</strong> expires in{" "}
                  <strong>{daysUntil(account.intro_rate_expires)} day{daysUntil(account.intro_rate_expires) !== 1 ? "s" : ""}</strong>{" "}
                  ({fmtAlertDate(account.intro_rate_expires)}) — then reverts to {fmtApr(account.interest_rate)}.
                </p>
              )}
            </div>
          </div>
        </div>
      )}

      <div>
        <Link
          href="/personal/debt"
          className="text-xs text-muted hover:text-foreground inline-flex items-center gap-1"
        >
          ← All debt
        </Link>
        <div className="flex items-start justify-between flex-wrap gap-3 mt-2">
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-2xl font-bold text-foreground">{account.name}</h1>
              {account.closed_at && (
                <span className="text-xs font-semibold px-2 py-0.5 rounded-full bg-surface text-muted">
                  Archived
                </span>
              )}
            </div>
            <p className="text-xs text-muted mt-0.5">
              {DEBT_TYPE_LABEL[account.type]}
              {" · "}
              <span className="capitalize">{account.rate_type}</span>
              {" "}
              {fmtApr(account.interest_rate)} APR
              {account.opened_date && (
                <> · opened {fmtLocalDate(account.opened_date, { month: "short", year: "numeric" })}</>
              )}
              {account.credit_report_day != null && (
                <> · reports on the {account.credit_report_day}{ordinal(account.credit_report_day)}</>
              )}
            </p>
          </div>
          <div className="flex items-center gap-2 flex-wrap">
            <JointToggle accountId={account.id} scope={account.scope} />
            {(selectedPerson === "lennon" || selectedPerson === "combined" || selectedPerson === "joint") && (
              <CreditReportModal
                accountId={account.id}
                currentBalance={account.balance}
                currentApr={account.interest_rate}
                currentMinPayment={account.min_monthly_payment}
                creditReportDay={account.credit_report_day}
              />
            )}
            {!account.closed_at && (
              <>
                <LogPaymentModal accountId={account.id} currentBalance={account.balance} variant="subtle" />
                {account.balance > 0 && <MarkPaidOffButton accountId={account.id} sources={payoffSources} />}
                <CloseDebtButton accountId={account.id} hasBalance={account.balance > 0} />
              </>
            )}
            {account.closed_at && <ReopenDebtButton accountId={account.id} />}
          </div>
        </div>
      </div>

      {account.intro_rate !== null && (
        <DebtRatePanel account={account} />
      )}

      <AccountEditToggle account={account} sections={sections} />

      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 sm:gap-4">
        <Stat label="Current balance" value={fmtMoney(account.balance)} tone="rose" />
        <Stat label="APR" value={fmtApr(displayApr)} tone="indigo" sub={aprSub} />
        <Stat
          label="Monthly interest"
          value={fmtMoney(monthlyInterestAmt)}
          tone="amber"
          sub="est. this month"
        />
        <Stat label="Interest YTD" value={fmtMoney(tiles.ytd.value)} tone="amber" sub={tiles.ytd.sub} />
        {tiles.lifetime ? (
          <Stat
            label="Interest (lifetime)"
            value={fmtMoney(tiles.lifetime.value)}
            tone="amber"
            sub={tiles.lifetime.sub}
          />
        ) : (
          <Stat
            label="Interest to payoff"
            value={Number.isFinite(interestToPayoff) ? fmtMoney(interestToPayoff) : "No payoff"}
            tone="amber"
            sub={
              !Number.isFinite(interestToPayoff)
                ? "payment doesn't clear the balance"
                : projectionIsEstimate ? "projected, est. at 2% min" : "projected"
            }
          />
        )}
        <Stat
          label="Projected payoff"
          value={isDeferred ? "Deferred" : fmtPayoff(months)}
          tone="green"
          sub={isDeferred ? "no payment due" : payoffDate ? `~${payoffDate.slice(0, 7)}` : "at min payment"}
        />
      </div>

      {account.balance > 0 && !isDeferred && (
        <div className="bg-card rounded-2xl border border-border shadow-sm p-4 sm:p-5">
          <p className="text-[10px] font-semibold uppercase tracking-wider text-faint mb-3">
            Monthly payment breakdown
          </p>
          <div className="flex items-baseline gap-2 mb-3">
            <span className="text-2xl font-bold tabular-nums text-foreground">
              {fmtMoney(effectivePayment)}
            </span>
            <span className="text-sm text-faint">/mo</span>
            {paymentIsEstimated && (
              <span className="text-[11px] text-faint italic">est. at 2% min</span>
            )}
          </div>
          {/* Stacked bar: rose = interest, green = principal */}
          <div className="h-3 rounded-full bg-surface overflow-hidden flex mb-3">
            <div
              className="h-full bg-rose-400 transition-all"
              style={{ width: `${interestPct}%` }}
            />
            <div
              className="h-full bg-emerald-400 transition-all"
              style={{ width: `${100 - interestPct}%` }}
            />
          </div>
          <div className="flex items-center justify-between flex-wrap gap-x-6 gap-y-1 text-xs">
            <div className="flex items-center gap-1.5">
              <span className="inline-block w-2.5 h-2.5 rounded-full bg-rose-400 shrink-0" />
              <span className="text-muted">Interest</span>
              <span className="font-semibold text-foreground tabular-nums">{fmtMoney(monthlyInterestAmt)}</span>
              <span className="text-faint">({Math.round(interestPct)}%)</span>
            </div>
            <div className="flex items-center gap-1.5">
              <span className="inline-block w-2.5 h-2.5 rounded-full bg-emerald-400 shrink-0" />
              <span className="text-muted">Principal</span>
              <span className="font-semibold text-foreground tabular-nums">{fmtMoney(monthlyPrincipal)}</span>
              <span className="text-faint">({Math.round(100 - interestPct)}%)</span>
            </div>
          </div>
          {monthlyInterestAmt >= effectivePayment && (
            <p className="mt-2 text-[11px] text-neg font-medium">
              ⚠ Min payment doesn&apos;t cover monthly interest — balance is growing
            </p>
          )}
        </div>
      )}

      {account.balance > 0 && isDeferred && (
        <div className="bg-card rounded-2xl border border-border shadow-sm p-4 sm:p-5">
          <p className="text-[10px] font-semibold uppercase tracking-wider text-faint mb-2">
            Monthly payment breakdown
          </p>
          <p className="text-sm text-muted">No payment due — this account is deferred at 0% interest.</p>
        </div>
      )}

      <DebtDocuments debtName={account.name} docs={docs} />

      {hasHistory && (
        <div className="bg-card rounded-2xl border border-border shadow-sm p-4 sm:p-5">
          <p className="text-[10px] font-semibold uppercase tracking-wider text-faint mb-3">
            Balance over time
          </p>
          <DebtHistoryChart
            data={balanceHistory.map((h) => ({
              date: h.date,
              label: fmtLocalDate(h.date, {
                month: "short",
                day: "numeric",
              }),
              balance: h.balance,
            }))}
          />
        </div>
      )}

      <DebtHistoryTable history={history} accountId={account.id} scope={account.scope} />

      <div className="bg-card rounded-2xl border border-border shadow-sm p-4 sm:p-5">
        <p className="text-sm font-semibold text-foreground mb-1">Import from Statement</p>
        <p className="text-xs text-faint mb-4">
          Drop a PDF statement to auto-fill APR, balance, and min payment. The amortization schedule below updates automatically.
        </p>
        {statementDate && (
          <p className="text-xs text-muted -mt-2 mb-4">
            Last statement: {fmtLocalDate(statementDate, { month: "short", day: "numeric", year: "numeric" })}
          </p>
        )}
        <LocalStatementScanner
          debtId={account.id}
          debtName={account.name}
          currentApr={account.interest_rate}
          currentBalance={account.balance}
          currentMinPayment={account.min_monthly_payment}
        />
      </div>

      <DebtAmortizationTable account={account} history={balanceHistory} />

      <DebtScenarioPanel account={account} />

      {/* Statement upload — only for loan-type debts */}
      {["personal_loan", "auto_loan", "mortgage", "student_loan", "heloc", "line_of_credit"].includes(account.type) && (
        <div className="bg-card rounded-2xl border border-border shadow-sm p-4 sm:p-5">
          <p className="text-sm font-semibold text-foreground mb-1">Statements</p>
          <p className="text-xs text-faint mb-4">
            Upload a monthly PDF — transactions are parsed, categorized, and APR/balance can be auto-updated.
          </p>
          <DebtStatements
            debtId={account.id}
            debtName={account.name}
            plaidAccountId={account.plaid_account_id}
            currentApr={account.interest_rate}
            currentBalance={account.balance}
            currentMinPayment={account.min_monthly_payment}
            institution={null}
          />
        </div>
      )}

      <div className="bg-card rounded-2xl border border-border shadow-sm p-4 sm:p-5">
        <DebtRateTiersEditor accountId={account.id} tiers={tiers} statementDate={statementDate} />
      </div>
    </div>
  );
}

function ordinal(n: number): string {
  const s = ["th", "st", "nd", "rd"];
  const v = n % 100;
  return s[(v - 20) % 10] ?? s[v] ?? s[0];
}

function Stat({
  label,
  value,
  tone,
  sub,
}: {
  label: string;
  value: string;
  tone: "rose" | "amber" | "green" | "indigo";
  sub?: string;
}) {
  const toneClass =
    tone === "rose" ? "text-neg"
    : tone === "amber" ? "text-warn"
    : tone === "indigo" ? "text-accent"
    : "text-pos";
  return (
    <div className="bg-card rounded-2xl border border-border shadow-sm p-4 sm:p-5">
      <p className="text-[10px] font-semibold uppercase tracking-wider text-faint mb-1">
        {label}
      </p>
      <p className={`text-2xl font-bold tabular-nums break-words ${toneClass}`}>{value}</p>
      {sub && <p className="text-[11px] text-faint mt-0.5">{sub}</p>}
    </div>
  );
}