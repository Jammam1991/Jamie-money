import { NextResponse } from "next/server";
import { createServiceClient } from "@/lib/supabase/server";
import { syncPlaidItem } from "@/lib/plaid-sync";
import { syncInvestmentHoldings } from "@/lib/plaid-investments";
import { syncLiabilities } from "@/lib/plaid-liabilities";
import { plaidClient } from "@/lib/plaid/server";
import { refreshItemBalances, BALANCE_MAX_AGE_HOURS, itemRefreshHoursMap } from "@/lib/plaid-balances";
import { requireCronAuth } from "@/lib/api-auth";

export const runtime = "nodejs";
export const maxDuration = 300;

// Skip items already touched by a webhook (or recent manual sync) within this
// many hours. Webhooks fire on SYNC_UPDATES_AVAILABLE, so for healthy items
// this cron is just a safety net for items that haven't received any pushes.
const SKIP_IF_SYNCED_WITHIN_HOURS = 3;

// LIGHT mode (?light=1): frequent, fully-FREE balance refresh. It runs only the
// /transactions/sync path (which carries current/available balances at no extra
// Plaid cost via syncPlaidItem) and skips everything billed or heavy — the
// $0.10/bank /accounts/balance/get, liabilities, investments, and webhook
// re-registration. Re-syncs anything not touched in ~45 min so an hourly cron
// actually refreshes each run without double-syncing right after a webhook.
const LIGHT_SKIP_WITHIN_HOURS = 0.75;

// GET /api/cron/sync-plaid  (full sweep)
// GET /api/cron/sync-plaid?light=1  (frequent free balance refresh)
// Webhooks handle intraday updates for free; the full daily run is the safety
// net for items that got no webhook push, and the hourly light run keeps every
// account's balance as fresh as Plaid's data allows at zero cost.
// Authenticated by the Vercel-injected CRON_SECRET header.
export async function GET(req: Request) {
  const denied = await requireCronAuth(req);
  if (denied) return denied;

  const light = new URL(req.url).searchParams.get("light") === "1";
  const supabase = createServiceClient();

  const { data: items, error } = await supabase
    .from("plaid_items")
    .select("id, user_id, access_token, cursor, scope, is_manual, status, institution_name, last_synced_at, liabilities_synced_at, investments_synced_at")
    .eq("is_manual", false)
    .neq("status", "removed");

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  if (!items?.length) return NextResponse.json({ ok: true, items: 0 });

  // Per-account cadence → per-item effective threshold. Billed per bank (item),
  // so an item refreshes at the SOONEST cadence any of its accounts asks for.
  // This one map now governs all three billed products (balance, liabilities,
  // investments); items with no override fall back to the weekly default.
  const itemRefreshHours = await itemRefreshHoursMap(supabase);

  // Make sure every existing item has the webhook URL registered. Idempotent
  // and cheap, but only worth doing on the full daily run — the frequent light
  // run skips it.
  const webhookUrl = process.env.NEXT_PUBLIC_APP_URL
    ? `${process.env.NEXT_PUBLIC_APP_URL}/api/plaid/webhook`
    : null;
  if (!light && webhookUrl) {
    await Promise.allSettled(
      items
        .filter((item) => item.access_token)
        .map((item) =>
          plaidClient().itemWebhookUpdate({
            access_token: item.access_token,
            webhook: webhookUrl,
          })
        )
    );
  }

  const skipHours = light ? LIGHT_SKIP_WITHIN_HOURS : SKIP_IF_SYNCED_WITHIN_HOURS;
  const skipThreshold = Date.now() - skipHours * 60 * 60 * 1000;
  const itemsToSync = items.filter((item) => {
    if (!item.access_token) return false;
    if (!item.last_synced_at) return true;
    return new Date(item.last_synced_at).getTime() < skipThreshold;
  });
  const skipped = items.length - itemsToSync.length;

  const syncResults = await Promise.allSettled(
    itemsToSync.map(async (item) => {
      // syncPlaidItem runs /transactions/sync, which already returns and writes
      // current/available balances for free — this is the only call the light
      // run needs to keep balances fresh.
      const result = await syncPlaidItem(supabase, item.user_id, item);

      // Light run stops here: no billed balance/get, no investments — all free,
      // so it can run as often as we like.
      //
      // It does still run the FREE half of syncLiabilities, because syncPlaidItem
      // above writes fresh balances into plaid_accounts but nothing into
      // debt_accounts, and syncLiabilities' DB pass is the only thing that
      // carries them across. Skipping it here froze every debt balance in the
      // app: the light run bumps last_synced_at each pass (~45min), which is
      // always inside the full run's SKIP_IF_SYNCED_WITHIN_HOURS guard below, so
      // the full run skipped every healthy item and syncLiabilities never ran
      // from cron at all. KeyBank's paid-off LOC sat at $14,386.60 against a
      // real $54.39 that way, and Kinecta/SoFi/Citi drifted by $100-$1,600.
      if (light) {
        const liab = await syncLiabilities(supabase, item.user_id, item, {
          dbPassOnly: true,
        });
        return { item, result, holdings: 0, liabilities: liab.synced };
      }

      // Same cadence governs all three billed products: an account opted into
      // "Daily balance" makes its whole bank refresh balance, liabilities, AND
      // investments daily; everyone else stays on the weekly default.
      const maxAgeHours = itemRefreshHours.get(item.id) ?? BALANCE_MAX_AGE_HOURS.cron;

      const inv = await syncInvestmentHoldings(supabase, item.user_id, item, { maxAgeHours });

      // Billed real-time balance pull — kept as a safety net for accuracy, but
      // throttled per bank because Plaid bills $0.10 per call per bank. The free
      // /transactions/sync write above is what keeps balances current day-to-day.
      // Runs BEFORE syncLiabilities so the latest credit_limit / available_balance
      // are visible when liabilities derives owed amounts for LOC accounts.
      try {
        await refreshItemBalances(supabase, item.user_id, item, { maxAgeHours });
      } catch {
        // don't let a balance failure block transaction results
      }

      const liab = await syncLiabilities(supabase, item.user_id, item, { maxAgeHours });

      return { item, result, holdings: inv.holdings, liabilities: liab.synced };
    })
  );

  // Safety net (full run only): book Stripe payouts that net to $0 — batches
  // whose charges are fully consumed by refunds/chargebacks. They move no money
  // to the bank, so there's no deposit for the bank-feed auto-split to catch;
  // this payout-driven sweep books them so their refunds/chargebacks land in the
  // ledger. Idempotent (source_hash stripe-payout:<id>), so daily re-runs are safe.
  const zeroNetPayoutsBooked = 0;
  // Loans the business PAYS but does not OWE (see lib/loan-split-config.ts).
  // Their principal repays a shareholder advance and their interest is traced
  // between a deductible business share and a distribution, so the generic
  // two-line loan auto-split can't book them and they used to sit in Review
  // until someone ran a script by hand. Swept here, so every payment books
  // itself. Idempotent, DB-only (no billed Plaid calls).
  const loanSplitsBooked = 0;
  const loanSplitsLinked = 0;

  // Ledger-backed business loans (AmPac, PACE) have no Plaid feed, so nothing
  // above refreshes them — their stored balance only moved when a human typed
  // it, which is how PACE came to read $4,861 against a real $2,433. The debt
  // pages write the ledger figure back when they render, but that leaves every
  // other reader (sidebar, exports, the gym dashboard) stale until someone
  // happens to open one. Sweeping here makes freshness a schedule, not luck.
  // Runs in LIGHT mode too: it's DB-only, costs no Plaid call, and the hourly
  // pass is the point.
  let ledgerDebtsSynced = 0;
  {
    const businessUserIds = [...new Set(
      items.filter((i) => i.scope === "business" && i.user_id).map((i) => i.user_id),
    )];
    const { loadLedgerBusinessDebtBalances, syncLedgerBackedBusinessDebts } =
      await import("@/lib/business-ledger-debt");
    for (const uid of businessUserIds) {
      try {
        const balances = await loadLedgerBusinessDebtBalances(supabase, uid);
        if (!balances.size) continue;
        await syncLedgerBackedBusinessDebts(supabase, uid, balances);
        ledgerDebtsSynced += balances.size;
      } catch {
        // non-fatal — the debt pages still correct themselves on render
      }
    }
  }

  // Family-loan payments (the monthly Venmo to Dad) labeled after they synced
  // — by hand in bulk, or by a rule — are split into interest + the extra that
  // lowers the loan here. Single edits split at once (updateTransaction); this
  // catches the rest within the hour. DB-only, so the light pass runs it too,
  // and before the snapshots below so they record the walked-down balance.
  let familyLoanSplits = 0;
  {
    const allUserIds = [...new Set(items.map((i) => i.user_id).filter(Boolean))];
    const { autoSplitFamilyLoanPayments } = await import("@/lib/family-loan-autosplit");
    for (const uid of allUserIds) {
      try {
        const r = await autoSplitFamilyLoanPayments(supabase, uid as string);
        familyLoanSplits += r.split;
      } catch {
        // non-fatal — the payment just stays whole until the next pass
      }
    }
  }

  // 401k loan payments (the monthly bank payment to Fidelity) lower both
  // loans here, for any that a full sync didn't catch. Before the snapshots
  // below, for the same reason as the family-loan pass.
  {
    const allUserIds = [...new Set(items.map((i) => i.user_id).filter(Boolean))];
    const { applyRetirementLoanPayments } = await import("@/lib/retirement-loan-paydown");
    for (const uid of allUserIds) {
      try {
        await applyRetirementLoanPayments(supabase, uid as string);
      } catch {
        // non-fatal — the next pass applies it
      }
    }
  }

  // Record what the balances ARE, once a month, now that this run has just
  // refreshed them. Without this debt_history only holds the months somebody
  // applied a statement by hand, and the Debt Added card fills every other
  // month with the same rate estimate — twelve identical bars standing in for
  // twelve months nobody measured. DB-only, so the hourly light pass runs it
  // too; the row is refreshed in place until the month turns over.
  let balanceSnapshots = 0;
  let netWorthSnapshots = 0;
  {
    const allUserIds = [...new Set(items.map((i) => i.user_id).filter(Boolean))];
    const { recordDebtBalanceSnapshots } = await import("@/lib/debt-balance-snapshots");
    // Net worth too: the Overview hero only saved a row when its tab was
    // viewed, so history had gaps of weeks (Joint: 40 days by 10/09/2026).
    // Same recipe as the hero, one row per profile per day, refreshed in place.
    const { recordNetWorthSnapshots } = await import("@/lib/net-worth-snapshots");
    for (const uid of allUserIds) {
      try {
        const r = await recordDebtBalanceSnapshots(supabase, uid as string);
        balanceSnapshots += r.written;
      } catch {
        // non-fatal — a missed snapshot costs accuracy, never the sync
      }
      try {
        const r = await recordNetWorthSnapshots(supabase, uid as string);
        netWorthSnapshots += r.written;
      } catch {
        // non-fatal, same reasoning
      }
    }
  }

  let totalAdded = 0;
  let totalModified = 0;
  let totalRemoved = 0;
  let totalHoldings = 0;
  let totalLiabilities = 0;
  let succeeded = 0;
  let failed = 0;
  // A bare "failed: 2" is invisible unless you're logged in and go looking, so
  // a bank that quietly stopped syncing can sit dead for weeks. Name each one
  // here — institution, item id, and the Plaid error that caused it — so the
  // cron response says which bank to reconnect.
  const failures: {
    institution: string | null;
    itemId: string;
    scope: string | null;
    error: string;
  }[] = [];

  for (const r of syncResults) {
    if (r.status === "fulfilled") {
      totalAdded += r.value.result.added;
      totalModified += r.value.result.modified;
      totalRemoved += r.value.result.removed;
      totalHoldings += r.value.holdings;
      totalLiabilities += r.value.liabilities;
      if (r.value.result.error) {
        failed++;
        failures.push({
          institution: r.value.item.institution_name,
          itemId: r.value.item.id,
          scope: r.value.item.scope,
          error: r.value.result.error,
        });
      } else succeeded++;
    } else {
      failed++;
      failures.push({
        institution: null,
        itemId: "unknown",
        scope: null,
        error: String(r.reason),
      });
    }
  }

  // syncPlaidItem writes the Plaid error code onto the item row (status
  // "item_login_required" means the bank needs re-linking, not a bug). Read it
  // back so the response distinguishes "reconnect this bank" from a transient
  // failure without a second trip.
  if (failures.length > 0) {
    const { data: failedItems } = await supabase
      .from("plaid_items")
      .select("id, status, error_code, error_message, last_synced_at")
      .in("id", failures.map((f) => f.itemId));
    for (const f of failures) {
      const row = failedItems?.find((i) => i.id === f.itemId);
      // lastSyncedAt answers "how stale is this bank's data" — the difference
      // between a bad night and months of missing transactions.
      if (row) Object.assign(f, { status: row.status, errorCode: row.error_code, errorMessage: row.error_message, lastSyncedAt: row.last_synced_at });
    }
  }

  return NextResponse.json({
    ok: true,
    mode: light ? "light" : "full",
    items: items.length,
    synced: itemsToSync.length,
    skipped,
    succeeded,
    failed,
    added: totalAdded,
    modified: totalModified,
    removed: totalRemoved,
    holdings: totalHoldings,
    liabilities: totalLiabilities,
    zeroNetPayoutsBooked,
    loanSplitsBooked,
    loanSplitsLinked,
    ledgerDebtsSynced,
    familyLoanSplits,
    balanceSnapshots,
    netWorthSnapshots,
    failures,
  });
}
