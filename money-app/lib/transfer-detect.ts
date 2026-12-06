// Auto-route credit-card payment transfers to a specific destination card.
//
// Plaid tags both legs of a CC payment as TRANSFER_OUT (the bank-side debit)
// and TRANSFER_IN (the card-side credit). The bank-side row arrives with a
// payee like "AMEX EPAYMENT ACH PMT" or "Mobile Banking Payment To Crd 7026"
// and would otherwise sit under a generic "Transfer" category. The personal
// transactions UI already shows transfers as "Transfer ⇄ <Account>" when
// the category exactly matches one of the user's account display labels —
// so all we need to do at sync time is, when the payee is unambiguously a
// CC payment for one of the user's cards, write the destination card's
// label into `category` instead of plain "Transfer".

import { buildAccountLabel } from "./account-classify";

export type AccountForTransferMatch = {
  id?: string | null;
  name?: string | null;
  custom_name?: string | null;
  type?: string | null;
  subtype?: string | null;
  mask?: string | null;
  is_excluded?: boolean | null;
  scope?: string | null;
  plaid_items?: { institution_name?: string | null; scope?: string | null } | null;
};

// Effective business-vs-personal book for an account. Account-level scope wins,
// then the item's scope, then "personal". Money moving BETWEEN the two books is
// never a `Transfer:<account>` — it's an owner Distribution/Contribution on the
// business side and the `Private Loans:Boxing RX` clearing account on the
// personal side. So the transfer matchers must never stamp one book's account
// label onto a row that lives in the other book. We only ever match a transfer
// to a counterpart account in the SAME book.
export function effectiveScope(
  a: AccountForTransferMatch | null | undefined,
): "business" | "personal" {
  const s = a?.scope ?? a?.plaid_items?.scope ?? "personal";
  return s === "business" ? "business" : "personal";
}

// Plaid's `type` vocabulary calls credit cards "credit" (not "credit_card");
// subtype="credit card" is the more specific marker. Either is enough.
function isCreditCard(a: AccountForTransferMatch): boolean {
  return a.type === "credit" || a.subtype === "credit card";
}

// A real bank account — checking/savings/cash. Bank-to-bank transfers only
// ever move between these; a "transfer to CHK/SAV …" must never land on a card
// or a loan.
function isDepository(a: AccountForTransferMatch): boolean {
  return (
    a.type === "depository" ||
    a.subtype === "checking" ||
    a.subtype === "savings"
  );
}

// Bank-to-bank transfer hint inside a payee/memo, e.g.
//   "Online Banking transfer to CHK 6138 Confirmation# XXXXX07641"
//   "Online Banking Transfer From SAV 1234"
// Captures the direction, the account-type token (CHK/SAV/ACT/DDA), and the
// last-4 mask of the OTHER account.
const BANK_XFER_HINT =
  /\btransfer\s+(to|from)\s+(chk|checking|sav|savings|act|dda)\s*#?\s*(\d{4})\b/i;

export type BankTransferHint = {
  direction: "to" | "from";
  kind: "checking" | "savings" | "other";
  last4: string;
};

// Parse a bank-to-bank transfer hint from a payee string. Returns null when the
// payee doesn't explicitly name a checking/savings account + last-4.
export function parseBankTransferHint(
  payee: string | null | undefined,
): BankTransferHint | null {
  if (!payee) return null;
  const m = payee.match(BANK_XFER_HINT);
  if (!m) return null;
  const token = m[2].toLowerCase();
  const kind =
    token.startsWith("chk") || token === "checking"
      ? "checking"
      : token.startsWith("sav") || token === "savings"
        ? "savings"
        : "other";
  return { direction: m[1].toLowerCase() as "to" | "from", kind, last4: m[3] };
}

// Issuer fingerprints. The `payee` regex must match an explicit issuer
// keyword in the payee string; the `institution` regex must match against
// either the plaid_items.institution_name or the account name/custom_name.
const ISSUER_PATTERNS: { payee: RegExp; institution: RegExp }[] = [
  { payee: /\b(?:amex|american\s+express)\b/i, institution: /american\s+express|amex/i },
  { payee: /\bchase\b/i, institution: /chase/i },
  { payee: /\bciti(?:bank|\s)/i, institution: /citi/i },
  // Barclays' own ACH descriptor spells itself "BARCLAYCARD US" — no "s" —
  // so the payee only matched when Plaid happened to supply the merchant
  // name "Barclays" alongside it.
  { payee: /\bbarclay(?:s|card)?\b/i, institution: /barclay/i },
  { payee: /\b(?:capital\s+one|capone)\b/i, institution: /capital\s+one/i },
  { payee: /\bdiscover\b/i, institution: /discover/i },
  { payee: /\bwells\s+fargo\b/i, institution: /wells\s+fargo/i },
  { payee: /\b(?:bank\s+of\s+america|bofa)\b/i, institution: /bank\s+of\s+america|bofa/i },
  { payee: /\bus\s*bank\b/i, institution: /us\s*bank/i },
  { payee: /\bnavy\s+federal\b/i, institution: /navy\s+federal/i },
  { payee: /\b(?:penfed|pentagon\s+federal)\b/i, institution: /penfed|pentagon\s+federal/i },
  { payee: /\bsofi\b/i, institution: /sofi/i },
  { payee: /\bapple\s+card\b/i, institution: /apple\s+card|goldman/i },
  { payee: /\bkeybank\b/i, institution: /keybank/i },
];

// Phrases that confirm this is a payment transaction (not a generic
// transfer or a purchase). Without one of these we leave the category
// alone — "BANK OF AMERICA, N.A., CA TRANSFER" could be either way, but
// "AMEX EPAYMENT" or "CHASE AUTOPAY" is unambiguous.
const PAYMENT_PHRASES = [
  /\bepayment\b/i,
  /\bepay\b/i,
  /\bautopay\b/i,
  /\bauto\s+pay\b/i,
  /\bcard\s+(?:payment|pmt|pymt)\b/i,
  /\bcredit\s+card\s+payment\b/i,
  /\bbillpay\b/i,
  /\bbill\s+pay\b/i,
  /\bach\s+(?:pmt|pymt)\b/i,
  /\bonline\s+(?:pmt|pymt)\b/i,
  /\bmobile\s+(?:pmt|pymt)\b/i,
  // "CCPYMT" is a bank shorthand for "credit card payment" (no space between CC and PYMT)
  /\bccpymt\b/i,
  // bare PYMT as a standalone token catches "ONLINE PYMT FROM …" and similar
  /\bpymt\b/i,
  // ACH descriptors put the originator's entry description after "DES:" —
  // e.g. "CITI CARD ONLINE DES:PAYMENT ID:… CO ID:CITICTP WEB" or
  // "CHASE CREDIT CRD DES:EPAY". A bare "payment" is too loose to accept on
  // its own (a Zelle memo can contain it), but "DES:" only ever appears in a
  // real bank ACH descriptor, so the pair is unambiguous.
  /\bdes:\s*(?:cr\s*card\s*|credit\s*card\s*)?(?:e[-\s]?)?(?:payment|pmt|pymt|epay|autopay|auto\s*pay|bill\s*pay)\b/i,
  // Some issuers put the card PRODUCT in the ACH entry description instead of
  // the word "payment" — every Barclays payment arrives as "BARCLAYCARD US
  // DES:CREDITCARD ID:…", which carries no payment word anywhere in the string
  // and so failed the gate above outright. A card noun straight after "DES:" is
  // as unambiguous as "DES:PAYMENT": an ACH entry description naming a card is
  // the card issuer collecting on it.
  /\bdes:\s*(?:credit\s*card|card|cc)\b/i,
];

// Card-mask hint, e.g. "Mobile Banking Payment To Crd 7026" or
// "BARCLAYCARD US CREDITCARD 1234 PMT". Pulls the 4-digit group, but only
// when it's adjacent to a payment / card keyword to avoid false positives
// on phone-number-style strings.
const MASK_FROM_PAYEE = /(?:crd|card|cc|creditcard|acct|account)\s*#?\s*(\d{4})\b/i;

// Why a payee did or didn't resolve to a destination card. `matchTransferToCard`
// only needs the answer, but a "why is this row still uncategorized?" diagnostic
// needs the step that stopped it — every `return null` below is otherwise
// indistinguishable from the others.
export type TransferMatchReason =
  | "matched"
  | "empty-payee"
  | "no-payment-signal"
  | "source-is-credit-card"
  | "no-candidate-cards"
  | "no-issuer-keyword"
  | "issuer-matched-no-card"
  | "issuer-matched-multiple-cards";

export type TransferMatchExplanation = {
  target: string | null;
  reason: TransferMatchReason;
  // Issuer keyword found in the payee, when we got that far. Names the gap when
  // the reason is issuer-matched-no-card: the text says "citi", no linked card
  // says "citi".
  issuer?: string;
  candidateCards?: number;
};

export function explainTransferToCard(
  payee: string | null | undefined,
  accounts: readonly AccountForTransferMatch[],
  // The account this transaction actually sits on. Routing a payment to a
  // destination card is only valid when the SOURCE is a bank account (a card
  // gets paid BY a bank). Passing this lets us enforce that and never route a
  // card-side leg to a card — including the same card paying itself.
  sourceAccount?: AccountForTransferMatch | null,
): TransferMatchExplanation {
  if (!payee) return { target: null, reason: "empty-payee" };
  const looksLikePayment = PAYMENT_PHRASES.some((p) => p.test(payee));
  const maskHit = payee.match(MASK_FROM_PAYEE);
  // We accept either an explicit payment phrase OR a card-mask hint — both
  // are strong enough on their own. A bare issuer keyword without either
  // (e.g. just "Amex Card" in the middle of a Zelle memo) isn't enough.
  if (!looksLikePayment && !maskHit) return { target: null, reason: "no-payment-signal" };

  // RULE: a credit card can only be paid BY a bank (checking/savings), never
  // by another credit card and never by itself. This function resolves the
  // DESTINATION card for a bank-side payment leg, so if the source account is
  // itself a credit card this is a card-side (or CC→CC) leg — refuse to match
  // and leave it for downstream logic rather than inventing a card-to-card
  // transfer. (The card-side leg is routed to its paying bank elsewhere.)
  if (sourceAccount && isCreditCard(sourceAccount)) {
    return { target: null, reason: "source-is-credit-card" };
  }

  // Include all credit cards (even excluded/business ones) so that transfers
  // from personal bank accounts to business credit cards can be properly
  // detected and paired. The exclusion flag prevents them from showing in
  // personal totals, but transfer matching still needs to find them.
  // Exclude the source account itself so a transaction can never be
  // categorized as a transfer to/from the same account.
  //
  // Also refuse to route across books: a personal bank paying a BUSINESS card
  // (or vice-versa) is a Contribution/Distribution, not a `Transfer:<card>`.
  // Only match cards in the same book as the source account.
  const srcScope = sourceAccount ? effectiveScope(sourceAccount) : null;
  const creditCards = accounts.filter(
    (a) =>
      isCreditCard(a) &&
      !(sourceAccount?.id != null && a.id === sourceAccount.id) &&
      (srcScope == null || effectiveScope(a) === srcScope),
  );
  if (creditCards.length === 0) return { target: null, reason: "no-candidate-cards" };

  // 1. Mask match wins when present — last-4 is unique enough that we can
  // route confidently even with no issuer keyword.
  if (maskHit) {
    const last4 = maskHit[1];
    const byMask = creditCards.filter((a) => a.mask === last4);
    if (byMask.length === 1) {
      return { target: buildAccountLabel(byMask[0]), reason: "matched", candidateCards: creditCards.length };
    }
  }

  // 2. Issuer match — payee mentions an issuer AND the user has a single
  // CC at that institution.
  const issuer = ISSUER_PATTERNS.find((i) => i.payee.test(payee));
  if (!issuer) {
    return { target: null, reason: "no-issuer-keyword", candidateCards: creditCards.length };
  }
  const byIssuer = creditCards.filter((a) => {
    const inst = (a.plaid_items?.institution_name ?? "").toString();
    const label = (a.custom_name ?? a.name ?? "").toString();
    return issuer.institution.test(inst) || issuer.institution.test(label);
  });
  const issuerText = issuer.institution.source;
  if (byIssuer.length === 1) {
    return {
      target: buildAccountLabel(byIssuer[0]),
      reason: "matched",
      issuer: issuerText,
      candidateCards: creditCards.length,
    };
  }
  // A reissued card (new number after fraud/loss) shows up in Plaid as a SECOND
  // account with the same name — Citi ••4861 and its replacement ••5426 are both
  // "Citi Double Cash Card". The category is the label text, so when every
  // issuer match carries the same label there is nothing to choose between:
  // the answer is the same whichever card we'd pick.
  if (byIssuer.length > 1) {
    const labels = new Set(byIssuer.map((a) => buildAccountLabel(a).trim().toLowerCase()));
    if (labels.size === 1) {
      return {
        target: buildAccountLabel(byIssuer[0]),
        reason: "matched",
        issuer: issuerText,
        candidateCards: creditCards.length,
      };
    }
  }
  return {
    target: null,
    reason: byIssuer.length === 0 ? "issuer-matched-no-card" : "issuer-matched-multiple-cards",
    issuer: issuerText,
    candidateCards: creditCards.length,
  };
}

export function matchTransferToCard(
  payee: string | null | undefined,
  accounts: readonly AccountForTransferMatch[],
  sourceAccount?: AccountForTransferMatch | null,
): string | null {
  return explainTransferToCard(payee, accounts, sourceAccount).target;
}

// Resolve a bank-to-bank transfer ("… transfer to CHK 6138") to the user's
// depository account whose mask matches the one named in the payee. The payee
// explicitly names a checking/savings account, so we ONLY ever match a
// depository account — never a credit card or a loan — and never the source
// account itself. Returns the target account's display label, or null when
// there is no unambiguous depository match (leave it uncategorized rather than
// guessing).
export function matchTransferToBankAccount(
  payee: string | null | undefined,
  accounts: readonly AccountForTransferMatch[],
  sourceAccount?: AccountForTransferMatch | null,
): string | null {
  const hint = parseBankTransferHint(payee);
  if (!hint) return null;
  // Never match across books: a personal checking "transfer to CHK 4192" that
  // lands on the business Montier ••••4192 account is a draw/funding between two
  // separate sets of books, booked to `Private Loans:Boxing RX`, NOT a
  // `Transfer:Montier 4192`. Only match a depository account in the same book.
  const srcScope = sourceAccount ? effectiveScope(sourceAccount) : null;
  const banks = accounts.filter(
    (a) =>
      isDepository(a) &&
      a.is_excluded !== true &&
      a.mask === hint.last4 &&
      !(sourceAccount?.id != null && a.id === sourceAccount.id) &&
      (srcScope == null || effectiveScope(a) === srcScope),
  );
  if (banks.length === 1) return buildAccountLabel(banks[0]);
  return null;
}

// KeyBank names a line-of-credit transfer by the loan's full account number:
// "Internet Transfer To OLI 096329003183503" (OLI = the bank's "online loan
// inquiry" account type). The number ends in the LOC's Plaid mask (3503), so
// the last four route it the same way "transfer to CHK 6138" routes to a bank.
const LOAN_XFER_HINT = /\btransfer\s+(?:to|from)\s+(?:oli|loan|loc)\s*#?\s*(\d{4,})\b/i;

// KeyBank pulling a LOC payment from ANOTHER bank (BOA 5788) puts the loan
// number in the ACH INDN field instead: "KEYBANK N.A. DES:LOAN PAYMT ID:…
// INDN:XXXXXXXXXX3183503 CO ID:… WEB". The last four digits are the LOC's mask.
const LOAN_ACH_HINT = /\bdes:\s*loan\s*pa?y?mt\b.*?\bindn:\s*[x\d]*?(\d{4})\b/i;
// The pending version carries no number: "ACH HOLD KEYBANK N.A. LOAN PAYMT ON
// 11/19". Named by issuer instead, when the user has exactly one LOC there.
const LOAN_PAYMENT_WORDS = /\bloan\s*pa?y?mt\b/i;

function isLineOfCredit(a: AccountForTransferMatch): boolean {
  return a.type === "loan" && /line[\s_]of[\s_]credit/i.test(a.subtype ?? "");
}

// Resolve a bank↔loan transfer ("… Transfer To OLI …3503") to the user's
// loan account (LOC, personal loan) whose mask matches the last four digits.
// Only ever matches a `type='loan'` account, only from a depository source (a
// loan never pays another loan — see the LOC rule in resolve-transfer-pairs),
// and only within the same book. Returns the loan's display label or null.
export function matchTransferToLoanAccount(
  payee: string | null | undefined,
  accounts: readonly AccountForTransferMatch[],
  sourceAccount?: AccountForTransferMatch | null,
): string | null {
  if (!payee) return null;
  if (sourceAccount && !isDepository(sourceAccount)) return null;
  const srcScope = sourceAccount ? effectiveScope(sourceAccount) : null;
  const sameBook = (a: AccountForTransferMatch) =>
    !(sourceAccount?.id != null && a.id === sourceAccount.id) &&
    (srcScope == null || effectiveScope(a) === srcScope);

  const m = payee.match(LOAN_XFER_HINT);
  if (m) {
    const last4 = m[1].slice(-4);
    const loans = accounts.filter((a) => a.type === "loan" && a.mask === last4 && sameBook(a));
    return loans.length === 1 ? buildAccountLabel(loans[0]) : null;
  }

  // A loan payment pulled by the lender from another bank. Lines of credit only:
  // mortgage and installment-loan payments have their own split logic
  // (mortgage-autosplit) that keys off the bank-side row.
  const ach = payee.match(LOAN_ACH_HINT);
  if (ach) {
    const locs = accounts.filter((a) => isLineOfCredit(a) && a.mask === ach[1] && sameBook(a));
    return locs.length === 1 ? buildAccountLabel(locs[0]) : null;
  }
  if (LOAN_PAYMENT_WORDS.test(payee)) {
    const issuer = ISSUER_PATTERNS.find((i) => i.payee.test(payee));
    if (!issuer) return null;
    const locs = accounts.filter((a) => {
      if (!isLineOfCredit(a) || !sameBook(a)) return false;
      const inst = (a.plaid_items?.institution_name ?? "").toString();
      const label = (a.custom_name ?? a.name ?? "").toString();
      return issuer.institution.test(inst) || issuer.institution.test(label);
    });
    return locs.length === 1 ? buildAccountLabel(locs[0]) : null;
  }
  return null;
}

// A payment on a loan account lowers what's owed, so it is stored positive
// (Plaid sends it as a negative `amount`, which the sync negates). On
// 11/16/2026 KeyBank started sending its LOC payments with the sign flipped
// ("PAYMENT - THANK YOU", Plaid amount +1000), which stored them as money out:
// they read as Debt & Interest spending and could never pair with the checking
// leg. Every other "payment … thank you" on every loan account has the normal
// sign, so a positive Plaid amount on one is the feed's mistake, not a real
// charge. Returns the Plaid-convention amount to use.
export function normalizeLoanPaymentSign(
  plaidAmount: number,
  name: string | null | undefined,
  account: { type?: string | null } | null | undefined,
): number {
  if (account?.type !== "loan") return plaidAmount;
  if (plaidAmount <= 0) return plaidAmount;
  if (!name || !/\bpayment\b[\s\W]*thank\s+you\b/i.test(name)) return plaidAmount;
  return -plaidAmount;
}
