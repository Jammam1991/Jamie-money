// Shared formatting for the cash-flow forecast. One copy so the sticky header,
// the account cards and the row sheet can never drift apart.

/** "$1,234.56" / "-$1,234.56" — a running balance. */
export function fmtMoney(n: number): string {
  return (n < 0 ? "-" : "") + "$" + Math.abs(n).toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

/** "Aug 15" from a plain YYYY-MM-DD (parsed locally, never UTC). */
export function fmtDay(iso: string): string {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(y, (m ?? 1) - 1, d ?? 1).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
  });
}

/**
 * A row's amount as displayed. Banks and cards use opposite sign conventions:
 * on a bank a negative amount is money out, on a card/LOC a POSITIVE amount is
 * a charge. Both render as "−$X".
 */
export function fmtSigned(amount: number, isCard: boolean): string {
  const out = isCard ? amount > 0 : amount < 0;
  return (out ? "−" : "+") + "$" + Math.abs(amount).toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

/** True when the row puts money in (green), given the account's convention. */
export function isInflow(amount: number, isCard: boolean): boolean {
  return isCard ? amount <= 0 : amount >= 0;
}
