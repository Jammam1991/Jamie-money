import { NextResponse } from "next/server";
import { revalidatePath } from "next/cache";
import { createClient, createServiceClient } from "@/lib/supabase/server";
import { isDebtScope, isDebtType } from "@/lib/debt";
import { reportAccountKey, type ReportAccount } from "@/lib/credit-score-factors";

export const runtime = "nodejs";

type Db = Awaited<ReturnType<typeof createClient>>;

/**
 * Re-apply hand-set authorized-user marks to an incoming report snapshot.
 *
 * Marks are stored per account on the snapshot itself, so a new report would
 * arrive without them. The newest earlier snapshot for this person is the
 * source: every account it has a manual mark on keeps that mark, matched on
 * name + open date so two cards from the same bank don't get confused.
 */
async function carryAuthorizedUserMarks(
  supabase: Db,
  userId: string,
  person: string,
  cbDate: string,
  incoming: ReportAccount[] | null,
): Promise<ReportAccount[] | null> {
  if (!incoming || incoming.length === 0) return incoming;

  const { data: prior } = await supabase
    .from("fico_history")
    .select("date, accounts_snapshot")
    .eq("user_id", userId)
    .eq("person", person)
    .lte("date", cbDate)
    .not("accounts_snapshot", "is", null)
    .order("date", { ascending: false })
    .limit(1);

  const previous = (prior?.[0]?.accounts_snapshot as ReportAccount[] | null) ?? [];
  const marks = new Map<string, boolean>();
  for (const a of previous) {
    if (a.authorizedUserOverride == null) continue;
    marks.set(reportAccountKey(a), a.authorizedUserOverride);
  }
  if (marks.size === 0) return incoming;

  return incoming.map((a) => {
    const mark = marks.get(reportAccountKey(a));
    return mark == null ? a : { ...a, authorizedUserOverride: mark };
  });
}

export async function POST(req: Request) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const body = await req.json();
  const { scope, cbDate, updates, creates, fico, snapshot } = body as {
    scope: string;
    cbDate: string;
    updates: Array<{ accountId: string; balance: number; minPayment: number; missed: boolean; apr?: number }>;
    creates: Array<{ name: string; type: string; balance: number; apr: number; minPayment: number; section?: string | null }>;
    fico: { person: string; score: number } | null;
    snapshot?: {
      reasons?: unknown;
      negatives?: unknown;
      summary?: unknown;
      inquiries?: unknown;
      reportAccounts?: unknown;
    } | null;
  };

  if (!isDebtScope(scope)) return NextResponse.json({ error: `Invalid scope: ${scope}` }, { status: 400 });

  // Service client bypasses RLS so the FK constraint on debt_history.account_id
  // works correctly regardless of which scope the account belongs to.
  const svc = createServiceClient();

  const created: string[] = [];
  const errors: string[] = [];

  // Create new accounts. Pressing Save again after a partial failure resends
  // every "create", so one that already landed (same name, still open) is
  // left alone instead of becoming a second copy of the debt.
  const openNames = new Set<string>();
  if ((creates ?? []).length > 0) {
    const { data: openDebts, error: openErr } = await supabase
      .from("debt_accounts")
      .select("name")
      .eq("user_id", user.id)
      .is("closed_at", null);
    if (openErr) return NextResponse.json({ error: openErr.message }, { status: 500 });
    for (const d of openDebts ?? []) openNames.add(String(d.name ?? "").trim().toLowerCase());
  }
  for (const c of creates ?? []) {
    if (!isDebtType(c.type)) {
      errors.push(`Skipped "${c.name}": unknown type "${c.type}"`);
      continue;
    }
    const nameKey = String(c.name ?? "").trim().toLowerCase();
    if (nameKey && openNames.has(nameKey)) {
      created.push(c.name); // already on the debt page
      continue;
    }
    const effectiveScope = c.section === "Lennon Court" ? "lennon" : scope;
    const { error } = await supabase.from("debt_accounts").insert({
      user_id: user.id,
      scope: effectiveScope,
      section: c.section ?? null,
      type: c.type,
      name: c.name,
      balance: c.balance,
      interest_rate: c.apr ?? 0,
      min_monthly_payment: c.minPayment ?? 0,
    });
    if (error) {
      errors.push(`Failed to create "${c.name}": ${error.message}`);
    } else {
      created.push(c.name);
      if (nameKey) openNames.add(nameKey);
    }
  }

  // Balance ownership: when an account's balance is maintained by the live
  // Plaid sync, the credit report must not overwrite it. Bureaus lag by weeks
  // and report a statement balance rather than the live one, so letting the
  // report win left stale numbers on the Debt page — Capital One read $0 for
  // two months against a real $4,927.70.
  //
  // We still insert the bureau's snapshot into debt_history (it carries
  // missed-payment info Plaid never provides) and still take APR and minimum
  // payment from the report, which Plaid rarely supplies. Accounts with no
  // live link keep taking their balance from the report, since nothing else
  // updates them.
  //
  // "Live" mirrors exactly what syncLiabilities will actually refresh: a
  // plaid_accounts row on an item that is neither manual nor removed. Manual
  // items use a "manual:" plaid_account_id placeholder and never sync, so they
  // count as unlinked here.
  const updateIds = [...new Set((updates ?? []).map((u) => u.accountId))];
  const plaidOwnsBalance = new Set<string>();
  // The history rows below are written with the service key, which skips the
  // database's own "your rows only" rule — so check here that every debt named
  // in the request is this user's.
  const ownedIds = new Set<string>();
  if (updateIds.length > 0) {
    const { data: owned, error: ownedErr } = await supabase
      .from("debt_accounts")
      .select("id")
      .eq("user_id", user.id)
      .in("id", updateIds);
    if (ownedErr) return NextResponse.json({ error: ownedErr.message }, { status: 500 });
    for (const r of owned ?? []) ownedIds.add(String(r.id));
  }
  if (updateIds.length > 0) {
    const { data: linkedDebts } = await supabase
      .from("debt_accounts")
      .select("id, plaid_account_id")
      .eq("user_id", user.id)
      .in("id", updateIds)
      .not("plaid_account_id", "is", null);

    const candidates = (linkedDebts ?? []).filter(
      (r) => !String(r.plaid_account_id).startsWith("manual:"),
    );

    if (candidates.length > 0) {
      const { data: accts } = await svc
        .from("plaid_accounts")
        .select("plaid_account_id, item_id")
        .eq("user_id", user.id)
        .in(
          "plaid_account_id",
          candidates.map((r) => String(r.plaid_account_id)),
        );

      const itemIds = [...new Set((accts ?? []).map((a) => String(a.item_id)))];
      const { data: liveItems } = itemIds.length
        ? await svc
            .from("plaid_items")
            .select("id")
            .eq("user_id", user.id)
            .in("id", itemIds)
            .eq("is_manual", false)
            .neq("status", "removed")
        : { data: [] };

      const liveItemIds = new Set((liveItems ?? []).map((i) => String(i.id)));
      const liveAcctIds = new Set(
        (accts ?? [])
          .filter((a) => liveItemIds.has(String(a.item_id)))
          .map((a) => String(a.plaid_account_id)),
      );
      for (const r of candidates) {
        if (liveAcctIds.has(String(r.plaid_account_id))) plaidOwnsBalance.add(String(r.id));
      }
    }
  }

  // Update existing accounts
  const balanceSkipped: string[] = [];
  for (const u of updates ?? []) {
    if (!ownedIds.has(u.accountId)) {
      errors.push(`Update skipped for ${u.accountId}: not your debt`);
      continue;
    }
    const acctUpdate: Record<string, unknown> = {
      min_monthly_payment: u.minPayment,
    };
    // A figure Chris reviewed on the report: lock it so the next full bank sync
    // doesn't replace it (bulkCreditReportUpdate does the same). Not for 0 —
    // that would block the bank from ever filling the payment in.
    if (u.minPayment > 0) acctUpdate.min_payment_manual = true;
    if (plaidOwnsBalance.has(u.accountId)) {
      balanceSkipped.push(u.accountId);
    } else {
      acctUpdate.balance = u.balance;
    }
    if (u.apr != null) acctUpdate.interest_rate = u.apr;

    // One "Monthly CR update" row per debt per report date, so Save pressed
    // again after a partial failure doesn't stack a second one.
    const { count: histCount, error: histReadErr } = await svc
      .from("debt_history")
      .select("id", { count: "exact", head: true })
      .eq("account_id", u.accountId)
      .eq("user_id", user.id)
      .eq("date", cbDate)
      .eq("note", "Monthly CR update");
    if (histReadErr) {
      errors.push(`History check failed for ${u.accountId}: ${histReadErr.message}`);
    } else if ((histCount ?? 0) === 0) {
      const { error: histErr } = await svc.from("debt_history").insert({
        account_id: u.accountId,
        user_id: user.id,
        date: cbDate,
        balance: u.balance,
        payment_made: 0,
        interest_charged: 0,
        missed_payment: u.missed,
        note: "Monthly CR update",
      });
      if (histErr) errors.push(`History insert failed for ${u.accountId}: ${histErr.message}`);
    }

    const { error: updErr } = await supabase
      .from("debt_accounts")
      .update(acctUpdate)
      .eq("id", u.accountId)
      .eq("user_id", user.id);
    if (updErr) errors.push(`Update failed for ${u.accountId}: ${updErr.message}`);
  }

  // Log FICO score plus the report snapshot that produced it (score factors,
  // derogatory items, inquiries, at-a-glance totals). Re-importing the same
  // report date updates that row instead of stacking a duplicate score.
  if (fico) {
    // Hand-set "authorized user" marks live on the snapshot. A fresh report
    // would wipe them, so copy them forward by account before saving — the
    // bureau's own Responsibility field still fills in everything unmarked.
    const reportAccounts = await carryAuthorizedUserMarks(
      supabase,
      user.id,
      fico.person,
      cbDate,
      (snapshot?.reportAccounts as ReportAccount[] | null) ?? null,
    );

    const ficoRow = {
      user_id: user.id,
      person: fico.person,
      date: cbDate,
      score: fico.score,
      note: "Imported from credit report",
      reasons: snapshot?.reasons ?? null,
      negatives: snapshot?.negatives ?? null,
      summary: snapshot?.summary ?? null,
      inquiries: snapshot?.inquiries ?? null,
      accounts_snapshot: reportAccounts,
    };

    const { data: existing } = await supabase
      .from("fico_history")
      .select("id")
      .eq("user_id", user.id)
      .eq("person", fico.person)
      .eq("date", cbDate)
      .maybeSingle();

    const { error: ficoErr } = existing
      ? await supabase.from("fico_history").update(ficoRow).eq("id", existing.id)
      : await supabase.from("fico_history").insert(ficoRow);
    if (ficoErr) errors.push(`FICO save failed: ${ficoErr.message}`);
  }

  // Bust Next's cached RSC so the next render fetches fresh data
  revalidatePath("/personal/debt", "layout");
  revalidatePath("/business/debt", "layout");
  revalidatePath("/personal/fico", "layout");
  revalidatePath("/global/fico", "layout");

  return NextResponse.json({ created, errors, balanceSkipped });
}
