import Link from "next/link";
import type { SupabaseClient } from "@supabase/supabase-js";
import { fmtLocalDate } from "@/lib/date-utils";

/**
 * A debt's papers (loan agreement, payment plan, payoff letter...) live on the
 * Contracts page, in a folder named exactly like the debt. Same idea as the
 * Documents box on each Real Estate card. Renaming the debt or the folder
 * breaks the match, and the box falls back to its "add one" hint.
 */
export type DebtDoc = { id: string; title: string; start_date: string | null; end_date: string | null };

const key = (s: string) => s.trim().toLowerCase();

export async function loadDebtDocs(supabase: SupabaseClient, userId: string, debtName: string): Promise<DebtDoc[]> {
  const want = key(debtName);
  if (!want) return [];
  // Folder names can hold % or _, which ilike would read as wildcards, so match here.
  const { data: folders } = await supabase
    .from("contract_folders")
    .select("id, name")
    .eq("user_id", userId)
    .eq("area", "contracts");
  const folder = (folders ?? []).find((f) => key(String(f.name ?? "")) === want);
  if (!folder) return [];
  const { data } = await supabase
    .from("contracts")
    .select("id, title, start_date, end_date")
    .eq("user_id", userId)
    .eq("area", "contracts")
    .eq("folder_id", folder.id)
    .order("start_date", { ascending: false, nullsFirst: false });
  return (data ?? []).map((c) => ({
    id: String(c.id),
    title: String(c.title ?? ""),
    start_date: (c.start_date as string | null) ?? null,
    end_date: (c.end_date as string | null) ?? null,
  }));
}

function fmtDay(d: string | null) {
  return d ? fmtLocalDate(d, { month: "short", day: "numeric", year: "numeric" }) : null;
}

export function DebtDocuments({ debtName, docs }: { debtName: string; docs: DebtDoc[] }) {
  return (
    <div className="bg-card rounded-2xl border border-border shadow-sm p-4 sm:p-5">
      <div className="flex items-center justify-between gap-3 mb-2">
        <p className="text-[10px] font-semibold uppercase tracking-wider text-faint">Documents</p>
        <Link href="/projects/contracts" className="text-[11px] text-accent hover:underline">
          {docs.length > 0 ? "All in Contracts →" : "Add in Contracts →"}
        </Link>
      </div>
      {docs.length === 0 ? (
        <p className="text-xs text-faint">
          Upload papers on the Contracts page into a folder named &ldquo;{debtName}&rdquo; and they show here.
        </p>
      ) : (
        <ul className="space-y-1">
          {docs.map((d) => {
            const from = fmtDay(d.start_date);
            const to = fmtDay(d.end_date);
            return (
              <li key={d.id}>
                <Link
                  href={`/projects/contracts?c=${d.id}`}
                  className="flex items-center justify-between gap-3 rounded-lg px-2 py-2 -mx-2 hover:bg-surface transition-colors"
                >
                  <span className="text-sm font-medium text-foreground truncate">{d.title}</span>
                  {(from || to) && (
                    <span className="shrink-0 text-[11px] text-faint">{from ?? "?"} – {to ?? "?"}</span>
                  )}
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
