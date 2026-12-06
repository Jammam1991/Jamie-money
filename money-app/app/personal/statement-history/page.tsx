import { BackButton } from "@/components/BackButton";
import { createClient } from "@/lib/supabase/server";
import { fetchAllRows } from "@/lib/supabase/fetch-all";
import { maskedAccountLabel } from "@/lib/account-display";
import { StatementHistoryView } from "@/components/StatementHistoryView";
import Link from "next/link";

export default async function StatementHistoryPage() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return <div className="p-6 text-muted">Not signed in.</div>;

  // All statement-imported transactions, newest first
  const { data: rows } = await fetchAllRows((from, to) =>
    supabase
      .from("transactions")
      .select("id, date, payee, amount, category, account, plaid_account_id, source_hash, created_at")
      .eq("user_id", user.id)
      .like("source_hash", "stmt-%")
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .range(from, to),
  );

  // Enrich with account mask
  const accountIds = [...new Set((rows ?? []).map(r => r.plaid_account_id).filter(Boolean))];
  const maskMap: Record<string, string> = {};
  if (accountIds.length > 0) {
    const { data: accts } = await supabase
      .from("plaid_accounts")
      .select("id, mask, custom_name, name")
      .in("id", accountIds as string[]);
    for (const a of accts ?? []) {
      maskMap[String(a.id)] = maskedAccountLabel(a.custom_name ?? a.name, a.mask);
    }
  }

  // Group into sessions: same account + created within 2 minutes of each other
  type TxRow = {
    id: string; date: string; payee: string | null; amount: number;
    category: string | null; account: string; plaid_account_id: string | null;
    source_hash: string | null; created_at: string;
  };

  type Session = {
    sessionId: string;
    account: string;
    accountLabel: string;
    uploadedAt: string;
    transactions: TxRow[];
    totalDebits: number;
    totalCredits: number;
  };

  const sessions: Session[] = [];
  let current: Session | null = null;

  for (const row of (rows ?? []) as TxRow[]) {
    const label = row.plaid_account_id ? (maskMap[row.plaid_account_id] ?? row.account) : row.account;
    const t = new Date(row.created_at).getTime();
    const isNew = !current
      || current.account !== row.account
      || Math.abs(new Date(current.uploadedAt).getTime() - t) > 2 * 60 * 1000;

    if (isNew) {
      current = {
        sessionId: row.id,
        account: row.account,
        accountLabel: label,
        uploadedAt: row.created_at,
        transactions: [],
        totalDebits: 0,
        totalCredits: 0,
      };
      sessions.push(current);
    }
    current!.transactions.push(row);
    if (row.amount < 0) current!.totalDebits += Math.abs(row.amount);
    else current!.totalCredits += row.amount;
  }

  // Group sessions by account label
  const byAccount = new Map<string, Session[]>();
  for (const s of sessions) {
    if (!byAccount.has(s.accountLabel)) byAccount.set(s.accountLabel, []);
    byAccount.get(s.accountLabel)!.push(s);
  }

  const grouped = [...byAccount.entries()].map(([label, sess]) => ({ label, sessions: sess }));

  return (
    <div className="p-4 sm:p-6 space-y-5">
      <div className="flex items-start justify-between">
        <div>
          <BackButton />
          <h1 className="text-xl sm:text-2xl font-bold text-foreground">Statement History</h1>
          <p className="text-xs text-faint mt-0.5">
            All transactions added via the Statement Analyzer, grouped by account.
          </p>
        </div>
        <Link
          href="/personal/statement-analyzer"
          className="px-3 py-2 text-xs font-semibold bg-green-600 hover:bg-green-700 text-white rounded-lg transition-colors"
        >
          + Upload statement
        </Link>
      </div>

      {grouped.length === 0 ? (
        <div className="rounded-xl border border-border px-6 py-12 text-center">
          <p className="text-sm font-medium text-muted">No statement imports yet</p>
          <p className="text-xs text-faint mt-1">
            Upload a PDF or CSV in the{" "}
            <Link href="/personal/statement-analyzer" className="text-pos underline">
              Statement Analyzer
            </Link>{" "}
            to get started.
          </p>
        </div>
      ) : (
        <StatementHistoryView grouped={grouped} />
      )}
    </div>
  );
}