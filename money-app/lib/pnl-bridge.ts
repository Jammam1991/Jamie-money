/**
 * The one ladder that connects the two profit numbers this app shows.
 *
 * The P&L (Budget) screen and the Reports P&L both start from the same ledger
 * and the same income, then stop at different rungs:
 *
 *   Income
 *   − Operating expenses                → Budget "Operating Profit"
 *   − Interest (financing)
 *   + Other income (grants/forgiveness)  → Reports "Net Income"
 *   − Jamie's earned pay                 → Budget "Net Profit"
 *
 * Two screens, three legitimate answers — and until this module existed, nothing
 * on either page said so. Both screens now render the SAME ladder from the SAME
 * computation, so they cannot drift into telling different stories.
 *
 * Everything here is derived from the ledger, with the active P&L lens applied
 * exactly as the rest of the app applies it (`exclusion`, No Mistakes, Slim,
 * FED). The rungs are chosen to reproduce what each screen's own tiles show:
 *
 *  • `operatingProfit` reproduces the Budget screen's OPERATING PROFIT tile —
 *    interest is carved out (`isFinanceChargeCategory`), and so is any expense
 *    category the user dragged into the Jamie group, because the Budget screen
 *    subtracts those at "Jamie Pay" instead of inside Operating Expenses.
 *  • `netIncome` reproduces the Reports NET INCOME tile — a plain accounting
 *    P&L: every expense counts, owner draws don't (a draw is equity, not cost).
 *  • `netProfit` reproduces the Budget screen's NET PROFIT milestone: only the
 *    share of Jamie's draws he EARNED (gym dashboard, lib/jamie-earned.ts)
 *    sits above it, the same earnedShare BusinessBudgetGrouped applies.
 *
 * Verified against both screens on 08/15/2026 for 2026 YTD ($10,394 / $28,634 /
 * −$4,717) and the BoxingRX era ($4,538 / $11,265).
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import { fetchAllBusinessTransactions } from "./business-lines";
import { fetchMistakeScales, lensIsActive, scaleFor } from "./pnl-lens-scales";
import { isAccountPnlHidden, type PnlLens } from "./pnl-lens";
import { isOtherIncomeLine } from "./business-operational";
import { isFinanceChargeCategory } from "./business-cashflow-aggregates";
import {
  isJamieDistPath,
  jamieQboRegex,
  jamieExcludeRegex,
} from "./business-distributions";
import { fetchJamieEarned } from "./jamie-earned";

export type PnlBridge = {
  /** Gym revenue. Identical on both screens. Excludes grants/forgiveness. */
  income: number;
  /** Budget "OPERATING EXPENSES" — everything except interest and Jamie-group rows. */
  operatingExpenses: number;
  /** Budget "OPERATING PROFIT". */
  operatingProfit: number;
  /** Loan and credit-card interest. In Reports' Expenses, not in Budget's. */
  interest: number;
  /** Expense-classified categories the user dragged into the Jamie group.
   *  Reports counts them as expenses; the Budget screen moves them to Jamie Pay.
   *  Normally $0 — a rung that only appears when it isn't. */
  jamieExpenseCategories: number;
  /** Grants / loan forgiveness. In Reports' Net Income, outside Budget's
   *  Gross Income and Operating Profit. */
  otherIncome: number;
  /** Reports "EXPENSES" — every expense line, interest included. */
  accountingExpenses: number;
  /** Reports "NET OPERATING INCOME" — Revenue − Expenses, before other income.
   *  The rung that makes the Reports tiles add up left to right. */
  netOperatingIncome: number;
  /** Reports "NET INCOME". */
  netIncome: number;
  /** Jamie's owner draws booked to equity. Never an expense in Reports. */
  jamieEquityDraws: number;
  /** Budget "Jamie Pay" (equity draws + any Jamie-group expense categories). */
  jamiePay: number;
  /** The part of jamiePay beyond what he earned — below Budget's Net Profit. */
  jamieDrawsBeyondPay: number;
  /** Budget "NET PROFIT". */
  netProfit: number;
};

type BridgeLine = {
  account_path: string;
  classification: string;
  debit: number | string | null;
  credit: number | string | null;
};

type BridgeTx = {
  id: string;
  exclusion?: boolean | null;
  business_transaction_lines: BridgeLine[] | null;
};

const PL_EXPENSE_CLASSES = new Set(["expense", "cogs", "other_expense"]);

const leafOf = (path: string) =>
  path.includes(":") ? path.split(":").pop()!.trim() : path.trim();

const r2 = (n: number) => Math.round(n * 100) / 100;

/**
 * Jamie's own money leaving the business as an owner draw. Mirrors the Budget
 * screen's equity handling: the dedicated Distributions - Jamie tree plus the
 * legacy /jamie|taycan/ paths, minus advances (money moving, not money taken).
 */
function isJamieDrawLine(path: string): boolean {
  if (jamieExcludeRegex.test(path)) return false;
  return isJamieDistPath(path) || jamieQboRegex.test(path);
}

export async function fetchPnlBridge(
  supabase: SupabaseClient,
  userId: string,
  range: { start: string; end: string },
  lens: PnlLens,
): Promise<PnlBridge> {
  const [txs, scales, hiddenAccountPaths, jamieGroupCats, jamieEarned] = await Promise.all([
    fetchAllBusinessTransactions(
      supabase,
      userId,
      "id, exclusion, business_transaction_lines(account_path, classification, debit, credit)",
      range,
    ) as Promise<unknown[]>,
    lensIsActive(lens)
      ? fetchMistakeScales(supabase, userId, range.start, range.end, lens)
      : Promise.resolve(null),
    lens.slim
      ? supabase
          .from("business_accounts")
          .select("path, pnl_hidden")
          .eq("user_id", userId)
          .then(({ data }) =>
            ((data ?? []) as { path: string; pnl_hidden?: boolean | null }[])
              .filter((a) => a.pnl_hidden === true)
              .map((a) => a.path),
          )
      : Promise.resolve([] as string[]),
    // Rows the user dragged into the Jamie group on the Budget screen. Matched
    // on the leaf name, which is what that screen keys its budget rows by.
    supabase
      .from("business_group_overrides")
      .select("category, group_key")
      .eq("user_id", userId)
      .eq("group_key", "jamie")
      .then(({ data }) =>
        new Set(
          ((data ?? []) as { category: string }[]).map((r) =>
            r.category.trim().toLowerCase(),
          ),
        ),
      ),
    fetchJamieEarned(range.start, range.end).catch(() => null),
  ]);

  let income = 0;
  let otherIncome = 0;
  let accountingExpenses = 0;
  let interest = 0;
  let jamieExpenseCategories = 0;
  let jamieEquityDraws = 0;

  for (const raw of txs as BridgeTx[]) {
    // "Move to Personal" is not a business figure under ANY lens.
    if (raw.exclusion === true) continue;
    const scale = scaleFor(scales, raw.id);
    if (scale <= 0) continue;

    for (const line of raw.business_transaction_lines ?? []) {
      const path = line.account_path ?? "";
      // Slim's category half: a chart account flagged "Hide from P&L", and
      // everything nested under it, leaves the statement.
      if (lens.slim && isAccountPnlHidden(path, hiddenAccountPaths)) continue;

      const debit = (Number(line.debit) || 0) * scale;
      const credit = (Number(line.credit) || 0) * scale;
      const cls = line.classification;

      if (isOtherIncomeLine({ classification: cls, account_path: path })) {
        otherIncome += credit - debit;
        continue;
      }
      if (cls === "income") {
        income += credit - debit;
        continue;
      }
      if (PL_EXPENSE_CLASSES.has(cls)) {
        const amt = debit - credit;
        accountingExpenses += amt;
        const leaf = leafOf(path);
        if (isFinanceChargeCategory(leaf)) interest += amt;
        else if (jamieGroupCats.has(leaf.toLowerCase())) jamieExpenseCategories += amt;
        continue;
      }
      if (cls === "equity" && isJamieDrawLine(path)) {
        jamieEquityDraws += debit - credit;
      }
    }
  }

  const operatingExpenses = accountingExpenses - interest - jamieExpenseCategories;
  const operatingProfit = income - operatingExpenses;
  const netOperatingIncome = income - accountingExpenses;
  const netIncome = netOperatingIncome + otherIncome;
  // Same split as the Budget screen; share 1 (whole draw above the line)
  // whenever the gym's earned figure is missing.
  const jamieGroupTotal = jamieEquityDraws + jamieExpenseCategories;
  const earnedShare =
    jamieEarned != null && jamieEarned.earned > 0 && jamieGroupTotal > 0
      ? Math.min(1, jamieEarned.earned / jamieGroupTotal)
      : 1;
  const jamieDrawsBeyondPay = jamieGroupTotal * (1 - earnedShare);
  // netIncome already carries the Jamie-group expense categories.
  const netProfit = netIncome + jamieExpenseCategories - jamieGroupTotal * earnedShare;

  return {
    income: r2(income),
    operatingExpenses: r2(operatingExpenses),
    operatingProfit: r2(operatingProfit),
    interest: r2(interest),
    jamieExpenseCategories: r2(jamieExpenseCategories),
    otherIncome: r2(otherIncome),
    accountingExpenses: r2(accountingExpenses),
    netOperatingIncome: r2(netOperatingIncome),
    netIncome: r2(netIncome),
    jamieEquityDraws: r2(jamieEquityDraws),
    jamiePay: r2(jamieGroupTotal),
    jamieDrawsBeyondPay: r2(jamieDrawsBeyondPay),
    netProfit: r2(netProfit),
  };
}
