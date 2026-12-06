// IRS Schedule C line items (Form 1040, Profit or Loss From Business).
// Used to tag each chart-of-accounts entry so we can roll up to tax-return lines.

export type TaxCategory = {
  code: string;          // stored in DB
  label: string;         // shown to user
  scheduleCLine: string; // e.g. "Line 8"
  classification: "income" | "cogs" | "expense";
};

export const TAX_CATEGORIES: TaxCategory[] = [
  // Income
  { code: "gross_receipts", label: "Gross receipts or sales", scheduleCLine: "Line 1", classification: "income" },
  { code: "returns_allowances", label: "Returns and allowances", scheduleCLine: "Line 2", classification: "income" },
  { code: "other_income", label: "Other income", scheduleCLine: "Line 6", classification: "income" },

  // COGS (Part III)
  { code: "cogs_purchases", label: "Cost of goods — purchases", scheduleCLine: "Line 36", classification: "cogs" },
  { code: "cogs_labor", label: "Cost of goods — labor", scheduleCLine: "Line 37", classification: "cogs" },
  { code: "cogs_materials", label: "Cost of goods — materials & supplies", scheduleCLine: "Line 38", classification: "cogs" },
  { code: "cogs_other", label: "Cost of goods — other costs", scheduleCLine: "Line 39", classification: "cogs" },

  // Expenses (Part II)
  { code: "advertising", label: "Advertising", scheduleCLine: "Line 8", classification: "expense" },
  { code: "car_truck", label: "Car & truck expenses", scheduleCLine: "Line 9", classification: "expense" },
  { code: "commissions_fees", label: "Commissions & fees", scheduleCLine: "Line 10", classification: "expense" },
  { code: "contract_labor", label: "Contract labor (1099s)", scheduleCLine: "Line 11", classification: "expense" },
  { code: "depletion", label: "Depletion", scheduleCLine: "Line 12", classification: "expense" },
  { code: "depreciation", label: "Depreciation", scheduleCLine: "Line 13", classification: "expense" },
  { code: "employee_benefits", label: "Employee benefit programs", scheduleCLine: "Line 14", classification: "expense" },
  { code: "insurance", label: "Insurance (not health)", scheduleCLine: "Line 15", classification: "expense" },
  { code: "interest_mortgage", label: "Interest — mortgage", scheduleCLine: "Line 16a", classification: "expense" },
  { code: "interest_other", label: "Interest — other", scheduleCLine: "Line 16b", classification: "expense" },
  { code: "legal_professional", label: "Legal & professional services", scheduleCLine: "Line 17", classification: "expense" },
  { code: "office_expense", label: "Office expense", scheduleCLine: "Line 18", classification: "expense" },
  { code: "pension_profit_sharing", label: "Pension & profit-sharing plans", scheduleCLine: "Line 19", classification: "expense" },
  { code: "rent_vehicles", label: "Rent — vehicles/machinery/equipment", scheduleCLine: "Line 20a", classification: "expense" },
  { code: "rent_other", label: "Rent — other (real estate)", scheduleCLine: "Line 20b", classification: "expense" },
  { code: "repairs_maintenance", label: "Repairs & maintenance", scheduleCLine: "Line 21", classification: "expense" },
  { code: "supplies", label: "Supplies", scheduleCLine: "Line 22", classification: "expense" },
  { code: "taxes_licenses", label: "Taxes & licenses", scheduleCLine: "Line 23", classification: "expense" },
  { code: "travel", label: "Travel", scheduleCLine: "Line 24a", classification: "expense" },
  { code: "meals", label: "Deductible meals (50%)", scheduleCLine: "Line 24b", classification: "expense" },
  { code: "utilities", label: "Utilities", scheduleCLine: "Line 25", classification: "expense" },
  { code: "wages", label: "Wages (W-2 employees)", scheduleCLine: "Line 26", classification: "expense" },
  { code: "other_expense", label: "Other expenses", scheduleCLine: "Line 27a", classification: "expense" },

  // Non-deductible / not on Sched C
  { code: "non_deductible", label: "Non-deductible (personal/draw)", scheduleCLine: "—", classification: "expense" },
];

export function findTaxCategory(code: string | null | undefined): TaxCategory | null {
  if (!code) return null;
  return TAX_CATEGORIES.find((c) => c.code === code) ?? null;
}

// Suggest a default tax_category from account path/name. Best-effort.
export function suggestTaxCategory(path: string, classification: string): string | null {
  const p = path.toLowerCase();
  if (classification === "income") {
    if (p.includes("return") || p.includes("refund")) return "returns_allowances";
    return "gross_receipts";
  }
  if (classification === "cogs") return "cogs_purchases";
  if (classification !== "expense") return null;

  // Order matters: the first match wins, so the specific tests run before the
  // loose ones — "credit card interest" is interest, not a car, and "merchant
  // account fees" are card-processing fees, not office expense.
  if (p.includes("advertis") || p.includes("marketing")) return "advertising";
  if (p.includes("interest")) return "interest_other";
  if (p.includes("commission") || p.includes("merchant") || p.includes("processing fee") || p.includes("bank fee")) return "commissions_fees";
  if (/\b(cars?|trucks?|vehicles?|autos?|automobiles?|gas|gasoline|fuel)\b/.test(p)) return "car_truck";
  if (p.includes("contract") || p.includes("1099") || p.includes("contractor") || p.includes("freelanc")) return "contract_labor";
  if (p.includes("depreciat")) return "depreciation";
  if (p.includes("insurance")) return "insurance";
  if (p.includes("legal") || p.includes("accounting") || p.includes("professional")) return "legal_professional";
  if (p.includes("utilit") || p.includes("water") || p.includes("electric") || p.includes("internet") || p.includes("phone")) return "utilities";
  if (p.includes("office") || p.includes("software") || p.includes("subscription")) return "office_expense";
  if (p.includes("rent")) return "rent_other";
  if (p.includes("repair") || p.includes("maintenance")) return "repairs_maintenance";
  if (p.includes("supplies") || p.includes("supply")) return "supplies";
  if (p.includes("tax") || p.includes("license") || p.includes("permit")) return "taxes_licenses";
  if (p.includes("travel") || p.includes("airfare") || p.includes("hotel") || p.includes("lodging")) return "travel";
  if (p.includes("meal") || p.includes("restaurant") || p.includes("food")) return "meals";
  if (p.includes("payroll") || p.includes("wage") || p.includes("salary")) return "wages";
  return "other_expense";
}
