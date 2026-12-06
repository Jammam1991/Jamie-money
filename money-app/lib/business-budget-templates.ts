// Template P&L categories used by the Business Budget page. Kept in a
// shared module so the Business Overview projection card can apply the
// same per-leaf projection math (in particular, surface template
// categories that have history but no actual/budget yet — those still
// contribute to the budget page's "Total Exp." projection via the 3-month
// average fallback). Keep these sets in sync with the budget page header.

import { JAMIE_BUDGET_LEAVES } from "./business-distributions";

export const INCOME_CATS = new Set<string>([
  "Sales",
  "Class Pass Sales",
  "Private Training",
  "M Sales",
  "Sales of Product Income",
  "Credit card rewards",
  "Sale of an asset",
  // Contra-income, NOT costs. `Sales:Chargebacks` and `Sales:Refunds` are
  // income-classified accounts, so their amount is computed credit − debit and
  // comes out NEGATIVE. Listing them under VARIABLE_CATS put those negatives in
  // the expense group, where they *reduced* Total Expenses while Gross Income
  // stopped netting them — counting the same dollars twice in the gym's favour
  // ($8,442.74 of phantom 2025 Operating Profit). They belong with the income
  // they reverse, which is also where the Reports P&L shows them.
  "Chargebacks",
  "Refunds",
]);

export const FIXED_CATS = new Set<string>([
  "Gross Rent",
  "CAM",
  "Liability insurance",
  "Workers' compensation insurance",
  "Business loan interest",
  "Credit card interest",
  "Taxes",
  "Accounting fees",
  "Legal Fees",
  "Software & apps",
  "Internet & TV services",
  "Phone service",
  "Business licenses",
]);

export const VARIABLE_CATS = new Set<string>([
  "Flyer Distribution",
  "Marketing Consultation",
  "Media Content",
  "Member Celebration",
  "Misc Marketing Costs",
  "Ad Manager",
  "Wages",
  "Admin",
  "Fee",
  "Bank fees & service charges",
  "Memberships & subscriptions",
  "Meals Business Related",
  "Merchant account fees",
  "Office supplies",
  "Printing & photocopying",
  "Shipping & postage",
  "Small tools & equipment",
  "Filtered Water",
  "Water & sewer",
  "Cleaning",
  "Repairs",
  "Supplies & materials",
  "Taxes paid",
  "Depreciation expenses",
]);

export const JAMIE_CATS = JAMIE_BUDGET_LEAVES;

export const ALL_TEMPLATE_CATS = new Set<string>([
  ...INCOME_CATS,
  ...FIXED_CATS,
  ...VARIABLE_CATS,
  ...JAMIE_CATS,
]);
