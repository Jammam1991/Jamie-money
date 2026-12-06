import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import type { Transaction } from "plaid";
import { isSameCharge, scanPlaidGaps, syncPlaidItem, type PlaidItemRow } from "@/lib/plaid-sync";

export const runtime = "nodejs";
export const maxDuration = 300;

// Plaid keeps ~24 months of history; a window that wide would be a very
// expensive way to answer "did we lose anything last month". Keep it to a
// quarter — long enough for a statement-period audit, short enough that an
// accidental apply=1 can't flood the feed.
const MAX_WINDOW_DAYS = 100;

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

// GET /api/plaid/backfill-gaps?start=YYYY-MM-DD&end=YYYY-MM-DD[&itemId=…][&apply=1]
//
// Lists every transaction Plaid has in the window that MoneyApp has no record
// of — on either side of the ledger. The /transactions/sync cursor only moves
// forward, so anything a dedup false-positive dropped is invisible to a normal
// re-sync and a cursor reset would drag in Plaid's whole history; this reads a
// bounded window with /transactions/get instead.
//
// Dry run by default. `apply=1` replays the missing rows through syncPlaidItem,
// so they get the same categorization, transfer-matching and routing a
// freshly-synced transaction would.
export async function GET(req: Request) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  const url = new URL(req.url);
  const start = url.searchParams.get("start") ?? "";
  const end = url.searchParams.get("end") ?? "";
  const onlyItemId = url.searchParams.get("itemId");
  const apply = url.searchParams.get("apply") === "1";
  // Comma-separated Plaid transaction_ids. When a scan mixes safe hits with ones
  // that need a human (a reconciliation plug, a date-shifted manual entry),
  // all-or-nothing is the wrong shape — this applies just the listed ids.
  const onlyIds = (url.searchParams.get("only") ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);

  if (!DATE_RE.test(start) || !DATE_RE.test(end)) {
    return NextResponse.json(
      { error: "start and end are required, as YYYY-MM-DD" },
      { status: 400 },
    );
  }
  const spanDays = (Date.parse(`${end}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) / 86400000;
  if (!(spanDays >= 0)) {
    return NextResponse.json({ error: "end must be on or after start" }, { status: 400 });
  }
  if (spanDays > MAX_WINDOW_DAYS) {
    return NextResponse.json(
      { error: `window is ${spanDays} days; max is ${MAX_WINDOW_DAYS}` },
      { status: 400 },
    );
  }

  let q = supabase
    .from("plaid_items")
    .select("id, user_id, access_token, cursor, scope, institution_name")
    .eq("user_id", user.id)
    // Manual items have no access_token — Plaid can't read them.
    .eq("is_manual", false);
  if (onlyItemId) q = q.eq("id", onlyItemId);
  const { data: items, error } = await q;
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  const results = [];
  // Charges already counted under an earlier item, so a card behind two logins
  // doesn't inflate the headline number. Order matters: items are processed
  // sequentially, and an apply on the first item is what makes the second
  // item's own scan file the twin under `alreadyPresent`.
  const countedCharges: Transaction[] = [];
  for (const item of (items ?? []) as PlaidItemRow[]) {
    if (!item.access_token) continue;
    try {
      const scan = await scanPlaidGaps(supabase, user.id, item, start, end);
      // Two independent filters, deliberately not merged: `firstSighting` is
      // about identity across linked items and must stay complete, or a charge
      // the user skipped here would look brand new under the next item.
      // `toApply` is the user's selection on top of it.
      const firstSighting = scan.missing.filter(
        (t) => !countedCharges.some((seen) => isSameCharge(seen, t)),
      );
      countedCharges.push(...firstSighting);
      const toApply = onlyIds.length
        ? firstSighting.filter((t) => onlyIds.includes(t.transaction_id))
        : firstSighting;
      const base = {
        item: item.institution_name,
        itemId: item.id,
        scope: item.scope,
        // Money that isn't in the books, counted once per physical charge.
        // Deliberately NOT narrowed by `only` — this is the honest inventory of
        // what's absent, whatever the caller chose to act on.
        missing: firstSighting.length,
        // What an apply would actually insert right now. Equals `missing` unless
        // `only` narrowed it. Reported separately because reading `missing` as
        // the apply count is the wrong test for whether `only` took effect —
        // and a count that doesn't mean what it says is how this whole
        // investigation started.
        willApply: toApply.length,
        transactions: scan.missing.map((t) => ({
          date: t.authorized_date ?? t.date,
          // The bank descriptor, not the enriched merchant — it carries the
          // reference that identifies which payment this is.
          name: t.name,
          // Plaid signs outflows positive; MoneyApp stores them negative.
          amount: -t.amount,
          transaction_id: t.transaction_id,
          // This card is linked twice; an earlier item already claimed this
          // charge. Listed for traceability, not inserted again.
          ...(firstSighting.includes(t) ? {} : { duplicateOfEarlierItem: true }),
          // A same-amount row sits 3–7 days away — check before applying.
          ...(scan.suspectDateShift.has(t.transaction_id)
            ? { checkFirst: "same amount 3-7 days away; may be a date-shifted entry you already have" }
            : {}),
          ...(scan.coveredByReconciliation.has(t.transaction_id)
            ? {
                checkFirst:
                  "a reconciliation already added a same-amount row for this money; inserting this double-counts until that plug is fixed",
              }
            : {}),
          // Listed so the caller can see everything that's absent, but excluded
          // by `only` — an apply will not touch it.
          ...(onlyIds.length && !toApply.includes(t) ? { skippedByOnly: true } : {}),
        })),
        // Reported so the scan can't be read as "these are also lost".
        ignored: {
          alreadyPresentUnderAnotherId: scan.alreadyPresent.length,
          sameChargeAsAnotherLinkedItem: scan.missing.length - firstSighting.length,
          stillPendingAtBank: scan.pending.length,
          issuerBookkeepingLines: scan.bookkeeping.length,
        },
      };
      // Nothing NEW here: skip the billed Plaid round-trip. An earlier item
      // already claimed every charge, and syncPlaidItem's own re-scan would
      // just file them under `alreadyPresent` and insert nothing.
      if (!apply || toApply.length === 0) {
        results.push({ ...base, applied: false });
        continue;
      }
      const synced = await syncPlaidItem(supabase, user.id, item, {
        backfill: { start, end, ...(onlyIds.length ? { onlyIds } : {}) },
      });
      results.push({ ...base, applied: true, sync: synced });
    } catch (err) {
      const e = err as { response?: { data?: unknown }; message?: string };
      results.push({
        item: item.institution_name,
        itemId: item.id,
        error: e.response?.data ?? e.message ?? String(err),
      });
    }
  }

  return NextResponse.json({
    ok: true,
    window: { start, end },
    apply,
    totalMissing: results.reduce((n, r) => n + ("missing" in r ? (r.missing as number) : 0), 0),
    // The number to check before adding apply=1: what will actually be inserted.
    totalWillApply: results.reduce((n, r) => n + ("willApply" in r ? (r.willApply as number) : 0), 0),
    results,
  });
}
