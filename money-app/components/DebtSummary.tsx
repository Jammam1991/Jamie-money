import { todayLocalISO } from "@/lib/date-utils";
import {
  DEBT_TYPE_COLOR,
  DEBT_TYPE_LABEL,
  fmtApr,
  fmtMoney,
  isRealEstateDebt,
  type DebtAccount,
  type DebtSummary as Summary,
} from "@/lib/debt";
import type { Person } from "@/lib/person";
import { DebtSummaryCard, type InterestBreakdownItem } from "./DebtSummaryCard";

export function DebtSummary({
  summary,
  count,
  accounts,
  person,
  businessOnly,
  lifetimeInterest,
  thisMonthInterest,
  monthlyAccruingInterest,
  thisMonthInterestBreakdown,
  lifetimeInterestBreakdown,
}: {
  summary: Summary;
  count: number;
  accounts?: DebtAccount[];
  person?: Person;
  businessOnly?: boolean;
  lifetimeInterest?: number;
  thisMonthInterest?: number;
  monthlyAccruingInterest?: number;
  thisMonthInterestBreakdown?: InterestBreakdownItem[];
  lifetimeInterestBreakdown?: InterestBreakdownItem[];
}) {
  const { totalBalance, weightedApr, effectiveWeightedApr, hasActivePromos, totalMinPayment, byType } = summary;
  const showInterest = lifetimeInterest !== undefined && thisMonthInterest !== undefined;

  const minPaymentBreakdown = accounts
    ? accounts
        .filter((a) => (a.min_monthly_payment ?? 0) > 0)
        .sort((a, b) => b.min_monthly_payment - a.min_monthly_payment)
    : [];

  // APR breakdown: every account with a non-zero balance, sorted by APR desc.
  const aprBreakdown = accounts
    ? accounts
        .filter((a) => a.balance > 0)
        .sort((a, b) => b.interest_rate - a.interest_rate)
    : [];

  // Monthly accruing interest breakdown: per-account balance × effective APR ÷ 12
  const monthlyAccruingBreakdown: InterestBreakdownItem[] | undefined = accounts
    ? accounts
        .filter((a) => a.balance > 0 && a.interest_rate > 0)
        .map((a) => {
          const rate =
            a.intro_rate !== null && a.intro_rate_expires
              ? a.intro_rate_expires.slice(0, 10) >= todayLocalISO()
                ? a.intro_rate
                : a.interest_rate
              : a.interest_rate;
          return { id: a.id, name: a.name, type: a.type, value: (a.balance * (rate / 100)) / 12 };
        })
        .filter((item) => item.value > 0)
        .sort((a, b) => b.value - a.value)
    : undefined;

  // The section alone decides "business use" — the same rule as the group
  // cards. A name pattern used to stand in for a missing section and pulled in
  // anything called "US Bank" or "Capital One" whoever owned it: on Global that
  // was Jamie's auto loan and card plus the business's own cards.
  function isBusinessUse(a: DebtAccount): boolean {
    return a.scope !== "business" && a.section === "Personal Loans (Business Use)";
  }
  // For lennon (LC profile), the joint mortgage is still LC's property debt — treat all as sole.
  const jointAccounts = accounts && person !== "lennon" ? accounts.filter((a) => a.scope === "joint") : [];
  const soleAccounts = accounts ? accounts.filter((a) => person === "lennon" || a.scope !== "joint") : [];
  const businessUseAccounts = accounts ? accounts.filter(isBusinessUse) : [];
  // The business's own debt (Global mixes it in) is neither personal nor a
  // personal loan used for the business.
  const personalAccounts = accounts ? accounts.filter((a) => !isBusinessUse(a) && a.scope !== "business") : [];
  // On the Business debt page every account is already business-scoped, so the
  // personal-vs-"business use" split (a Personal-page concept for Chris's own
  // loans that fund the business) doesn't apply — suppress it so we don't
  // mislabel business cards as "personal" or surface a bogus "Business Bank
  // Debt" card driven by the name-matching heuristic.
  const hasJoint = !businessOnly && jointAccounts.length > 0;
  const hasBusinessUse = !businessOnly && businessUseAccounts.length > 0;
  const soleBalance = soleAccounts.reduce((s, a) => s + a.balance, 0);
  const personalBalance = personalAccounts.reduce((s, a) => s + a.balance, 0);
  const businessBalance = businessUseAccounts.reduce((s, a) => s + a.balance, 0);
  const personalJointBalance = personalAccounts
    .filter((a) => a.scope === "joint")
    .reduce((s, a) => s + a.balance, 0);
  const businessJointBalance = businessUseAccounts
    .filter((a) => a.scope === "joint")
    .reduce((s, a) => s + a.balance, 0);

  // "Total Personal (No RE)" — your own debt with the property loans taken
  // out. The neighbouring totals each drop only one pile: the debt page's
  // "Total Non Real Estate Debt" card drops the house but keeps the
  // business-use loans, and "Total personal debt" drops the business-use
  // loans but keeps the house. This tile drops both.
  const personalNoReAccounts = personalAccounts.filter((a) => !isRealEstateDebt(a));
  const personalNoReBalance = personalNoReAccounts.reduce((s, a) => s + a.balance, 0);
  // Only worth a tile when real estate is actually mixed in — on the LC tab
  // every account is property debt, and on Business there is none at all.
  const hasRealEstate =
    !businessOnly &&
    personalNoReAccounts.length > 0 &&
    personalNoReAccounts.length < personalAccounts.length;

  // Build a static class for the col count so Tailwind compiles all variants.
  // TWO base cards now (APR, min payments) — the headline total moved out of
  // the grid and above it — plus whichever extras apply.
  const extraCards =
    (hasJoint ? 1 : 0) + (hasBusinessUse ? 1 : 0) + (hasRealEstate ? 1 : 0);
  const colsClass =
    extraCards >= 3
      ? "sm:grid-cols-3 lg:grid-cols-5"
      : extraCards === 2
        ? "sm:grid-cols-4"
        : extraCards === 1
          ? "sm:grid-cols-3"
          : "sm:grid-cols-2";

  return (
    <div className="space-y-4">
      {/* One headline, and it keeps its own label. The page carries up to four
          similar-sounding totals that are NOT nested — "Total personal debt"
          drops the business-use loans and keeps the house, "Total Non Real
          Estate Debt" does the opposite — so there is no single "total owed"
          to invent here. This promotes the existing primary card; it does not
          compute a new number. */}
      <DebtSummaryCard
        variant="hero"
        label={businessOnly ? "Total Business Debt" : hasBusinessUse ? "Total personal debt" : hasJoint ? "Total debt (incl. joint)" : "Total balance"}
        value={fmtMoney(hasBusinessUse ? personalBalance : totalBalance, { decimals: 0 })}
        tone="rose"
        hint={
          hasBusinessUse && personalJointBalance > 0
            ? `+ ${fmtMoney(personalJointBalance, { decimals: 0 })} joint`
            : !hasBusinessUse && hasJoint
              ? `+ ${fmtMoney(jointAccounts.reduce((s, a) => s + a.balance, 0), { decimals: 0 })} joint`
              : undefined
        }
        breakdown={hasBusinessUse ? personalAccounts : hasJoint ? jointAccounts : accounts}
        breakdownField="balance"
        breakdownLabel={businessOnly ? "Business accounts" : hasBusinessUse ? "Personal accounts" : hasJoint ? "Joint accounts" : "All accounts"}
      />

      <div className={`grid grid-cols-1 ${colsClass} gap-3 sm:gap-4`}>
        {hasJoint && (
          <DebtSummaryCard
            label="Sole balance"
            value={fmtMoney(soleBalance, { decimals: 0 })}
            tone="rose"
            breakdown={soleAccounts}
            breakdownField="balance"
            breakdownLabel="Sole accounts"
          />
        )}
        {hasRealEstate && (
          <DebtSummaryCard
            label="Total Personal (No RE)"
            value={fmtMoney(personalNoReBalance, { decimals: 0 })}
            tone="rose"
            hint="excludes real estate"
            breakdown={personalNoReAccounts}
            breakdownField="balance"
            breakdownLabel="Personal accounts, no real estate"
          />
        )}
        {hasBusinessUse && (
          <DebtSummaryCard
            label="Business Bank Debt"
            value={fmtMoney(businessBalance, { decimals: 0 })}
            tone="rose"
            hint={
              businessJointBalance > 0
                ? `+ ${fmtMoney(businessJointBalance, { decimals: 0 })} joint`
                : "Personal loans for business use"
            }
            breakdown={businessUseAccounts}
            breakdownField="balance"
            breakdownLabel="Business-use accounts"
          />
        )}
        <DebtSummaryCard
          label={hasActivePromos ? "Effective APR" : "Weighted APR"}
          value={count === 0 ? "—" : fmtApr(hasActivePromos ? effectiveWeightedApr : weightedApr)}
          tone="amber"
          hint={hasActivePromos ? `standard: ${fmtApr(weightedApr)}` : undefined}
          breakdown={aprBreakdown.length > 0 ? aprBreakdown : undefined}
          breakdownField="interest_rate"
          breakdownLabel="APR by account"
        />
        <DebtSummaryCard
          label="Min payments / mo"
          value={fmtMoney(totalMinPayment, { decimals: 0 })}
          tone="indigo"
          breakdown={minPaymentBreakdown}
          breakdownField="min_monthly_payment"
          breakdownLabel="Min payment by account"
        />
      </div>

      {showInterest && (
        <div className="grid grid-cols-2 gap-3 sm:gap-4">
          <DebtSummaryCard
            label="Interest this month"
            value={fmtMoney(thisMonthInterest!, { decimals: 0 })}
            tone="amber"
            customBreakdown={thisMonthInterestBreakdown}
            breakdownLabel="Interest logged this month"
          />
          <DebtSummaryCard
            label="Interest (lifetime)"
            value={fmtMoney(lifetimeInterest!, { decimals: 0 })}
            tone="amber"
            customBreakdown={lifetimeInterestBreakdown}
            breakdownLabel="Lifetime interest by account"
          />
        </div>
      )}

      {byType.length > 0 && totalBalance > 0 && (
        <div className="bg-card rounded-2xl border border-border shadow-sm p-4 sm:p-5">
          <p className="text-[10px] font-semibold uppercase tracking-wider text-faint mb-2">
            Breakdown by type
          </p>
          <div className="flex w-full h-2 rounded-full overflow-hidden bg-surface">
            {byType.map((b) => {
              const pct = (b.total / totalBalance) * 100;
              return (
                <div
                  key={b.type}
                  className={DEBT_TYPE_COLOR[b.type]}
                  style={{ width: `${pct}%` }}
                  title={`${DEBT_TYPE_LABEL[b.type]}: ${fmtMoney(b.total)}`}
                />
              );
            })}
          </div>
          <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1.5 text-xs text-muted">
            {byType.map((b) => (
              <span key={b.type} className="inline-flex items-center gap-1.5">
                <span className={`w-2 h-2 rounded-full ${DEBT_TYPE_COLOR[b.type]}`} />
                <span>{DEBT_TYPE_LABEL[b.type]}</span>
                <span className="text-faint tabular-nums">{fmtMoney(b.total, { decimals: 0 })}</span>
              </span>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}