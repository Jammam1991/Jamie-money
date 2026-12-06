import type { SupabaseClient } from "@supabase/supabase-js";

// Hand-kept family loans — today only "Fathers Loan": money Dad paid toward
// Chris's debts in July 2026, 7% a year. Chris sends him a flat amount every
// month ($320, by Venmo, once by Amex Send). Chris, 12/01/2026: "Count the
// extra toward the balance" — so each payment is split into that month's
// interest (what's owed x rate / 12) and the rest, which lowers what's owed.
//
// Which loans: open debt_accounts of type personal_loan that are hand-kept
// (plaid_account_id "manual:…") with a rate. Mortgages have their own splitter
// (lib/mortgage-autosplit.ts) and LOCs theirs (lib/loc-autosplit.ts).
//
// Which payments: money leaving a personal account that either
//   1. has a category naming the loan ("Transfer:Family Fathers Loan",
//      "Debt & Interest:Loan Interest:Fathers Loan"), or
//   2. looks exactly like the monthly payment and hasn't been labeled yet:
//      a person-to-person send (Venmo, Zelle, Amex Send…) for exactly the
//      loan's monthly payment, with a blank or generic "Transfer" category,
//      not reviewed, at most one per loan per month. Everything this touches
//      is left Un-Reviewed with a note, so a wrong guess is easy to spot.
//
// Why a row on the loan's own register too: this loan's balance is rebuilt
// from its register — recomputeManualAccountBalance in
// app/personal/transactions/actions.ts sums every row on the manual account
// whenever one is edited — so only walking debt_accounts.balance down (the
// mortgage splitter's way) would be undone by the next edit. The principal is
// written as the other leg of the transfer, tagged "loanmirror:<parentId>".
// It is deliberately NOT a "split:<parentId>:…" row: the split editor lists
// every such row as a portion of the parent, and a +$29 row on another
// account would break the portions adding up to the payment.

export const LOAN_MIRROR_PREFIX = "loanmirror:";

// "Don't split this one again." Written when Chris unsplits an auto-split
// payment, so the hourly sweep leaves it whole. Kept in
// cashflow_instance_overrides under its own key namespace — the same no-DDL
// trick as Bill Pay's "nomatch|" marks; every other reader keys off real item
// keys and never sees these rows.
export const NO_LOAN_SPLIT_PREFIX = "noloansplit|";

const round2 = (n: number) => Math.round(n * 100) / 100;
const fmtMoney = (n: number) =>
  n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** Ways Chris sends money to a person. Only these can be recognized by amount alone. */
const PERSON_TO_PERSON = /\b(venmo|zelle|paypal|cash\s*app)\b|amex send/i;

/** Categories that say nothing about where the money went. */
const GENERIC_CATEGORIES = new Set(["", "transfer", "uncategorized", "other"]);

/**
 * Filler words in a loan name. "Loan" itself is kept on purpose: "Father" alone
 * would also match "Gifts:Father's Day".
 */
const NAME_STOPWORDS = new Set(["the", "and", "for"]);

/** "Fathers" and "Father" are the same word for matching purposes. */
const stem = (w: string) => (w.length > 4 && w.endsWith("s") ? w.slice(0, -1) : w);

function words(s: string | null | undefined): string[] {
  return (s ?? "")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length >= 3)
    .map(stem);
}

/** The loan's words, all of which a category must carry: "Fathers Loan" → ["father", "loan"]. */
export function loanNameTokens(name: string): string[] {
  return words(name).filter((w) => !NAME_STOPWORDS.has(w));
}

/** True when every distinctive word of the loan's name appears in the category. */
export function categoryNamesLoan(category: string | null | undefined, tokens: string[]): boolean {
  if (!tokens.length) return false;
  const have = new Set(words(category));
  return tokens.every((t) => have.has(t));
}

/** The interest / extra split of one payment, given what was owed before it. */
export function splitFamilyLoanPayment(
  owedBefore: number,
  annualRatePct: number,
  payment: number,
): { interest: number; principal: number } | null {
  if (!(owedBefore > 0) || !(annualRatePct > 0) || !(payment > 0)) return null;
  const interest = round2((owedBefore * annualRatePct) / 100 / 12);
  if (!(interest > 0) || interest >= payment) return null; // nothing left for the balance
  return { interest, principal: round2(payment - interest) };
}

type FamilyLoan = {
  id: string;
  name: string;
  rate: number; // annual percent, e.g. 7
  monthly: number; // the set monthly payment, 0 if none
  openedDate: string | null;
  syntheticId: string; // "manual:<uuid>"
  registerId: string; // plaid_accounts.id of the loan's register
  tokens: string[];
  /** The register as date + amount (positive = paid down), kept current as we split. */
  register: { date: string; amount: number; mirror: boolean }[];
};

type Candidate = {
  id: string;
  date: string;
  account: string | null;
  payee: string | null;
  amount: number;
  category: string | null;
  usage: string | null;
  status: string | null;
  reviewed: boolean | null;
  plaid_account_id: string | null;
  notes: string | null;
};

async function loadFamilyLoans(supabase: SupabaseClient, userId: string): Promise<FamilyLoan[]> {
  const { data: debts } = await supabase
    .from("debt_accounts")
    .select("id, name, interest_rate, min_monthly_payment, opened_date, plaid_account_id")
    .eq("user_id", userId)
    .eq("type", "personal_loan")
    .is("closed_at", null)
    .like("plaid_account_id", "manual:%")
    .gt("interest_rate", 0);
  if (!debts?.length) return [];

  const loans: FamilyLoan[] = [];
  for (const d of debts) {
    const syntheticId = String(d.plaid_account_id);
    const tokens = loanNameTokens(String(d.name ?? ""));
    if (!tokens.length) continue;
    const { data: reg } = await supabase
      .from("plaid_accounts")
      .select("id")
      .eq("user_id", userId)
      .eq("plaid_account_id", syntheticId)
      .maybeSingle();
    if (!reg?.id) continue;
    const { data: rows } = await supabase
      .from("transactions")
      .select("date, amount, source_hash")
      .eq("user_id", userId)
      .eq("plaid_account_id", reg.id as string)
      .eq("is_split_parent", false)
      .limit(5000);
    loans.push({
      id: String(d.id),
      name: String(d.name ?? ""),
      rate: Number(d.interest_rate),
      monthly: round2(Math.abs(Number(d.min_monthly_payment ?? 0))),
      openedDate: (d.opened_date as string | null) ?? null,
      syntheticId,
      registerId: String(reg.id),
      tokens,
      register: (rows ?? []).map((r) => ({
        date: String(r.date),
        amount: Number(r.amount),
        mirror: String(r.source_hash ?? "").startsWith(LOAN_MIRROR_PREFIX),
      })),
    });
  }
  return loans;
}

/** What was owed on the loan at the end of `date` (register sign: negative = borrowed). */
function owedOn(loan: FamilyLoan, date: string): number {
  let sum = 0;
  for (const r of loan.register) if (r.date <= date) sum += r.amount;
  return round2(-sum);
}

/** Rebuild the loan's stored balance from its register, like a hand edit does. */
async function syncLoanBalance(supabase: SupabaseClient, userId: string, loan: FamilyLoan): Promise<number> {
  const { data: rows } = await supabase
    .from("transactions")
    .select("amount")
    .eq("user_id", userId)
    .eq("plaid_account_id", loan.registerId)
    .eq("is_split_parent", false)
    .limit(5000);
  const cents = (rows ?? []).reduce((s, r) => s + Math.round(Number(r.amount) * 100), 0);
  const owed = Math.abs(-cents / 100);
  const now = new Date().toISOString();
  await supabase
    .from("plaid_accounts")
    .update({ current_balance: owed, last_updated: now })
    .eq("id", loan.registerId)
    .eq("user_id", userId);
  await supabase
    .from("debt_accounts")
    .update({ balance: owed, updated_at: now })
    .eq("id", loan.id)
    .eq("user_id", userId);
  return owed;
}

/**
 * Split family-loan payments into interest + extra, and walk the loan down by
 * the extra. Safe to run repeatedly: a payment is only ever split once.
 *
 * `ids` limits it to those transactions (a category was just changed);
 * otherwise it sweeps the last `lookbackDays` days.
 */
export async function autoSplitFamilyLoanPayments(
  supabase: SupabaseClient,
  userId: string,
  opts: { ids?: string[]; lookbackDays?: number } = {},
): Promise<{ split: number }> {
  const result = { split: 0 };
  if (opts.ids && !opts.ids.length) return result;

  const loans = await loadFamilyLoans(supabase, userId);
  if (!loans.length) return result;

  let q = supabase
    .from("transactions")
    .select("id, date, account, payee, amount, category, usage, status, reviewed, plaid_account_id, notes")
    .eq("user_id", userId)
    .lt("amount", 0)
    .eq("exclusion", false)
    .eq("is_split", false)
    .eq("is_split_parent", false);
  if (opts.ids) {
    q = q.in("id", opts.ids);
  } else {
    const days = opts.lookbackDays ?? 60;
    const from = new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10);
    q = q.gte("date", from);
    // Only rows that could be one: a category carrying a loan's first word
    // ("father" — the full name is checked below), or exactly a loan's
    // monthly payment.
    const firstWords = [...new Set(loans.map((l) => l.tokens[0]).filter((w): w is string => !!w))];
    const amounts = [...new Set(loans.map((l) => l.monthly).filter((m) => m > 0))];
    q = q.or([
      ...firstWords.map((w) => `category.ilike.*${w}*`),
      ...amounts.map((m) => `amount.eq.${(-m).toFixed(2)}`),
    ].join(","));
  }
  const { data: rows } = await q.order("date", { ascending: true }).order("id").limit(2000);
  if (!rows?.length) return result;

  const registerIds = new Set(loans.map((l) => l.registerId));
  const touched = new Set<string>();

  // Payments Chris unsplit stay whole on a sweep. A category he just set by
  // hand (ids) is a fresh instruction, so it wins over an old "no".
  const leaveWhole = new Set<string>();
  if (!opts.ids) {
    const { data: marks } = await supabase
      .from("cashflow_instance_overrides")
      .select("item_key")
      .eq("user_id", userId);
    for (const m of marks ?? []) {
      const key = String(m.item_key ?? "");
      if (key.startsWith(NO_LOAN_SPLIT_PREFIX)) leaveWhole.add(key.slice(NO_LOAN_SPLIT_PREFIX.length));
    }
  }

  for (const row of rows as Candidate[]) {
    if (!row.plaid_account_id || registerIds.has(row.plaid_account_id)) continue; // the loan's own register
    if (leaveWhole.has(row.id)) continue;
    if (String(row.status ?? "").toLowerCase() === "pending") continue; // Plaid replaces it when it posts
    if (row.usage === "Business") continue;
    const payment = round2(Math.abs(Number(row.amount)));
    const category = (row.category ?? "").trim();

    // Category names exactly one loan, or (unlabeled) the amount is exactly
    // one loan's monthly payment. Two loans fitting = leave it for Chris.
    const named = loans.filter((l) => categoryNamesLoan(category, l.tokens));
    let loan: FamilyLoan | undefined;
    let guessed = false;
    if (named.length === 1) {
      loan = named[0];
    } else if (named.length === 0 && GENERIC_CATEGORIES.has(category.toLowerCase()) && !row.reviewed &&
      PERSON_TO_PERSON.test(row.payee ?? "")) {
      const byAmount = loans.filter((l) => l.monthly > 0 && Math.abs(l.monthly - payment) < 0.005);
      if (byAmount.length === 1) {
        loan = byAmount[0];
        guessed = true;
        // One monthly payment per month: if this month is already split, a
        // second same-size send is something else.
        const month = row.date.slice(0, 7);
        if (loan.register.some((r) => r.mirror && r.date.slice(0, 7) === month)) continue;
      }
    }
    if (!loan) continue;
    if (loan.openedDate && row.date < loan.openedDate) continue;

    const owedBefore = owedOn(loan, row.date);
    // The loan charges interest once a month. When this month already has a
    // split payment, its interest is booked: this payment (an extra $1,000,
    // say) goes wholly to the balance instead of losing a second month's
    // interest. An overpayment beyond what is owed is left whole for Chris.
    const month = row.date.slice(0, 7);
    const monthAlreadyCharged = loan.register.some((r) => r.mirror && r.date.slice(0, 7) === month);
    const parts = monthAlreadyCharged
      ? (owedBefore >= payment ? { interest: 0, principal: payment } : null)
      : splitFamilyLoanPayment(owedBefore, loan.rate, payment);
    if (!parts) continue;

    // Never split twice: a half-finished earlier attempt left pieces behind.
    const { count: kidCount } = await supabase
      .from("transactions")
      .select("id", { count: "exact", head: true })
      .eq("user_id", userId)
      .like("source_hash", `split:${row.id}:%`);
    const { count: mirrorCount } = await supabase
      .from("transactions")
      .select("id", { count: "exact", head: true })
      .eq("user_id", userId)
      .eq("source_hash", `${LOAN_MIRROR_PREFIX}${row.id}`);
    if ((kidCount ?? 0) > 0 || (mirrorCount ?? 0) > 0) continue;

    // The other leg's label is the paying account's name ("Transfer:BOA Personal 5788").
    const { data: payer } = await supabase
      .from("plaid_accounts")
      .select("name, custom_name")
      .eq("id", row.plaid_account_id)
      .eq("user_id", userId)
      .maybeSingle();
    const payerName = (payer?.custom_name as string | null) || (payer?.name as string | null) || row.account || "";

    const dateUs = `${row.date.slice(5, 7)}/${row.date.slice(8, 10)}/${row.date.slice(0, 4)}`;
    const why = monthAlreadyCharged
      ? `$${fmtMoney(payment)} to ${loan.name} on ${dateUs} = all toward the balance ` +
        `(this month's interest was already charged on an earlier payment).`
      : `$${fmtMoney(payment)} to ${loan.name} on ${dateUs} = $${fmtMoney(parts.interest)} interest ` +
        `(${loan.rate}% a year on $${fmtMoney(owedBefore)} owed) + $${fmtMoney(parts.principal)} toward the balance.`;

    const kids = [
      {
        payee: `[Interest] ${loan.name}`,
        amount: -parts.interest,
        category: `Debt & Interest:Loan Interest:${loan.name}`,
        tag: "interest",
      },
      {
        payee: `[Principal] ${loan.name}`,
        amount: -parts.principal,
        category: `Transfer:${loan.name}`,
        tag: "principal",
      },
    ];
    const { error: kidErr } = await supabase.from("transactions").insert(
      kids.filter((k) => k.amount !== 0).map((k) => ({
        user_id: userId,
        date: row.date,
        account: row.account,
        payee: k.payee,
        plaid_account_id: row.plaid_account_id,
        usage: row.usage ?? "Personal",
        status: "Cleared",
        category: k.category,
        category_source: "auto-split",
        amount: k.amount,
        is_split: true,
        exclusion: false,
        reviewed: false,
        reviewed_at: null,
        source_hash: `split:${row.id}:${k.tag}`,
        created_via: "family-loan-autosplit",
        notes: why,
      })),
    );
    if (kidErr) continue; // the parent stays as it was

    const { error: mirrorErr } = await supabase.from("transactions").insert({
      user_id: userId,
      date: row.date,
      account: loan.name,
      payee: "Extra paid toward balance",
      plaid_account_id: loan.registerId,
      usage: "Personal",
      status: "Cleared",
      category: payerName ? `Transfer:${payerName}` : null,
      category_source: "auto-split",
      amount: parts.principal,
      is_split: false,
      exclusion: true,
      reviewed: false,
      reviewed_at: null,
      source_hash: `${LOAN_MIRROR_PREFIX}${row.id}`,
      created_via: "family-loan-autosplit",
      notes: why,
    });
    if (mirrorErr) {
      await supabase.from("transactions").delete().eq("user_id", userId).like("source_hash", `split:${row.id}:%`);
      continue;
    }

    // Flip the parent last, and only if nobody split it meanwhile.
    const note = guessed
      ? `Looks like the monthly payment to ${loan.name} (exactly $${fmtMoney(payment)}), so it was split automatically. ` +
        `If it wasn't, use Unsplit. ${why}`
      : `Split automatically: ${why}`;
    const parentUpdate: Record<string, unknown> = {
      is_split_parent: true,
      exclusion: true,
      reviewed: false,
      reviewed_at: null,
      notes: row.notes ? `${row.notes}\n${note}` : note,
    };
    if (guessed) {
      parentUpdate.category = `Transfer:${loan.name}`;
      parentUpdate.category_source = "auto-split";
    }
    const { data: flipped } = await supabase
      .from("transactions")
      .update(parentUpdate)
      .eq("id", row.id)
      .eq("user_id", userId)
      .eq("is_split_parent", false)
      .select("id");
    if (!flipped?.length) {
      await supabase.from("transactions").delete().eq("user_id", userId).like("source_hash", `split:${row.id}:%`);
      await supabase.from("transactions").delete().eq("user_id", userId).eq("source_hash", `${LOAN_MIRROR_PREFIX}${row.id}`);
      continue;
    }

    loan.register.push({ date: row.date, amount: parts.principal, mirror: true });
    touched.add(loan.id);
    result.split++;
    if (opts.ids) {
      await supabase
        .from("cashflow_instance_overrides")
        .delete()
        .eq("user_id", userId)
        .eq("item_key", `${NO_LOAN_SPLIT_PREFIX}${row.id}`);
    }

    await supabase.from("debt_history").insert({
      account_id: loan.id,
      user_id: userId,
      date: row.date,
      balance: round2(owedBefore - parts.principal),
      payment_made: 0,
      interest_charged: 0,
      note: `Auto-split: ${why}`,
    });
  }

  for (const loan of loans) {
    if (touched.has(loan.id)) await syncLoanBalance(supabase, userId, loan);
  }
  return result;
}

/**
 * Undo the loan-register leg of a split payment (Unsplit, or a re-split by
 * hand). Returns the register accounts it touched so the caller can rebuild
 * their balances.
 */
export async function removeLoanMirror(
  supabase: SupabaseClient,
  userId: string,
  parentId: string,
): Promise<string[]> {
  const { data: rows } = await supabase
    .from("transactions")
    .select("id, plaid_account_id")
    .eq("user_id", userId)
    .eq("source_hash", `${LOAN_MIRROR_PREFIX}${parentId}`);
  if (!rows?.length) return [];
  await supabase
    .from("transactions")
    .delete()
    .eq("user_id", userId)
    .in("id", rows.map((r) => r.id as string));
  return [...new Set(rows.map((r) => r.plaid_account_id as string | null).filter((x): x is string => !!x))];
}

/** Unsplit by hand: remember not to split this payment again on a sweep. */
export async function rememberNoLoanSplit(
  supabase: SupabaseClient,
  userId: string,
  txId: string,
  date: string,
): Promise<void> {
  await supabase
    .from("cashflow_instance_overrides")
    .upsert(
      { user_id: userId, item_key: `${NO_LOAN_SPLIT_PREFIX}${txId}`, occ_date: date },
      { onConflict: "user_id,item_key,occ_date" },
    );
}
