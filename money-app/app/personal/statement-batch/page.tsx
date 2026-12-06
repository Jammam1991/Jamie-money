import { BackButton } from "@/components/BackButton";
import { StatementBatchProcessor } from "@/components/StatementBatchProcessor";
import { createClient } from "@/lib/supabase/server";
import Link from "next/link";

export default async function StatementBatchPage() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();

  // Find debt accounts and check for uncategorized transactions in matching accounts
  type Suggestion = { account: string; count: number; debtId: string | null; debtName: string | null };
  const suggestions: Suggestion[] = [];

  if (user) {
    // Get debt accounts
    const { data: debts } = await supabase
      .from("debt_accounts")
      .select("id, name, plaid_account_id")
      .eq("user_id", user.id)
      .in("type", ["personal_loan", "auto_loan", "mortgage", "student_loan", "heloc", "line_of_credit"]);

    if (debts && debts.length > 0) {
      for (const debt of debts) {
        // Count transactions for this debt that lack interest/principal categorization
        let q = supabase
          .from("transactions")
          .select("id", { count: "exact", head: true })
          .eq("user_id", user.id)
          // Uncategorized, or neither interest nor principal. The old filter
          // OR'd "not interest" with "not principal", which every row passes,
          // so the hint counted nearly the whole account.
          .or("category.is.null,and(category.not.like.%Interest%,category.not.like.%Principal%)");

        if (debt.plaid_account_id) {
          q = q.eq("plaid_account_id", debt.plaid_account_id);
        } else {
          q = q.ilike("account", `%${(debt.name as string).split(" ")[0]}%`);
        }

        const { count } = await q;
        if (count && count > 0) {
          suggestions.push({
            account: debt.name as string,
            count,
            debtId: String(debt.id),
            debtName: debt.name as string,
          });
        }
      }
    }
  }

  return (
    <div className="p-4 sm:p-6 space-y-5">
      <div>
        <BackButton />
        <h1 className="text-xl sm:text-2xl font-bold text-foreground">Batch Import</h1>
        <p className="text-xs text-faint mt-0.5">
          Drop multiple statements at once — each is scanned, parsed, and categorized automatically.
        </p>
      </div>

      {/* Suggestions */}
      {suggestions.length > 0 && (
        <div className="rounded-2xl border border-warn/30 bg-warn/10 p-4 space-y-3">
          <div className="flex items-center gap-2">
            <svg className="w-4 h-4 text-warn shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
            </svg>
            <p className="text-sm font-semibold text-warn">Transactions found that may need statements</p>
          </div>
          <div className="space-y-2">
            {suggestions.map(s => (
              <div key={s.account} className="flex items-center justify-between bg-card rounded-xl border border-warn/30 px-4 py-3">
                <div>
                  <p className="text-sm font-semibold text-foreground">{s.debtName}</p>
                  <p className="text-xs text-muted mt-0.5">
                    {s.count} transaction{s.count !== 1 ? "s" : ""} without Interest/Principal categories
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  {s.debtId && (
                    <Link
                      href={`/personal/debt/${s.debtId}`}
                      className="px-3 py-1.5 text-xs font-semibold text-warn bg-warn/10 hover:bg-amber-200 rounded-lg transition-colors"
                    >
                      Go to debt →
                    </Link>
                  )}
                </div>
              </div>
            ))}
          </div>
          <p className="text-xs text-warn">
            Upload the monthly statements for these loans below, or go to the debt page to upload them there.
          </p>
        </div>
      )}

      <StatementBatchProcessor />
    </div>
  );
}