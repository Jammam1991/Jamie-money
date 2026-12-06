// Dedicated Cash page — a single-purpose surface for managing manual cash
// transactions. Shows the cash account balance up top, lists every
// transaction linked to it, and exposes an "Add cash" button that opens the
// same CashTransactionDialog the rest of the app uses.
//
// The "cash account" is the user's manual plaid_account whose subtype is
// "cash" (created via /api/accounts/manual). autoMatchAccounts() back-links
// Simplifi "Cash" CSV rows into it, so they appear here alongside manually
// logged entries.

import Link from "next/link";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { fetchAllRows } from "@/lib/supabase/fetch-all";
import { CashPageClient } from "./CashPageClient";
import { TransactionModalLoader } from "../transactions/TransactionModalLoader";

export const dynamic = "force-dynamic";

type CashTxRow = {
  id: string;
  date: string;
  payee: string | null;
  category: string | null;
  amount: number;
  exclusion: boolean | null;
};

export default async function CashPage({
  searchParams,
}: {
  searchParams: Promise<{ txId?: string; from?: string }>;
}) {
  const { txId } = await searchParams;
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  // Find every manual account whose subtype is "cash". 99% of users have
  // exactly one, but listing all keeps multi-cash setups (e.g. wallet + safe)
  // sane. Restricted to manual items so Plaid-synced "cash management"
  // brokerage subaccounts don't get swept up.
  const { data: cashAccountsRaw } = await supabase
    .from("plaid_accounts")
    .select("id, name, custom_name, mask, current_balance, last_updated, item_id, plaid_items!inner(is_manual, institution_name)")
    .eq("user_id", user.id)
    .eq("subtype", "cash")
    .eq("is_hidden", false)
    .order("name");

  const cashAccounts = (cashAccountsRaw ?? []).filter((a) => {
    const item = Array.isArray(a.plaid_items) ? a.plaid_items[0] : a.plaid_items;
    return !!item?.is_manual;
  });

  // If no cash account exists yet, surface a friendly setup prompt instead of
  // dumping the user into an empty page with no context.
  if (cashAccounts.length === 0) {
    return (
      <div className="p-4 sm:p-6 max-w-3xl mx-auto">
        <h1 className="text-2xl font-bold text-foreground mb-2">Cash</h1>
        <p className="text-sm text-muted mb-6">Track wallet cash separately from your bank accounts.</p>
        <div className="rounded-2xl border border-dashed border-ring bg-surface p-8 text-center">
          <p className="text-sm font-medium text-foreground">No cash account yet.</p>
          <p className="text-xs text-muted mt-1">
            Add one in{" "}
            <Link href="/settings/accounts" className="text-pos hover:underline font-medium">
              Settings → Accounts
            </Link>{" "}
            (pick &ldquo;Manual&rdquo; → type &ldquo;Depository&rdquo;, subtype &ldquo;Cash&rdquo;) and your manual entries will live here.
          </p>
        </div>
      </div>
    );
  }

  const accountIds = cashAccounts.map((a) => a.id);

  // Pull this user's cash transactions. Order newest-first; cap at 500 to
  // keep the initial paint snappy on a long history.
  const [{ data: txRows }, { data: catRows }] = await Promise.all([
    supabase
      .from("transactions")
      .select("id, date, payee, category, amount, exclusion")
      .eq("user_id", user.id)
      .in("plaid_account_id", accountIds)
      .order("date", { ascending: false })
      .order("id", { ascending: false })
      .limit(500),
    // Pull the user's distinct categories so the Add-Cash dialog has the same
    // searchable list as the FAB on /personal/transactions.
    fetchAllRows<{ category: string | null }>((fromRow, toRow) =>
      supabase
        .from("transactions")
        .select("category")
        .eq("user_id", user.id)
        .not("category", "is", null)
        .neq("category", "NA")
        .order("id", { ascending: true })
        .range(fromRow, toRow),
    ),
  ]);

  const txs: CashTxRow[] = (txRows ?? []).map((t) => ({
    id: t.id as string,
    date: t.date as string,
    payee: (t.payee as string | null) ?? null,
    category: (t.category as string | null) ?? null,
    amount: Number(t.amount ?? 0),
    exclusion: (t.exclusion as boolean | null) ?? null,
  }));

  const categories = [...new Set((catRows ?? []).map((r) => r.category as string))].sort();

  const totalBalance = cashAccounts.reduce(
    (s, a) => s + (a.current_balance != null ? Number(a.current_balance) : 0),
    0,
  );

  // The dialog accepts a string account name. When the user has a single
  // cash account, pre-fill with its display name so the saved transaction
  // links to it via autoMatchAccounts (case-insensitive name match).
  const primary = cashAccounts[0];
  const primaryName =
    (primary?.custom_name as string | null) ?? (primary?.name as string) ?? "Cash";

  return (
    <>
      <CashPageClient
        accounts={cashAccounts.map((a) => ({
          id: a.id as string,
          name: ((a.custom_name as string | null) ?? (a.name as string)) || "Cash",
          mask: (a.mask as string | null) ?? null,
          balance: a.current_balance != null ? Number(a.current_balance) : 0,
          lastUpdated: (a.last_updated as string | null) ?? null,
        }))}
        totalBalance={totalBalance}
        transactions={txs}
        categories={categories}
        defaultAccountName={primaryName}
      />
      {/* Render the detail modal in-place when a txId is present so clicking
          a row opens the modal over the Cash page instead of navigating
          away to /personal/transactions. */}
      {txId && <TransactionModalLoader txId={txId} />}
    </>
  );
}