import type { SupabaseClient } from "@supabase/supabase-js";
import { fetchAllRows } from "@/lib/supabase/fetch-all";

// Root of the chart-of-accounts subtree that holds 1099-reportable pay.
export const CONTRACT_LABOR_ROOT = "Contract labor";
// Root of the subtree that holds W-2 wages. Reported on a W-2/941, never a 1099.
export const PAYROLL_ROOT = "Payroll expenses";

function isUnder(path: string | null | undefined, root: string): boolean {
  if (!path) return false;
  return path === root || path.startsWith(`${root}:`);
}

export function isContractLaborPath(path: string | null | undefined): boolean {
  return isUnder(path, CONTRACT_LABOR_ROOT);
}

export function isPayrollPath(path: string | null | undefined): boolean {
  return isUnder(path, PAYROLL_ROOT);
}

// A per-coach sub-account of Contract labor ("Contract labor:Haik Sarkis",
// "Contract labor:Greg Lisk", …) — i.e. someone the gym dashboard's payroll
// system schedules and pays. `Contract labor:Admin` (Mario Castro / Gym
// Reinforcements) is NOT on that schedule, so it keeps projecting on its own.
//
// Why this matters for projections: the gym payroll feed gives ONE upcoming
// payout covering every coach, and MoneyApp applies it to the `Contract labor`
// parent. If each coach sub-account also projected from its own 3-month
// history, the month's coach cost got counted twice — August 2026 projected
// $3,435 (parent $1,085 + Haik $1,700 + Greg $650) against a real ~$2,443.
export function isCoachSubAccountPath(path: string | null | undefined): boolean {
  if (!path) return false;
  if (!path.startsWith(`${CONTRACT_LABOR_ROOT}:`)) return false;
  const sub = path.slice(CONTRACT_LABOR_ROOT.length + 1).trim().toLowerCase();
  return sub.length > 0 && !sub.startsWith("admin");
}

/**
 * Coach pay already posted to rows that render ALONGSIDE the `Contract labor`
 * parent instead of inside it.
 *
 * The per-coach budgets ("Contract labor:Haik Sarkis", ":Greg Lisk") carry no
 * parent_category, so every coach is a top-level budget row of its own and the
 * parent row's posted figure stays $0 all month even while coaches are paid.
 * The gym dashboard's payroll total covers the WHOLE coach subtree, so parking
 * it on the parent un-netted counts every completed run twice — on 09/08/2026
 * Contract labor read $1,984 (parent) + $955 (Haik) + $180 (Greg) = $3,119
 * against a real month cost of $1,984, and the gap grew with each payday.
 *
 * Subtracting this from the gym total leaves only the payroll still to come on
 * the parent row, so parent + coach rows sum back to the dashboard's own total.
 *
 * @param postedByLeaf leaf category → posted so far this month
 * @param pathForLeaf  leaf category → its account_path
 * @param foldedLeaves leaves already counted inside the parent row's posted
 *                     total (children with a parent_category), which must NOT
 *                     be subtracted a second time
 */
export function coachSubAccountPostedOutsideParent(
  postedByLeaf: Map<string, number>,
  pathForLeaf: (leaf: string) => string | null | undefined,
  foldedLeaves: Set<string> = new Set(),
): number {
  let sum = 0;
  for (const [leaf, posted] of postedByLeaf) {
    if (foldedLeaves.has(leaf)) continue;
    if (!isCoachSubAccountPath(pathForLeaf(leaf))) continue;
    sum += posted;
  }
  return sum;
}

export type ContractorTotals = {
  /** 1099-NEC Box 1 eligible: money posted to a Contract labor account. */
  contractLabor: number;
  /** W-2 wages: money posted to a Payroll expenses account. Never 1099-reportable. */
  payroll: number;
  /** Everything paid to this person in the window, regardless of account. */
  total: number;
};

const EMPTY: ContractorTotals = { contractLabor: 0, payroll: 0, total: 0 };

function chunk<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

/**
 * Totals what each person was paid in a date window, split by which kind of
 * account the money landed in.
 *
 * The split matters for tax: the SAME person can be a W-2 employee in one era
 * and a 1099 contractor in the next (Haik, Andrew and Asti all are). So
 * 1099-reportability cannot be a flag on the person — it is decided by the
 * journal line's account, which is what this function reads.
 *
 * `contractLabor` and `payroll` sum LINES (debit - credit), not the parent
 * transaction's amount, for two reasons: a split entry must contribute only its
 * contract-labor leg rather than the whole charge, and netting debit against
 * credit makes refunds and reversals reduce the total correctly.
 *
 * `total` deliberately sums the parent transaction amounts instead, preserving
 * the existing all-era "paid to this person" figure shown on the contractors page.
 */
export async function getContractorTotals(
  supabase: SupabaseClient,
  userId: string,
  contractorIds: string[],
  start: string,
  end: string,
): Promise<Map<string, ContractorTotals>> {
  const totals = new Map<string, ContractorTotals>();
  if (contractorIds.length === 0) return totals;

  // Paged: PostgREST caps a response at 1,000 rows without an error, and the
  // all-era contractor list can pass that.
  //
  // "Moved to Personal" entries (exclusion = true) are left out, as the P&L
  // leaves them out: the business didn't pay that person, so it must not add
  // to their 1099 box and push them over the filing line.
  // A failed read throws instead of reading as $0: "Create forms" deletes the
  // draft 1099 of anyone under the line, so a one-off database hiccup used to
  // wipe drafts, hand-typed boxes and notes included.
  const { data: txRows, error: txErr } = await fetchAllRows<{ id: string; contractor_id: string; amount: number | string | null }>(
    (from, to) =>
      supabase
        .from("business_transactions")
        .select("id, contractor_id, amount")
        .eq("user_id", userId)
        .in("contractor_id", contractorIds)
        .gte("date", start)
        .lte("date", end)
        .not("exclusion", "is", true)
        .order("id", { ascending: true })
        .range(from, to),
  );

  if (txErr) throw new Error(`Couldn't read contractor payments: ${txErr.message}`);
  const txs = txRows ?? [];
  if (txs.length === 0) return totals;

  const contractorByTx = new Map<string, string>();
  for (const t of txs) {
    const cid = t.contractor_id as string;
    contractorByTx.set(t.id as string, cid);
    const cur = totals.get(cid) ?? { ...EMPTY };
    cur.total += Number(t.amount || 0);
    totals.set(cid, cur);
  }

  // 200 ids per chunk, same as contractor-statement.ts: every payment has at
  // least two lines, so 500 ids could return 1,000+ lines and hit the cap,
  // silently dropping Contract-labor legs from the 1099 totals. Paged as well:
  // split entries carry more lines, and 200 of them can still pass 1,000.
  for (const ids of chunk([...contractorByTx.keys()], 200)) {
    const { data: lineRows, error: lineErr } = await fetchAllRows<{
      id: string;
      transaction_id: string;
      account_path: string | null;
      debit: number | string | null;
      credit: number | string | null;
    }>((from, to) =>
      supabase
        .from("business_transaction_lines")
        .select("id, transaction_id, account_path, debit, credit")
        .eq("user_id", userId)
        .in("transaction_id", ids)
        .order("id", { ascending: true })
        .range(from, to),
    );

    if (lineErr) throw new Error(`Couldn't read contractor payment lines: ${lineErr.message}`);
    for (const l of lineRows ?? []) {
      const cid = contractorByTx.get(l.transaction_id as string);
      if (!cid) continue;
      const net = Number(l.debit || 0) - Number(l.credit || 0);
      const cur = totals.get(cid) ?? { ...EMPTY };
      if (isContractLaborPath(l.account_path as string | null)) cur.contractLabor += net;
      else if (isPayrollPath(l.account_path as string | null)) cur.payroll += net;
      totals.set(cid, cur);
    }
  }

  return totals;
}
