import type { SupabaseClient } from "@supabase/supabase-js";
import { payeeKey } from "./payee-key";

// Builds the real-world context handed to the "Ask AI" bookkeeping helper so it
// answers as someone who already knows this owner's books — not a blank slate.
//
// Three layers:
//   1. A curated overview of the business structure (facts that aren't reliably
//      derivable from raw rows — entities, owner-draw vs contractor, LC, etc.).
//   2. The user's own active categorization rules.
//   3. How this exact payee has been booked before.

// ── 1. Curated business overview ────────────────────────────────────────────
// Plain-English so the model can reason with it. Keep concise and current; this
// is the single place to teach the AI new structural facts about the business.
const BUSINESS_OVERVIEW = `
WHO THIS IS:
- The owner is Chris. He runs Montier Martial Arts LLC (a martial-arts gym — the main business) and also owns Lennon Court (LC), a rental real-estate entity. He also tracks personal and joint (with his wife Jamie) money.
- The app separates Personal vs Business. Lennon Court money is kept isolated to LC by the account's owner, not by category.

HOW SPECIFIC THINGS SHOULD BE BOOKED (the owner's established conventions):
- "Montier" as a payee: Montier Martial Arts is Chris's OWN business, so money sent to Montier (e.g. Zelle to Montier) is an Owner Draw (Chris taking money out / moving it to his business), NOT Contract Labor. Money coming back from Montier is an owner contribution. (There are occasional exceptions — flag if unsure.)
- Contractors paid by Zelle/bank — Haik, Greg Lisk, and Mario Castro — are Contract Labor. Mario's admin work goes under "Contract labor: Admin".
- Paying off a credit card (Amex, US Bank, BOA, Barclays, etc.) is a TRANSFER to that specific card (label "Transfer: <Card>"), never an expense. The real expenses already posted when the card was used.
- Moving money between Chris's own accounts is a Transfer, not income or expense.
- "Venmo Des Cashout" of about $3,600/month on the Lennon Court card is RENT income for LC. Small Venmo cashouts on a personal card are just personal cash moves.
- Zelle FROM Hector is a private loan coming in (Private Loans: Hector), not income. Zelle TO Hector labeled "dinner" is a Restaurants/Meals expense; otherwise it may be repaying his loan.
- Owner distributions to Jamie are Distributions, never ordinary expenses. They live under "Shareholders' equity:Distributions:Distributions - Jamie" in five buckets: Taycan (the US Bank Taycan loan payments), Equinox (the recurring ~$355 transfer to CHK 7459 that pays her membership), Car Insurance (Tesla Insurance / Geico premiums), Transfers (Zelles, balance transfers to other cards, other money movement), and Charges (everything else she puts on the card — gas, groceries, restaurants, Verizon, card interest).

ACCOUNTS TO KNOW:
- US Bank has two cards: ••••9380 is the Central card (all authorized-user spend flows through it), ••••0860 is Jamie's card.
- Amex Business Platinum ••••2003 is mixed-use (both personal and business) on purpose — split when a charge mixes the two.
- Montier ••••4192 is the main business checking account.

GENERAL RULE: if a single charge mixes business and personal, split it. When genuinely unsure who/what a person-to-person payment (Zelle/Venmo/Cash App) was for, say so and suggest flagging it for review.
`;

type Scope = "personal" | "business";

// Loose row shapes — selects are narrowed, so these stay small.
type BizRuleRow = {
  payee_match: string | null;
  payee_value: string | null;
  amount_min: number | null;
  amount_max: number | null;
  direction: string | null;
  set_account_path: string | null;
  set_payee: string | null;
};
type PersonalRuleRow = {
  payee_match: string | null;
  payee_value: string | null;
  amount_min: number | null;
  amount_max: number | null;
  account_value: string | null;
  direction: string | null;
  set_category: string | null;
  set_payee: string | null;
};

function leaf(path: string | null): string {
  return (path ?? "").split(":").pop()?.trim() ?? "";
}

function condText(payeeMatch: string | null, payeeValue: string | null, amountMin: number | null, amountMax: number | null, direction: string | null): string {
  const bits: string[] = [];
  if (payeeValue) bits.push(`payee ${payeeMatch ?? "contains"} "${payeeValue}"`);
  if (amountMin != null && amountMax != null) bits.push(`$${amountMin}–$${amountMax}`);
  else if (amountMin != null) bits.push(`≥ $${amountMin}`);
  else if (amountMax != null) bits.push(`≤ $${amountMax}`);
  if (direction) bits.push(direction);
  return bits.length ? `When ${bits.join(", ")}` : "";
}

export async function buildBookkeepingContext(
  supabase: SupabaseClient,
  userId: string,
  { payee, scope }: { payee: string | null; scope: Scope },
): Promise<string> {
  const sections: string[] = [BUSINESS_OVERVIEW.trim()];

  // ── 2. The user's active rules ──────────────────────────────────────────
  try {
    if (scope === "business") {
      const { data } = await supabase
        .from("business_transaction_rules")
        .select("payee_match, payee_value, amount_min, amount_max, direction, set_account_path, set_payee")
        .eq("user_id", userId)
        .eq("enabled", true)
        .order("priority", { ascending: true })
        .limit(60);
      const lines = ((data ?? []) as BizRuleRow[])
        .map((r) => {
          const cond = condText(r.payee_match, r.payee_value, r.amount_min, r.amount_max, r.direction);
          const target = leaf(r.set_account_path);
          if (!cond || !target) return "";
          return `- ${cond} → ${target}${r.set_payee ? ` (label "${r.set_payee}")` : ""}`;
        })
        .filter(Boolean);
      if (lines.length) sections.push(`THE OWNER'S ACTIVE BUSINESS AUTO-CATEGORIZATION RULES:\n${lines.join("\n")}`);
    } else {
      const { data } = await supabase
        .from("transaction_rules")
        .select("payee_match, payee_value, amount_min, amount_max, account_value, direction, set_category, set_payee")
        .eq("user_id", userId)
        .eq("enabled", true)
        .order("priority", { ascending: true })
        .limit(60);
      const lines = ((data ?? []) as PersonalRuleRow[])
        .map((r) => {
          const cond = condText(r.payee_match, r.payee_value, r.amount_min, r.amount_max, r.direction);
          if (!cond || !r.set_category) return "";
          return `- ${cond} → ${r.set_category}${r.set_payee ? ` (label "${r.set_payee}")` : ""}`;
        })
        .filter(Boolean);
      if (lines.length) sections.push(`THE OWNER'S ACTIVE PERSONAL AUTO-CATEGORIZATION RULES:\n${lines.join("\n")}`);
    }
  } catch {
    // Rules are a bonus — never let a query failure break the AI call.
  }

  // ── 3. How this payee has been booked before ────────────────────────────
  const key = payeeKey(payee);
  if (key) {
    try {
      const hist =
        scope === "business"
          ? await businessPayeeHistory(supabase, userId, key, payee ?? key)
          : await personalPayeeHistory(supabase, key, payee ?? key);
      if (hist) sections.push(hist);
    } catch {
      // History is a bonus too.
    }
  }

  return sections.join("\n\n");
}

async function businessPayeeHistory(supabase: SupabaseClient, userId: string, key: string, label: string): Promise<string | null> {
  const safe = key.replace(/[,()%]/g, " ");
  const { data: txs } = await supabase
    .from("business_transactions")
    .select("id")
    .eq("user_id", userId)
    .or(`name.ilike.%${safe}%,memo.ilike.%${safe}%`)
    .order("date", { ascending: false })
    .limit(80);
  const ids = (txs ?? []).map((t) => (t as { id: string }).id);
  if (ids.length === 0) return null;

  const { data: lines } = await supabase
    .from("business_transaction_lines")
    .select("account_path, classification")
    .in("transaction_id", ids)
    .in("classification", ["income", "expense", "other_expense", "cogs"]);
  const counts = new Map<string, number>();
  for (const l of (lines ?? []) as { account_path: string }[]) {
    const name = leaf(l.account_path);
    if (name) counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  return formatHistory(label, ids.length, counts);
}

async function personalPayeeHistory(supabase: SupabaseClient, key: string, label: string): Promise<string | null> {
  const safe = key.replace(/[,()%]/g, " ");
  const { data } = await supabase
    .from("transactions")
    .select("category")
    .ilike("payee", `%${safe}%`)
    .not("category", "is", null)
    .order("date", { ascending: false })
    .limit(200);
  const rows = (data ?? []) as { category: string | null }[];
  if (rows.length === 0) return null;
  const counts = new Map<string, number>();
  for (const r of rows) {
    const c = (r.category ?? "").trim();
    if (c && c !== "NA") counts.set(c, (counts.get(c) ?? 0) + 1);
  }
  if (counts.size === 0) return null;
  return formatHistory(label, rows.length, counts);
}

function formatHistory(label: string, total: number, counts: Map<string, number>): string | null {
  if (counts.size === 0) return null;
  const top = [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5);
  const lines = top.map(([name, n]) => `- ${name} — ${n} time${n === 1 ? "" : "s"}`);
  return `HOW THE OWNER HAS BOOKED "${label}" BEFORE (from ${total} past matching entr${total === 1 ? "y" : "ies"}):\n${lines.join("\n")}\nPrefer staying consistent with this unless something about THIS transaction is clearly different.`;
}
