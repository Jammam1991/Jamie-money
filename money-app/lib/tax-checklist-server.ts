/**
 * Reads the books for the handful of yes/no signals the CPA checklist uses to
 * sort itself — "you clearly have a rental", "you paid 4 contractors over
 * $600", "there's $2,100 of charity sitting in here".
 *
 * Everything is best-effort. A table that doesn't exist yet or a query that
 * fails just leaves that signal at zero, which downgrades an item from "the
 * books say this is yours" to "only you know" — never the other way round.
 */

import { createClient } from "@/lib/supabase/server";
import { getContractorTotals } from "@/lib/contractor-totals";
import type { TaxActuals } from "@/lib/tax-actuals";
import { emptySignals, type ChecklistSignals } from "@/lib/tax-cpa-checklist";

const CONTRACTOR_1099_THRESHOLD = 600;

export async function loadChecklistSignals(
  year: number,
  actuals: TaxActuals
): Promise<ChecklistSignals> {
  const base: ChecklistSignals = {
    ...emptySignals(year),
    wages: actuals.w2Wages,
    businessIncome: actuals.businessIncome,
    businessNetProfit: actuals.businessNetProfit,
    rentalIncome: actuals.rentalIncomeGross,
    interestDividends: actuals.interestDividends,
    disabilityIncome: actuals.disabilityIncome,
    hsaContribution: actuals.hsaContribution,
    propertyTaxes: actuals.propertyTaxes,
    charitableGifts: actuals.charitableGifts,
    mortgageInterestCandidates: actuals.mortgageInterestCandidates.reduce(
      (sum, c) => sum + Math.abs(c.amount),
      0
    ),
    federalEstimatedPaid: actuals.federalEstimatedPaid,
    stateEstimatedPaid: actuals.stateEstimatedPaid,
  };

  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return base;

  const [properties, holdings, vehicles, debts, contractors] = await Promise.all([
    supabase.from("real_estate").select("property_type").eq("user_id", user.id),
    supabase.from("investment_holdings").select("id").eq("user_id", user.id).limit(50),
    supabase.from("vehicles").select("id").eq("user_id", user.id).limit(50),
    supabase.from("debt_accounts").select("type, scope").eq("user_id", user.id),
    supabase
      .from("business_contractors")
      .select("id, w9_on_file")
      .eq("user_id", user.id)
      .eq("is_active", true),
  ]);

  base.rentalPropertyCount = (properties.data ?? []).filter((p) =>
    ["rental", "investment"].includes(String(p.property_type ?? "").toLowerCase())
  ).length;
  base.investmentHoldingCount = (holdings.data ?? []).length;
  base.vehicleCount = (vehicles.data ?? []).length;

  for (const d of debts.data ?? []) {
    const type = String(d.type ?? "");
    if (type === "mortgage") base.mortgageCount++;
    if (type === "student_loan") base.studentLoanCount++;
    // A line of credit counts here too — the gym's LOCs carry deductible
    // interest exactly like a term loan does.
    if (String(d.scope) === "business" && type !== "credit_card") base.businessLoanCount++;
  }

  // 1099-NEC is driven by what actually hit a Contract labor account this year,
  // not by whether someone is tagged as a contractor.
  const ids = (contractors.data ?? []).map((c) => c.id as string);
  if (ids.length > 0) {
    const totals = await getContractorTotals(
      supabase,
      user.id,
      ids,
      `${year}-01-01`,
      `${year}-12-31`
    );
    for (const c of contractors.data ?? []) {
      const paid = totals.get(c.id as string)?.contractLabor ?? 0;
      // Whole cents: a float sum of several payments totalling exactly $600 can
      // land on 599.9999999999999 and silently fall out of the filing list.
      if (Math.round(paid * 100) < Math.round(CONTRACTOR_1099_THRESHOLD * 100)) continue;
      base.contractorsToFile++;
      if (!c.w9_on_file) base.contractorsMissingW9++;
    }
  }

  return base;
}
