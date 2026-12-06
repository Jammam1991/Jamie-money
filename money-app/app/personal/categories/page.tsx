import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { loadAllPersonalCategories, isBoxingRxTagCategory } from "@/lib/categories";
import { fetchAllRows } from "@/lib/supabase/fetch-all";
import { getPeriodRange, type PeriodValue } from "@/lib/period";
import { CategoriesBrowser, type BrowseTx } from "./CategoriesBrowser";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type SearchParams = { cat?: string; period?: string; from?: string; to?: string };

const DETAIL_LIMIT = 500;

export default async function PersonalCategoriesPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  const sp = await searchParams;
  const selected = sp.cat && sp.cat.trim() ? sp.cat : null;
  const period: PeriodValue = (sp.period as PeriodValue) || "all_time";
  const range = getPeriodRange(period, new Date(), sp.from, sp.to);

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  // ── Category list with transaction counts ──────────────────────────────────
  // Page through every categorized row (PostgREST caps each response at 1,000)
  // so counts stay accurate on large datasets. Mirrors settings/categories.
  const [{ data: catRows }, { data: customCats }, allCategoryNames, { data: detailRows }] =
    await Promise.all([
      fetchAllRows<{ category: string | null }>((from, to) =>
        supabase
          .from("transactions")
          .select("category")
          .eq("user_id", user.id)
          .eq("is_split_parent", false)
          // Personal profile only: drop rows tagged usage='Business' (e.g. gym SaaS
          // charged to a personal card). NULL usage is treated as personal.
          .or("usage.is.null,usage.neq.Business")
          .not("category", "is", null)
          .neq("category", "NA")
          .gte("date", range.start)
          .lte("date", range.end)
          // Stable order so range() paging never skips rows (see lib/categories.ts).
          .order("id", { ascending: true })
          .range(from, to),
      ),
      supabase.from("custom_categories").select("name").eq("user_id", user.id),
      // All category names (incl. custom) power the inline category picker.
      loadAllPersonalCategories(supabase, user.id),
      selected
        ? supabase
            .from("transactions")
            .select("id,date,account,payee,category,amount,is_split,is_split_parent")
            .eq("user_id", user.id)
            .eq("category", selected)
            .eq("is_split_parent", false)
            // Keep the detail list in sync with the count above: personal-only.
            .or("usage.is.null,usage.neq.Business")
            .gte("date", range.start)
            .lte("date", range.end)
            .order("date", { ascending: false })
            .limit(DETAIL_LIMIT + 1)
        : Promise.resolve({ data: null }),
    ]);

  const countMap = new Map<string, number>();
  for (const row of catRows) {
    const c = row.category as string;
    if (c && !isBoxingRxTagCategory(c)) countMap.set(c, (countMap.get(c) ?? 0) + 1);
  }

  // Custom categories with no transactions yet show up with a 0 count.
  for (const c of customCats ?? []) {
    const name = c.name as string;
    if (name && !countMap.has(name) && !isBoxingRxTagCategory(name)) countMap.set(name, 0);
  }

  const categories = [...countMap.entries()]
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => a.name.localeCompare(b.name));

  const totalTx = categories.reduce((s, c) => s + c.count, 0);

  // ── Transactions for the selected category ─────────────────────────────────
  let transactions: BrowseTx[] = [];
  let truncated = false;
  if (selected) {
    const rows = detailRows ?? [];
    truncated = rows.length > DETAIL_LIMIT;
    transactions = rows.slice(0, DETAIL_LIMIT).map((r) => ({
      id: r.id as string,
      date: r.date as string,
      account: (r.account as string | null) ?? "",
      payee: (r.payee as string | null) ?? "",
      category: (r.category as string | null) ?? "Uncategorized",
      amount: Number(r.amount) || 0,
      isSplit: !!r.is_split,
      isSplitParent: !!r.is_split_parent,
    }));
  }

  return (
    <CategoriesBrowser
      categories={categories}
      totalTx={totalTx}
      selected={selected}
      transactions={transactions}
      truncated={truncated}
      detailLimit={DETAIL_LIMIT}
      allCategoryNames={allCategoryNames}
      period={period}
      from={sp.from}
      to={sp.to}
    />
  );
}
