import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { fetchAllRows } from "@/lib/supabase/fetch-all";
import { type CategoryEntry } from "./CategoriesList";
import { CategoriesTabs } from "./CategoriesTabs";
import { MergeDuplicatesPanel } from "./MergeDuplicatesPanel";

export default async function CategoriesSettingsPage() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  // ── Personal categories ──────────────────────────────────────────────────────
  const [
    { data: allRows },
    { data: customCats },
    { data: bucketOrderRow },
    { data: incomeCatRows },
  ] = await Promise.all([
    fetchAllRows<{ category: string }>((from, to) =>
      supabase
        .from("transactions")
        .select("category")
        .eq("user_id", user.id)
        .not("category", "is", null)
        .neq("category", "NA")
        .order("id", { ascending: true })
        .range(from, to),
    ),
    supabase
      .from("custom_categories")
      .select("name")
      .eq("user_id", user.id),
    supabase
      .from("category_bucket_order")
      .select("bucket_order")
      .eq("user_id", user.id)
      .single(),
    supabase
      .from("income_categories")
      .select("name")
      .eq("user_id", user.id),
  ]);

  const countMap = new Map<string, number>();
  for (const row of allRows) {
    if (!row.category) continue;
    countMap.set(row.category, (countMap.get(row.category) ?? 0) + 1);
  }

  // Custom categories appear with a 0 count if they have no transactions yet.
  const customNames = new Set((customCats ?? []).map((c) => c.name as string));
  for (const name of customNames) {
    if (!countMap.has(name)) countMap.set(name, 0);
  }

  const personalCategories: CategoryEntry[] = [...countMap.entries()]
    .map(([name, count]) => ({ name, count, isCustom: customNames.has(name) }))
    .sort((a, b) => a.name.localeCompare(b.name));

  const personalTotal = personalCategories.reduce((s, c) => s + c.count, 0);

  const savedBucketOrder: string[] = (bucketOrderRow?.bucket_order as string[] | null) ?? [];
  const incomeCategoryNames = new Set((incomeCatRows ?? []).map((r) => r.name as string));

  return (
    <div className="max-w-7xl mx-auto px-4 py-8 space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-foreground">Categories</h1>
        <p className="text-sm text-muted mt-1">
          Rename or delete categories — changes apply to every transaction with that category.
        </p>
      </div>

      <MergeDuplicatesPanel />

      <CategoriesTabs
        personalCategories={personalCategories}
        personalTotal={personalTotal}
        savedBucketOrder={savedBucketOrder}
        incomeCategoryNames={incomeCategoryNames}
      />
    </div>
  );
}