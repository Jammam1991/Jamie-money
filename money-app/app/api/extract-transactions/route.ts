/**
 * Parses raw statement text (already redacted client-side) into structured
 * transactions using Claude. Used as a fallback when the local regex parser
 * can't handle the statement layout (e.g. loan payment history tables).
 *
 * The raw PDF never reaches this endpoint — only the cleaned/redacted plain
 * text extracted by browser-side OCR.
 */
import Anthropic from "@anthropic-ai/sdk";
import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { refuseNonOwner } from "@/lib/owner-access";

export const runtime = "nodejs";
// Long statements take a while to read; the default limit cut them off.
export const maxDuration = 300;

// The reader's answer stopped at its length limit. Its last rows are missing
// (or the JSON is broken), so a partial list must not pass as the statement.
const CUT_OFF_MESSAGE =
  "This statement has more lines than the AI reader can return in one go. Split the PDF into smaller files (a few months each) and load each one.";

export type ExtractedTransaction = {
  date: string;       // YYYY-MM-DD
  payee: string;      // description / type label
  amount: number;     // negative = money out, positive = money in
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

  let text: string;
  try {
    const body = await req.json() as { text?: unknown };
    text = typeof body?.text === "string" ? body.text : "";
  } catch {
    return NextResponse.json({ error: "Invalid request body." }, { status: 400 });
  }

  const trimmed = text.trim();
  if (trimmed.length === 0) {
    return NextResponse.json(
      { error: "No text was extracted from this PDF. It may be image-based or encrypted — try downloading a CSV from your bank's website instead." },
      { status: 400 }
    );
  }
  if (trimmed.length < 20) {
    return NextResponse.json(
      { error: `Only ${trimmed.length} characters were extracted from this PDF — not enough to parse. Try downloading a CSV from your bank's website instead.` },
      { status: 400 }
    );
  }

  // Too long says so. The old cap kept the first 60,000 characters without a
  // word, so a long statement came back short and the lines past the cut
  // looked like they were never there.
  const MAX_CHARS = 200_000;
  if (text.length > MAX_CHARS) {
    return NextResponse.json(
      { error: "This statement is too long for the AI reader in one go. Split the PDF into smaller files (a few months each) and load each one." },
      { status: 422 },
    );
  }

  const anthropic = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });

  const prompt = `You are parsing a bank or loan statement that was extracted via OCR.

## Kinecta / credit-union loan payment coupon format
These statements have a Transactions table with columns:
  Transaction Date | Effective Date | Transaction Description | Amount | Late Fee | Interest Charge | Principal | Balance

For each payment row, create TWO separate entries:
  1. { payee: "Interest Charge", amount: -(interest charge value) }
  2. { payee: "Principal Payment", amount: -(absolute value of principal) }

The principal column is often shown as a negative number (e.g. -1,085.06) — use its absolute value and make it negative (money out).
Skip rows labeled "Previous Balance", "New Balance", or any row with no Transaction Date.
Also check the "Interest Charged" section at the bottom — use those values if the table is hard to read.

## Bank / credit card statement format
Each row is one transaction. Use the description as the payee.

## General rules
- date: ISO YYYY-MM-DD. If the statement only shows MM/DD, infer the year from the "Period Ending" or "Reporting Period" header.
- amount: NEGATIVE for money going out (payments, charges, withdrawals). POSITIVE for money coming in (deposits, credits).
- Skip balance amounts, running totals, YTD summaries, and fee/header rows with $0.00.
- Skip the ENTIRE "Daily ledger balances" / "Daily balance summary" section — those date+amount pairs are end-of-day balances, not transactions.
- Skip any row whose description contains "Payment Thank You" or "Thank You" following "Payment" — these are CC payment receipt credits, not transactions.
- If a late fee appears and is > $0, include it as { payee: "Late Fee", amount: -(fee) }.

## Statement metadata
Also extract these values if present anywhere in the statement:
- apr: Annual Percentage Rate as a number (e.g. 11.24 for 11.24%). Look for "APR", "Annual Percentage Rate", or a percentage labeled as variable/fixed rate.
- newBalance: The ending/new balance as a number (e.g. 35501.76). Look for "New Balance".
- minPayment: The minimum payment due as a number. Look for "Minimum Payment Due" or "Minimum Payment".

Statement text:
---
${text}
---

Return ONLY a valid JSON object — no explanation, no markdown fences:
{
  "transactions": [{"date":"YYYY-MM-DD","payee":"...","amount":-123.45}, ...],
  "meta": {"apr": null, "newBalance": null, "minPayment": null}
}

Use null for any meta field you cannot find. transactions can be an empty array.`;

  let responseText = "";
  try {
    const message = await anthropic.messages.create({
      model: "claude-sonnet-4-6",
      // 4,096 ran out at about 150 rows, so busy months came back short.
      max_tokens: 16000,
      messages: [{ role: "user", content: prompt }],
    });
    if (message.stop_reason === "max_tokens") {
      return NextResponse.json({ error: CUT_OFF_MESSAGE }, { status: 422 });
    }
    responseText = message.content[0]?.type === "text" ? message.content[0].text : "";
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Claude API error";
    return NextResponse.json({ error: msg }, { status: 500 });
  }

  try {
    // Try new object format first, fall back to legacy array format
    const objMatch = responseText.match(/\{[\s\S]*\}/);
    const arrMatch = responseText.match(/\[[\s\S]*\]/);
    if (objMatch) {
      const parsed = JSON.parse(objMatch[0]) as {
        transactions: ExtractedTransaction[];
        meta?: { apr?: number | null; newBalance?: number | null; minPayment?: number | null };
      };
      return NextResponse.json({
        transactions: parsed.transactions ?? [],
        meta: parsed.meta ?? null,
      });
    } else if (arrMatch) {
      const parsed = JSON.parse(arrMatch[0]) as ExtractedTransaction[];
      return NextResponse.json({ transactions: parsed, meta: null });
    }
    return NextResponse.json({ transactions: [], meta: null });
  } catch {
    return NextResponse.json({ error: "Could not parse Claude response." }, { status: 500 });
  }
}
