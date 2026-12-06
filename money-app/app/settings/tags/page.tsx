import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { fetchAllRows } from "@/lib/supabase/fetch-all";
import { TagsWithToggle } from "./TagsWithToggle";
import type { Tag } from "@/app/personal/transactions/actions";

export default async function TagsSettingsPage() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const [
    { data: personalTagRows },
    { data: businessTagRows },
    { data: personalUsage },
    { data: businessUsage },
  ] = await Promise.all([
    supabase.from("tags").select("id,name,color").eq("user_id", user.id).eq("side", "personal").order("name"),
    supabase.from("tags").select("id,name,color").eq("user_id", user.id).eq("side", "business").order("name"),
    // Paged: one request stops at 1,000 links, so a busy tag showed a low
    // count (or "0 transactions") right where Delete asks for confirmation.
    fetchAllRows<{ tag_id: string }>((from, to) =>
      supabase
        .from("transaction_tags")
        .select("tag_id")
        .order("transaction_id", { ascending: true })
        .order("tag_id", { ascending: true })
        .range(from, to),
    ),
    fetchAllRows<{ tag_id: string }>((from, to) =>
      supabase
        .from("business_transaction_tags")
        .select("tag_id")
        .order("transaction_id", { ascending: true })
        .order("tag_id", { ascending: true })
        .range(from, to),
    ),
  ]);

  const personalTags: Tag[] = (personalTagRows ?? []) as Tag[];
  const businessTags: Tag[] = (businessTagRows ?? []) as Tag[];

  const personalCountMap = new Map<string, number>();
  for (const row of personalUsage ?? []) {
    personalCountMap.set(row.tag_id as string, (personalCountMap.get(row.tag_id as string) ?? 0) + 1);
  }
  const businessCountMap = new Map<string, number>();
  for (const row of businessUsage ?? []) {
    businessCountMap.set(row.tag_id as string, (businessCountMap.get(row.tag_id as string) ?? 0) + 1);
  }

  return (
    <div className="max-w-7xl mx-auto px-4 py-8">
      <div className="mb-6">
        <h1 className="text-2xl font-bold text-foreground">Tags</h1>
        <p className="text-sm text-muted mt-1">
          Create and manage tags for organizing transactions. Personal and business tags are separate.
        </p>
      </div>

      <TagsWithToggle
        personalTags={personalTags}
        personalCounts={Object.fromEntries(personalCountMap)}
        businessTags={businessTags}
        businessCounts={Object.fromEntries(businessCountMap)}
      />
    </div>
  );
}