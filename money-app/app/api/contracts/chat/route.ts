import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { todayLocalISO } from "@/lib/date-utils";
import {
  CHAT_COLUMNS, MAX_CHAT_BYTES, MAX_CHAT_CONTRACTS, isContractArea, sameSet, type ChatRow, type ContractFile,
} from "@/lib/contracts";
import { ContractAIError, askContracts, compareContracts } from "@/lib/contracts-ai";
import { refuseNonOwner } from "@/lib/owner-access";

export const runtime = "nodejs";
// Reading two or more contracts can take Claude a couple of minutes.
export const maxDuration = 300;

/** How many earlier questions on the same set of contracts go along as context. */
const HISTORY = 12;

/** Asks Claude about several contracts at once ({ ids, question }), or compares two
 *  ({ ids: [first, second], mode: "compare" }), and saves the result. */
export async function POST(req: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const notOwner = await refuseNonOwner(user);
  if (notOwner) return notOwner;

  const body = await req.json().catch(() => null);
  const ids: string[] = Array.isArray(body?.ids)
    ? [...new Set((body.ids as unknown[]).filter((x): x is string => typeof x === "string"))]
    : [];
  const mode = body?.mode === "compare" ? "compare" : "ask";
  const question = typeof body?.question === "string" ? body.question.trim().slice(0, 4000) : "";

  if (ids.length === 0) return NextResponse.json({ error: "Pick at least one contract." }, { status: 400 });
  if (ids.length > MAX_CHAT_CONTRACTS) return NextResponse.json({ error: `Pick ${MAX_CHAT_CONTRACTS} contracts or fewer.` }, { status: 400 });
  if (mode === "compare" && ids.length !== 2) return NextResponse.json({ error: "Pick exactly two contracts to compare." }, { status: 400 });
  if (mode === "ask" && !question) return NextResponse.json({ error: "Type a question first." }, { status: 400 });

  const { data: rows, error: loadErr } = await supabase.from("contracts")
    .select("id,area,title,other_party,start_date,end_date,files").in("id", ids).eq("user_id", user.id);
  if (loadErr) return NextResponse.json({ error: loadErr.message }, { status: 500 });
  // Keep the order they were picked in — for a comparison it decides which is "A".
  const contracts = ids.map((id) => rows?.find((r) => r.id === id)).filter((r) => !!r)
    .map((r) => ({ ...r, files: (r.files ?? []) as ContractFile[] }));
  if (contracts.length !== ids.length) return NextResponse.json({ error: "One of those contracts isn't there anymore." }, { status: 404 });
  const bytes = contracts.reduce((s, c) => s + c.files.reduce((t, f) => t + (f.size ?? 0), 0), 0);
  if (bytes > MAX_CHAT_BYTES) {
    return NextResponse.json({ error: "Those files are too big to read all at once. Pick fewer contracts." }, { status: 400 });
  }

  try {
    const today = todayLocalISO();
    // Every picked document is on the same page (Contracts or Estate) — the page only offers its own.
    const area = isContractArea(contracts[0].area) ? contracts[0].area : "contracts";
    let insert: Record<string, unknown>;
    if (mode === "compare") {
      const comparison = await compareContracts(contracts[0], contracts[1], today, area);
      insert = { user_id: user.id, contract_ids: ids, kind: "compare", comparison };
    } else {
      const { data: past } = await supabase.from("contract_chats").select("contract_ids,question,answer")
        .eq("user_id", user.id).eq("kind", "ask").order("created_at", { ascending: false }).limit(200);
      const history = (past ?? [])
        .filter((p) => sameSet(p.contract_ids as string[], ids) && p.question && p.answer)
        .slice(0, HISTORY).reverse() as { question: string; answer: string }[];
      const answer = await askContracts(contracts, history, question, today, area);
      insert = { user_id: user.id, contract_ids: ids, kind: "ask", question, answer };
    }
    const { data: saved, error } = await supabase.from("contract_chats").insert(insert).select(CHAT_COLUMNS).single();
    if (error) throw new ContractAIError(`Got an answer, but couldn't save it: ${error.message}`);
    return NextResponse.json({ ok: true, row: saved as ChatRow });
  } catch (err) {
    console.error("[contracts/chat]", mode, ids, err);
    const message = err instanceof ContractAIError ? err.message
      : `Claude couldn't answer: ${err instanceof Error ? err.message : "unknown error"}`;
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
