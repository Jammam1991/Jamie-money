import Anthropic from "@anthropic-ai/sdk";
import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { fixWrongLenderCategory } from "@/lib/institutions";
import { refuseNonOwner } from "@/lib/owner-access";

export const runtime = "nodejs";
export const maxDuration = 300;

export type CategorizeTxn = {
  date: string;
  payee: string; // already redacted by the browser before sending
  amount: number;
};

export type CategorizeResult = CategorizeTxn & {
  suggestedCategory: string;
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

  let transactions: CategorizeTxn[];
  let categories: string[];
  let institution: string | undefined;
  try {
    const body = await req.json();
    transactions = body.transactions;
    categories = body.categories ?? [];
    institution = typeof body.institution === "string" ? body.institution : undefined;
    if (!Array.isArray(transactions) || transactions.length === 0)
      throw new Error("missing transactions");
  } catch {
    return NextResponse.json(
      { error: "Expected JSON body with { transactions, categories }" },
      { status: 400 }
    );
  }

  const anthropic = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });

  const catBlock =
    categories.length > 0
      ? `Available categories (pick the closest match for each transaction):\n${categories.map((c) => `- ${c}`).join("\n")}`
      : `Use common personal finance categories (Groceries, Dining, Gas, etc.).`;

  const txnBlock = transactions
    .map(
      (t, i) =>
        `${i + 1}. ${t.date} | ${t.payee} | ${t.amount < 0 ? "-" : "+"}$${Math.abs(t.amount).toFixed(2)}`
    )
    .join("\n");

  const institutionLine = institution
    ? `This statement is from: ${institution}`
    : "";

  const prompt = `You are a bookkeeper categorizing bank and loan statement transactions.
${institutionLine ? `\n${institutionLine}\n` : ""}
${catBlock}

Rules:
- WRONG-LENDER GUARD (most important): This statement is from ${institution ?? "an UNKNOWN institution"}. NEVER pick a category whose name references a DIFFERENT bank or lender. A category naming the wrong lender is always wrong, even when it is the closest match by transaction type. Example: for a KeyBank statement, never use any "Kinecta …" category; for a Kinecta statement, never use any "KeyBank …" category.
- When several categories differ only by lender (e.g. "… Kinecta … Interest" vs "… KeyBank … Interest"), choose the one whose lender matches THIS statement (${institution ?? "the institution above"}).
- For loan statements: interest lines → the category that contains BOTH this lender's name and "Interest". Principal lines → the category that contains BOTH this lender's name and "Principal".
- If NO category matches both this transaction's type AND this statement's lender, pick the closest GENERIC parent category that names no lender (e.g. strip the lender-specific leaf). If none fits, use "Other". Do NOT borrow another lender's specific sub-category just because the amount or type looks similar.
- If this statement's institution is unknown, avoid lender-specific categories entirely — use generic parent categories or "Other".
- For each transaction pick exactly ONE category from the list.

Transactions:
${txnBlock}

Return ONLY a valid JSON array — one entry per transaction in the same order, no explanation, no markdown:
[{"index":1,"category":"..."},{"index":2,"category":"..."},...]`;

  let responseText = "";
  try {
    const message = await anthropic.messages.create({
      model: "claude-sonnet-4-6",
      // 2,048 ran out at about 100 rows: the cut-off list failed to read and
      // the whole statement came back with an error.
      max_tokens: 16000,
      messages: [{ role: "user", content: prompt }],
    });
    if (message.stop_reason === "max_tokens") {
      return NextResponse.json(
        { error: "Too many lines to sort in one go. Split the statement into smaller files and try again." },
        { status: 422 },
      );
    }
    responseText =
      message.content[0]?.type === "text" ? message.content[0].text : "";
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Claude API error";
    return NextResponse.json({ error: msg }, { status: 500 });
  }

  try {
    const jsonMatch = responseText.match(/\[[\s\S]*\]/);
    const parsed: { index: number; category: string }[] = JSON.parse(
      jsonMatch?.[0] ?? responseText
    );
    // Case-insensitive set of the `Transfer:<account>` labels the user really
    // has, so we can keep a legitimate one and strip a fabricated one. These
    // labels are the user's account display names; the categories list here is
    // just custom_categories (no Transfer labels), so any Transfer:<x> the model
    // returns is validated against this set, not the categories list.
    const realTransfers = new Set(
      categories
        .filter((c) => /^transfer\s*:/i.test(c))
        .map((c) => c.trim().toLowerCase()),
    );
    const results: CategorizeResult[] = transactions.map((t, i) => {
      const raw = parsed.find((p) => p.index === i + 1)?.category ?? "Other";
      // Deterministic backstop: even if the model ignores the wrong-lender rule
      // above, never let a category naming a different lender through.
      let suggestedCategory = fixWrongLenderCategory(raw, institution, categories);
      // Transfer backstop: the model can see a payee like "APPLECARD
      // GSBANKPAYMENT" and invent "Transfer:Apple Card" for an account the user
      // doesn't own. A Transfer:<account> label only means something when that
      // account actually exists, and the real counter-account is resolved by the
      // deterministic matchers at import time — not by this text model. So we
      // keep a Transfer label only when it names a real account, otherwise
      // collapse to the generic "Transfer" (still flags it as a transfer for the
      // user to point at the right account, without fabricating one).
      if (
        /^transfer\s*:/i.test(suggestedCategory) &&
        !realTransfers.has(suggestedCategory.trim().toLowerCase())
      ) {
        suggestedCategory = "Transfer";
      }
      return { ...t, suggestedCategory };
    });
    return NextResponse.json({ results });
  } catch {
    return NextResponse.json(
      { error: "Could not parse Claude response. Try again." },
      { status: 500 }
    );
  }
}
