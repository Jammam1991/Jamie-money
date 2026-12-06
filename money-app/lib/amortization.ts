/**
 * Standard fixed-rate amortization math.
 * annualRate is a decimal (e.g. 0.07 for 7%).
 */

// Generic words in a loan account name that don't help identify it on a bank
// statement. "AmPac SBA Loan" → ["ampac"]; we drop "sba"/"loan".
const LOAN_NAME_STOPWORDS = new Set([
  "loan", "loans", "line", "lines", "card", "cards", "bank", "credit", "debt",
  "note", "notes", "term", "business", "long", "short", "sba", "llc", "inc",
  "the", "and", "for", "of", "to",
]);

/**
 * Distinctive lowercase keywords from a loan account name, used to match the
 * payee text on an incoming bank-feed item. Drops generic finance words and
 * short tokens so "AmPac SBA Loan" keys on "ampac" (which appears in the
 * statement payee "AMPAC TRI STATE"), and "PACEFINANCE" keys on "pacefinance".
 * Returns [] when nothing distinctive remains (so it never matches blindly).
 */
export function loanMatchKeys(name: string | null | undefined): string[] {
  return (name ?? "")
    .split(/[^A-Za-z0-9]+/)
    .map((w) => w.toLowerCase())
    .filter((w) => w.length >= 4 && !LOAN_NAME_STOPWORDS.has(w));
}

export function calcMonthlyPayment(
  originalBalance: number,
  annualRate: number,
  termMonths: number,
): number {
  const r = annualRate / 12;
  if (r === 0) return Math.round((originalBalance / termMonths) * 100) / 100;
  const factor = Math.pow(1 + r, termMonths);
  return Math.round((originalBalance * r * factor) / (factor - 1) * 100) / 100;
}

/**
 * Split a single payment into interest + principal from the balance owed right
 * before it, using the ACTUAL payment amount (so the two pieces always sum back
 * to the real payment — no rounding drift against the bank line). The final
 * payment never amortizes the balance below zero.
 */
export function splitFromBalance(
  balanceBefore: number,
  annualRate: number,
  payment: number,
): { interest: number; principal: number } {
  let interest = Math.round(balanceBefore * (annualRate / 12) * 100) / 100;
  let principal = Math.round((payment - interest) * 100) / 100;
  if (principal > balanceBefore) {
    principal = Math.round(balanceBefore * 100) / 100;
    interest = Math.round((payment - principal) * 100) / 100;
  }
  // A payment smaller than one month's interest (a fee, or a mis-matched row)
  // would otherwise yield a negative principal, which the auto-split posts as a
  // phantom money-IN line. The whole payment is interest in that case.
  if (principal < 0) {
    principal = 0;
    interest = Math.round(payment * 100) / 100;
  }
  return { interest, principal };
}

export interface PaymentSplit {
  paymentNumber: number;
  interest: number;
  principal: number;
  monthlyPayment: number;
  balanceBefore: number;
  balanceAfter: number;
}

/**
 * Returns the interest/principal split for the payment that falls in the same
 * month as paymentDate.  Payment 1 = the month immediately after startDate.
 */
export function calcPaymentSplit(
  originalBalance: number,
  annualRate: number,
  termMonths: number,
  startDate: string,   // YYYY-MM-DD — loan disbursement date
  paymentDate: string, // YYYY-MM-DD — date of the payment transaction
): PaymentSplit {
  const r = annualRate / 12;
  const pmt = calcMonthlyPayment(originalBalance, annualRate, termMonths);

  // Read year/month straight off the YYYY-MM-DD strings — new Date("YYYY-MM-DD")
  // parses as UTC midnight, so local getMonth() reads the previous day on
  // negative-offset machines and shifts the payment number by one.
  const [startY, startM] = startDate.split("-").map(Number);
  const [payY, payM] = paymentDate.split("-").map(Number);

  // Number of full or partial months between start and payment date.
  // Payment 1 = 1 month after start month.
  const paymentNumber = (payY - startY) * 12 + (payM - startM);

  if (paymentNumber <= 0) {
    return { paymentNumber: 0, interest: 0, principal: 0, monthlyPayment: pmt, balanceBefore: originalBalance, balanceAfter: originalBalance };
  }

  // Balance before payment N (i.e. after N-1 payments)
  const n = paymentNumber - 1;
  const growth = Math.pow(1 + r, n);
  const balanceBefore = r === 0
    ? originalBalance - pmt * n
    : Math.round((originalBalance * growth - pmt * (growth - 1) / r) * 100) / 100;

  const interest = Math.round(balanceBefore * r * 100) / 100;
  const principal = Math.round((pmt - interest) * 100) / 100;
  const balanceAfter = Math.round((balanceBefore - principal) * 100) / 100;

  return { paymentNumber, interest, principal, monthlyPayment: pmt, balanceBefore, balanceAfter };
}
