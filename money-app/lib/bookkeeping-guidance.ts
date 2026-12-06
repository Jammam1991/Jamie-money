// Deterministic "how do I book-keep this?" hints.
//
// Given one transaction, return a plain-English suggestion + explanation so the
// hover/tap help popup can answer "I'm not sure how to record this" instantly,
// with no API call. The rules mirror the auto-categorization patterns already
// in the app (transfer-detect, the Zelle/Venmo/contractor rules, owner-draw,
// Venmo cashout) so the guidance matches what the rest of the app would do.
//
// For anything we don't recognize, we still return generic money-in vs
// money-out guidance — the popup always has something useful to say, and the
// "Ask AI" button is there for the genuinely confusing ones.

export type BookkeepingScope = "personal" | "business";

export type GuidanceInput = {
  payee: string | null;
  // Signed amount as shown to the user: positive = money in, negative = money out.
  amount: number;
  // Optional explicit direction; falls back to the sign of `amount`.
  direction?: "in" | "out";
  // The category / account leaf currently on the transaction (or null).
  category?: string | null;
  account?: string | null;
  scope: BookkeepingScope;
};

export type Guidance = {
  // Short headline, e.g. "Looks like a credit-card payment".
  title: string;
  // The suggested label/category to use (kept short — shown as a chip).
  suggestion: string;
  // ELI5 explanation of why / what it means.
  explanation: string;
  // Optional extra "watch out" line.
  note?: string;
  // True when we matched a specific known pattern (vs. a generic fallback).
  matched: boolean;
};

// Payment phrases / card-mask hints that mark a credit-card payment — same idea
// as lib/transfer-detect.ts.
const CC_PAYMENT = /\b(epayment|epay|autopay|auto\s*pay|bill\s*pay|billpay|card\s*(payment|pmt)|credit\s*card\s*payment|ach\s*pmt|online\s*pmt|mobile\s*pmt)\b/i;
const CARD_MASK = /(crd|card|cc|creditcard|acct|account)\s*#?\s*\d{4}\b/i;
const ISSUER = /\b(amex|american\s*express|chase|citi|barclays|capital\s*one|capone|discover|wells\s*fargo|bank\s*of\s*america|bofa|us\s*bank|navy\s*federal|penfed|sofi|apple\s*card)\b/i;

// Person-to-person money apps.
const P2P = /\b(zelle|venmo|cash\s*app|cashapp|paypal)\b/i;

// Names that the app already routes (see memory: contractor + owner-draw rules).
const CONTRACTOR = /\b(haik|greg|lisk|mario|castro)\b/i;
const MONTIER = /\bmontier\b/i;
const HECTOR = /\bhector\b/i;

// A few common expense keywords so the generic case can be a little smarter.
const EXPENSE_HINTS: { re: RegExp; cat: string }[] = [
  { re: /\b(shell|chevron|exxon|mobil|gas|fuel|bp|arco|76)\b/i, cat: "Auto & Transport:Gas & Fuel" },
  { re: /\b(safeway|kroger|trader\s*joe|whole\s*foods|costco|grocery|sprouts|aldi|ralphs)\b/i, cat: "Groceries" },
  { re: /\b(restaurant|cafe|coffee|starbucks|pizza|grill|taco|sushi|doordash|uber\s*eats|grubhub)\b/i, cat: "Dining & Drinks:Restaurants" },
  { re: /\b(insurance|geico|state\s*farm|progressive|allstate)\b/i, cat: "Bills & Utilities:Insurance" },
  { re: /\b(rent|lease)\b/i, cat: "Bills & Utilities:Rent" },
  { re: /\b(pg&e|edison|water|electric|utility|comcast|xfinity|at&t|verizon|t-mobile)\b/i, cat: "Bills & Utilities" },
  { re: /\b(fee|service\s*charge|overdraft|nsf|atm)\b/i, cat: "Fees & Charges" },
  { re: /\b(amazon|target|walmart|best\s*buy|office\s*depot|staples)\b/i, cat: "Shopping" },
  { re: /\b(google|meta|facebook|instagram|ads?|advertis|marketing|mailchimp)\b/i, cat: "Services" },
];

export function getBookkeepingGuidance(input: GuidanceInput): Guidance {
  const payee = (input.payee ?? "").trim();
  const dir = input.direction ?? (input.amount >= 0 ? "in" : "out");
  const isBiz = input.scope === "business";

  // 1. Credit-card payment → it's a transfer, not an expense.
  if (payee && (CC_PAYMENT.test(payee) || CARD_MASK.test(payee)) && (ISSUER.test(payee) || CARD_MASK.test(payee))) {
    return {
      title: "Looks like a credit-card payment",
      suggestion: "Transfer to that card",
      explanation:
        "This is paying off a credit card. That's not a new expense — the money just moves from your bank to your card. Record it as a Transfer to that specific card (e.g. \"Transfer: Amex\"), not as spending. The actual expenses already showed up when you used the card.",
      note: "Name the exact card so the two sides match up.",
      matched: true,
    };
  }

  // 2. Contractor pay (Haik / Greg Lisk / Mario Castro).
  if (payee && CONTRACTOR.test(payee) && dir === "out") {
    return {
      title: "Looks like paying a worker",
      suggestion: "Contract labor",
      explanation:
        "This is money out to someone who does work for the business. Book it as Contract labor (Mario's admin work goes under Contract labor: Admin). At tax time these add up on the contractor line.",
      matched: true,
    };
  }

  // 3. Montier — owner draw / money to Chris's own business.
  if (payee && MONTIER.test(payee)) {
    return {
      title: "Money to Montier",
      suggestion: dir === "out" ? "Owner Draw" : "Owner contribution",
      explanation:
        "Montier is your own business, so this isn't a regular expense. Money going to Montier is usually an Owner Draw (you taking money out), not Contract Labor. Money coming back in is an owner contribution.",
      note: "There are exceptions — flag it if you're unsure.",
      matched: true,
    };
  }

  // 4. Hector — private loan in, dinner out.
  if (payee && HECTOR.test(payee)) {
    if (dir === "in") {
      return {
        title: "Money from Hector",
        suggestion: "Private Loans: Hector",
        explanation: "Money coming in from Hector is a private loan, not income. Book it under Private Loans: Hector.",
        matched: true,
      };
    }
    return {
      title: "Money to Hector",
      suggestion: "Restaurants (if it's dinner)",
      explanation: "If this is paying Hector back for dinner, it's a Restaurants/Meals expense. If it's repaying a loan, book it against the Hector loan instead.",
      matched: true,
    };
  }

  // 5. Venmo "Des Cashout" pattern → rent vs personal.
  if (payee && /venmo/i.test(payee) && /cash\s*out/i.test(payee)) {
    return {
      title: "Venmo cashout",
      suggestion: Math.abs(input.amount) >= 3000 ? "Rent (Lennon Court)" : "Personal cashout",
      explanation:
        "Big regular Venmo cashouts (around $3,600/mo) are the Lennon Court rent. Small ones are usually just personal cash moves. Check the amount and the account to tell them apart.",
      note: "Flag it if the amount looks off.",
      matched: true,
    };
  }

  // 6. Generic person-to-person app (Zelle / Venmo / Cash App / PayPal).
  if (payee && P2P.test(payee)) {
    return {
      title: "Person-to-person payment",
      suggestion: "Depends who & what for — flag it",
      explanation:
        dir === "out"
          ? "Money sent through a money app. What it is depends on who you paid: a worker → Contract labor; yourself → Owner Draw; a personal gift or reimbursement → leave it out of the business. When unsure, flag it for review."
          : "Money received through a money app. Could be a customer paying you (Income), a loan, or a personal repayment. When unsure, flag it for review.",
      note: "These often need a human eye — flagging keeps them on your to-review list.",
      matched: true,
    };
  }

  // 7. Money in (not matched above).
  if (dir === "in") {
    return {
      title: "Money coming in",
      suggestion: isBiz ? "Income (or Transfer / Refund)" : "Income, Refund, or Transfer",
      explanation:
        "Money landed in your account. If it's from a customer or sale, it's Income. If it's a refund, match it back to the original purchase so it cancels out. If you just moved money between your own accounts, it's a Transfer — not income.",
      matched: false,
    };
  }

  // 8. Money out — try a keyword hint, else generic expense.
  const hint = EXPENSE_HINTS.find((h) => h.re.test(payee));
  if (hint) {
    return {
      title: "Looks like a regular expense",
      suggestion: hint.cat,
      explanation:
        `Money going out that looks like "${hint.cat.split(":").pop()?.trim()}". Pick that category if it fits. If part of it was personal, split it or leave the personal piece out.`,
      matched: true,
    };
  }

  return {
    title: "Money going out",
    suggestion: isBiz ? "Pick the matching expense" : "Pick the matching category",
    explanation:
      "Money left your account to pay for something. Choose the category that matches what you bought. If it was paying off a credit card or moving money to another account, that's a Transfer, not an expense. If it mixed business and personal, split it.",
    matched: false,
  };
}
