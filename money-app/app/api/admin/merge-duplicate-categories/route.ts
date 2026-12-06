import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { isBoxingRxTagCategory, normalizeCategory } from "@/lib/categories";
import { CATEGORY_CATALOG } from "@/lib/plaid-category";

export const runtime = "nodejs";
export const maxDuration = 60;

// Collapses duplicate personal category spellings onto one canonical name.
//
// Two sources of duplicates, handled differently:
//
//  1. KNOWN VARIANTS — lib/categories.ts already declares the canonical name
//     for each legacy spelling (normalizeCategory's MAPPING, e.g.
//     "Health:Eyecare" → "Health & Medical:Eye Care"). That map was only ever
//     used to HIDE the variant from the category picker; the transactions kept
//     the old string, so both spellings still show up anywhere the list is
//     built from the rows themselves (Reports' category filter, spending
//     tables). This backfill finally applies it to the data.
//
//  2. PURE SPELLING DRIFT — two strings that differ only in case, spacing or
//     punctuation ("Software & apps" vs "Software and Apps"). Detected at run
//     time; the spelling with the most rows wins, with a name from
//     CATEGORY_CATALOG preferred when it's in the running.
//
// Anything where the RIGHT answer is a judgment call — same leaf under a
// different parent, e.g. "Home:Rent" vs "Housing:Rent" — is REPORTED ONLY.
// Merging those changes what the budget means, so it needs an explicit
// decision, passed back in as `extra`.
//
// GET  = dry run, reports what WOULD change. Safe to hit any number of times.
// POST = apply. Optional body: { "extra": [{ "from": "Home:Rent", "to": "Housing:Rent" }] }

// Never auto-touch these. Boxing RX:<leaf> is a Send-to-Business TAG the app
// writes (the leaf points at a business account path), Transfer:<account> has
// its own canonicalizer in /api/admin/dedupe-transfer-categories, and
// Private Loans:<borrower> is the biz↔personal clearing account.
function isProtected(c: string): boolean {
  return (
    isBoxingRxTagCategory(c) ||
    /^transfer/i.test(c) ||
    /^private\s+loans?:/i.test(c)
  );
}

// Case/space/punctuation-insensitive identity. "Software & apps" and
// "Software and Apps" both collapse to "softwareandapps".
function spellKey(c: string): string {
  return c
    .toLowerCase()
    .replace(/&/g, "and")
    .replace(/[^a-z0-9]/g, "");
}

function leafKey(c: string): string {
  return spellKey(c.slice(c.lastIndexOf(":") + 1));
}

const CATALOG = new Set(CATEGORY_CATALOG);

type Move = { from: string; to: string; rows: number; why: "known-variant" | "spelling" | "manual" };

async function categoryCounts(
  supabase: Awaited<ReturnType<typeof createClient>>,
  userId: string,
): Promise<Map<string, number>> {
  const counts = new Map<string, number>();
  // PostgREST caps a response at ~1000 rows; order by the primary key so
  // range() paging can't skip a low-frequency category.
  for (let offset = 0; ; offset += 1000) {
    const { data, error } = await supabase
      .from("transactions")
      .select("category")
      .eq("user_id", userId)
      .not("category", "is", null)
      .neq("category", "NA")
      .order("id", { ascending: true })
      .range(offset, offset + 999);
    if (error) throw new Error(error.message);
    if (!data || data.length === 0) break;
    for (const r of data) {
      const c = (r as { category: string | null }).category;
      if (c) counts.set(c, (counts.get(c) ?? 0) + 1);
    }
    if (data.length < 1000) break;
  }
  return counts;
}

function planMoves(counts: Map<string, number>) {
  const cats = [...counts.keys()].filter((c) => !isProtected(c));
  const moves: Move[] = [];
  const movedFrom = new Set<string>();

  // 1) The canonical map the app already ships.
  for (const c of cats) {
    const to = normalizeCategory(c);
    if (to && to !== c) {
      moves.push({ from: c, to, rows: counts.get(c) ?? 0, why: "known-variant" });
      movedFrom.add(c);
    }
  }

  // 2) Spelling drift among whatever is left. Compare against each category's
  //    post-step-1 name so a variant and its target can't be split apart.
  const settled = (c: string) => (movedFrom.has(c) ? (normalizeCategory(c) as string) : c);
  const bySpelling = new Map<string, string[]>();
  for (const c of cats) {
    if (movedFrom.has(c)) continue;
    const k = spellKey(settled(c));
    bySpelling.set(k, [...(bySpelling.get(k) ?? []), c]);
  }
  for (const group of bySpelling.values()) {
    if (group.length < 2) continue;
    const winner = [...group].sort((a, b) => {
      const ca = CATALOG.has(a) ? 1 : 0;
      const cb = CATALOG.has(b) ? 1 : 0;
      if (ca !== cb) return cb - ca;
      return (counts.get(b) ?? 0) - (counts.get(a) ?? 0);
    })[0];
    for (const c of group) {
      if (c === winner) continue;
      moves.push({ from: c, to: winner, rows: counts.get(c) ?? 0, why: "spelling" });
      movedFrom.add(c);
    }
  }

  // 3) Judgment calls — same leaf, different parent. Reported, never applied.
  const byLeaf = new Map<string, string[]>();
  for (const c of cats) {
    if (movedFrom.has(c) || !c.includes(":")) continue;
    const k = leafKey(c);
    byLeaf.set(k, [...(byLeaf.get(k) ?? []), c]);
  }
  const needsDecision = [...byLeaf.entries()]
    .filter(([, group]) => group.length > 1)
    .map(([leaf, group]) => ({
      leaf,
      options: group
        .map((c) => ({ category: c, rows: counts.get(c) ?? 0, inCatalog: CATALOG.has(c) }))
        .sort((a, b) => b.rows - a.rows),
    }));

  return { moves, needsDecision };
}

async function run(apply: boolean, extra: { from: string; to: string }[], skip: string[] = []) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });

  let counts: Map<string, number>;
  try {
    counts = await categoryCounts(supabase, user.id);
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 500 });
  }

  // Zero categories is never a real answer — this account has thousands of
  // categorized rows. It means the browser session drifted to the OTHER auth
  // user (the empty cmassenzio.boxingrx one), whose RLS view is empty, so the
  // route reads a blank database and would otherwise report "nothing to do".
  // Same failure PR #2598 fixed in repair-split-children. Fix: sign out, sign
  // back in as cmassenz@gmail.com.
  if (counts.size === 0) {
    const { count: rowsOwned } = await supabase
      .from("transactions")
      .select("id", { count: "exact", head: true })
      .eq("user_id", user.id);
    const { count: rowsVisible } = await supabase
      .from("transactions")
      .select("id", { count: "exact", head: true });
    // On an apply this must fail loudly: the session flips mid-work (a stale
    // moneyapp tab refreshing its token clobbers the shared per-origin session),
    // so a dry run can succeed and the apply minutes later land blind. A 200
    // here would read as "merged nothing, all clean".
    return NextResponse.json(
      {
        mode: apply
          ? "NOTHING WAS WRITTEN — this account can't see the data."
          : "NO CATEGORIES MATCHED — not a clean result, a lookup problem.",
        signedInUserId: user.id,
        probe: { rowsOwnedBySignedInUser: rowsOwned ?? 0, rowsVisible: rowsVisible ?? 0 },
        fix: "Close every other moneyapp tab, sign back in as the account that owns the data, then run the preview and the merge back to back in that one tab.",
      },
      { status: apply ? 409 : 200 },
    );
  }

  const plan = planMoves(counts);
  const { needsDecision } = plan;
  // A few of the declared variants also RE-PARENT the category
  // ("Fitness:Gym" → "Personal Care:Gym"), which is a taste call as much as a
  // spelling one — so any automatic move can be vetoed by name.
  const skipSet = new Set(skip);
  const skipped = plan.moves.filter((m) => skipSet.has(m.from));
  const moves = plan.moves.filter((m) => !skipSet.has(m.from));

  // Caller-supplied merges for the judgment calls. Validated, not trusted: a
  // protected category is never a legal source, and a no-op is dropped.
  const rejected: { from: string; to: string; reason: string }[] = [];
  for (const e of extra) {
    const from = (e.from ?? "").trim();
    const to = (e.to ?? "").trim();
    if (!from || !to || from === to) {
      rejected.push({ from, to, reason: "empty or no-op" });
      continue;
    }
    if (isProtected(from) || isProtected(to)) {
      rejected.push({ from, to, reason: "protected category (Boxing RX tag / Transfer / Private Loans)" });
      continue;
    }
    if (!counts.has(from)) {
      rejected.push({ from, to, reason: "no transactions use this category" });
      continue;
    }
    if (moves.some((m) => m.from === from)) {
      rejected.push({ from, to, reason: "already merged by the automatic plan" });
      continue;
    }
    moves.push({ from, to, rows: counts.get(from) ?? 0, why: "manual" });
  }

  if (!apply) {
    return NextResponse.json({
      dryRun: true,
      distinctCategories: counts.size,
      moves: moves.sort((a, b) => b.rows - a.rows),
      rowsAffected: moves.reduce((s, m) => s + m.rows, 0),
      needsDecision,
      rejected,
      skipped,
      hint: "POST to apply. Judgment calls go in { extra: [{ from, to }] }; veto an automatic merge with { skip: [\"<from>\"] }.",
    });
  }

  // ── Apply ────────────────────────────────────────────────────────────────
  // Transactions first, capturing ids so the change is reversible from this
  // response alone. Touched rows go back to un-reviewed so the merge shows up
  // in the normal review queue instead of landing silently.
  const backup: { id: string; from: string; to: string }[] = [];
  const applied: { from: string; to: string; rows: number }[] = [];
  for (const m of moves) {
    const { data, error } = await supabase
      .from("transactions")
      .update({ category: m.to, reviewed: false, reviewed_at: null })
      .eq("user_id", user.id)
      .eq("category", m.from)
      .select("id");
    if (error) {
      return NextResponse.json(
        { error: error.message, appliedSoFar: applied, backup },
        { status: 500 },
      );
    }
    for (const r of data ?? []) backup.push({ id: (r as { id: string }).id, from: m.from, to: m.to });
    applied.push({ from: m.from, to: m.to, rows: data?.length ?? 0 });
  }

  // Budgets and their sort order key on the category STRING, so a merge that
  // skipped them would strand the budget line and the "actual" would read $0.
  // A target row already existing means two budget lines collapse into one —
  // the target's amount is kept and the discarded one is reported, because
  // which monthly target survives is Chris's call, not a safe guess.
  const budgetsDropped: { table: string; scope: string; category: string; monthly_amount: number | null }[] = [];
  for (const table of ["budgets", "budget_sort"] as const) {
    for (const m of moves) {
      const { data: fromRows } = await supabase
        .from(table)
        .select("*")
        .eq("user_id", user.id)
        .eq("category", m.from);
      for (const row of (fromRows ?? []) as unknown as {
        scope: string;
        monthly_amount?: number | null;
      }[]) {
        const { data: clash } = await supabase
          .from(table)
          .select("category")
          .eq("user_id", user.id)
          .eq("scope", row.scope)
          .eq("category", m.to)
          .maybeSingle();
        if (clash) {
          await supabase
            .from(table)
            .delete()
            .eq("user_id", user.id)
            .eq("scope", row.scope)
            .eq("category", m.from);
          budgetsDropped.push({
            table,
            scope: row.scope,
            category: m.from,
            monthly_amount: row.monthly_amount ?? null,
          });
        } else {
          await supabase
            .from(table)
            .update({ category: m.to })
            .eq("user_id", user.id)
            .eq("scope", row.scope)
            .eq("category", m.from);
        }
      }
    }
  }

  // A saved custom category re-seeds the picker on the next load, so a stale
  // name left behind would make the merged spelling pickable again. Deleted
  // rather than renamed when the target already has its own row —
  // custom_categories is unique per (user, name).
  const { data: customRows } = await supabase
    .from("custom_categories")
    .select("name")
    .eq("user_id", user.id);
  const customNames = new Set(((customRows ?? []) as { name: string }[]).map((r) => r.name));
  const customDeleted: string[] = [];
  const customRenamed: { from: string; to: string }[] = [];
  for (const m of moves) {
    if (!customNames.has(m.from)) continue;
    if (customNames.has(m.to)) {
      await supabase.from("custom_categories").delete().eq("user_id", user.id).eq("name", m.from);
      customDeleted.push(m.from);
    } else {
      await supabase.from("custom_categories").update({ name: m.to }).eq("user_id", user.id).eq("name", m.from);
      customNames.add(m.to);
      customRenamed.push({ from: m.from, to: m.to });
    }
    customNames.delete(m.from);
  }

  // An auto-categorize rule pinned to the old spelling would re-stamp it onto
  // every new matching transaction and quietly rebuild the duplicate.
  const { data: ruleRows } = await supabase
    .from("transaction_rules")
    .select("id, name, set_category")
    .eq("user_id", user.id);
  const rulesUpdated: { id: string; name: string; from: string; to: string }[] = [];
  for (const r of (ruleRows ?? []) as { id: string; name: string; set_category: string | null }[]) {
    const m = r.set_category ? moves.find((mv) => mv.from === r.set_category) : undefined;
    if (!m) continue;
    await supabase.from("transaction_rules").update({ set_category: m.to }).eq("user_id", user.id).eq("id", r.id);
    rulesUpdated.push({ id: r.id, name: r.name, from: m.from, to: m.to });
  }

  return NextResponse.json({
    ok: true,
    applied,
    totalRows: applied.reduce((s, a) => s + a.rows, 0),
    budgetsDropped,
    customCategoriesDeleted: customDeleted,
    customCategoriesRenamed: customRenamed,
    rulesUpdated,
    rejected,
    // Still yours to decide — pass the ones you want as `extra` on a re-POST.
    needsDecision,
    // Save this if you want an undo: each row's id and its previous category.
    backup,
  });
}

export async function GET() {
  return run(false, []);
}

export async function POST(req: Request) {
  let extra: { from: string; to: string }[] = [];
  let skip: string[] = [];
  try {
    const body = await req.json();
    if (Array.isArray(body?.extra)) extra = body.extra;
    if (Array.isArray(body?.skip)) skip = body.skip.filter((s: unknown) => typeof s === "string");
  } catch {
    // No body is fine — apply the automatic plan only.
  }
  return run(true, extra, skip);
}
