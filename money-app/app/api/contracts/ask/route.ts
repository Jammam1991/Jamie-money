import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { todayLocalISO } from "@/lib/date-utils";
import { QUESTION_COLUMNS, isContractArea, type ContractFile, type QuestionRow } from "@/lib/contracts";
import { ContractAIError, askContract } from "@/lib/contracts-ai";
import { refuseNonOwner } from "@/lib/owner-access";

export const runtime = "nodejs";
export const maxDuration = 300;

/** How many earlier questions on the same contract go along as context. */
const HISTORY = 12;

/** Asks Claude one question about one contract and saves the answer. */
export async function POST(req: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const notOwner = await refuseNonOwner(user);
  if (notOwner) return notOwner;

  const body = await req.json().catch(() => null);
  const id = typeof body?.id === "string" ? body.id : "";
  const question = typeof body?.question === "string" ? body.question.trim().slice(0, 4000) : "";
  if (!id || !question) return NextResponse.json({ error: "Type a question first." }, { status: 400 });

  const [{ data: row }, { data: past }] = await Promise.all([
    supabase.from("contracts").select("area,title,files").eq("id", id).eq("user_id", user.id).maybeSingle(),
    supabase.from("contract_questions").select("question,answer").eq("contract_id", id).eq("user_id", user.id)
      .order("created_at", { ascending: false }).limit(HISTORY),
  ]);
  if (!row) return NextResponse.json({ error: "Contract not found." }, { status: 404 });

  try {
    const answer = await askContract(
      (row.files ?? []) as ContractFile[], row.title, (past ?? []).reverse(), question, todayLocalISO(),
      isContractArea(row.area) ? row.area : "contracts",
    );
    const { data: saved, error } = await supabase.from("contract_questions")
      .insert({ user_id: user.id, contract_id: id, question, answer })
      .select(QUESTION_COLUMNS).single();
    if (error) throw new ContractAIError(`Got an answer, but couldn't save it: ${error.message}`);
    return NextResponse.json({ ok: true, row: saved as QuestionRow });
  } catch (err) {
    console.error("[contracts/ask]", id, err);
    const message = err instanceof ContractAIError ? err.message
      : `Claude couldn't answer: ${err instanceof Error ? err.message : "unknown error"}`;
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
