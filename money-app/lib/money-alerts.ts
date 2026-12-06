/**
 * The two "you need to look at this" counts behind the red sidebar badges and
 * the daily bell alerts (`app/api/money-alerts`, `app/api/cron/money-alerts`):
 *
 *  • Bill Pay not finished — bills from this month or last month that are past
 *    their due date and still not marked paid or skipped.
 *  • Spending too high — Personal categories that have a budget on the Budget
 *    page and have gone past it this month.
 *
 * Both read the data the same way their pages do, so the badge and the page
 * never disagree about what is open or over.
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import { buildBillReminder, type BillReminderSummary, type BillScope, type ReminderBill } from "@/lib/bill-reminder";
import { PERSON_LABELS, isPerson, ownersForPerson, type Person } from "@/lib/person";
import { makeLcFilter } from "@/lib/lc-isolation";
import { isReturnedItemPayee, isTransferCategory, buildAccountNameSet, isAccountNameCategory } from "@/lib/transfer-classify";
import { fetchAllRows } from "@/lib/supabase/fetch-all";
import { fetchUnlinkedDebts } from "@/lib/unlinked-debts";
import type { NewNotification } from "@/lib/notifications";

const MONTH_NAMES = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

function ymKey(year: number, month: number) {
  return `${year}-${String(month).padStart(2, "0")}`;
}

function fmt0(n: number) {
  return Math.round(n).toLocaleString("en-US");
}

// ─── Bill Pay ──────────────────────────────────────────────────────────────

export type OpenBillsMonth = {
  year: number;
  month: number;
  /** "September 2026" */
  label: string;
  /** Past due and not marked paid/skipped. */
  open: ReminderBill[];
};

/**
 * Past-due bills that are still open, for last month and this month.
 *
 * Last month only counts bills that had a Bill Pay row that month. Without that,
 * a bill added in October would read as "never paid in September" just because
 * it did not exist yet. The one exception: if last month has no rows at all
 * (Bill Pay was never opened), every active bill counts — that is exactly the
 * "didn't do Bill Pay" case.
 */
export async function openBillsByMonth(
  supabase: SupabaseClient,
  userId: string,
  todayIso: string,
  opts: { scope?: BillScope; autoMatch?: boolean } = {},
): Promise<OpenBillsMonth[]> {
  const [ty, tm] = todayIso.split("-").map(Number);
  const prev = tm === 1 ? { year: ty - 1, month: 12 } : { year: ty, month: tm - 1 };
  const months = [prev, { year: ty, month: tm }];

  // With the ledger auto-match on, one month at a time: a payment made near the
  // turn of the month must not be claimed by both months' matchers at once.
  const summaries = [];
  if (opts.autoMatch === false) {
    summaries.push(...(await Promise.all(
      months.map((m) => buildBillReminder(supabase, userId, m.year, m.month, todayIso, { autoMatch: false })),
    )));
  } else {
    for (const m of months) summaries.push(await buildBillReminder(supabase, userId, m.year, m.month, todayIso));
  }

  return summaries.map((s, i) => ({
    year: s.year,
    month: s.month,
    label: s.monthLabel,
    open: openInMonth(s, i === 0, opts.scope),
  }));
}

/** A month's past-due open bills — a past month by the hasRow rule above. */
function openInMonth(s: BillReminderSummary, pastMonth: boolean, scope?: BillScope): ReminderBill[] {
  const anyRows = s.all.some((b) => b.hasRow);
  return s.all.filter(
    (b) =>
      b.overdue &&
      (!scope || b.scope === scope) &&
      (!pastMonth || !anyRows || b.hasRow),
  );
}

/**
 * Whose bill it is: the owner of the account it's paid from, the same routing
 * the Bill Pay pages use for their person tabs. Untagged bills (or a name that
 * matches nothing) are Chris's.
 */
export async function billOwnerResolver(
  supabase: SupabaseClient,
  userId: string,
): Promise<(payFrom: string | null) => string> {
  const [{ data: acctRows }, unlinkedDebts] = await Promise.all([
    supabase.from("plaid_accounts").select("name, custom_name, owner").eq("user_id", userId).eq("is_hidden", false),
    fetchUnlinkedDebts(supabase, userId, "all"),
  ]);
  const nameToOwner = new Map<string, string>();
  for (const a of acctRows ?? []) {
    if (!a.owner) continue;
    if (a.name?.trim()) nameToOwner.set(a.name.trim(), a.owner);
    if (a.custom_name?.trim()) nameToOwner.set(a.custom_name.trim(), a.owner);
  }
  // A real linked account always wins the name — only fill gaps from debts.
  for (const d of unlinkedDebts) if (!nameToOwner.has(d.name)) nameToOwner.set(d.name, d.owner);
  return (payFrom) => (payFrom && nameToOwner.get(payFrom.trim())) || "chris";
}

/** One bell alert per side per month when last month's Bill Pay was left unfinished. */
export function billPayNotifications(
  months: OpenBillsMonth[],
  todayIso: string,
  ownerOf?: (payFrom: string | null) => string,
): NewNotification[] {
  const [ty, tm] = todayIso.split("-").map(Number);
  const rows: NewNotification[] = [];
  for (const m of months) {
    // This month is still in progress — the 5th/20th/29th reminders cover it.
    if (m.year === ty && m.month === tm) continue;
    for (const scope of ["personal", "business"] as const) {
      const row = billPayAlert(m, scope, m.open, ownerOf);
      if (row) rows.push(row);
    }
  }
  return rows;
}

// The tab Bill Pay opens on. A personal bill paid from someone else's account
// (Jamie's) only shows on that person's tab, so the alert says where it is —
// otherwise "nationwide never got marked paid" sends Chris to a page that
// reads "Every bill is paid".
const DEFAULT_TAB_OWNERS = new Set(ownersForPerson("combined"));

/**
 * One side's "Bill Pay for <month> isn't finished" alert, or null when nothing
 * on that side is left open. "Sent, not cleared" doesn't count: Bill Pay shows
 * it as Sent, not Overdue, and the sidebar badge leaves it out too.
 */
function billPayAlert(
  m: { year: number; month: number; label: string },
  scope: BillScope,
  monthOpen: ReminderBill[],
  ownerOf?: (payFrom: string | null) => string,
): NewNotification | null {
  const open = monthOpen.filter((b) => b.scope === scope && b.status !== "submitted");
  if (open.length === 0) return null;
  const total = open.reduce((t, b) => t + (Number(b.amount) || 0), 0);
  const ym = ymKey(m.year, m.month);
  const side = scope === "business" ? "Business" : "Personal";
  // The other person's tab a bill sits on (Jamie's), or null for the default tab.
  const tabOf = (b: ReminderBill) => {
    const owner = scope === "personal" && ownerOf ? ownerOf(b.payFrom) : null;
    return owner && !DEFAULT_TAB_OWNERS.has(owner) && isPerson(owner) ? owner : null;
  };
  const name = (b: ReminderBill) => {
    const tab = tabOf(b);
    return tab ? `${b.payee} (on ${PERSON_LABELS[tab]}'s tab)` : b.payee;
  };
  // When an open bill sits on someone else's tab (Jamie's), Chris's Bill Pay
  // reads "Every bill is paid", so the alert opens Global Bill Pay instead —
  // it lists every profile's bills for the month. It used to open
  // /bills?person=jamie, but ?person= is the profile switch itself: one tap on
  // the alert left the whole app on Jamie's profile, and it stayed there the
  // next time the app was opened.
  const offTab = open.some((b) => tabOf(b) !== null);
  return {
    scope,
    kind: "bill_due",
    severity: "danger",
    title: `${side} Bill Pay for ${m.label} isn't finished`,
    body: `${open.length} bill${open.length === 1 ? "" : "s"} ($${fmt0(total)}) never got marked paid: ${open
      .slice(0, 5)
      .map(name)
      .join(", ")}${open.length > 5 ? ", …" : ""}.`,
    amount: total,
    link_url:
      scope === "business"
        ? `/business/bill-pay?ym=${ym}`
        : offTab
        ? `/global/bill-pay?ym=${ym}`
        : `/bills?ym=${ym}`,
    dedup_key: `${scope}:billpay-incomplete:${ym}`,
    meta: { ym, open: open.map((b) => ({ payee: b.payee, amount: b.amount, dueDate: b.dueDate })) },
  };
}

/**
 * Keeps the "Bill Pay isn't finished" bell alerts in step with Bill Pay. The
 * daily cron writes each one once and nothing used to touch it again, so
 * ticking the last bill left the alert in the bell for good. Now a month with
 * nothing left open has its alert cleared, and one with only some bills done
 * has its list rewritten to what's still open.
 *
 * Runs on the sidebar badge read (every navigation, and whenever a Bill Pay
 * page's rows change) and in the daily cron. One small read unless an alert
 * is actually waiting. Returns whether any alert changed, so the bell re-reads.
 */
export async function syncBillPayAlerts(
  supabase: SupabaseClient,
  userId: string,
  todayIso: string,
): Promise<boolean> {
  const { data: alerts, error } = await supabase
    .from("notifications")
    .select("id, scope, dedup_key, title, body, link_url")
    .eq("user_id", userId)
    .like("dedup_key", "%:billpay-incomplete:%")
    .is("dismissed_at", null);
  if (error) throw new Error(`read bill-pay alerts: ${error.message}`);
  if (!alerts?.length) return false;

  type AlertRow = { id: string; scope: string; dedup_key: string; title: string; body: string | null; link_url: string | null };
  const byYm = new Map<string, AlertRow[]>();
  for (const a of alerts as AlertRow[]) {
    const ym = a.dedup_key.split(":").pop() ?? "";
    byYm.set(ym, [...(byYm.get(ym) ?? []), a]);
  }

  let ownerOf: ((payFrom: string | null) => string) | undefined;
  let changed = false;
  for (const [ym, rows] of byYm) {
    const [y, mo] = ym.split("-").map(Number);
    if (!y || !mo) continue;
    // Read-only: the ledger auto-match is the cron's and the page's job.
    const s = await buildBillReminder(supabase, userId, y, mo, todayIso, { autoMatch: false });
    const open = openInMonth(s, true);
    if (!ownerOf && open.some((b) => b.scope === "personal")) ownerOf = await billOwnerResolver(supabase, userId);
    for (const a of rows) {
      const next = billPayAlert({ year: y, month: mo, label: s.monthLabel }, a.scope === "business" ? "business" : "personal", open, ownerOf);
      const patch = !next
        ? { dismissed_at: new Date().toISOString() }
        : next.title !== a.title || next.body !== a.body || next.link_url !== a.link_url
          ? { title: next.title, body: next.body, amount: next.amount, meta: next.meta, link_url: next.link_url }
          : null;
      if (!patch) continue;
      const { error: upErr } = await supabase.from("notifications").update(patch).eq("id", a.id);
      if (upErr) throw new Error(`update bill-pay alert: ${upErr.message}`);
      changed = true;
    }
  }
  return changed;
}

// ─── Spending vs budget ────────────────────────────────────────────────────

export type BudgetUse = {
  category: string;
  /** What a "Mark reviewed" saves for this line: the bare category on Chris's
   *  budget (as reviews were saved before they were per profile), else
   *  "<profile>|<category>", so Chris's and Jamie's "Groceries" stay apart. */
  key: string;
  spent: number;
  limit: number;
  /** spent ÷ limit, as a whole percent. */
  pct: number;
};

function isPersonalIncome(cat: string) {
  return /^personal income\b/i.test(cat) || /^income[:\s]/i.test(cat);
}

/** One budget as a Personal profile tab's Budget page shows it: the budget
 *  scopes it sums, the transaction usages it counts and the owner filter it
 *  applies (mirrors `app/personal/budget/page.tsx`). */
type BudgetView = { key: string; scopes: string[]; usages: string[]; owner: string };
const BUDGET_VIEWS = {
  chris: { key: "chris", scopes: ["chris"], usages: ["Personal"], owner: "chris" },
  jamie: { key: "jamie", scopes: ["jamie"], usages: ["Personal"], owner: "jamie" },
  lennon: { key: "lennon", scopes: ["lennon"], usages: ["Lennon Court"], owner: "lennon" },
  combined: { key: "combined", scopes: ["chris", "lennon", "joint"], usages: ["Personal", "Joint"], owner: "combined" },
} satisfies Record<string, BudgetView>;

/** The budget(s) behind a profile tab's Budget badge. "Chris & Jamie" shows
 *  both budgets side by side, so it counts both; "Everything" counts every
 *  person's own budget. */
function budgetViewsFor(person: Person): BudgetView[] {
  if (person === "joint") return [BUDGET_VIEWS.chris, BUDGET_VIEWS.jamie];
  if (person === "all") return [BUDGET_VIEWS.chris, BUDGET_VIEWS.jamie, BUDGET_VIEWS.lennon];
  return [BUDGET_VIEWS[person]];
}

/**
 * This month's spending against every budget line of a Personal profile tab
 * (Chris's by default — the daily cron and bell alerts are Chris's).
 *
 * Mirrors that tab's Budget page (`app/personal/budget/page.tsx`): its usages,
 * rows on other people's accounts routed out by account owner, rows overridden
 * to "exclude" and transfers / card payments / returned checks skipped,
 * outflows only, and the budget matched to the EXACT category name (a budget
 * on "Food & Dining:Fast Food" covers that category, not its parent).
 */
export async function personalBudgetUse(
  supabase: SupabaseClient,
  userId: string,
  todayIso: string,
  person: Person = "chris",
): Promise<BudgetUse[]> {
  const [ty, tm] = todayIso.split("-").map(Number);
  const start = `${ymKey(ty, tm)}-01`;
  const next = tm === 12 ? ymKey(ty + 1, 1) : ymKey(ty, tm + 1);
  const end = `${next}-01`;
  const views = budgetViewsFor(person);
  const allScopes = [...new Set(views.flatMap((v) => v.scopes))];
  const allUsages = [...new Set(views.flatMap((v) => v.usages))];

  const [budgetsRes, txRes, acctRes] = await Promise.all([
    supabase
      .from("budgets")
      .select("scope, category, monthly_amount")
      .eq("user_id", userId)
      .in("scope", allScopes),
    fetchAllRows((from, to) =>
      supabase
        .from("transactions")
        .select("id, payee, category, amount, usage, plaid_account_id, account, distribution_override")
        .eq("user_id", userId)
        .eq("exclusion", false)
        .eq("is_split_parent", false)
        .in("usage", allUsages)
        .gte("date", start)
        .lt("date", end)
        .order("id", { ascending: true })
        .range(from, to),
    ),
    supabase.from("plaid_accounts").select("id, owner, name, custom_name").eq("user_id", userId),
  ]);
  if (budgetsRes.error) throw new Error(`read budgets: ${budgetsRes.error.message}`);
  if (txRes.error) throw new Error(`read transactions: ${txRes.error.message}`);

  const accts = (acctRes.data ?? []) as { id: string; owner: string | null; name: string | null; custom_name: string | null }[];
  const acctNames = buildAccountNameSet(accts.flatMap((a) => [a.name, a.custom_name]));
  type Tx = { payee: string | null; category: string | null; amount: number; usage: string | null; plaid_account_id: string | null; account: string | null; distribution_override: string | null };
  const txs = (txRes.data ?? []) as Tx[];

  const out: BudgetUse[] = [];
  for (const view of views) {
    const limits = new Map<string, number>();
    for (const b of budgetsRes.data ?? []) {
      const cat = b.category as string;
      if (!view.scopes.includes(b.scope as string)) continue;
      if (!cat || isPersonalIncome(cat)) continue;
      limits.set(cat, (limits.get(cat) ?? 0) + Number(b.monthly_amount));
    }
    if (limits.size === 0) continue;

    const keep = makeLcFilter(accts, view.owner);
    const spent = new Map<string, number>();
    for (const t of txs) {
      if (!t.usage || !view.usages.includes(t.usage) || !keep(t)) continue;
      if (t.distribution_override === "exclude") continue;
      const cat = t.category && t.category !== "NA" ? t.category : "Uncategorized";
      if (!limits.has(cat)) continue;
      if (isAccountNameCategory(cat, acctNames) || isTransferCategory(cat)) continue;
      if (isReturnedItemPayee(t.payee)) continue;
      // Net of refunds, as on the Budget page: a returned purchase is not
      // still "spent" and must not set off an over-budget alert.
      const amt = Number(t.amount);
      spent.set(cat, (spent.get(cat) ?? 0) + -amt);
    }

    for (const [category, limit] of limits) {
      if (limit <= 0) continue;
      const s = Math.max(0, spent.get(category) ?? 0);
      out.push({
        category,
        key: view.key === "chris" ? category : `${view.key}|${category}`,
        spent: s,
        limit,
        pct: Math.round((s / limit) * 100),
      });
    }
  }
  return out.sort((a, b) => b.pct - a.pct);
}

/** What a "Mark reviewed" on this profile tab's Budget page saves: the
 *  over-budget keys plus one "@<budget>" marker per budget on the tab. */
export function budgetReviewItems(uses: BudgetUse[], person: Person): string[] {
  return [
    ...budgetViewsFor(person).map((v) => `@${v.key}`),
    ...uses.filter((u) => u.spent > u.limit).map((u) => u.key),
  ];
}

/** Whether this profile tab's budget(s) were marked reviewed today. A review
 *  saved before reviews were per profile has no markers — it was Chris's. */
export function budgetReviewedFor(
  review: { reviewed_on: string; items: unknown } | null,
  person: Person,
  todayIso: string,
): boolean {
  if (!review || review.reviewed_on !== todayIso) return false;
  const items = Array.isArray(review.items) ? (review.items as string[]) : [];
  const markers = items.filter((i) => typeof i === "string" && i.startsWith("@"));
  if (markers.length === 0) return person === "chris";
  return budgetViewsFor(person).every((v) => markers.includes(`@${v.key}`));
}

/**
 * Over-budget categories still worth a red badge. Once Chris marks the Budget
 * page reviewed, the badge stays clear for the rest of that day — unless a
 * category goes over that wasn't over when he looked.
 */
export function unreviewedOverBudget(
  uses: BudgetUse[],
  review: { reviewed_on: string; items: unknown } | null,
  todayIso: string,
): string[] {
  const over = uses.filter((u) => u.spent > u.limit).map((u) => u.key);
  if (!review || review.reviewed_on !== todayIso) return over;
  const seen = new Set(Array.isArray(review.items) ? (review.items as string[]) : []);
  return over.filter((c) => !seen.has(c));
}

/** Leaf name for a title — "Food & Dining:Fast Food" reads as "Fast Food". */
function leaf(cat: string) {
  const parts = cat.split(":");
  return parts[parts.length - 1].trim() || cat;
}

/**
 * Bell alerts: a heads-up at 80% of a budget, and a red one once it is over.
 * The dedup key holds the month and the level, so each category alerts at most
 * twice a month.
 */
export function budgetNotifications(uses: BudgetUse[], todayIso: string): NewNotification[] {
  const [ty, tm] = todayIso.split("-").map(Number);
  const ym = ymKey(ty, tm);
  const monthName = MONTH_NAMES[tm - 1];
  return uses
    .filter((u) => u.pct >= 80 || u.spent > u.limit)
    .map((u) => {
      const over = u.spent > u.limit;
      const name = leaf(u.category);
      return {
        scope: "personal" as const,
        kind: "budget_warning" as const,
        severity: over ? ("danger" as const) : ("warning" as const),
        title: over
          ? `Too much on ${name}: $${fmt0(u.spent - u.limit)} over budget`
          : `${name} is at ${u.pct}% of its budget`,
        body: `$${fmt0(u.spent)} spent of a $${fmt0(u.limit)} budget for ${u.category} in ${monthName} ${ty}.`,
        amount: u.spent,
        link_url: "/personal/budget",
        dedup_key: `personal:budget:${u.category}:${ym}:${over ? "over" : "warn"}`,
        meta: { category: u.category, spent: u.spent, limit: u.limit, pct: u.pct },
      };
    });
}
