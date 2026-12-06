// Shared classifier for "money movement" that should be SHOWN but never
// counted as income or expense: transfers between the user's own accounts and
// loan principal/draws (advances + principal repayments).
//
// IMPORTANT: loan INTEREST and fees are real costs, so they are deliberately
// NOT treated as transfers — e.g. "Private Loans:Boxing RX Loans:Keybank:
// Interest" must still count as an expense. Only the principal side of a loan
// is a transfer.

export function isTransferCategory(category: string | null): boolean {
  if (!category || category === "NA") return false;
  // Interest / finance charges are real expenses, never transfers — keep them
  // counted even under a loan ("Private Loans:…:Interest") category.
  if (/\binterest\b/i.test(category)) return false;
  return (
    /^transfer/i.test(category) ||
    /loan[\s_-]*(payment|disbursement)/i.test(category) ||
    /credit[\s_-]*card[\s_-]*payment/i.test(category) ||
    /^private\s+loans?:/i.test(category)
  );
}

// Build a lowercased set of account display-name variants, used to detect
// transfers whose category is literally another account's name (e.g. a
// Quicken/Simplifi export where category = "Kinecta Savings"). Masked card
// suffixes like "••••2003" are stripped so both forms match.
export function buildAccountNameSet(names: (string | null | undefined)[]): Set<string> {
  const set = new Set<string>();
  for (const raw of names) {
    const n = (raw ?? "").toLowerCase().trim();
    if (!n) continue;
    set.add(n);
    const withoutMask = n.replace(/\s*[•·*]+\d{4}\s*$/, "").trim();
    if (withoutMask && withoutMask !== n) set.add(withoutMask);
  }
  return set;
}

export function isAccountNameCategory(category: string | null, accountNames: Set<string>): boolean {
  if (category == null) return false;
  const catLower = category.toLowerCase().trim();
  if (accountNames.has(catLower)) return true;
  // Plaid sometimes uses the full card name as a category (e.g. "American
  // Express Platinum Card®") while the stored account name is shorter.
  for (const name of accountNames) {
    if (name.length >= 6 && catLower.includes(name)) return true;
  }
  return false;
}

// A balance transfer is debt movement, not spending: the card/bank pays off
// ANOTHER card's balance (e.g. US Bank prints "0000 BAL TRAN TO CAPITAL ONE").
// On the source card it lands as a charge (money out) but it is not an operating
// expense — for Chris it's the business card paying down a personal card, which
// books as an owner Distribution (see the statement-import route). Detect by
// PAYEE text since these arrive with no Plaid category.
//
// NOTE: excludes "…FEE" — a balance-transfer FEE is a real finance charge and
// must still be categorized as a fee, not swept into the distribution.
export function isBalanceTransferPayee(payee: string | null | undefined): boolean {
  if (!payee) return false;
  const p = payee.toLowerCase();
  if (/\bfee\b/.test(p)) return false; // balance-transfer FEES are real costs
  return /\bbalance\s+transfers?\b/.test(p) || /\bbal\s+tran\b/.test(p);
}

// A returned / bounced / reversed check is not income or a real expense — it
// reverses a check that was previously deposited or paid, so the credit just
// cancels the original entry. These arrive uncategorized with a bank-generated
// payee (e.g. "RETURN OF POSTED CHECK / ITEM (RECEIVED ON 06-16)"), so we
// detect them by PAYEE text and treat them as money-movement, never income.
//
// NOTE: this deliberately does NOT match "NSF FEE" or "RETURNED ITEM FEE" —
// those are real bank charges and must still count as an expense.
export function isReturnedItemPayee(payee: string | null | undefined): boolean {
  if (!payee) return false;
  const p = payee.toLowerCase();
  if (/\bfee\b/.test(p)) return false; // NSF / returned-item FEES are real costs
  return (
    // "return of posted check", "returned check", "return of deposited item", …
    /return(ed)?\s+(of\s+)?(a\s+)?(posted\s+)?(deposited\s+)?(check|item|deposit)/.test(p) ||
    // "check returned", "item returned", "deposit returned"
    /(check|item|deposit)\s+return(ed)?/.test(p) ||
    // "bounced check"
    /bounced\s+check/.test(p)
  );
}

// A payee that literally says "Transfer from X" / "Transfer to X" — or a
// bank's own "Online Banking transfer to/from X" — is inter-account money
// movement regardless of what category Plaid assigned. Catches cases where
// Plaid mis-tags an internal transfer as "Income" (e.g. "Transfer from Wells
// Fargo" landing in a savings account as $0.41 of "Income") and cases where
// a bank-initiated transfer between a customer's own accounts carries no
// transfer-shaped category at all (e.g. "Online Banking transfer to CHK
// 7793"). Anchored to the start of the payee so it doesn't match incidental
// mentions of "transfer" inside an otherwise-real income description.
export function isTransferLikePayee(payee: string | null | undefined): boolean {
  if (!payee) return false;
  return /^(online\s+banking\s+)?transfer\s+(from|to)\b/i.test(payee.trim());
}

// A positive amount landing on a credit-card-type account is a payment
// against the balance, never income — even when Plaid mis-tags it (e.g. a
// $4,000 "Payment Received" categorized as "Income"). Only overrides
// recognized INCOME categories; a credit-card refund/cashback categorized as
// something else is unaffected.
export function isCreditCardAccountType(accountType: string | null | undefined, accountSubtype: string | null | undefined): boolean {
  return accountType === "credit" || accountSubtype === "credit card";
}
