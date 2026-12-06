import type { DebtType, DebtScope } from "@/lib/debt";

export type SimplifiLiability = {
  name: string;
  type: DebtType;
  scope: Extract<DebtScope, "chris" | "business">;
  // Parallel to SIMPLIFI_MONTHS; null = no entry for that month
  balances: (number | null)[];
};

/** First-of-month dates matching the CSV columns (Dec 2025 → May 2026). */
export const SIMPLIFI_MONTHS = [
  "2025-12-01",
  "2026-01-01",
  "2026-02-01",
  "2026-03-01",
  "2026-04-01",
  "2026-05-01",
] as const;

// Balances are stored as positive numbers (debt owed).
// null  = skip that month (zero or credit balance — not a debt snapshot).
export const SIMPLIFI_LIABILITIES: SimplifiLiability[] = [
  // ── Credit cards ──────────────────────────────────────────────
  {
    name: "Barclays View Mastercard",
    type: "credit_card",
    scope: "chris",
    balances: [14890.46, 14933.64, 14977.86, 14835.30, 14568.97, 14676.94],
  },
  {
    name: "Business Platinum Card®",
    type: "credit_card",
    scope: "business",
    // Dec was $0
    balances: [null, 15616.18, 6001.92, 5387.02, 5801.69, 6110.94],
  },
  {
    name: "Citi Double Cash® Card",
    type: "credit_card",
    scope: "chris",
    balances: [7845.43, 10984.95, 10828.23, 10670.39, 10492.56, 10557.34],
  },
  {
    name: "Keybank Credit Line",
    type: "credit_card",
    scope: "chris",
    // Dec was $0
    balances: [null, 2349.19, 14423.61, 14303.41, 14184.22, 14184.22],
  },
  {
    name: "Macys-6188",
    type: "credit_card",
    scope: "chris",
    // Only Dec had a balance
    balances: [29.00, null, null, null, null, null],
  },
  {
    name: "Platinum Card®",
    type: "credit_card",
    scope: "chris",
    // Dec was a credit balance ($376.60 positive = no debt)
    balances: [null, 2537.69, 7575.00, 8504.56, 10504.01, 11492.33],
  },
  {
    name: "Quicksilver",
    type: "credit_card",
    scope: "chris",
    // Dec was a credit balance; Feb/Apr/May were $0
    balances: [null, 100.64, null, 28.03, null, null],
  },
  // ── Line of credit ────────────────────────────────────────────
  {
    name: "KINECTA PERSONAL LOC",
    type: "line_of_credit",
    scope: "chris",
    balances: [26873.80, 36182.07, 35849.16, 34689.64, 33604.58, 33604.58],
  },
  // ── Home loans ────────────────────────────────────────────────
  {
    name: "Forbearance Loan",
    type: "other",
    scope: "chris",
    balances: [30000.00, 30000.00, 30000.00, 30000.00, 30000.00, 30000.00],
  },
  {
    name: "HOME EQUITY LOAN 79",
    type: "mortgage",
    scope: "chris",
    balances: [201421.19, 201016.42, 201016.42, 200197.99, 200197.99, 200197.99],
  },
  {
    name: "TD BANK MORTGAGE",
    type: "mortgage",
    scope: "chris",
    balances: [268350.36, 268350.36, 268350.36, 268350.36, 268350.36, 268350.36],
  },
  // ── Vehicle loan ──────────────────────────────────────────────
  {
    name: "CHASE AUTO ACCOUNT",
    type: "auto_loan",
    scope: "chris",
    balances: [30539.54, 29850.33, 29152.04, 28459.31, 28459.31, 27764.82],
  },
  // ── Other liabilities ─────────────────────────────────────────
  {
    name: "Cedars Medical",
    type: "other",
    scope: "chris",
    balances: [2888.16, 2798.16, 2708.16, 2618.16, 2528.16, 2528.16],
  },
  {
    name: "SoFi Refi Personal Loan",
    type: "personal_loan",
    scope: "chris",
    balances: [52301.17, 52855.65, 50781.87, 51000.41, 49824.70, 49981.89],
  },
];
