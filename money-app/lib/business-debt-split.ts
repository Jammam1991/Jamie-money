// How the gym's debt splits between Chris and Jamie.
//
// Two piles make up the gym's real cost:
//   1. Direct business debt — loans and cards in the business's own name.
//      Read live from debt_accounts (scope = 'business'), with the two manual
//      loans corrected from the ledger by lib/business-ledger-debt.ts.
//   2. Personal debt used for the business — Chris's own borrowing that was
//      spent on the gym. This is the "Due to Chris" money, read live from the
//      ledger by lib/due-to-chris.ts.
//
// Pile 2 used to be hardcoded at $153,126 here. That was a reconstruction from
// a particular afternoon that nothing refreshed, and by August 2026 the ledger
// had moved to $155,613 — Chris was owed $2,487 more than any screen admitted.
// The source mix below survives because it genuinely is a reconstruction (it
// answers "which of Chris's accounts did this come out of", which no single
// column records), but it no longer decides the total.
//
// This money already sits inside Chris's personal debt totals, so it is shown
// next to the business debt but never added to the grand total again.

/**
 * Roughly which of Chris's accounts the money came out of. Display only — these
 * are original draw amounts, not current balances, which is why SoFi shows ~$39k
 * while that loan's balance today is higher. Deliberately NOT summed into
 * anything: the live `Due to Chris` net is the total.
 */
export const PERSONAL_DEBT_FOR_BUSINESS: { label: string; amount: number }[] = [
  { label: "SoFi Personal Loan", amount: 39_000 },
  { label: "Kinecta Savings/LOC", amount: 33_000 },
  { label: "Credit Cards", amount: 32_000 },
  { label: "LOC Draws", amount: 25_000 },
  { label: "Retained Income", amount: 15_000 },
  { label: "Other", amount: 9_126 },
];

/**
 * Last known good ledger net, used only when the live read fails. Showing a
 * stale-but-close number beats showing $0, which would silently hand Jamie half
 * the gym for free.
 */
export const PERSONAL_DEBT_FOR_BUSINESS_FALLBACK = 155_613;

/** The shape this split needs from a business debt row. */
export type GuaranteedDebt = {
  balance: number | null;
  secured_by?: "chris" | "jamie" | "joint" | null;
};

/**
 * Jamie's half of the gym's total cost, and what that leaves him owing on the
 * personal side.
 *
 * Jamie owes half of everything the gym cost — direct business debt plus the
 * personal debt spent on it. What he has already shouldered is the business
 * debt he personally guarantees, so only the remainder of his half comes out of
 * the personal debt Chris is carrying.
 *
 * This used to assume every direct business debt was in Jamie's name. It isn't:
 * he guarantees the AmPac SBA loan, PACE, and US Bank 9380 ($49,485), while the
 * Business Platinum and US Bank 0860 cards ($1,727) are Chris's. Crediting
 * Jamie for those two understated what he owes by the full $1,727.
 *
 * Debt marked `joint`, or with no guarantor recorded at all, is split down the
 * middle rather than silently assigned — nobody has claimed it alone, and
 * quietly handing it to one side is how the old assumption went wrong.
 *
 * `personalUsedForBusiness` comes from `loadDueToChris()`. It is a required
 * argument rather than a defaulted one on purpose — a default would let a
 * caller that forgot to fetch it silently render the fallback forever, which is
 * exactly the failure the hardcoded constant used to cause.
 */
export function jamieBusinessDebtShare(
  businessDebts: GuaranteedDebt[],
  personalUsedForBusiness: number,
) {
  const personal =
    personalUsedForBusiness > 0
      ? personalUsedForBusiness
      : PERSONAL_DEBT_FOR_BUSINESS_FALLBACK;

  let jamieGuaranteed = 0;
  let chrisGuaranteed = 0;
  let shared = 0;
  for (const d of businessDebts) {
    const bal = Number(d.balance ?? 0);
    if (d.secured_by === "jamie") jamieGuaranteed += bal;
    else if (d.secured_by === "chris") chrisGuaranteed += bal;
    else shared += bal; // "joint" or nothing recorded
  }

  const directBusinessDebt = jamieGuaranteed + chrisGuaranteed + shared;
  const combined = directBusinessDebt + personal;
  const jamieHalf = combined / 2;
  // Shared debt exposes both of them equally, so each carries half of it.
  const jamieAlreadyCarries = jamieGuaranteed + shared / 2;
  // Never negative: if his own guarantees exceeded his half, he'd owe nothing
  // further on the personal side rather than being owed money back.
  const jamieOnPersonal = Math.max(0, jamieHalf - jamieAlreadyCarries);

  return {
    directBusinessDebt,
    jamieGuaranteed,
    chrisGuaranteed,
    unassignedGuarantee: shared,
    jamieAlreadyCarries,
    personalUsedForBusiness: personal,
    combined,
    jamieHalf,
    jamieOnPersonal,
  };
}
