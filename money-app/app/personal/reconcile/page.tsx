import { redirect } from "next/navigation";
import { BackButton } from "@/components/BackButton";
import { createClient } from "@/lib/supabase/server";
import { accountCategory, type AccountCategory } from "@/lib/account-category";
import { PersonalReconcileSection } from "./PersonalReconcileSection";

type Recon = {
  id: string;
  account: string;
  statement_end_date: string;
  statement_balance: number;
  cleared_balance: number;
  status: string;
  method: string;
  completed_at: string | null;
};

const MIGRATION_SQL = `-- Run once in the Supabase SQL editor:
alter table transactions
  add column if not exists cleared boolean not null default false,
  add column if not exists cleared_date date,
  add column if not exists reconciliation_id uuid;

create index if not exists transactions_cleared_idx
  on transactions(user_id, account, cleared);

create table if not exists personal_reconciliations (
  id                    uuid primary key default gen_random_uuid(),
  user_id               uuid not null references auth.users(id) on delete cascade,
  account               text not null,
  statement_start_date  date,
  statement_end_date    date not null,
  statement_balance     numeric(14,2) not null,
  beginning_balance     numeric(14,2) not null default 0,
  cleared_balance       numeric(14,2) not null default 0,
  status                text not null default 'in_progress',
  notes                 text,
  completed_at          timestamptz,
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now()
);

create index if not exists personal_recon_user_idx
  on personal_reconciliations(user_id, account, statement_end_date desc);

alter table personal_reconciliations enable row level security;
drop policy if exists "Users manage their personal reconciliations" on personal_reconciliations;
create policy "Users manage their personal reconciliations"
  on personal_reconciliations for all
  using (auth.uid() = user_id) with check (auth.uid() = user_id);`;

export default async function PersonalReconcilePage({
  searchParams,
}: {
  searchParams: Promise<{ account?: string; lastStart?: string; lastEnd?: string; clearedBalance?: string }>;
}) {
  const { account: initialAccount, lastStart, lastEnd, clearedBalance } = await searchParams;
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  // Check if the migration has been applied
  const { error: schemaError } = await supabase
    .from("personal_reconciliations")
    .select("id")
    .limit(1);
  // PostgREST returns PGRST205 ("Could not find the table") when the table is
  // missing from the schema cache. "42P01" is the underlying PostgreSQL code but
  // doesn't surface here. Check both for safety.
  const migrationNeeded =
    schemaError?.code === "42P01" ||
    schemaError?.code === "PGRST205" ||
    schemaError?.message?.includes("does not exist") ||
    schemaError?.message?.includes("Could not find the table");

  if (migrationNeeded) {
    return (
      <div className="p-4 sm:p-6 space-y-5 max-w-3xl">
        <div>
          <BackButton />
          <h1 className="text-xl sm:text-2xl font-bold text-foreground">Personal Reconciliation</h1>
          <p className="text-xs text-muted mt-0.5">One-time database setup needed</p>
        </div>
        <div className="bg-warn/10 border border-warn/30 rounded-2xl p-5 space-y-3">
          <p className="text-sm font-semibold text-warn">Database migration required</p>
          <p className="text-xs text-foreground">
            Run this SQL once in your{" "}
            <a
              href="https://supabase.com/dashboard/project/axvtdwayqibxuomwajox/sql/new"
              target="_blank"
              rel="noopener noreferrer"
              className="text-accent underline"
            >
              Supabase SQL editor
            </a>
            , then refresh this page.
          </p>
          <pre className="text-[11px] bg-surface border border-border rounded-lg p-3 overflow-x-auto text-foreground whitespace-pre-wrap">
            {MIGRATION_SQL}
          </pre>
        </div>
      </div>
    );
  }

  // Use plaid_accounts as the source of truth — scope!='business' keeps
  // only personal accounts. is_hidden=false drops the shadow Amex twin and
  // other hidden dupes. custom_name ?? name gives the canonical display label.
  const [{ data: plaidAcctRows }, { data: reconRows }] = await Promise.all([
    supabase
      .from("plaid_accounts")
      .select("id, name, custom_name, scope, is_hidden, type, subtype")
      .eq("user_id", user.id)
      .neq("scope", "business")
      .eq("is_hidden", false)
      .order("name"),
    // Recent reconciliations
    supabase
      .from("personal_reconciliations")
      .select("id, account, statement_end_date, statement_balance, cleared_balance, status, method, completed_at")
      .eq("user_id", user.id)
      .order("statement_end_date", { ascending: false })
      .limit(1000),
  ]);

  // Deduplicate by canonical name so if two plaid_accounts have identical
  // display labels (legacy re-connections) only one option appears.
  // name = plaid name stored in transactions.account (the key for lookups)
  // label = custom_name ?? name (what the user sees)
  // category = which reconcile section it lands in (banking/credit/loans/other)
  const seenLabels = new Set<string>();
  const accounts: { id: string; name: string; label: string; category: AccountCategory }[] = [];
  for (const a of plaidAcctRows ?? []) {
    const name = ((a.name as string | null) ?? "").trim();
    const label = ((a.custom_name as string | null) ?? name).trim();
    if (!name || seenLabels.has(label)) continue;
    seenLabels.add(label);
    accounts.push({
      id: a.id as string,
      name,
      label,
      category: accountCategory(a.type as string | null, a.subtype as string | null),
    });
  }
  accounts.sort((a, b) => a.label.localeCompare(b.label));

  const recons: Recon[] = (reconRows ?? []).map((r) => ({
    id: r.id as string,
    account: r.account as string,
    statement_end_date: r.statement_end_date as string,
    statement_balance: Number(r.statement_balance) || 0,
    cleared_balance: Number(r.cleared_balance) || 0,
    status: r.status as string,
    method: (r.method as string | null) ?? "full",
    completed_at: (r.completed_at as string | null) ?? null,
  }));

  return (
    <div className="p-4 sm:p-6 space-y-5">
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div>
          <BackButton />
          <h1 className="text-xl sm:text-2xl font-bold text-foreground">Personal Reconciliation</h1>
          <p className="text-xs text-muted mt-0.5">Check off transactions to match your bank statement</p>
        </div>
      </div>

      <PersonalReconcileSection
        accounts={accounts}
        recons={recons}
        initialAccount={initialAccount}
        anchorStart={lastStart || null}
        anchorEnd={lastEnd || null}
        anchorClearedBalance={clearedBalance ? Number(clearedBalance) : null}
      />
    </div>
  );
}
