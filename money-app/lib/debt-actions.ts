"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { createClient, createServiceClient } from "@/lib/supabase/server";
import {
  isDebtScope,
  isDebtSecuredBy,
  isDebtType,
  type DebtScope,
  type DebtSecuredBy,
} from "@/lib/debt";
import { SIMPLIFI_LIABILITIES, SIMPLIFI_MONTHS } from "@/lib/simplifi-data";
import { todayLocalISO } from "@/lib/date-utils";

function num(v: FormDataEntryValue | null, fallback = 0): number {
  if (v === null) return fallback;
  const n = parseFloat(String(v));
  return isNaN(n) ? fallback : n;
}

function s(v: FormDataEntryValue | null): string {
  return ((v as string) ?? "").trim();
}

function nullableS(v: FormDataEntryValue | null): string | null {
  const t = s(v);
  return t === "" ? null : t;
}

function revalidateScope(scope: DebtScope) {
  if (scope === "business") {
    revalidatePath("/business/debt", "layout");
  } else {
    revalidatePath("/personal/debt", "layout");
  }
}

// An owner change moves the row out of one tab and into another, so the tab it
// left has to be refreshed too — the new scope alone isn't enough.
function revalidateEveryDebtView() {
  revalidatePath("/personal/debt", "layout");
  revalidatePath("/business/debt", "layout");
  revalidatePath("/global", "layout");
}

// ─────────────────────────────────────────
// debt_accounts CRUD
// ─────────────────────────────────────────
export async function createDebtAccount(formData: FormData) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) throw new Error("Unauthorized");

  const scope = s(formData.get("scope"));
  const type = s(formData.get("type"));
  const name = s(formData.get("name"));
  const balance = Math.abs(num(formData.get("balance")));
  const interestRate = Math.abs(num(formData.get("interest_rate")));
  const minPayment = Math.abs(num(formData.get("min_monthly_payment")));
  const openedDate = nullableS(formData.get("opened_date"));
  const notes = nullableS(formData.get("notes"));
  const section = nullableS(formData.get("section"));
  const plaidAccountId = nullableS(formData.get("plaid_account_id"));
  const termMonthsRaw = s(formData.get("term_months"));
  const termMonths = termMonthsRaw === "" ? null : Math.max(1, parseInt(termMonthsRaw, 10));

  if (!isDebtScope(scope)) throw new Error("Invalid scope");
  if (!isDebtType(type)) throw new Error("Invalid type");
  if (!name) throw new Error("Name required");

  const { error } = await supabase.from("debt_accounts").insert({
    user_id: user.id,
    scope,
    type,
    name,
    balance,
    interest_rate: interestRate,
    min_monthly_payment: minPayment,
    min_payment_manual: minPayment > 0,
    opened_date: openedDate,
    notes,
    section,
    plaid_account_id: plaidAccountId,
    term_months: termMonths,
  });

  // 23505 = the (user_id, plaid_account_id) unique index. Unlike the automatic
  // sync paths, a hand-filled form should say what happened rather than
  // silently no-op, or the user retypes the same debt wondering why it vanished.
  if (error) {
    throw new Error(
      error.code === "23505"
        ? "That account already has a debt entry — open the existing one instead of adding a second."
        : `Could not save the debt: ${error.message}`,
    );
  }

  revalidateScope(scope);
}

export async function createDebtAccountDirect(params: {
  scope: DebtScope;
  type: string;
  name: string;
  balance: number;
  interest_rate: number;
  min_monthly_payment: number;
}) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) throw new Error("Unauthorized");

  if (!isDebtType(params.type)) throw new Error("Invalid type");

  const { error } = await supabase.from("debt_accounts").insert({
    user_id: user.id,
    scope: params.scope,
    type: params.type,
    name: params.name,
    balance: params.balance,
    interest_rate: params.interest_rate,
    min_monthly_payment: params.min_monthly_payment,
  });

  if (error) throw new Error(`Insert failed: ${error.message}`);

  revalidateScope(params.scope);
}

export async function setDebtScope(id: string, scope: DebtScope) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) throw new Error("Unauthorized");

  const { error } = await supabase
    .from("debt_accounts")
    .update({ scope })
    .eq("id", id)
    .eq("user_id", user.id);
  if (error) throw new Error(`Update failed: ${error.message}`);

  revalidateEveryDebtView();
}

/** Who personally signed for a debt. `null` clears it (nothing pledged). */
export async function setDebtSecuredBy(id: string, securedBy: DebtSecuredBy | null) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) throw new Error("Unauthorized");

  const { error } = await supabase
    .from("debt_accounts")
    .update({ secured_by: securedBy })
    .eq("id", id)
    .eq("user_id", user.id);
  if (error) throw new Error(`Update failed: ${error.message}`);

  revalidateEveryDebtView();
}

export async function updateDebtAccount(id: string, formData: FormData) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) throw new Error("Unauthorized");

  const scope = s(formData.get("scope"));
  const type = s(formData.get("type"));
  const name = s(formData.get("name"));
  const balance = Math.abs(num(formData.get("balance")));
  const interestRate = Math.abs(num(formData.get("interest_rate")));
  const minPayment = Math.abs(num(formData.get("min_monthly_payment")));
  const openedDate = nullableS(formData.get("opened_date"));
  const notes = nullableS(formData.get("notes"));
  const section = nullableS(formData.get("section"));
  const creditReportDayRaw = s(formData.get("credit_report_day"));
  const creditReportDay = creditReportDayRaw === "" ? null : Math.min(28, Math.max(1, parseInt(creditReportDayRaw, 10)));
  const rateTypeRaw = s(formData.get("rate_type"));
  const rateType = rateTypeRaw === "variable" ? "variable" : "fixed";
  const introRateRaw = s(formData.get("intro_rate"));
  const introRate = introRateRaw === "" ? null : Math.abs(parseFloat(introRateRaw));
  const introRateExpires = nullableS(formData.get("intro_rate_expires"));
  const termMonthsRaw = s(formData.get("term_months"));
  const termMonths = termMonthsRaw === "" ? null : Math.max(1, parseInt(termMonthsRaw, 10));
  if (!isDebtScope(scope)) throw new Error("Invalid scope");
  if (!isDebtType(type)) throw new Error("Invalid type");
  if (!name) throw new Error("Name required");

  const { error: saveErr } = await supabase
    .from("debt_accounts")
    .update({
      scope,
      type,
      name,
      balance,
      interest_rate: interestRate,
      rate_type: rateType,
      intro_rate: introRate,
      intro_rate_expires: introRateExpires,
      min_monthly_payment: minPayment,
      // A figure typed here outranks whatever Plaid reports — see the TD
      // mortgage, where the sync kept restoring $11,954.88 over the real
      // $1,077.99. syncLiabilities skips min_monthly_payment once this is set.
      min_payment_manual: true,
      opened_date: openedDate,
      notes,
      section,
      credit_report_day: creditReportDay,
      term_months: termMonths,
    })
    .eq("id", id)
    .eq("user_id", user.id);
  // A failed save used to close the form as if it worked (bug audit 2026-12-04).
  if (saveErr) throw new Error(`Couldn't save the changes: ${saveErr.message}`);

  // Written separately, and tolerantly, so a database that hasn't had
  // add_secured_by_to_debt_accounts.sql applied yet still saves every other
  // field on the form instead of failing the whole edit over one column.
  const securedByRaw = s(formData.get("secured_by"));
  await supabase
    .from("debt_accounts")
    .update({ secured_by: isDebtSecuredBy(securedByRaw) ? securedByRaw : null })
    .eq("id", id)
    .eq("user_id", user.id);

  revalidateEveryDebtView();
}

export async function deleteDebtAccount(id: string, scope: DebtScope) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) throw new Error("Unauthorized");

  // Fetch plaid_account_id before deleting so we can exclude it from auto-reimport
  const { data: acct } = await supabase
    .from("debt_accounts")
    .select("plaid_account_id")
    .eq("id", id)
    .eq("user_id", user.id)
    .single();

  const { error } = await supabase.from("debt_accounts").delete().eq("id", id).eq("user_id", user.id);
  if (error) throw new Error(error.message);

  // If this was Plaid-linked, mark the source account excluded so the auto-sync
  // on the debt list page doesn't immediately recreate the row.
  if (acct?.plaid_account_id) {
    await supabase
      .from("plaid_accounts")
      .update({ is_excluded: true })
      .eq("plaid_account_id", acct.plaid_account_id)
      .eq("user_id", user.id);
  }

  revalidateScope(scope);
  redirect(scope === "business" ? "/business/debt" : "/personal/debt");
}

export async function markDebtClosed(id: string) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) throw new Error("Unauthorized");

  const { data: acct } = await supabase
    .from("debt_accounts")
    .select("scope")
    .eq("id", id)
    .eq("user_id", user.id)
    .single();
  if (!acct || !isDebtScope(acct.scope)) throw new Error("Account not found");

  const { error: closeErr } = await supabase
    .from("debt_accounts")
    .update({ closed_at: new Date().toISOString() })
    .eq("id", id)
    .eq("user_id", user.id);
  if (closeErr) throw new Error(`Couldn't close it: ${closeErr.message}`);

  revalidateScope(acct.scope);
}

export async function markDebtReopened(id: string) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) throw new Error("Unauthorized");

  const { data: acct } = await supabase
    .from("debt_accounts")
    .select("scope")
    .eq("id", id)
    .eq("user_id", user.id)
    .single();
  if (!acct || !isDebtScope(acct.scope)) throw new Error("Account not found");

  const { error: reopenErr } = await supabase
    .from("debt_accounts")
    .update({ closed_at: null })
    .eq("id", id)
    .eq("user_id", user.id);
  if (reopenErr) throw new Error(`Couldn't reopen it: ${reopenErr.message}`);

  revalidateScope(acct.scope);
}

/**
 * `fundedByDebtId` records WHERE the payoff money came from. Paying a line off
 * with money borrowed elsewhere doesn't retire the debt, it moves it — and both
 * accounts report growth, so without the link the same dollars are counted
 * twice on the Debt Added card. Null means the payoff came out of cash.
 */
export async function markDebtPaidOff(id: string, fundedByDebtId?: string | null) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) throw new Error("Unauthorized");

  const { data: acct, error: acctErr } = await supabase
    .from("debt_accounts")
    .select("id, scope, balance")
    .eq("id", id)
    .eq("user_id", user.id)
    .single();
  if (acctErr || !acct) throw new Error("Account not found");
  if (!isDebtScope(acct.scope)) throw new Error("Invalid scope");

  // California's date: the server runs on UTC, so in the evening new Date()
  // stamped the history row with tomorrow.
  const date = todayLocalISO();

  // The $0 history row and the account's $0 go together: if the second write
  // fails the first is taken back, so neither is left on its own.
  const { data: histRow, error: histErr } = await supabase.from("debt_history").insert({
    account_id: id,
    user_id: user.id,
    date,
    balance: 0,
    payment_made: Number(acct.balance),
    interest_charged: 0,
    note: "Loan forgiven / paid off",
  }).select("id").single();
  if (histErr) throw new Error(`Couldn't mark it paid off: ${histErr.message}`);

  // closed_at, not just balance: it is what tells the bank sync to stop writing
  // this row. With only the zero, the next sync recomputed a balance from the
  // bank feed and wrote it straight back. The KeyBank line of credit was marked
  // paid off on 08/09 and read $14,386.60 again days later, with the $0 still in
  // its payment history. Reopening the account (ReopenDebtButton) clears
  // closed_at and hands the row back to the sync. markDebtForgiven already did both.
  const { error: zeroErr } = await supabase
    .from("debt_accounts")
    .update({ balance: 0, closed_at: new Date().toISOString() })
    .eq("id", id)
    .eq("user_id", user.id);
  if (zeroErr) {
    await supabase.from("debt_history").delete().eq("id", histRow.id).eq("user_id", user.id);
    throw new Error(`Couldn't mark it paid off: ${zeroErr.message}`);
  }

  if (fundedByDebtId && fundedByDebtId !== id && Number(acct.balance) > 0) {
    await recordDebtPayoff({
      fromDebtId: fundedByDebtId,
      toDebtId: id,
      amount: Number(acct.balance),
      date,
      note: "Refinanced — recorded when the account was marked paid off",
    });
  }

  revalidateScope(acct.scope);
}

// ─────────────────────────────────────────
// debt_payoffs (refinance links)
// ─────────────────────────────────────────

/**
 * "Debt B paid off debt A." Silently no-ops if supabase/debt_payoffs.sql hasn't
 * been applied yet — an unrecorded link costs accuracy on one card, and must
 * never take down the action that was actually asked for (marking a debt paid).
 */
export async function recordDebtPayoff(params: {
  fromDebtId: string;
  toDebtId?: string | null;
  amount: number;
  date: string;
  note?: string | null;
}): Promise<{ ok: boolean; message?: string }> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) throw new Error("Unauthorized");

  const amount = Number(params.amount);
  if (!(amount > 0)) return { ok: false, message: "Amount must be greater than zero." };
  if (!params.fromDebtId) return { ok: false, message: "Pick the account the money came from." };
  if (params.toDebtId && params.toDebtId === params.fromDebtId) {
    return { ok: false, message: "An account can't pay off itself." };
  }

  // Both sides must belong to the caller — the ids arrive from a client form.
  const ids = [params.fromDebtId, ...(params.toDebtId ? [params.toDebtId] : [])];
  const { data: owned } = await supabase
    .from("debt_accounts")
    .select("id, scope")
    .eq("user_id", user.id)
    .in("id", ids);
  if (!owned || owned.length !== ids.length) return { ok: false, message: "Account not found" };

  const { error } = await supabase.from("debt_payoffs").insert({
    user_id: user.id,
    from_debt_id: params.fromDebtId,
    to_debt_id: params.toDebtId ?? null,
    amount,
    date: params.date,
    note: params.note ?? null,
  });
  if (error) return { ok: false, message: error.message };

  for (const row of owned) {
    if (isDebtScope(row.scope)) revalidateScope(row.scope);
  }
  revalidatePath("/global", "layout");
  return { ok: true };
}

export async function deleteDebtPayoff(id: string): Promise<{ ok: boolean; message?: string }> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) throw new Error("Unauthorized");

  const { error } = await supabase
    .from("debt_payoffs")
    .delete()
    .eq("id", id)
    .eq("user_id", user.id);
  if (error) return { ok: false, message: error.message };

  revalidateEveryDebtView();
  return { ok: true };
}

export async function markDebtForgiven(id: string) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) throw new Error("Unauthorized");

  const { data: acct, error: acctErr } = await supabase
    .from("debt_accounts")
    .select("id, scope, balance")
    .eq("id", id)
    .eq("user_id", user.id)
    .single();
  if (acctErr || !acct) throw new Error("Account not found");
  if (!isDebtScope(acct.scope)) throw new Error("Invalid scope");

  const date = todayLocalISO();

  let forgivenRowId: string | null = null;
  if (Number(acct.balance) > 0) {
    const { data: histRow, error: histErr } = await supabase.from("debt_history").insert({
      account_id: id,
      user_id: user.id,
      date,
      balance: 0,
      payment_made: 0,
      interest_charged: 0,
      note: "Debt forgiven",
    }).select("id").single();
    if (histErr) throw new Error(`Couldn't mark it forgiven: ${histErr.message}`);
    forgivenRowId = histRow.id as string;
  }

  const { error: zeroErr } = await supabase
    .from("debt_accounts")
    .update({ balance: 0, closed_at: new Date().toISOString() })
    .eq("id", id)
    .eq("user_id", user.id);
  if (zeroErr) {
    if (forgivenRowId) await supabase.from("debt_history").delete().eq("id", forgivenRowId).eq("user_id", user.id);
    throw new Error(`Couldn't mark it forgiven: ${zeroErr.message}`);
  }

  revalidateScope(acct.scope);
}

// ─────────────────────────────────────────
// debt_history (log payment / snapshot)
// ─────────────────────────────────────────
export async function logDebtPayment(formData: FormData) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) throw new Error("Unauthorized");

  const accountId = s(formData.get("account_id"));
  const date = s(formData.get("date"));
  const paymentMade = Math.abs(num(formData.get("payment_made")));
  const interestCharged = Math.abs(num(formData.get("interest_charged")));
  const newBalance = Math.abs(num(formData.get("balance")));
  const note = nullableS(formData.get("note"));

  if (!accountId) throw new Error("Missing account");
  if (!date) throw new Error("Date required");

  // Look up the account to confirm ownership and scope (for revalidation).
  const { data: acct, error: acctErr } = await supabase
    .from("debt_accounts")
    .select("id, scope, balance")
    .eq("id", accountId)
    .eq("user_id", user.id)
    .single();
  if (acctErr || !acct) throw new Error("Account not found");
  if (!isDebtScope(acct.scope)) throw new Error("Invalid scope");

  const { data: histRow, error: histErr } = await supabase.from("debt_history").insert({
    account_id: accountId,
    user_id: user.id,
    date,
    balance: newBalance,
    payment_made: paymentMade,
    interest_charged: interestCharged,
    note,
  }).select("id").single();
  if (histErr) throw new Error(`Couldn't save the payment: ${histErr.message}`);

  // Sync the account's running balance to match the latest snapshot. If that
  // fails the payment row is taken back, so the two never disagree.
  const { error: balErr } = await supabase
    .from("debt_accounts")
    .update({ balance: newBalance })
    .eq("id", accountId)
    .eq("user_id", user.id);
  if (balErr) {
    await supabase.from("debt_history").delete().eq("id", histRow.id).eq("user_id", user.id);
    throw new Error(`Couldn't save the payment: ${balErr.message}`);
  }

  revalidateScope(acct.scope);
}

// ─────────────────────────────────────────
// Simplifi CSV import
// ─────────────────────────────────────────
export async function seedDebtFromSimplifi(): Promise<{ ok: boolean; message: string }> {
  // Verify the caller is authenticated before doing anything.
  const authClient = await createClient();
  const {
    data: { user },
  } = await authClient.auth.getUser();
  if (!user) return { ok: false, message: "Not signed in" };

  // Use the service-role client for writes so RLS is not a barrier during seed.
  const db = createServiceClient();

  let created = 0;
  let skipped = 0;
  let firstError: string | null = null;

  for (const acct of SIMPLIFI_LIABILITIES) {
    const latestBalance = [...acct.balances].reverse().find((b) => b !== null) ?? 0;

    // Idempotency: look up by (user_id, name).
    const { data: existing } = await db
      .from("debt_accounts")
      .select("id")
      .eq("user_id", user.id)
      .eq("name", acct.name)
      .maybeSingle();

    let accountId: string;

    if (existing) {
      accountId = existing.id;
      await db
        .from("debt_accounts")
        .update({ balance: latestBalance, type: acct.type })
        .eq("id", accountId);
      skipped++;
    } else {
      const { data: created_acct, error } = await db
        .from("debt_accounts")
        .insert({
          user_id: user.id,
          scope: acct.scope,
          type: acct.type,
          name: acct.name,
          balance: latestBalance,
          interest_rate: 0,
          min_monthly_payment: 0,
        })
        .select("id")
        .single();

      if (error || !created_acct) {
        if (!firstError) firstError = error?.message ?? "Insert failed";
        continue;
      }
      accountId = created_acct.id;
      created++;
    }

    // Upsert monthly snapshots — skip months where a row already exists.
    for (let i = 0; i < SIMPLIFI_MONTHS.length; i++) {
      const balance = acct.balances[i];
      if (balance === null) continue;

      const date = SIMPLIFI_MONTHS[i];

      const { data: existingEntry } = await db
        .from("debt_history")
        .select("id")
        .eq("account_id", accountId)
        .eq("user_id", user.id)
        .eq("date", date)
        .maybeSingle();

      if (!existingEntry) {
        await db.from("debt_history").insert({
          account_id: accountId,
          user_id: user.id,
          date,
          balance,
          payment_made: 0,
          interest_charged: 0,
          note: "Imported from Simplifi",
        });
      }
    }
  }

  if (firstError) return { ok: false, message: firstError };

  revalidatePath("/personal/debt", "layout");
  revalidatePath("/business/debt", "layout");

  return {
    ok: true,
    message: `${created} account${created === 1 ? "" : "s"} created, ${skipped} updated`,
  };
}

// ─────────────────────────────────────────
// Credit report snapshot
// ─────────────────────────────────────────
export async function logCreditReportUpdate(formData: FormData) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) throw new Error("Unauthorized");

  const accountId = s(formData.get("account_id"));
  const date = s(formData.get("date"));
  const newBalance = Math.abs(num(formData.get("balance")));
  const interestCharged = Math.abs(num(formData.get("interest_charged")));
  const newApr = num(formData.get("interest_rate"), -1);
  const missedPayment = formData.get("missed_payment") === "true";
  const note = nullableS(formData.get("note"));
  const minPaymentRaw = s(formData.get("min_monthly_payment"));
  const minPayment = minPaymentRaw === "" ? null : Math.abs(parseFloat(minPaymentRaw));

  if (!accountId) throw new Error("Missing account");
  if (!date) throw new Error("Date required");

  const { data: acct, error: acctErr } = await supabase
    .from("debt_accounts")
    .select("id, scope, interest_rate")
    .eq("id", accountId)
    .eq("user_id", user.id)
    .single();
  if (acctErr || !acct) throw new Error("Account not found");
  if (!isDebtScope(acct.scope)) throw new Error("Invalid scope");

  await supabase.from("debt_history").insert({
    account_id: accountId,
    user_id: user.id,
    date,
    balance: newBalance,
    payment_made: 0,
    interest_charged: interestCharged,
    missed_payment: missedPayment,
    note,
  });

  const reportDay = parseInt(date.slice(8, 10), 10); // YYYY-MM-DD → day
  const update: Record<string, unknown> = { balance: newBalance };
  if (newApr >= 0) update.interest_rate = newApr;
  if (minPayment !== null) {
    update.min_monthly_payment = minPayment;
    update.min_payment_manual = true;
  }
  if (reportDay >= 1 && reportDay <= 28) update.credit_report_day = reportDay;

  await supabase
    .from("debt_accounts")
    .update(update)
    .eq("id", accountId)
    .eq("user_id", user.id);

  revalidateScope(acct.scope);
}

// ─────────────────────────────────────────
// Bulk monthly credit report update
// ─────────────────────────────────────────
export async function bulkCreditReportUpdate(
  updates: Array<{
    accountId: string;
    cbDate: string;
    balance: number;
    minPayment: number;
    missed: boolean;
    apr?: number;
  }>
) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) throw new Error("Unauthorized");

  for (const u of updates) {
    const { data: acct } = await supabase
      .from("debt_accounts")
      .select("id, scope")
      .eq("id", u.accountId)
      .eq("user_id", user.id)
      .single();
    if (!acct || !isDebtScope(acct.scope)) continue;

    await supabase.from("debt_history").insert({
      account_id: u.accountId,
      user_id: user.id,
      date: u.cbDate,
      balance: u.balance,
      payment_made: 0,
      interest_charged: 0,
      missed_payment: u.missed,
      note: "Monthly CR update",
    });

    const cbDay = parseInt(u.cbDate.slice(8, 10), 10);
    const acctUpdate: Record<string, unknown> = {
      balance: u.balance,
      min_monthly_payment: u.minPayment,
      min_payment_manual: true,
    };
    if (u.apr != null) acctUpdate.interest_rate = u.apr;
    if (cbDay >= 1 && cbDay <= 28) acctUpdate.credit_report_day = cbDay;

    await supabase
      .from("debt_accounts")
      .update(acctUpdate)
      .eq("id", u.accountId)
      .eq("user_id", user.id);
  }

  revalidatePath("/personal/debt", "layout");
  revalidatePath("/business/debt", "layout");
}

// ─────────────────────────────────────────
// Import liabilities from plaid_accounts
// ─────────────────────────────────────────
function plaidToDebtType(type: string, subtype: string | null): string {
  if (type === "credit") return "credit_card";
  const st = (subtype ?? "").toLowerCase();
  if (st.includes("mortgage") || st === "home equity" || st === "home_equity") return "mortgage";
  if (st === "auto" || st.includes("vehicle")) return "auto_loan";
  if (st.includes("student")) return "student_loan";
  if (st.includes("personal")) return "personal_loan";
  if (st.includes("line") || st.includes("heloc")) return "line_of_credit";
  return "other";
}

export async function importDebtFromAccounts(
  defaultScope: DebtScope,
): Promise<{ ok: boolean; message: string; count: number }> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { ok: false, message: "Not signed in", count: 0 };

  // All liability plaid accounts (credit cards + loans), not hidden
  const { data: plaidAccounts, error: plaidErr } = await supabase
    .from("plaid_accounts")
    .select("id, plaid_account_id, name, type, subtype, current_balance, section")
    .eq("user_id", user.id)
    .eq("is_hidden", false)
    .in("type", ["credit", "loan"]);

  if (plaidErr) return { ok: false, message: plaidErr.message, count: 0 };
  if (!plaidAccounts?.length) return { ok: false, message: "No credit/loan accounts found on the Accounts page", count: 0 };

  // Find plaid_account_ids already linked to debt_accounts
  const { data: existing } = await supabase
    .from("debt_accounts")
    .select("plaid_account_id")
    .eq("user_id", user.id)
    .not("plaid_account_id", "is", null);

  const linkedIds = new Set((existing ?? []).map((r) => r.plaid_account_id as string));

  let created = 0;
  let skipped = 0;
  let firstError: string | null = null;

  for (const acct of plaidAccounts) {
    if (linkedIds.has(acct.plaid_account_id)) { skipped++; continue; }

    const balance = Math.abs(Number(acct.current_balance ?? 0));
    const debtType = plaidToDebtType(acct.type, acct.subtype);
    const scope: DebtScope =
      acct.section === "LENNON COURT" ? "lennon" : defaultScope;

    // Upsert: this import shares the read-then-insert shape with the debt
    // page's auto-create and syncLiabilities, so it can race either of them.
    // The unique index makes a losing race a no-op instead of a duplicate.
    const { error } = await supabase.from("debt_accounts").upsert(
      {
        user_id: user.id,
        scope,
        type: debtType,
        name: acct.name,
        balance,
        interest_rate: 0,
        min_monthly_payment: 0,
        plaid_account_id: acct.plaid_account_id,
      },
      { onConflict: "user_id,plaid_account_id", ignoreDuplicates: true },
    );

    if (error) { firstError = firstError ?? error.message; continue; }
    created++;
  }

  revalidatePath("/personal/debt", "layout");

  if (firstError) return { ok: false, message: firstError, count: created };
  if (created === 0 && skipped > 0)
    return { ok: true, message: `All ${skipped} accounts already imported`, count: 0 };
  return {
    ok: true,
    message: `${created} account${created === 1 ? "" : "s"} imported${skipped ? `, ${skipped} already existed` : ""}`,
    count: created,
  };
}

export async function hideQboDebtAccount(qboId: string) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) throw new Error("Unauthorized");

  // qboId format: "qbo:<account_path>"
  const path = qboId.slice("qbo:".length);
  const { error } = await supabase
    .from("business_accounts")
    .update({ is_active: false })
    .eq("user_id", user.id)
    .eq("path", path);
  if (error) throw new Error(`Update failed: ${error.message}`);

  revalidatePath("/business/debt", "layout");
  redirect("/business/debt");
}

export async function deleteDebtHistory(id: string, accountId: string, scope: DebtScope) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) throw new Error("Unauthorized");

  await supabase
    .from("debt_history")
    .delete()
    .eq("id", id)
    .eq("account_id", accountId)
    .eq("user_id", user.id);

  revalidateScope(scope);
}
