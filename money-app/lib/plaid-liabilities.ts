import type { SupabaseClient } from "@supabase/supabase-js";
import { APRAprTypeEnum } from "plaid";
import { plaidClient } from "./plaid/server";
import type { DebtType } from "./debt";
import { effectiveOwedBalance } from "./account-balance";
import { loadLocPaidSinceLastDraw } from "./loc-payoff";
import { bumpPlaidUsage } from "./plaid-usage";
import { debtScopeForAccount } from "./debt-scope-follow";

export type SyncLiabilitiesResult = {
  synced: number;
  skipped: boolean;
  error?: string;
};

// Fetches Plaid Liabilities for one item and upserts into debt_accounts.
// Silently skips if the item doesn't have the Liabilities product enabled.
//
// opts.maxAgeHours (optional): throttle the BILLED /liabilities/get call. If the
// item's liabilities were last refreshed within this many hours, we skip the
// Plaid call and re-run only the free DB pass below (which keeps debt balances
// current from plaid_accounts). Passed by the cron and page-load syncs so they
// don't re-bill every run; omitted by the Plaid LIABILITIES webhook, which only
// fires when data actually changed and should always pull fresh.
//
// opts.dbPassOnly: never touch the billed endpoint, whatever the throttle window
// says, and run only the free DB pass. The hourly light cron uses this — see the
// note there for why debt balances froze without it.

export async function syncLiabilities(
  supabase: SupabaseClient,
  userId: string,
  item: {
    id: string;
    access_token: string | null;
    scope?: string | null;
    liabilities_synced_at?: string | null;
  },
  opts: { maxAgeHours?: number; force?: boolean; dbPassOnly?: boolean } = {},
): Promise<SyncLiabilitiesResult> {
  if (!item.access_token) return { synced: 0, skipped: true };

  // Throttle the billed call. When we skip it we leave `resp` null and fall
  // straight into the DB pass — credit/mortgage/student balances come from
  // plaid_accounts (kept current for free by /transactions/sync) and LOC/loan
  // stubs are rebuilt below, so debt views stay accurate without the API cost.
  //
  // dbPassOnly short-circuits the whole test: a caller that has already decided
  // it will not pay for this run must not bill just because the throttle window
  // happens to be open (or because liabilities_synced_at is still null).
  const skipBilledCall =
    opts.dbPassOnly === true ||
    (!opts.force &&
      opts.maxAgeHours != null &&
      item.liabilities_synced_at != null &&
      Date.now() - new Date(item.liabilities_synced_at).getTime() <
        opts.maxAgeHours * 60 * 60 * 1000);

  // Try the Liabilities endpoint, but never let its failure block the
  // stub-creation pass below — that pass handles "loan" type accounts (LOCs
  // and personal loans) which Plaid often doesn't classify as liabilities,
  // and which we still want to sync into debt_accounts even when
  // liabilitiesGet returns PRODUCT_NOT_ENABLED, RATE_LIMITED, or a bank-side
  // 400. We surface the error so it shows up in diagnostics but proceed.
  let resp: Awaited<ReturnType<ReturnType<typeof plaidClient>["liabilitiesGet"]>> | null = null;
  let liabError: string | null = null;
  if (!skipBilledCall) {
    try {
      resp = await plaidClient().liabilitiesGet({ access_token: item.access_token });
      // Count only successful billed calls for the usage panel.
      await bumpPlaidUsage(supabase, "liabilities");
    } catch (err) {
      liabError = String(err);
    }
    // Stamp the attempt (success or bank-side failure) so a throttled window
    // opens and we don't re-hit the billed endpoint again next run.
    await supabase
      .from("plaid_items")
      .update({ liabilities_synced_at: new Date().toISOString() })
      .eq("id", item.id);
  }

  try {
    // Look up account names, types, current balances, and per-account owner
    // from plaid_accounts. The owner column is the source of truth for
    // routing into personal-summary scope buckets — e.g. a TD Bank mortgage
    // tagged owner='lennon' must not show up under Chris's Total Debt even
    // though the plaid_item itself is on Chris's personal scope.
    const { data: accts } = await supabase
      .from("plaid_accounts")
      .select(
        "id, plaid_account_id, name, type, subtype, current_balance, available_balance, credit_limit, owner, scope, is_excluded, is_hidden",
      )
      .eq("item_id", item.id);
    const acctMap = new Map(
      (accts ?? []).map((a) => [a.plaid_account_id as string, a]),
    );

    // Find existing debt_accounts already linked to Plaid for this user.
    const { data: existing } = await supabase
      .from("debt_accounts")
      .select("id, plaid_account_id, min_payment_manual, closed_at")
      .eq("user_id", userId)
      .not("plaid_account_id", "is", null);
    const existingMap = new Map(
      (existing ?? []).map((d) => [
        d.plaid_account_id as string,
        {
          id: d.id as string,
          minPaymentManual: d.min_payment_manual === true,
          closed: d.closed_at != null,
        },
      ]),
    );

    type LiabRow = {
      plaid_account_id: string;
      type: DebtType;
      balance: number;
      interest_rate: number;
      min_monthly_payment: number;
      name: string;
    };

    const liabilities: LiabRow[] = [];

    for (const c of resp?.data.liabilities.credit ?? []) {
      const acctId = c.account_id ?? "";
      const acct = acctMap.get(acctId);
      const purchaseApr =
        c.aprs?.find((a) => a.apr_type === APRAprTypeEnum.PurchaseApr)?.apr_percentage ??
        c.aprs?.[0]?.apr_percentage ??
        0;
      liabilities.push({
        plaid_account_id: acctId,
        type: "credit_card",
        balance: Math.abs(acct?.current_balance ?? c.last_statement_balance ?? 0),
        interest_rate: purchaseApr,
        min_monthly_payment: c.minimum_payment_amount ?? 0,
        name: acct?.name ?? "Credit Card",
      });
    }

    for (const m of resp?.data.liabilities.mortgage ?? []) {
      const acctId = m.account_id ?? "";
      const acct = acctMap.get(acctId);
      liabilities.push({
        plaid_account_id: acctId,
        type: "mortgage",
        balance: Math.abs(acct?.current_balance ?? 0),
        interest_rate: m.interest_rate?.percentage ?? 0,
        min_monthly_payment: m.next_monthly_payment ?? 0,
        name: acct?.name ?? "Mortgage",
      });
    }

    for (const s of resp?.data.liabilities.student ?? []) {
      const acctId = s.account_id ?? "";
      const acct = acctMap.get(acctId);
      liabilities.push({
        plaid_account_id: acctId,
        type: "student_loan",
        balance: Math.abs(acct?.current_balance ?? 0),
        interest_rate: s.interest_rate_percentage ?? 0,
        min_monthly_payment: s.minimum_payment_amount ?? 0,
        name: acct?.name ?? "Student Loan",
      });
    }

    // Plaid Liabilities doesn't cover personal loans (LOCs, personal loans), and
    // plenty of card issuers don't serve the Liabilities product at all — Capital
    // One, Citi, and Barclays cards never come back in the response. Without this
    // fallback their debt rows freeze at whatever last wrote them: Capital One sat
    // at a stale $0 for two months while the real balance climbed to $4,927.70.
    // The same gap applies to EVERY card on a throttled run, where `resp` is null
    // and the loops above contribute nothing.
    //
    // So for any loan or credit account not already covered, sync from the
    // effective owed balance — which falls back to (limit - available) for LOC
    // accounts whose current_balance Plaid reports as 0. interest_rate and
    // min_monthly_payment stay 0 here on purpose: the update path below only
    // overwrites those when the incoming value is > 0, so a card's APR and
    // minimum set from a statement or credit report survive this pass.
    //
    // A paid-off line reports the same zero as a line hiding its draw, and its
    // available credit lags the payoff, so (limit - available) alone wrote the
    // KeyBank LOC's pre-payoff $11,447.34 back after the bank said $0.00. The
    // line's own payments since its last draw settle which zero this is.
    const paidSinceDraw = await loadLocPaidSinceLastDraw(supabase, userId, accts ?? []);
    const coveredIds = new Set(liabilities.map((l) => l.plaid_account_id));
    for (const [acctId, acct] of acctMap) {
      if (coveredIds.has(acctId)) continue;
      if (acct.type !== "loan" && acct.type !== "credit") continue;
      const subtype = (acct.subtype ?? "").toLowerCase();
      const isLOC = subtype === "line of credit" || subtype === "line_of_credit";
      const isCard = acct.type === "credit";
      liabilities.push({
        plaid_account_id: acctId,
        type: isLOC ? "line_of_credit" : isCard ? "credit_card" : "personal_loan",
        balance: Math.abs(
          effectiveOwedBalance(acct, { paidSinceLastDraw: paidSinceDraw.get(String(acct.id)) }),
        ),
        interest_rate: 0,
        min_monthly_payment: 0,
        name: acct.name ?? (isCard ? "Credit Card" : "Personal Loan"),
      });
    }

    let synced = 0;
    const writeErrors: string[] = [];
    for (const lib of liabilities) {
      const acct = acctMap.get(lib.plaid_account_id) as
        | { owner?: string | null; scope?: string | null; is_excluded?: boolean | null; is_hidden?: boolean | null }
        | undefined;

      // is_excluded accounts: the user hid these from personal totals (often
      // business CCs the user keeps on a personal Plaid item for convenience,
      // or the dup half of a card connected via two items).
      //
      // These may still REFRESH a debt row that already exists, but may never
      // CREATE one. Skipping the upsert outright used to freeze the business
      // cards — US Bank JM 0860 sat 63 days stale at $15,295 against a real
      // $868.72 — because those rows are excluded to keep them off personal
      // totals, not because their balances are unwanted. The insert half of
      // the asymmetry is what keeps double-linked cards safe: the dup half has
      // no debt row of its own, and inserting one would double the debt on the
      // Debt page.
      // Hidden accounts follow the same rule, matching the Debt page's own
      // auto-create (which skips is_hidden). A reissued card's dead old number
      // is hidden on purpose (lib/plaid-card-reissue.ts) and must not come
      // back as a $0 duplicate debt row.
      const isExcluded = acct?.is_excluded === true || acct?.is_hidden === true;

      // Scope priority: account.scope (explicit override on the accounts page)
      // > account.owner (per-person tagging) > item.scope (fallback).
      // 'lennon' used to be encoded as scope='joint' + section='Lennon Court'
      // because the CHECK constraint blocked it. supabase/debt_accounts_scope_lennon.sql
      // is applied, so an LC-owned account now writes scope='lennon' directly —
      // matching the Beacon HELOC and TD Bank (Deferred), and keeping the TD
      // mortgage off the Joint tab's owner badge. Every LC reader already folds
      // both signals (scope='lennon' OR section='Lennon Court'), so rows written
      // under the old encoding keep routing correctly.
      //
      // Only a value debt_accounts.scope accepts may be written. The bank
      // link's own scope is "personal" | "business", and "personal" is not one
      // of them: writing it got the WHOLE update refused (balance included), so
      // a linked debt with no owner tag froze at its first balance, silently.
      // When nothing names a real owner, an existing row keeps the scope it
      // has, and a new one starts as Chris's.
      const owner = acct?.owner ?? null;
      const isLennon = owner === "lennon";
      const scope = debtScopeForAccount(acct?.scope, owner, item.scope);

      const existingRow = existingMap.get(lib.plaid_account_id);

      // A person closed this debt ("Mark paid off", "Forgiven" or "Close"). The
      // bank keeps reporting the account either way: a paid-off line of credit
      // still has a limit and an available figure, and an issuer can lag days
      // behind the payoff. Writing that back is what undid the KeyBank payoff.
      // Leave closed rows alone; ReopenDebtButton hands one back to the sync.
      // Checked after the lookup on purpose: the row still counts as existing,
      // so the upsert branch below can't create a duplicate for it.
      if (existingRow?.closed) continue;

      if (existingRow) {
        // Scope and section are NOT written here. Re-tagging an account on the
        // Accounts page moves its debt at that moment (followAccountTagsOnDebt),
        // and an owner picked on the debt page itself must stick — rewriting
        // scope from the account tags on every pass undid that within the hour.
        // Only overwrite interest_rate / min_monthly_payment when Plaid
        // actually returned a real value — Plaid returns 0 for loan types it
        // doesn't cover (auto loans, personal loans), which would clobber
        // APR and min payment that were set from a uploaded statement.
        const updatePayload: Record<string, unknown> = { balance: lib.balance };
        if (lib.interest_rate > 0) updatePayload.interest_rate = lib.interest_rate;
        // A Plaid figure greater than 0 is still not necessarily the monthly
        // payment: the TD mortgage is in forbearance and Plaid returns
        // $11,954.88 for `next_monthly_payment` against a real P&I of
        // $1,077.99. Once a human has corrected the number, leave it alone —
        // otherwise the correction survives only until the next sync.
        if (lib.min_monthly_payment > 0 && !existingRow.minPaymentManual) {
          updatePayload.min_monthly_payment = lib.min_monthly_payment;
        }
        const { error: updErr } = await supabase
          .from("debt_accounts")
          .update(updatePayload)
          .eq("id", existingRow.id)
          .eq("user_id", userId);
        if (updErr) {
          writeErrors.push(`${lib.name}: ${updErr.message}`);
          continue;
        }
      } else if (!isExcluded) {
        // Upsert rather than insert: a sync racing the /personal/debt page's
        // own auto-create would otherwise write a second row for the same
        // account. The unique index (supabase/debt_accounts_unique_plaid_account.sql)
        // makes the loser a no-op.
        const { error: insErr } = await supabase.from("debt_accounts").upsert(
          {
            user_id: userId,
            scope: scope ?? "chris",
            section: isLennon ? "Lennon Court" : null,
            name: lib.name,
            type: lib.type,
            balance: lib.balance,
            interest_rate: lib.interest_rate,
            min_monthly_payment: lib.min_monthly_payment,
            plaid_account_id: lib.plaid_account_id,
          },
          { onConflict: "user_id,plaid_account_id", ignoreDuplicates: true },
        );
        if (insErr) {
          writeErrors.push(`${lib.name}: ${insErr.message}`);
          continue;
        }
      }
      synced++;
    }

    // A refused write used to count as synced and say nothing; now it's
    // reported alongside any error from Plaid itself.
    const writeError = writeErrors.length ? `Couldn't save ${writeErrors.join("; ")}` : null;
    const error = [liabError, writeError].filter(Boolean).join(" | ") || undefined;
    return { synced, skipped: resp == null, error };
  } catch (err) {
    return { synced: 0, skipped: false, error: String(err) };
  }
}
