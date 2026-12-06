import Anthropic from "@anthropic-ai/sdk";
import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { buildBookkeepingContext } from "@/lib/bookkeeping-context";
import { refuseNonOwner } from "@/lib/owner-access";

export const runtime = "nodejs";

// On-demand "how should I book-keep this transaction?" helper.
//
// Called when the user clicks "Ask AI" inside the bookkeeping-help popup, and
// again for each follow-up question. The transaction details + rules live in
// the system prompt; the `messages` array carries the running conversation so
// the user can ask follow-ups ("what's an owner draw?", "why a transfer?").
// The deterministic guidance in lib/bookkeeping-guidance.ts handles the common
// cases instantly; this is the back-and-forth for the genuinely confusing ones.

type ChatMessage = { role: "user" | "assistant"; content: string };

type HelpRequest = {
  payee?: string | null;
  amount?: number;
  direction?: "in" | "out";
  category?: string | null;
  account?: string | null;
  scope?: "personal" | "business";
  // The user's real category names so suggestions match their setup.
  categories?: string[];
  // The conversation so far. Omitted/empty = the opening question.
  messages?: ChatMessage[];
};

export async function POST(req: Request) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const notOwner = await refuseNonOwner(user);
  if (notOwner) return notOwner;

  if (!process.env.ANTHROPIC_API_KEY) {
    return NextResponse.json({ error: "ANTHROPIC_API_KEY is not configured." }, { status: 500 });
  }

  let body: HelpRequest;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Expected JSON body" }, { status: 400 });
  }

  const payee = (body.payee ?? "").toString().slice(0, 200);
  const amount = typeof body.amount === "number" ? body.amount : 0;
  const dir = body.direction ?? (amount >= 0 ? "in" : "out");
  const scope = body.scope === "business" ? "business" : "personal";
  const category = (body.category ?? "").toString().slice(0, 120) || "(none yet)";
  const account = (body.account ?? "").toString().slice(0, 120) || "(unknown)";
  const categories = Array.isArray(body.categories)
    ? body.categories.filter((c) => typeof c === "string").slice(0, 200)
    : [];

  // Sanitize the conversation; keep the most recent turns to bound the payload.
  const incoming = Array.isArray(body.messages) ? body.messages : [];
  const messages: ChatMessage[] = incoming
    .filter((m) => m && (m.role === "user" || m.role === "assistant") && typeof m.content === "string")
    .map((m) => ({ role: m.role, content: m.content.slice(0, 2000) }))
    .slice(-12);
  // First user message must lead; fall back to the opening question.
  if (messages.length === 0 || messages[0].role !== "user") {
    messages.unshift({ role: "user", content: "How should I record this transaction in my books?" });
  }

  const anthropic = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });

  // Ground the AI in the owner's real books: business structure, their active
  // categorization rules, and how this same payee has been booked before. Never
  // let a context-build failure block the answer.
  let knowledge = "";
  try {
    knowledge = await buildBookkeepingContext(supabase, user.id, { payee: payee || null, scope });
  } catch {
    knowledge = "";
  }

  const catBlock =
    categories.length > 0
      ? `\nThe user's available categories (prefer one of these if it fits):\n${categories.map((c) => `- ${c}`).join("\n")}\n`
      : "";

  const system = `You are a friendly bookkeeper for ONE specific small-business owner. You already know this owner's books — use the background below as established fact about how THEY run things. Explain like they're new to bookkeeping — plain words, no jargon, no acronyms unless you explain them. Keep answers short.

=== BACKGROUND: WHAT YOU KNOW ABOUT THIS OWNER'S BOOKS ===
${knowledge}
=== END BACKGROUND ===

You are talking about ONE specific transaction:
- This is a ${scope} transaction.
- Money direction: ${dir === "in" ? "money coming IN" : "money going OUT"}.
- Amount: $${Math.abs(amount).toFixed(2)}
- Payee / description: ${payee || "(blank)"}
- Account: ${account}
- Currently categorized as: ${category}
${catBlock}
Rules of thumb:
- Paying off a credit card is a TRANSFER to that card, not an expense.
- Moving money between the owner's own accounts is a TRANSFER, not income or expense.
- A refund should be matched back to the original purchase so it cancels out.
- Money sent through Zelle/Venmo/Cash App could be paying a worker (Contract labor), the owner taking money (Owner Draw), or personal — it depends who and what for.
- If business and personal are mixed in one charge, split it.

FORMAT:
- For your FIRST answer (how to record this transaction), reply in exactly this shape:
SUGGESTION: <a few words — the category or label to use>
WHY: <2-4 plain sentences explaining what this is and how to record it>
WATCH OUT: <one short sentence with the most likely gotcha, or "None">
- For any FOLLOW-UP question the user asks, just answer it directly in 1-4 plain sentences. Do NOT use the SUGGESTION/WHY/WATCH OUT labels on follow-ups.`;

  try {
    const message = await anthropic.messages.create({
      // Haiku 4.5 — cheap and fast, plenty for short "how do I book this?"
      // questions. (No adaptive thinking: not supported on the 4.5 generation.)
      model: "claude-haiku-4-5",
      max_tokens: 1024,
      system,
      messages,
    });
    const text = message.content
      .filter((b): b is Anthropic.TextBlock => b.type === "text")
      .map((b) => b.text)
      .join("\n")
      .trim();

    const grab = (label: string) => {
      const m = text.match(new RegExp(`${label}:\\s*([\\s\\S]*?)(?=\\n[A-Z][A-Z ]+:|$)`, "i"));
      return m ? m[1].trim() : "";
    };
    const suggestion = grab("SUGGESTION");
    const why = grab("WHY");
    const watch = grab("WATCH OUT");

    return NextResponse.json({
      // `explanation` is the body text shown in the bubble — the parsed WHY for
      // a structured first answer, or the whole reply for a conversational one.
      suggestion: suggestion || null,
      explanation: why || text,
      note: watch && !/^none\.?$/i.test(watch) ? watch : null,
    });
  } catch (err) {
    // Turn raw API errors into plain-English messages for the popup.
    const raw = err instanceof Error ? err.message : "";
    let friendly: string;
    if (/credit balance is too low|plans?\s*&?\s*billing|purchase credits/i.test(raw)) {
      friendly = "The AI is out of credits. Add credits in the Anthropic console (Plans & Billing) to use Ask AI.";
    } else if (err instanceof Anthropic.RateLimitError || /rate.?limit|too many requests|\b429\b/i.test(raw)) {
      friendly = "The AI is busy right now — please try again in a moment.";
    } else if (err instanceof Anthropic.AuthenticationError || /\b401\b|invalid x-api-key|authentication/i.test(raw)) {
      friendly = "The AI key isn't set up correctly. Check the ANTHROPIC_API_KEY setting.";
    } else {
      friendly = "Couldn't reach the AI just now. Please try again.";
    }
    return NextResponse.json({ error: friendly }, { status: 502 });
  }
}
