import { fmtApr, type DebtAccount, isIntroActive } from "@/lib/debt";
import { fmtLocalDate } from "@/lib/date-utils";

// Rate tiers are listed once, in the tier editor further down the page. They
// used to be re-blended here from their own balances — those are the last
// statement's, so Barclays read 19.38% on $14,283 of tiers against a $4,148
// balance and a 27.79% APR tile.
export function DebtRatePanel({ account }: { account: DebtAccount }) {
  // Calendar days, not Dates: the promo used to flip off at 4-5pm the day
  // before it expired (see isIntroActive).
  const introActive = isIntroActive(account);
  const introExpired =
    account.intro_rate !== null &&
    account.intro_rate_expires !== null &&
    !introActive;
  const effectiveRate = introActive ? account.intro_rate! : account.interest_rate;

  const fmtExpiry = (d: string) =>
    fmtLocalDate(d, { month: "short", day: "numeric", year: "numeric" });

  return (
    <div className="bg-card rounded-2xl border border-border shadow-sm p-4 sm:p-5">
      <p className="text-[10px] font-semibold uppercase tracking-wider text-faint mb-3">
        Rate details
      </p>

      <div className="space-y-2">
        {/* Standard / ongoing rate */}
        <div className="flex items-center justify-between py-1">
          <span className="text-sm text-muted">Standard rate</span>
          <div className="flex items-center gap-1.5">
            <span className="text-sm font-semibold text-foreground tabular-nums">
              {fmtApr(account.interest_rate)}
            </span>
            <span className="text-[11px] text-faint capitalize">{account.rate_type}</span>
          </div>
        </div>

        {/* Promotional / intro rate */}
        {(introActive || introExpired) && account.intro_rate !== null && (
          <div
            className={`flex items-center justify-between rounded-xl px-3 py-2.5 ${
              introActive
                ? "bg-warn/10 border border-warn/30"
                : "bg-surface border border-border"
            }`}
          >
            <div>
              <div className="flex items-center gap-1.5">
                <span
                  className={`text-sm font-semibold ${introActive ? "text-warn" : "text-faint"}`}
                >
                  Promo rate
                </span>
                {introActive && (
                  <span className="text-[9px] font-bold px-1.5 py-0 rounded bg-amber-200 text-warn uppercase tracking-wide">
                    ACTIVE
                  </span>
                )}
                {introExpired && (
                  <span className="text-[9px] font-bold px-1.5 py-0 rounded bg-surface text-muted uppercase tracking-wide">
                    EXPIRED
                  </span>
                )}
              </div>
              {account.intro_rate_expires && (
                <p className={`text-[11px] mt-0.5 ${introActive ? "text-warn" : "text-faint"}`}>
                  {introActive ? "Expires" : "Expired"} {fmtExpiry(account.intro_rate_expires)}
                  {introActive && ` · then ${fmtApr(account.interest_rate)}`}
                </p>
              )}
            </div>
            <span
              className={`text-lg font-bold tabular-nums ${
                introActive ? "text-warn" : "text-faint line-through"
              }`}
            >
              {fmtApr(account.intro_rate)}
            </span>
          </div>
        )}

        {/* Effective rate while an intro rate is running */}
        {introActive && (
          <div className="border-t border-border pt-2.5 mt-1 flex items-center justify-between">
            <span className="text-sm font-semibold text-foreground">Effective rate</span>
            <span className="text-xl font-bold text-pos tabular-nums">
              {fmtApr(effectiveRate)}
            </span>
          </div>
        )}
      </div>
    </div>
  );
}
