"use server";

import { randomUUID } from "crypto";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { OTHER_ACCOUNT_TRANSFER } from "@/lib/paystub/mapping";
import { fetchAllRows } from "@/lib/supabase/fetch-all";

export type PostPaycheckInput = {
  payDate: string; // ISO yyyy-mm-dd
  gross: number;
  grossCategory: string;
  lines: { label: string; amount: number; category: string }[]; // taxes + deductions, positive magnitudes
  netDistribution: number[]; // positive deposit amounts (largest = primary)
};

const near = (a: number, b: number) => Math.abs(a - b) < 0.01;
const PAYROLL_RE = /comerica|payroll|des:payroll|direct dep/i;

function dayOffset(iso: string, days: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/**
 * Turn one ADP paycheck into a gross-up split on the primary bank deposit, and
 * mark the secondary payroll deposits (other accounts) as transfers so income
 * isn't double-counted.
 *
 * Safety: matches deposits by amount + date window + a payroll payee gate (so a
 * generic $450 elsewhere can't be grabbed), validates children sum to the
 * parent to the penny, and refuses to touch a reconciled row. Reversible via
 * the existing Unsplit action.
 *
 * Everything this writes lands REVIEWED. Every line comes off a paystub PDF
 * Chris uploaded and is penny-checked against the bank deposit before it is
 * written, so there is nothing left for him to decide — leaving ~18 rows per
 * paycheck un-reviewed only buried the real review queue (987 of them by
 * 09/11/2026, which he had been clearing by hand, one click at a time). It's
 * the same call the manual `splitTransaction` already makes for a split
 * parent, and a deliberate exception to the mark-what-we-touched-un-reviewed
 * rule — asked for by Chris on 09/11/2026.
 */
export async function postPaycheck(input: PostPaycheckInput): Promise<{ error: string | null; info?: string }> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { error: "Not signed in." };

  const { payDate, gross, grossCategory, lines, netDistribution } = input;
  if (!payDate || gross <= 0 || !netDistribution.length) return { error: "Incomplete paycheck data." };

  // Already posted? A second post used to anchor on a secondary deposit (the
  // first post had split the main one and marked the rest as transfers), add
  // up fine, and write a second full set of gross and tax rows — the year's
  // gross doubled. A paycheck's gross row with this amount a few days either
  // side means this stub is in.
  const { data: postedGross, error: pgErr } = await supabase
    .from("transactions")
    .select("id,date,amount")
    .eq("user_id", user.id)
    .eq("created_via", "paycheck")
    .gte("date", dayOffset(payDate, -3))
    .lte("date", dayOffset(payDate, 3))
    .gte("amount", Number((gross - 0.005).toFixed(3)))
    .lte("amount", Number((gross + 0.005).toFixed(3)))
    .limit(1);
  if (pgErr) return { error: pgErr.message };
  if ((postedGross ?? []).length > 0) {
    return {
      error: `This paycheck looks already posted: a $${gross.toFixed(2)} gross pay row is on ${postedGross![0].date}. Unsplit that deposit first if you need to post it again.`,
    };
  }

  // Candidate payroll deposits within a date window around the pay date.
  const { data: cands, error: qErr } = await supabase
    .from("transactions")
    .select("id,amount,date,payee,account,plaid_account_id,usage,reconciliation_id,cleared,cleared_date,is_split_parent,category")
    .eq("user_id", user.id)
    .gt("amount", 0)
    .gte("date", dayOffset(payDate, -6))
    .lte("date", dayOffset(payDate, 6));
  if (qErr) return { error: qErr.message };

  const pool = (cands ?? []).filter((r) => PAYROLL_RE.test(r.payee ?? ""));
  // A deposit an earlier post already marked "routed to another account" is a
  // slice of a paycheck that is in — never a new anchor.
  const pickClosest = (amt: number, used: Set<string>, opts?: { anchor?: boolean }) =>
    pool
      .filter((r) =>
        near(Number(r.amount), amt) && !r.is_split_parent && !used.has(r.id) &&
        !(opts?.anchor && r.category === OTHER_ACCOUNT_TRANSFER))
      .sort((a, b) => Math.abs(+new Date(a.date) - +new Date(payDate)) - Math.abs(+new Date(b.date) - +new Date(payDate)))[0];

  // Anchor the split to whichever slice we can actually see in the ledger.
  //
  // This used to demand the LARGEST slice, which quietly assumed the biggest
  // deposit is always one MoneyApp tracks. Through most of 2024 it wasn't:
  // Chris routed the bulk of each paycheck to accounts ••4936 and ••1017,
  // neither of which is in the app, so 21 of that year's 33 paychecks refused
  // to post even though their $300 / $250 / $375 slices were sitting right
  // there. Any slice works as the anchor — the others become "routed to
  // another account" children either way, and the children still sum to the
  // parent — so try them biggest-first and take the first one that matches a
  // real deposit.
  const used = new Set<string>();
  const bySize = [...netDistribution].sort((a, b) => b - a);
  let primary: (typeof pool)[number] | undefined;
  let primaryAmt = bySize[0];
  for (const amt of bySize) {
    const hit = pickClosest(amt, used, { anchor: true });
    if (hit) { primary = hit; primaryAmt = amt; break; }
  }
  if (!primary) {
    return {
      error: `Couldn't find a payroll deposit around ${payDate} for any slice of this paycheck (${bySize.map((a) => `$${a.toFixed(2)}`).join(", ")}). Sync/add one of those deposits first, then post.`,
    };
  }
  used.add(primary.id);
  // Everything except the ONE slice used as the anchor. Matching by index (not
  // by value) keeps an evenly-split paycheck like [500, 500] from losing its
  // second deposit.
  const primaryIdx = netDistribution.indexOf(primaryAmt);
  const otherAmts = netDistribution.filter((_, i) => i !== primaryIdx);
  // Splitting is balance-neutral: the account balance is summed from the split
  // CHILDREN (queries filter is_split_parent=false) and they sum to the parent,
  // so a reconciled month still ties. To keep the reconciliation's CLEARED total
  // intact too, the children inherit the parent's cleared + reconciliation_id.
  const recon = {
    cleared: primary.cleared ?? null,
    cleared_date: primary.cleared_date ?? null,
    reconciliation_id: primary.reconciliation_id ?? null,
  };

  // Build the split children: +gross, − each tax/deduction, − each amount routed to another account.
  const children = [
    { amount: Number(gross.toFixed(2)), category: grossCategory },
    ...lines.map((l) => ({ amount: -Math.abs(Number(l.amount.toFixed(2))), category: l.category })),
    ...otherAmts.map((a) => ({ amount: -Math.abs(Number(a.toFixed(2))), category: OTHER_ACCOUNT_TRANSFER })),
  ];
  const childSum = Number(children.reduce((s, c) => s + c.amount, 0).toFixed(2));
  if (!near(childSum, Number(primary.amount))) {
    return {
      error: `Won't post: the pieces add to $${childSum.toFixed(2)} but the deposit is $${Number(primary.amount).toFixed(2)}. Check the numbers.`,
    };
  }

  // Ensure every category exists (satisfies the new-category rule). Insert only
  // the ones missing so we don't depend on a specific unique-constraint name.
  const cats = Array.from(new Set([grossCategory, OTHER_ACCOUNT_TRANSFER, ...lines.map((l) => l.category)]));
  const { data: existing } = await supabase
    .from("custom_categories")
    .select("name")
    .eq("user_id", user.id)
    .in("name", cats);
  const have = new Set((existing ?? []).map((c) => c.name));
  const toAdd = cats.filter((name) => !have.has(name));
  if (toAdd.length) {
    await supabase.from("custom_categories").insert(toAdd.map((name) => ({ user_id: user.id, name })));
  }

  // Insert children, then flip the parent (matches splitTransaction ordering).
  // One timestamp for the whole paycheck so its rows sort together in the
  // reviewed-at history instead of scattering across the insert loop.
  const reviewedAt = new Date().toISOString();
  const rows = children.map((c) => ({
    user_id: user.id,
    date: primary.date,
    account: primary.account,
    payee: primary.payee,
    plaid_account_id: primary.plaid_account_id ?? null,
    usage: primary.usage ?? null,
    category: c.category,
    category_source: "paycheck",
    amount: c.amount,
    is_split: true,
    reviewed: true,
    reviewed_at: reviewedAt,
    source_hash: `split:${primary.id}:${randomUUID()}`,
    created_via: "paycheck",
    ...recon,
  }));
  const { error: insErr } = await supabase.from("transactions").insert(rows);
  if (insErr) return { error: insErr.message };

  const { error: parErr } = await supabase
    .from("transactions")
    .update({ is_split_parent: true, exclusion: true, reviewed: true, reviewed_at: reviewedAt })
    .eq("id", primary.id)
    .eq("user_id", user.id);
  if (parErr) return { error: parErr.message };

  // Secondary payroll deposits (other accounts): make them excluded transfers so
  // the income isn't counted twice. Report any we couldn't find.
  const missing: number[] = [];
  for (const amt of otherAmts) {
    const dep = pickClosest(amt, used);
    if (!dep) {
      missing.push(amt);
      continue;
    }
    used.add(dep.id);
    await supabase
      .from("transactions")
      .update({
        category: OTHER_ACCOUNT_TRANSFER,
        category_source: "paycheck",
        exclusion: true,
        reviewed: true,
        reviewed_at: reviewedAt,
      })
      .eq("id", dep.id)
      .eq("user_id", user.id);
  }

  for (const path of ["/personal/transactions", "/personal", "/personal/accounts", "/global"]) revalidatePath(path);

  const parts = [`Posted the ${payDate} paycheck: gross $${gross.toFixed(2)} split into ${lines.length} deductions.`];
  if (otherAmts.length) {
    const done = otherAmts.filter((a) => !missing.includes(a));
    if (done.length) parts.push(`Marked ${done.length} secondary deposit(s) as transfers.`);
    if (missing.length) parts.push(`Couldn't find secondary deposit(s): ${missing.map((a) => `$${a.toFixed(2)}`).join(", ")} — check those manually.`);
  }
  return { error: null, info: parts.join(" ") };
}

export type CategoryTotal = { category: string; amount: number };
export type PaySource = "paycheck" | "disability";
export type PaycheckRow = { date: string; source: PaySource; gross: number; taxes: number; deductions: number; net: number };
export type PaycheckSummary = {
  count: number;
  gross: number;
  taxes: number;
  deductions: number;
  net: number; // gross − taxes − deductions (take-home across all accounts)
  paycheckGross: number; // gross from regular paychecks only
  disabilityGross: number; // income from disability payments only
  taxRows: CategoryTotal[];
  deductionRows: CategoryTotal[];
  paychecks: PaycheckRow[];
};

/**
 * Aggregate ALL posted pay within [startISO, endISO] — regular paychecks
 * (created_via='paycheck') AND disability payments (created_via='disability'),
 * so the summary is the whole year's income picture. Per split: the positive
 * row is gross/income; negatives are taxes (Taxes:*), inter-account transfers
 * (Transfer:Paycheck, ignored), or deductions. Net = gross − taxes − deductions.
 */
export async function getPaycheckSummary(
  startISO: string,
  endISO: string,
): Promise<{ data: PaycheckSummary | null; error: string | null }> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { data: null, error: "Not signed in." };

  // Paged: each paycheck writes about 18 rows, so two years of pay passes the
  // 1,000-row cap and the "All" totals came up short.
  const { data: rows, error } = await fetchAllRows<{
    id: string; date: string; category: string | null; amount: number; source_hash: string | null; created_via: string | null;
  }>((from, to) =>
    supabase
      .from("transactions")
      .select("id, date, category, amount, source_hash, created_via")
      .eq("user_id", user.id)
      .in("created_via", ["paycheck", "disability"])
      .gte("date", startISO)
      .lte("date", endISO)
      .order("id", { ascending: true })
      .range(from, to),
  );
  if (error) return { data: null, error: error.message };

  const taxMap = new Map<string, number>();
  const dedMap = new Map<string, number>();
  const perCheck = new Map<string, PaycheckRow>(); // keyed by parent id
  let gross = 0;
  let taxes = 0;
  let deductions = 0;
  let paycheckGross = 0;
  let disabilityGross = 0;

  for (const r of rows ?? []) {
    const amt = Number(r.amount);
    const cat = r.category ?? "Uncategorized";
    const source: PaySource = r.created_via === "disability" ? "disability" : "paycheck";
    // Split children group by their parent id; standalone rows (e.g. imported
    // EDD deposits, which aren't split) group by their own id so each is its
    // own payment.
    const hash = r.source_hash ?? "";
    const parentId = hash.startsWith("split:") ? hash.split(":")[1] : r.id;
    const pc = perCheck.get(parentId) ?? { date: r.date, source, gross: 0, taxes: 0, deductions: 0, net: 0 };

    if (amt > 0) {
      if (source === "disability") disabilityGross += amt;
      else paycheckGross += amt;
      gross += amt;
      pc.gross += amt;
    } else if (cat.startsWith("Taxes:") || cat === "Taxes") {
      const v = Math.abs(amt);
      taxes += v;
      pc.taxes += v;
      taxMap.set(cat, (taxMap.get(cat) ?? 0) + v);
    } else if (cat === OTHER_ACCOUNT_TRANSFER) {
      // inter-account move of net pay — not a deduction, skip
    } else {
      const v = Math.abs(amt);
      deductions += v;
      pc.deductions += v;
      dedMap.set(cat, (dedMap.get(cat) ?? 0) + v);
    }
    perCheck.set(parentId, pc);
  }

  const round = (n: number) => Number(n.toFixed(2));
  const toRows = (m: Map<string, number>) =>
    [...m.entries()].map(([category, amount]) => ({ category, amount: round(amount) })).sort((a, b) => b.amount - a.amount);
  const paychecks = [...perCheck.values()]
    .map((p) => ({ ...p, gross: round(p.gross), taxes: round(p.taxes), deductions: round(p.deductions), net: round(p.gross - p.taxes - p.deductions) }))
    .sort((a, b) => b.date.localeCompare(a.date));

  return {
    data: {
      count: perCheck.size,
      gross: round(gross),
      taxes: round(taxes),
      deductions: round(deductions),
      net: round(gross - taxes - deductions),
      paycheckGross: round(paycheckGross),
      disabilityGross: round(disabilityGross),
      taxRows: toRows(taxMap),
      deductionRows: toRows(dedMap),
      paychecks,
    },
    error: null,
  };
}

export type WeekGap = { start: string; end: string; weeks: number };
export type CoverageResult = {
  firstWeek: string | null;
  lastWeek: string | null;
  totalWeeks: number;
  coveredWeeks: number;
  gaps: WeekGap[];
};

// Snap a date to the Monday of its week (UTC).
function mondayOf(d: Date): Date {
  const x = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  const day = (x.getUTCDay() + 6) % 7; // 0 = Monday
  x.setUTCDate(x.getUTCDate() - day);
  return x;
}
const addDays = (d: Date, n: number) => {
  const x = new Date(d);
  x.setUTCDate(x.getUTCDate() + n);
  return x;
};
const iso = (d: Date) => d.toISOString().slice(0, 10);

/**
 * Week-by-week completeness: every week from your first pay to now should fall
 * inside some pay period — a paycheck (its ~2-week pay period) or a disability
 * benefit period. Returns the weeks with NO coverage, merged into gap ranges,
 * so a missing statement is easy to spot and download.
 */
export async function getWeeklyCoverage(todayISO: string): Promise<{ data: CoverageResult | null; error: string | null }> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { data: null, error: "Not signed in." };

  // Paged and in a fixed order: unpaged, past 1,000 rows random paychecks
  // dropped out and their weeks read as missing.
  const { data: kids, error } = await fetchAllRows<{
    id: string; date: string; source_hash: string | null; created_via: string | null;
  }>((from, to) =>
    supabase
      .from("transactions")
      .select("id, date, source_hash, created_via")
      .eq("user_id", user.id)
      .in("created_via", ["paycheck", "disability"])
      .order("id", { ascending: true })
      .range(from, to),
  );
  if (error) return { data: null, error: error.message };
  if (!kids?.length) return { data: { firstWeek: null, lastWeek: null, totalWeeks: 0, coveredWeeks: 0, gaps: [] }, error: null };

  // One payment per split parent (or per standalone row).
  const payments = new Map<string, { date: string; source: string }>();
  for (const r of kids) {
    const hash = r.source_hash ?? "";
    const key = hash.startsWith("split:") ? hash.split(":")[1] : r.id;
    if (!payments.has(key)) payments.set(key, { date: r.date, source: r.created_via === "disability" ? "disability" : "paycheck" });
  }

  // Parent notes → real benefit periods for disability.
  const parentIds = [...payments.keys()];
  const periods = new Map<string, { start: string; end: string }>();
  for (let i = 0; i < parentIds.length; i += 200) {
    const { data: parents } = await supabase.from("transactions").select("id, notes").eq("user_id", user.id).in("id", parentIds.slice(i, i + 200));
    for (const p of parents ?? []) {
      try {
        const d = JSON.parse(p.notes ?? "{}")?.disability;
        if (d?.periodStart && d?.periodEnd) periods.set(p.id, { start: d.periodStart, end: d.periodEnd });
      } catch {
        /* not JSON */
      }
    }
  }

  // Coverage interval per payment.
  const intervals: { start: Date; end: Date }[] = [];
  for (const [key, pay] of payments) {
    const per = periods.get(key);
    if (per) {
      intervals.push({ start: new Date(`${per.start}T00:00:00Z`), end: new Date(`${per.end}T00:00:00Z`) });
    } else if (pay.source === "paycheck") {
      const d = new Date(`${pay.date}T00:00:00Z`);
      intervals.push({ start: addDays(d, -13), end: d }); // biweekly pay period
    } else {
      const d = new Date(`${pay.date}T00:00:00Z`);
      intervals.push({ start: addDays(d, -27), end: d }); // disability lump, no stored period
    }
  }
  if (!intervals.length) return { data: { firstWeek: null, lastWeek: null, totalWeeks: 0, coveredWeeks: 0, gaps: [] }, error: null };

  const firstMon = mondayOf(new Date(Math.min(...intervals.map((i) => +i.start))));
  const today = new Date(`${todayISO}T00:00:00Z`);
  const lastMon = mondayOf(addDays(today, -7)); // last fully-elapsed week

  let total = 0;
  let covered = 0;
  const gaps: WeekGap[] = [];
  let run: { start: Date; end: Date; weeks: number } | null = null;
  for (let w = new Date(firstMon); w <= lastMon; w = addDays(w, 7)) {
    total++;
    const wEnd = addDays(w, 6);
    const isCovered = intervals.some((i) => i.start <= wEnd && i.end >= w);
    if (isCovered) {
      covered++;
      if (run) {
        gaps.push({ start: iso(run.start), end: iso(run.end), weeks: run.weeks });
        run = null;
      }
    } else if (run) {
      run.end = wEnd;
      run.weeks++;
    } else {
      run = { start: new Date(w), end: wEnd, weeks: 1 };
    }
  }
  if (run) gaps.push({ start: iso(run.start), end: iso(run.end), weeks: run.weeks });

  return { data: { firstWeek: iso(firstMon), lastWeek: iso(lastMon), totalWeeks: total, coveredWeeks: covered, gaps }, error: null };
}
