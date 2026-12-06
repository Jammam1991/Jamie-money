import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { RulesManager } from "./RulesManager";
import type { TransactionRule } from "@/lib/transaction-rules";
import { fetchAllRows } from "@/lib/supabase/fetch-all";

export default async function RulesSettingsPage() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const [{ data: rules }, { data: catRows }, { data: tagRows }, { data: customRows }] = await Promise.all([
    supabase
      .from("transaction_rules")
      .select("*")
      .eq("user_id", user.id)
      .order("priority", { ascending: true })
      .order("created_at", { ascending: true }),
    // Every page, as the Categories page reads it: one read stops at 1,000
    // rows, so categories used only on older transactions were missing here.
    fetchAllRows<{ category: string | null }>((from, to) =>
      supabase
        .from("transactions")
        .select("category")
        .eq("user_id", user.id)
        .not("category", "is", null)
        .neq("category", "NA")
        .order("id", { ascending: true })
        .range(from, to),
    ),
    supabase.from("tags").select("id, name").eq("user_id", user.id).eq("side", "personal"),
    // Categories made in Settings that nothing uses yet can be picked too.
    supabase.from("custom_categories").select("name").eq("user_id", user.id),
  ]);
  const tagNames: Record<string, string> = {};
  for (const t of tagRows ?? []) tagNames[t.id as string] = t.name as string;

  const categorySet = new Set<string>();
  for (const r of catRows ?? []) {
    if (r.category) categorySet.add(r.category);
  }
  for (const r of customRows ?? []) {
    if (r.name) categorySet.add(r.name as string);
  }
  const categories = [...categorySet].sort();

  return (
    <div className="max-w-7xl mx-auto px-4 py-8 space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-foreground">Rules</h1>
        <p className="text-sm text-muted mt-1">
          Auto-categorize, rename, flag, or tag transactions based on patterns. Rules run in order — first match wins. Tag rules always add their tags, even when another rule matched first.
        </p>
      </div>

      <RulesManager
        initialRules={(rules ?? []) as TransactionRule[]}
        categories={categories}
        tagNames={tagNames}
      />
    </div>
  );
}