import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { searchTokens, parseSearchQuery } from "@/lib/search";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// GET /api/transactions/payee-suggest?q=pink&scope=personal|business
//
// Typeahead for the transactions search box: the distinct payee strings that
// match `q`, most-frequent first, so the top hit is the merchant you actually
// spend at rather than a one-off that happens to sort first alphabetically.
//
// Ranking is done in JS over a bounded row window instead of a SQL GROUP BY.
// Two reasons: a grouped count over the whole ledger is far more work than a
// search box deserves on every keystroke, and PostgREST silently caps every
// query at 1000 rows, so a DISTINCT here would come back truncated in a way
// that reads as missing data rather than as a limit.
const ROW_WINDOW = 400;
const MAX_SUGGESTIONS = 8;

// Bank descriptors run long and legitimately so ("LAZ PARKING M17880-SLOS
// ANGELES        CA"), so payee names get a generous cap that only exists to
// keep a paragraph out of the dropdown. A business `memo` is different: past
// ~48 chars it is a description of the transaction, not the payer, and
// offering it as a search term is pure noise.
const MAX_NAME_LEN = 120;
const MAX_MEMO_LEN = 48;

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export async function GET(req: Request) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  const url = new URL(req.url);
  const scope = url.searchParams.get("scope") === "business" ? "business" : "personal";

  // Tokenised, not one contiguous pattern: "jamie pri" must reach a payee
  // stored as "JAMIE ... PRIVATE" the same way it reaches the category
  // `Private Loans:Jamie`. Each token becomes its own ANDed filter.
  //
  // `%`, `_` and `\` are stripped on top of sanitizeSearchTerm's work: they are
  // LIKE wildcards/escapes, and leaving them in would either match far more
  // than what was typed or corrupt the `.or()` string built below.
  //
  // The amount half of a "Hector 126" query is dropped before matching names:
  // no payee is called "126", so leaving it in ANDed the suggestions down to
  // nothing exactly when the user had given the most information.
  const raw = (url.searchParams.get("q") ?? "").replace(/[%_\\]/g, " ");
  const parsed = parseSearchQuery(raw);
  const tokens = searchTokens(parsed.split ? parsed.text : raw);
  if (tokens.join("").length < 2) return NextResponse.json({ payees: [] });

  const tokenRes = tokens.map((t) => new RegExp(escapeRegExp(t), "i"));

  const counts = new Map<string, number>();
  const bump = (v: unknown, maxLen: number = MAX_NAME_LEN) => {
    if (typeof v !== "string") return;
    const s = v.trim();
    if (s.length < 2 || s.length > maxLen) return;
    // Re-check every token against this specific field: the row matched because
    // *some* column did, which on the business side may have been the other one.
    if (!tokenRes.every((re) => re.test(s))) return;
    counts.set(s, (counts.get(s) ?? 0) + 1);
  };

  if (scope === "business") {
    const { data, error } = await supabase
      .from("business_transactions")
      .select("name, memo")
      .eq("user_id", user.id)
      .or(
        tokens.length === 1
          ? `name.ilike.%${tokens[0]}%,memo.ilike.%${tokens[0]}%`
          : `and(${tokens.map((t) => `name.ilike.%${t}%`).join(",")}),` +
            `and(${tokens.map((t) => `memo.ilike.%${t}%`).join(",")})`,
      )
      .limit(ROW_WINDOW);
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    // On this side the payer is as often in `memo` as in `name`, so both are
    // candidates — but only the field that actually contains the term (bump()
    // re-checks), or searching one merchant would suggest whatever unrelated
    // text sat in the other column of the same row.
    for (const r of data ?? []) {
      bump(r.name);
      bump(r.memo, MAX_MEMO_LEN);
    }
  } else {
    let personal = supabase.from("transactions").select("payee").eq("user_id", user.id);
    for (const t of tokens) personal = personal.ilike("payee", `%${t}%`);
    const { data, error } = await personal.limit(ROW_WINDOW);
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    for (const r of data ?? []) bump(r.payee);
  }

  const payees = [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, MAX_SUGGESTIONS)
    .map(([value, count]) => ({ value, count }));

  return NextResponse.json({ payees });
}
