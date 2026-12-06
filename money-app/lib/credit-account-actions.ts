"use server";

/**
 * Hand-set "this is an authorized-user account" marks for the Credit Report
 * page.
 *
 * An authorized-user card shows up on your report — and drives your score —
 * but the balance is somebody else's. The tiles and the DTI calculator have to
 * drop it, otherwise the app says you owe money you don't.
 *
 * The bureau usually says so itself ("Responsibility: Authorized user"), and
 * the import reads that. This is the override for when it doesn't, or when the
 * report is wrong. It's stored on the report snapshot that already lives in
 * `fico_history.accounts_snapshot` — no new table, and the mark is written to
 * every snapshot of that person so past report dates agree with today's.
 * `app/api/save-credit-report-data` carries the mark onto the next import.
 */

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { reportAccountKey, type ReportAccount } from "@/lib/credit-score-factors";

export async function setAuthorizedUserMark(
  person: "chris" | "jamie",
  accountKey: string,
  /** true = authorized user, false = mine, null = go back to what the report said. */
  value: boolean | null,
) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) throw new Error("Unauthorized");

  if (person !== "chris" && person !== "jamie") throw new Error("Invalid person");

  const { data: rows, error } = await supabase
    .from("fico_history")
    .select("id, accounts_snapshot")
    .eq("user_id", user.id)
    .eq("person", person)
    .not("accounts_snapshot", "is", null);
  if (error) throw new Error(`Could not read report snapshots: ${error.message}`);

  for (const r of rows ?? []) {
    const accts = (r.accounts_snapshot as ReportAccount[] | null) ?? [];
    let changed = false;
    const next = accts.map((a) => {
      if (reportAccountKey(a) !== accountKey) return a;
      changed = true;
      return { ...a, authorizedUserOverride: value };
    });
    if (!changed) continue;

    const { error: updErr } = await supabase
      .from("fico_history")
      .update({ accounts_snapshot: next })
      .eq("id", r.id)
      .eq("user_id", user.id);
    if (updErr) throw new Error(`Could not save the mark: ${updErr.message}`);
  }

  revalidatePath("/personal/fico", "layout");
  revalidatePath("/global/fico", "layout");
  revalidatePath("/personal/debt", "layout");
}
