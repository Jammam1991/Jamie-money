import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { DebtGroupsList, type DebtSectionRow } from "./DebtGroupsList";

export default async function DebtGroupsSettingsPage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const { data } = await supabase
    .from("debt_sections")
    .select("id, name")
    .order("created_at");

  const custom: DebtSectionRow[] = (data ?? []).map((r: { id: string; name: string }) => ({
    id: String(r.id),
    name: String(r.name),
  }));

  return (
    <div className="max-w-7xl mx-auto px-4 py-8 space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-foreground">Debt groups</h1>
        <p className="text-sm text-muted mt-1">
          Groups organize your debt list into labeled sections. Built-in groups can&apos;t be
          deleted, but you can add as many custom ones as you need.
        </p>
      </div>

      <DebtGroupsList custom={custom} />
    </div>
  );
}