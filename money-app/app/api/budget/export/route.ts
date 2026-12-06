import { NextRequest, NextResponse } from "next/server";
import { authenticateRequest } from "@/lib/api-auth";
import { jsonError, resolveUserId } from "@/lib/api-helpers";
import { storedOverrideForMonths } from "@/lib/computeBusinessProjections";
import { todayLocalISO } from "@/lib/date-utils";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// GET /api/budget/export
// GET /api/budget/export?scopes=chris,joint
//
// Read-only export of the monthly budget — what each scope plans to spend in a
// month, by category. Same session/api-key dual auth as /api/debt/export, for
// the same caller (jamie-money's household picture, which shows the two of them
// where the money goes before the banks get theirs).
//
// This is the PLAN, not what actually got spent. There's no per-person actuals
// feed: the real figures live inside the Personal dashboard's own page code,
// whose scoping rules are involved enough that a second implementation would
// end up disagreeing with the first. The budget is a single maintained table
// and one honest answer, so it's the one that ships — callers should label it
// as planned spending rather than as history.
//
// `budgets.scope` has no 'lennon': the rental isn't budgeted this way. A
// caller asking for it gets nothing back for it rather than a wrong number.
//
// Returns:
//   lines  — one row per scope+category, with the monthly amount and any
//            projected override
//   totals — the monthly amount summed per scope, parents folded out (below)

const SCOPES = ["chris", "jamie", "joint", "business"] as const;
type BudgetScope = (typeof SCOPES)[number];

function isScope(v: string): v is BudgetScope {
  return (SCOPES as readonly string[]).includes(v);
}

type BudgetRow = {
  scope: string;
  category: string;
  parent_category: string | null;
  monthly_amount: number | string | null;
  projected_monthly: number | string | null;
  /** "YYYY-MM" the projected amount was typed for; null = every month. */
  projected_month: string | null;
};

/**
 * Drop any category that another row in the same scope names as its parent.
 *
 * `parent_category` points upward — a row is a category that may sit under a
 * heading. Nothing stops a heading from also having a budget row of its own,
 * and when it does, its amount is the total of the rows beneath it. Summing
 * the raw table would then count that money twice.
 *
 * Keeping the children rather than the parent is the safer half of the choice:
 * a parent with no children is kept (nothing names it), so no budgeted money
 * ever disappears — only the duplicate rollup does.
 */
function leavesOnly(rows: BudgetRow[]): BudgetRow[] {
  const parents = new Set<string>();
  for (const r of rows) {
    if (r.parent_category) parents.add(`${r.scope}|${r.parent_category}`);
  }
  return rows.filter((r) => !parents.has(`${r.scope}|${r.category}`));
}

export async function GET(req: NextRequest) {
  const auth = await authenticateRequest(req);
  if (!auth.ok) return auth.response;

  const userId = await resolveUserId(auth, req);
  if (userId instanceof NextResponse) return userId;

  const raw = req.nextUrl.searchParams.get("scopes");
  let scopes: BudgetScope[] = [...SCOPES];
  if (raw !== null) {
    const asked = raw.split(",").map((s) => s.trim()).filter(Boolean);
    const bad = asked.filter((s) => !isScope(s));
    if (bad.length > 0) {
      return jsonError(`scopes must be from: ${SCOPES.join(", ")}`, 400);
    }
    scopes = asked.filter(isScope);
  }
  if (scopes.length === 0) return jsonError("scopes cannot be empty", 400);

  const { data, error } = await auth.supabase
    .from("budgets")
    .select("scope, category, parent_category, monthly_amount, projected_monthly, projected_month")
    .eq("user_id", userId)
    .in("scope", scopes);

  if (error) return jsonError(error.message, 500);

  const kept = leavesOnly((data ?? []) as BudgetRow[]);

  const totals: Record<string, number> = {};
  for (const s of scopes) totals[s] = 0;
  // This month in Pacific — the server clock is UTC.
  const thisMonth = todayLocalISO().slice(0, 7);

  const lines = kept.map((r) => {
    // A projected override is what Chris expects this month to actually cost,
    // set when the plain budget line is known to be wrong. It wins where it's
    // set, which is the whole reason the column exists.
    // A projected amount typed for one month counts for that month only, as
    // on the Budget page — September's $2,500 is not December's plan.
    const monthly = Number(r.monthly_amount ?? 0) || 0;
    const projected = storedOverrideForMonths(
      r.projected_monthly == null ? null : Number(r.projected_monthly) || 0,
      r.projected_month,
      thisMonth,
    );
    const effective = projected ?? monthly;
    totals[r.scope] = (totals[r.scope] ?? 0) + effective;
    return {
      scope: r.scope,
      category: r.category,
      parentCategory: r.parent_category,
      monthly,
      projected,
      // What a caller should actually spend against — projected when set.
      effective,
    };
  });

  return NextResponse.json({
    lines,
    totals,
    total: Object.values(totals).reduce((a, b) => a + b, 0),
    // Said out loud so a caller can't mistake this for spending history.
    basis: "planned monthly budget, not actual spending",
  });
}
