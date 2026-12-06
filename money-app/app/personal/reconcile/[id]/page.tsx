import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { fetchAllRows } from "@/lib/supabase/fetch-all";
import { ReconcileWorkspace, type Tx } from "./ReconcileWorkspace";

export default async function PersonalReconcileDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const { data: recon } = await supabase
    .from("personal_reconciliations")
    .select(
      "id, account, statement_start_date, statement_end_date, statement_balance, beginning_balance, status, completed_at"
    )
    .eq("id", id)
    .eq("user_id", user.id)
    .single();
  if (!recon) notFound();

  // Determine whether this account is a credit card so the workspace can use
  // the right balance math (charges increase what you owe; negate signed amounts).
  const [{ data: byCustom }, { data: byName }] = await Promise.all([
    supabase
      .from("plaid_accounts")
      .select("type, subtype, name, custom_name")
      .eq("user_id", user.id)
      .eq("custom_name", recon.account as string)
      .eq("is_hidden", false)
      .limit(1)
      .maybeSingle(),
    supabase
      .from("plaid_accounts")
      .select("type, subtype, name, custom_name")
      .eq("user_id", user.id)
      .eq("name", recon.account as string)
      .eq("is_hidden", false)
      .limit(1)
      .maybeSingle(),
  ]);
  const match = byCustom ?? byName;
  const accountType = ((match?.type as string | null) ?? "").toLowerCase();
  const accountSubtype = ((match?.subtype as string | null) ?? "").toLowerCase();
  // Reconciliation rows store the raw Plaid account name (the key used to match
  // transactions.account); custom_name is the user-facing rename, e.g. Kinecta's
  // own "PERSONAL LOC" label renamed to "Kinecta LOC". Prefer it for display.
  const accountLabel = ((match?.custom_name as string | null) ?? (recon.account as string)).trim();
  // Any liability (credit card OR loan / line of credit) uses the same reconcile
  // math: draws/charges increase what you owe, payments decrease it. Plaid tags
  // credit lines as type "loan" with subtype "line of credit", so match on both.
  const isCredit =
    accountType === "credit" ||
    accountType === "loan" ||
    accountType === "line_of_credit" ||
    accountSubtype.includes("line of credit") ||
    accountSubtype.includes("credit card");

  // Effective start: default to first day of end-date's month when none set
  const effectiveStart = (recon.statement_start_date as string | null) ??
    (recon.statement_end_date as string).slice(0, 7) + "-01";

  const { data: txRows } = await fetchAllRows((fromRow, toRow) =>
    supabase
      .from("transactions")
      .select("id, date, payee, usage, category, amount, cleared, reconciliation_id, reviewed, is_split_parent")
      .eq("user_id", user.id)
      .eq("account", recon.account as string)
      // NOTE: do NOT filter out exclusion=true here. `exclusion` only means "leave
      // this out of budgets/reports" (e.g. shared Joint Household items, transfers).
      // It has nothing to do with whether the charge hit the bank account. A
      // reconcile must show EVERY row posted in the statement period so the cleared
      // balance can match the statement exactly. (Matches business reconcile.)
      .or("is_split.eq.false,is_split.is.null,is_split_parent.eq.true")
      .gte("date", effectiveStart)
      .lte("date", recon.statement_end_date as string)
      .or(`reconciliation_id.is.null,reconciliation_id.eq.${id}`)
      .order("date", { ascending: true })
      .order("id", { ascending: true })
      .range(fromRow, toRow),
  );

  const txs: Tx[] = (txRows ?? []).map((r) => ({
    id: r.id as string,
    date: r.date as string,
    payee: (r.payee as string | null) ?? (r.usage as string | null) ?? null,
    category: (r.category as string | null) ?? null,
    amount: Number(r.amount) || 0,
    cleared: Boolean(r.cleared),
    reviewed: Boolean(r.reviewed),
    isSplitParent: Boolean(r.is_split_parent),
  }));

  return (
    <div className="p-4 sm:p-6 space-y-5">
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div>
          <Link
            href="/personal/reconcile"
            className="text-xs text-pos hover:text-pos mb-1 inline-block"
          >
            ← All
          </Link>
          <h1 className="text-xl sm:text-2xl font-bold text-foreground">{accountLabel}</h1>
          <p className="text-xs text-muted mt-0.5">
            Statement {recon.statement_start_date ? `${recon.statement_start_date} → ` : ""}
            {recon.statement_end_date}
            {" · "}
            {recon.status === "complete" ? "Complete" : "In progress"}
          </p>
        </div>
      </div>

      <ReconcileWorkspace
        reconId={id}
        account={recon.account as string}
        status={recon.status as string}
        statementBalance={Number(recon.statement_balance)}
        beginningBalance={Number(recon.beginning_balance) || 0}
        statementStartDate={(recon.statement_start_date as string | null) ?? null}
        statementEndDate={recon.statement_end_date as string}
        isCredit={isCredit}
        txs={txs}
      />
    </div>
  );
}
