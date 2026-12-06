import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { STATEMENT_NOTE, YTD_SNAPSHOT_NOTE } from "@/lib/debt";
import { todayLocalISO } from "@/lib/date-utils";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function PATCH(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const body = await req.json();
  const {
    interest_rate,
    balance,
    min_monthly_payment,
    term_months,
    opened_date,
    log_history,
    rate_tiers,
    interest_ytd,
    interest_charged,
    // Batch-mode fields:
    statement_date,      // use this date for the history entry instead of today
    skip_account_update, // only log history, don't touch debt_accounts
    payment_made_override, // explicit payment amount (batch computes from consecutive balances)
    clear_period_from,   // if set with clear_period_to, delete existing statement-
    clear_period_to,     // sourced history rows in [from,to] before inserting (clears
                         // mismatched-date duplicates from the older uploader)
  } = body as {
    interest_rate?: number;
    balance?: number;
    min_monthly_payment?: number;
    term_months?: number;
    opened_date?: string;
    log_history?: boolean;
    rate_tiers?: { label: string; apr: number; balance: number }[];
    interest_ytd?: number | null;
    interest_charged?: number | null;
    statement_date?: string;
    skip_account_update?: boolean;
    payment_made_override?: number;
    clear_period_from?: string;
    clear_period_to?: string;
  };

  // Verify this debt belongs to the user
  const { data: debt } = await supabase
    .from("debt_accounts")
    .select("id, balance, interest_rate, min_monthly_payment, rate_tiers")
    .eq("id", id)
    .eq("user_id", user.id)
    .single();

  if (!debt) return NextResponse.json({ error: "Not found" }, { status: 404 });

  const patch: Record<string, unknown> = {};
  if (!skip_account_update) {
    if (interest_rate !== undefined) patch.interest_rate = interest_rate;
    if (balance !== undefined) patch.balance = balance;
    if (min_monthly_payment !== undefined) {
      patch.min_monthly_payment = min_monthly_payment;
      // A payment read off the statement: lock it so the next full bank sync
      // doesn't swap in the bank's own figure (debt edits do the same). Not
      // for 0 — that would stop the bank from ever filling it in.
      if (min_monthly_payment > 0) patch.min_payment_manual = true;
    }
    if (term_months !== undefined) patch.term_months = term_months;
    if (opened_date !== undefined) patch.opened_date = opened_date;
    if (rate_tiers !== undefined) patch.rate_tiers = carryPromoMarks(rate_tiers, debt.rate_tiers);

    if (Object.keys(patch).length === 0 && !log_history) {
      return NextResponse.json({ error: "Nothing to update" }, { status: 400 });
    }

    if (Object.keys(patch).length > 0) {
      const { error: updateErr } = await supabase
        .from("debt_accounts")
        .update(patch)
        .eq("id", id)
        .eq("user_id", user.id);

      if (updateErr) return NextResponse.json({ error: updateErr.message }, { status: 500 });
    }
  }

  // Log balance snapshot to debt_history
  if (log_history && balance !== undefined) {
    const historyDate = statement_date ?? todayLocalISO();
    const computedPayment =
      payment_made_override !== undefined
        ? payment_made_override
        : balance < (debt.balance ?? 0)
          ? (debt.balance ?? 0) - balance
          : 0;

    // Optional: clear ALL statement-sourced rows whose date falls inside the
    // statement's period before inserting. This removes mismatched-date entries
    // for the same cycle left by the older uploader (which dated rows mid-month),
    // so each month ends up with exactly one clean month-end row. YTD snapshot
    // rows use a different note and are left untouched.
    if (clear_period_from && clear_period_to) {
      await supabase
        .from("debt_history")
        .delete()
        .eq("account_id", id)
        .eq("user_id", user.id)
        .eq("note", STATEMENT_NOTE)
        .gte("date", clear_period_from)
        .lte("date", clear_period_to);
    }

    // Self-healing dedup: delete any existing statement-sourced rows for this
    // date (maybeSingle errors when there are 2+ rows, making duplicates pile up
    // on every re-import), then insert fresh.
    await supabase
      .from("debt_history")
      .delete()
      .eq("account_id", id)
      .eq("user_id", user.id)
      .eq("date", historyDate)
      .eq("note", STATEMENT_NOTE);

    const { error: histErr } = await supabase.from("debt_history").insert({
      user_id: user.id,
      account_id: id,
      date: historyDate,
      balance,
      payment_made: Math.max(0, computedPayment),
      interest_charged: interest_charged != null ? interest_charged : 0,
      note: STATEMENT_NOTE,
      missed_payment: false,
    });
    if (histErr) console.error("[apply-statement] history insert failed:", histErr.message);

    // Log YTD interest snapshot so the stat card shows real data from the statement
    if (interest_ytd != null && interest_ytd > 0) {
      const year = new Date(historyDate).getFullYear();
      const ytdDate = `${year}-01-01`;

      // Same self-healing pattern: delete all existing ytd snapshots for this
      // year then insert one clean row.
      await supabase
        .from("debt_history")
        .delete()
        .eq("account_id", id)
        .eq("user_id", user.id)
        .eq("date", ytdDate)
        .eq("note", YTD_SNAPSHOT_NOTE);

      await supabase.from("debt_history").insert({
        user_id: user.id,
        account_id: id,
        date: ytdDate,
        balance,
        payment_made: 0,
        interest_charged: interest_ytd,
        note: YTD_SNAPSHOT_NOTE,
        missed_payment: false,
      });
    }
  }

  return NextResponse.json({ ok: true, updated: patch });
}

// A statement lists each tier as {label, apr, balance} only. A promo flag and
// end date Chris typed onto a tier ("Balance Transfer 0% until 03/15/2027") are
// what the promo-ending warnings read, and replacing the whole list dropped
// them. Carry them over from the saved tier with the same label (or, failing
// that, the same rate), each saved tier at most once.
function carryPromoMarks(
  incoming: { label: string; apr: number; balance: number }[],
  existingRaw: unknown,
): Record<string, unknown>[] {
  const existing = Array.isArray(existingRaw)
    ? (existingRaw.filter((t) => t && typeof t === "object") as Record<string, unknown>[])
    : [];
  const used = new Set<number>();
  const norm = (v: unknown) => String(v ?? "").trim().toLowerCase();
  return incoming.map((t) => {
    const out: Record<string, unknown> = { ...t };
    if ("is_promo" in out || "promo_expires" in out) return out;
    let idx = existing.findIndex((e, i) => !used.has(i) && norm(e.label) === norm(t.label));
    if (idx < 0) idx = existing.findIndex((e, i) => !used.has(i) && Number(e.apr) === Number(t.apr));
    if (idx < 0) return out;
    used.add(idx);
    const prev = existing[idx];
    if (prev.is_promo === true) out.is_promo = true;
    if (typeof prev.promo_expires === "string" && prev.promo_expires) out.promo_expires = prev.promo_expires;
    return out;
  });
}
