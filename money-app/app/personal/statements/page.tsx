import Link from "next/link";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { accountsWithStatements, getStatements, accountNameVariants } from "@/lib/statements";
import { fetchAllRows } from "@/lib/supabase/fetch-all";

type SearchParams = { account?: string };

function fmt(n: number) {
  return n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function shortDate(d: string) {
  // d is YYYY-MM-DD; render as "Mon D, YYYY" without timezone drift
  const [y, m, day] = d.split("-").map(Number);
  return new Date(y, m - 1, day).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
}

export default async function StatementsPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  const sp = await searchParams;
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const accounts = accountsWithStatements();
  const account = sp.account && accounts.includes(sp.account) ? sp.account : (accounts[0] ?? null);
  const periods = getStatements(account);

  // Load every non-split transaction for this account (split children are excluded
  // so a split parent isn't double-counted against its pieces).
  //
  // Matched against EVERY spelling of the account name, not just the one the
  // statement table is keyed on. Re-linking a Plaid item repunctuates
  // `transactions.account` ("Personal - 5788" → "Personal 5788"), and an exact
  // match then silently omits every row written since — the variance column
  // grows and nothing says why.
  //
  // The ALIAS spellings drop `exclusion=true` rows; the primary spelling keeps
  // them. A re-link typically backfills history the other row already has, and
  // those redundant copies are the ones flagged excluded — counting both sides
  // would double the overlap and make the variance worse than leaving them out.
  // The primary name keeps its excluded rows so this stays a no-op for accounts
  // that were never renamed.
  const txs: { date: string; amount: number }[] = [];
  if (account) {
    const { data: acctNameRows } = await supabase
      .from("plaid_accounts")
      .select("name")
      .eq("user_id", user.id);
    const nameVariants = accountNameVariants(
      account,
      ((acctNameRows ?? []) as { name: string | null }[]).map((r) => r.name),
    );
    const { data: rawRows } = await fetchAllRows<{
      date: string;
      amount: number;
      is_split: boolean | null;
      account: string | null;
      exclusion: boolean | null;
    }>((from, to) =>
      supabase
        .from("transactions")
        .select("date, amount, is_split, account, exclusion")
        .eq("user_id", user.id)
        .in("account", nameVariants)
        .order("id", { ascending: true })
        .range(from, to),
    );
    for (const r of rawRows) {
      if (r.is_split) continue;
      if (r.exclusion && r.account !== account) continue;
      txs.push({ date: r.date as string, amount: Number(r.amount) });
    }
  }

  // Forward-anchor the app balance to the FIRST statement's bank beginning, then
  // accumulate transactions. App ending at a period = beginning + sum of all
  // (non-split) amounts dated within [firstStart, period.end].
  const firstStart = periods[0]?.start ?? "9999-12-31";
  const firstBeginning = periods[0]?.beginning ?? 0;
  const sumThrough = (endInclusive: string) =>
    txs
      .filter((t) => t.date >= firstStart && t.date <= endInclusive)
      .reduce((s, t) => s + t.amount, 0);

  const rows = periods.map((p) => {
    const appEnding = firstBeginning + sumThrough(p.end);
    const matches = Math.abs(appEnding - p.ending) < 0.01;
    return { ...p, appEnding: Math.round(appEnding * 100) / 100, matches };
  });
  const matchCount = rows.filter((r) => r.matches).length;

  return (
    <div className="max-w-4xl mx-auto px-3 py-4">
      <div className="flex items-center justify-between mb-3">
        <div>
          <h1 className="text-base font-bold text-foreground">Statement reconciliation</h1>
          <p className="text-xs text-muted">
            {account ? (
              <>
                <span className="text-foreground font-semibold">{account}</span> — app balance vs. each bank statement,
                to the penny.
              </>
            ) : (
              "App balance vs. each bank statement, to the penny."
            )}
          </p>
        </div>
        <Link
          href={`/personal/transactions${account ? `?account=${encodeURIComponent(account)}` : ""}`}
          className="text-xs text-accent hover:underline shrink-0"
        >
          ← Transactions
        </Link>
      </div>

      {/* Account selector — always shown so the active account is labeled and any
          other accounts with loaded statements can be switched to. */}
      <div className="flex flex-wrap items-center gap-1.5 mb-3">
        <span className="text-[11px] text-faint mr-0.5">Account:</span>
        {accounts.map((a) => (
          <Link
            key={a}
            href={`/personal/statements?account=${encodeURIComponent(a)}`}
            className={`text-xs px-2.5 py-1 rounded-full border ${
              a === account ? "bg-accent text-white border-accent" : "bg-card text-muted border-border hover:text-foreground"
            }`}
          >
            {a}
          </Link>
        ))}
        <span className="text-[11px] text-faint">
          {accounts.length === 1 ? "(only account with statements loaded so far)" : ""}
        </span>
      </div>

      <p className="text-[11px] text-faint mb-3 leading-relaxed">
        Only accounts whose bank statements have been imported appear here — this page compares your data to the
        statements&apos; own beginning/ending balances. To add another account, its statements need to be loaded first.
        (This is separate from the account filter on the Transactions page.)
      </p>

      {!account || rows.length === 0 ? (
        <p className="text-sm text-muted py-8 text-center">No statements on file for this account.</p>
      ) : (
        <>
          <div className="mb-2 text-xs text-muted">
            <span className={matchCount === rows.length ? "text-pos font-semibold" : "text-foreground font-semibold"}>
              {matchCount} / {rows.length}
            </span>{" "}
            statements reconcile to the penny.
          </div>
          <div className="overflow-x-auto rounded-lg border border-border">
            <table className="w-full text-xs">
              <thead>
                <tr className="bg-surface text-muted text-left">
                  <th className="px-3 py-2 font-semibold">Statement period</th>
                  <th className="px-3 py-2 font-semibold text-right">Bank beginning</th>
                  <th className="px-3 py-2 font-semibold text-right">Bank ending</th>
                  <th className="px-3 py-2 font-semibold text-right">App computed</th>
                  <th className="px-3 py-2 font-semibold text-center">Match</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {rows
                  .slice()
                  .reverse()
                  .map((r) => (
                    <tr key={r.start} className="bg-card hover:bg-surface transition-colors">
                      <td className="px-3 py-2">
                        <Link
                          href={`/personal/transactions?account=${encodeURIComponent(account)}&from=${r.start}&to=${r.end}`}
                          className="text-foreground hover:text-accent hover:underline"
                        >
                          {shortDate(r.start)} – {shortDate(r.end)}
                        </Link>
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums text-muted">${fmt(r.beginning)}</td>
                      <td className="px-3 py-2 text-right tabular-nums text-foreground">${fmt(r.ending)}</td>
                      <td className={`px-3 py-2 text-right tabular-nums ${r.matches ? "text-muted" : "text-neg font-semibold"}`}>
                        ${fmt(r.appEnding)}
                      </td>
                      <td className="px-3 py-2 text-center">
                        {r.matches ? (
                          <span className="text-pos" title="App matches the bank statement">✓</span>
                        ) : (
                          <span className="text-neg" title={`Off by $${fmt(Math.abs(r.appEnding - r.ending))}`}>
                            ✗ ${fmt(Math.abs(r.appEnding - r.ending))}
                          </span>
                        )}
                      </td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
          <p className="mt-2 text-[11px] text-faint">
            Tip: click a period to open just those transactions. &quot;App computed&quot; starts from the bank&apos;s first
            beginning balance ({shortDate(firstStart)}) and adds every transaction since — so a ✗ means a transaction in
            that period is missing, duplicated, or off.
          </p>
        </>
      )}
    </div>
  );
}
