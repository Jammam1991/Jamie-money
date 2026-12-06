import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { normalizePayee, CADENCE_LABEL, monthlyImpact, type RecurringItem, type CashflowTx, detectRecurring, CADENCE_DAYS } from "@/lib/cashflow";
import { RecurringNameCell } from "@/components/RecurringNameCell";
import { getSelectedPerson } from "@/lib/person";
import { makeLcFilter } from "@/lib/lc-isolation";
import { parseLocalDate, todayLocalISO } from "@/lib/date-utils";
import { fetchAllRows } from "@/lib/supabase/fetch-all";
import { rowsForSide, sideKey } from "@/lib/recurring-side";

function fmtMoney(n: number) {
  const abs = Math.abs(n);
  return `$${abs.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function fmtDate(iso: string) {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(y, (m ?? 1) - 1, d ?? 1).toLocaleDateString("en-US", {
    month: "short", day: "numeric", year: "numeric",
  });
}

function titleCase(s: string) {
  return s.replace(/\b\w/g, (c) => c.toUpperCase());
}

// Stay in local time end-to-end — parsing as UTC and re-serializing via
// toISOString() drops a day when the span crosses a DST spring-forward.
function addDays(isoDate: string, days: number): string {
  const d = parseLocalDate(isoDate);
  d.setDate(d.getDate() + days);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export default async function PersonalRecurringDetailPage({
  searchParams,
}: {
  searchParams: Promise<{ key?: string }>;
}) {
  const { key: rawKey } = await searchParams;
  if (!rawKey) notFound();

  const recurringKey = decodeURIComponent(rawKey);
  const parts = recurringKey.split("|");
  if (parts.length < 3) notFound();

  const cadence = parts[parts.length - 1] as string;
  const sign = Number(parts[parts.length - 2]); // 1 or -1
  const payee = parts.slice(0, -2).join("|");

  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const [{ data: txData }, { data: labelRows }, { data: groupRow }, { data: ownerRows }, { data: manualRows }, person] = await Promise.all([
    // PostgREST caps every response at 1,000 rows, so page through the full
    // set instead of asking for a limit it will silently ignore.
    fetchAllRows((from, to) =>
      supabase
        .from("transactions")
        .select("date, payee, category, amount, plaid_account_id, distribution_override")
        .eq("exclusion", false)
        .eq("is_split_parent", false)
        .order("date", { ascending: false })
        .order("id", { ascending: false })
        .range(from, to),
    ),
    // This side's own name, or an older one saved before names were kept per
    // side (lib/recurring-side.ts).
    supabase
      .from("recurring_labels")
      .select("recurring_key,label")
      .eq("user_id", user.id)
      .in("recurring_key", [recurringKey, sideKey("personal", recurringKey)]),
    supabase
      .from("recurring_groups")
      .select("group_name")
      .eq("user_id", user.id)
      .eq("recurring_key", recurringKey)
      .eq("scope", "personal")
      .maybeSingle(),
    supabase.from("plaid_accounts").select("id, owner").eq("user_id", user.id),
    supabase
      .from("manual_recurring")
      .select("payee_key, amount, cadence")
      .eq("user_id", user.id)
      .not("payee_key", "like", "biz|%"),
    getSelectedPerson(),
  ]);

  // Lennon Court isolation by account owner — keep LC-owned rows out of the
  // non-LC profiles' recurring detail (usage='Personal' includes LC rows).
  const lcKeep = makeLcFilter(ownerRows ?? [], person);

  const label = rowsForSide(labelRows, "personal")[0]?.label ?? null;
  const group = groupRow?.group_name ?? null;
  const displayName = label || titleCase(payee);

  // Find all transactions matching this recurring item
  const allTxs = (txData ?? []).filter(lcKeep).map((t) => ({
    date: t.date as string,
    payee: t.payee as string ?? "",
    category: t.category as string | null,
    amount: Number(t.amount),
  }));

  const matching = allTxs.filter(
    (t) => normalizePayee(t.payee) === payee && (sign === 1 ? t.amount >= 0 : t.amount < 0)
  );

  // Reconstruct the RecurringItem for stats
  const cfTxs: CashflowTx[] = allTxs;
  const today = todayLocalISO();
  const allRecurring = detectRecurring(cfTxs, { lookbackDays: 365, referenceDate: today });
  const item = allRecurring.find((r) => r.id === recurringKey);

  // Manually-added recurring items may have no matching transactions yet.
  // detectRecurring won't surface those, so fall back to the stored
  // manual_recurring row for $/mo and Next instead of showing a bare "—".
  const manualRow = (manualRows ?? []).find(
    (r) => `${normalizePayee((r.payee_key as string).replace(/^(?:lc|joint|jm)\|/, ""))}|${Number(r.amount) >= 0 ? 1 : -1}|${r.cadence}` === recurringKey,
  );

  let monthlyAmt = item ? Math.abs(monthlyImpact(item)) : null;
  let nextDate = item?.nextDate ?? null;
  if (monthlyAmt == null && manualRow) {
    const perMonth = 30.44 / (CADENCE_DAYS[manualRow.cadence as keyof typeof CADENCE_DAYS] ?? 30);
    monthlyAmt = Math.abs(Number(manualRow.amount)) * perMonth;
  }
  if (!nextDate && manualRow) {
    const cadenceDays = Math.round(CADENCE_DAYS[manualRow.cadence as keyof typeof CADENCE_DAYS] ?? 30);
    nextDate = addDays(today, cadenceDays);
  }
  const occurrences = matching.length;
  const isIncome = sign === 1;

  return (
    <div className="p-4 sm:p-6 space-y-5 max-w-3xl mx-auto">
      {/* Header */}
      <div className="flex items-start justify-between gap-3 flex-wrap">
        <div>
          <Link href="/personal/recurring" className="text-xs text-faint hover:text-muted transition-colors">
            ← Recurring
          </Link>
          <h1 className="text-xl font-bold text-foreground mt-1">{displayName}</h1>
          {group && <p className="text-xs text-muted mt-0.5">{group}</p>}
        </div>
        <RecurringNameCell
          recurringKey={recurringKey}
          originalName={titleCase(payee)}
          label={label}
        />
      </div>

      {/* Stats */}
      <div className="bg-card rounded-2xl border border-border shadow-sm divide-y divide-border">
        <div className="grid grid-cols-2 sm:grid-cols-4 divide-x divide-border">
          <div className="px-4 py-3">
            <p className="text-[10px] font-semibold uppercase tracking-wider text-faint">Frequency</p>
            <p className="text-sm font-medium text-foreground mt-0.5">{CADENCE_LABEL[cadence as keyof typeof CADENCE_LABEL] ?? cadence}</p>
          </div>
          <div className="px-4 py-3">
            <p className="text-[10px] font-semibold uppercase tracking-wider text-faint">$/mo</p>
            <p className={`text-sm font-semibold mt-0.5 ${isIncome ? "text-pos" : "text-neg"}`}>
              {monthlyAmt != null ? `${isIncome ? "+" : "−"}${fmtMoney(monthlyAmt)}` : "—"}
            </p>
          </div>
          <div className="px-4 py-3">
            <p className="text-[10px] font-semibold uppercase tracking-wider text-faint">Next</p>
            <p className="text-sm font-medium text-foreground mt-0.5">{nextDate ? fmtDate(nextDate) : "—"}</p>
          </div>
          <div className="px-4 py-3">
            <p className="text-[10px] font-semibold uppercase tracking-wider text-faint">Occurrences</p>
            <p className="text-sm font-medium text-foreground mt-0.5">{occurrences}</p>
          </div>
        </div>
      </div>

      {/* Transaction history */}
      <div className="bg-card rounded-2xl border border-border shadow-sm overflow-hidden">
        <div className="px-4 py-3 border-b border-border">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-muted">Transaction History</h2>
        </div>
        {matching.length === 0 ? (
          <p className="text-sm text-faint py-8 text-center">No transactions found in the last 365 days.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-border">
                  <th className="text-left py-2 px-4 text-[10px] font-semibold uppercase tracking-wider text-faint">Date</th>
                  <th className="text-left py-2 px-4 text-[10px] font-semibold uppercase tracking-wider text-faint">Description</th>
                  <th className="text-left py-2 px-4 text-[10px] font-semibold uppercase tracking-wider text-faint">Category</th>
                  <th className="text-right py-2 px-4 text-[10px] font-semibold uppercase tracking-wider text-faint">Amount</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {matching.map((t, i) => (
                  <tr key={i} className="hover:bg-surface/40 transition-colors">
                    <td className="py-2.5 px-4 text-xs text-muted whitespace-nowrap">{fmtDate(t.date)}</td>
                    <td className="py-2.5 px-4 text-xs text-foreground max-w-xs truncate" title={t.payee}>{t.payee}</td>
                    <td className="py-2.5 px-4 text-xs text-faint">{t.category ?? "—"}</td>
                    <td className={`py-2.5 px-4 text-right text-xs font-semibold tabular-nums whitespace-nowrap ${t.amount >= 0 ? "text-pos" : "text-foreground"}`}>
                      {t.amount >= 0 ? "+" : "−"}{fmtMoney(t.amount)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}