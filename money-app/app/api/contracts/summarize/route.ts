import { NextResponse } from "next/server";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { todayLocalISO } from "@/lib/date-utils";
import { normalizeDueDate } from "@/lib/projects";
import { AREA_PATH, isContractArea, isContractKind, type ContractFile } from "@/lib/contracts";
import { ContractAIError, summarizeContract } from "@/lib/contracts-ai";
import { refuseNonOwner } from "@/lib/owner-access";

export const runtime = "nodejs";
// A long contract can take Claude a minute or two to read.
export const maxDuration = 300;

/** Reads a contract with Claude and saves the plain-English summary. Also fills in any
 *  details (name, type, who it's with, dates) that were left blank at upload — or, with
 *  { newVersion: true }, updates who it's with and the dates from a newer version. */
export async function POST(req: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const notOwner = await refuseNonOwner(user);
  if (notOwner) return notOwner;

  const body = await req.json().catch(() => null);
  const id = typeof body?.id === "string" ? body.id : "";
  // Right after a newer version replaced the file: the dates and other side Claude finds
  // win over the old ones, which were about the old paper.
  const newVersion = body?.newVersion === true;
  if (!id) return NextResponse.json({ error: "Expected { id }" }, { status: 400 });

  const { data: row } = await supabase.from("contracts")
    .select("id,area,title,kind,other_party,start_date,end_date,files")
    .eq("id", id).eq("user_id", user.id).maybeSingle();
  if (!row) return NextResponse.json({ error: "Contract not found." }, { status: 404 });

  const files = (row.files ?? []) as ContractFile[];
  const area = isContractArea(row.area) ? row.area : "contracts";
  await supabase.from("contracts").update({ summary_status: "working", summary_error: null, updated_at: new Date().toISOString() })
    .eq("id", id).eq("user_id", user.id);

  try {
    const s = await summarizeContract(files, todayLocalISO(), area);
    const patch: Record<string, unknown> = {
      summary: s, summary_status: "done", summary_error: null,
      summarized_at: new Date().toISOString(), updated_at: new Date().toISOString(),
    };
    // Only fill what's still blank — never overwrite something typed in by hand.
    const autoTitle = files[0]?.name.replace(/\.[^.]+$/, "");
    if (s.title?.trim() && row.title === autoTitle) patch.title = s.title.trim().slice(0, 200);
    if (row.kind === "other" && isContractKind(s.kind, area)) patch.kind = s.kind;
    if ((newVersion || !row.other_party) && s.other_party?.trim()) patch.other_party = s.other_party.trim().slice(0, 200);
    const start = /^\d{4}-\d{2}-\d{2}$/.test(s.start_date ?? "") ? normalizeDueDate(s.start_date) : null;
    const end = /^\d{4}-\d{2}-\d{2}$/.test(s.end_date ?? "") ? normalizeDueDate(s.end_date) : null;
    if ((newVersion || !row.start_date) && start) patch.start_date = start;
    if ((newVersion || !row.end_date) && end) patch.end_date = end;

    const { error } = await supabase.from("contracts").update(patch).eq("id", id).eq("user_id", user.id);
    if (error) throw new ContractAIError(`Read it, but couldn't save the summary: ${error.message}`);
    revalidatePath(AREA_PATH[area]);
    return NextResponse.json({ ok: true });
  } catch (err) {
    const message = err instanceof ContractAIError ? err.message
      : `Claude couldn't read it: ${err instanceof Error ? err.message : "unknown error"}`;
    console.error("[contracts/summarize]", id, err);
    await supabase.from("contracts").update({ summary_status: "failed", summary_error: message, updated_at: new Date().toISOString() })
      .eq("id", id).eq("user_id", user.id);
    revalidatePath(AREA_PATH[area]);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
