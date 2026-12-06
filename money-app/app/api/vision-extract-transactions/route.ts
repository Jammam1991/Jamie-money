import Anthropic from "@anthropic-ai/sdk";
import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { refuseNonOwner } from "@/lib/owner-access";

export const runtime = "nodejs";

// Accepts a base64-encoded PDF and uses Claude's native PDF reading to extract
// transactions. Used when the PDF has no extractable text (image-based statements
// like Kinecta's that pdfjs and Tesseract cannot read).

// Reading a long scanned PDF can take minutes; 60 seconds cut busy ones off.
export const maxDuration = 300;

// The reader's answer stopped at its length limit. Its last rows are missing
// (or the JSON is broken), so a partial list must not pass as the statement.
const CUT_OFF_MESSAGE =
  "This statement has more lines than the AI reader can return in one go. Split the PDF into smaller files (a few months each) and load each one.";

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

  let pdf: string;
  try {
    const body = await req.json() as { pdf?: unknown };
    if (typeof body?.pdf !== "string" || body.pdf.length === 0)
      throw new Error("No PDF data provided");
    pdf = body.pdf;
  } catch {
    return NextResponse.json({ error: "Expected JSON body with { pdf: string }" }, { status: 400 });
  }

  const anthropic = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });

  const prompt = `You are reading a bank or loan statement. Extract all transactions you can find.

## Kinecta / credit-union loan payment format
Look for a Transactions table with columns like:
  Transaction Date | Effective Date | Description | Amount | Late Fee | Interest Charge | Principal | Balance

For each payment row, create TWO entries:
  1. { payee: "Interest Charge", amount: -(interest charge value) }
  2. { payee: "Principal Payment", amount: -(principal value as positive number, made negative) }

Also look for a payment summary section showing the interest and principal split for the current period.

## Bank / credit card format
Each row is one transaction. Use the description as payee.

## Rules
- date: ISO YYYY-MM-DD
- amount: NEGATIVE for money out (payments, charges), POSITIVE for money in (deposits, credits)
- Skip balance rows, running totals, YTD summaries, $0.00 rows
- Skip the ENTIRE "Daily ledger balances" / "Daily balance summary" section — those date+amount pairs are end-of-day balances, not transactions
- Skip any row whose description contains "Payment Thank You" or similar CC payment receipt language — these are not transactions
- Include late fees > $0 as { payee: "Late Fee", amount: -(fee) }
- If you see a single payment with interest/principal breakdown, still create the two entries

Also extract if present:
- apr: APR as a number (e.g. 11.24 for 11.24%)
- newBalance: ending/new balance as a number
- minPayment: minimum payment due as a number

Also identify the account (this PDF has no embedded text, so YOU are the only
source for these — fill them in whenever the statement shows them):
- institution: the bank / lender name (e.g. "Kinecta", "American Express", "SoFi")
- accountType: EXACTLY one of "savings", "checking", "credit_card", "line_of_credit", "loan", "unknown"
  Rules for accountType:
  • "line_of_credit" — revolving credit you can draw and repay repeatedly (HELOC, personal line, preferred line, LOC). Kinecta "Personal Line of Credit" and "Home Equity Line" are ALWAYS "line_of_credit".
  • "loan" — fixed installment loan with a fixed payoff schedule (auto loan, mortgage, personal loan). Only use "loan" when the statement clearly shows an amortizing payoff, NOT a draw/repayment revolving line.
  • When in doubt between "loan" and "line_of_credit", check whether the account has a "draw period" or "available credit" — if yes, use "line_of_credit".
- last4: EXACTLY 4 digits of the primary account/line identifier shown in the statement header or account summary (the one next to the account holder's name or labeled "Account Number", "Line Number", "Card Number"). Zero-pad if fewer than 4 digits (e.g. "301" → "0301"). If a statement shows both a member number AND an account/line number, prefer the ACCOUNT/LINE number (e.g. the line of credit number, not the credit union membership number). Return null only if no account identifier is visible at all. IMPORTANT: use the SAME identifier consistently — do not switch between a member number and a line number across statements from the same account.
- periodFrom / periodTo: the BILLING/STATEMENT PERIOD start and end as YYYY-MM-DD. Look for text like "Statement Period:", "Billing Period:", "Cycle:", "Period Covered:", or a date range in the statement header (e.g. "January 1, 2026 – January 31, 2026"). Do NOT use the payment due date, the transaction date, or today's date. If you cannot find an explicit billing period header, return null for both.

Return ONLY valid JSON:
{
  "transactions": [{"date":"YYYY-MM-DD","payee":"...","amount":-123.45}],
  "meta": {"apr": null, "newBalance": null, "minPayment": null, "institution": null, "accountType": null, "last4": null, "periodFrom": null, "periodTo": null}
}`;

  let responseText = "";
  try {
    const message = await anthropic.messages.create({
      model: "claude-sonnet-4-6",
      max_tokens: 16000,
      messages: [
        {
          role: "user",
          content: [
            {
              type: "document",
              source: {
                type: "base64",
                media_type: "application/pdf",
                data: pdf,
              },
            } as Anthropic.DocumentBlockParam,
            { type: "text", text: prompt },
          ],
        },
      ],
    });
    // Used to only log this and then return the broken reply as "no
    // transactions", so a busy statement looked like an empty month.
    if (message.stop_reason === "max_tokens") {
      return NextResponse.json({ error: CUT_OFF_MESSAGE }, { status: 422 });
    }
    responseText = message.content[0]?.type === "text" ? message.content[0].text : "";
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Claude API error";
    return NextResponse.json({ error: msg }, { status: 500 });
  }

  // Extract JSON: try code-fence first (```json…```), then find the outermost
  // object/array by scanning for matching braces rather than a greedy regex.
  // The greedy /\{[\s\S]*\}/ would match from the first { to the LAST },
  // grabbing stray curly braces in prose and producing invalid JSON.
  function extractJson(text: string): string | null {
    // Code fence: ```json\n{...}\n```
    const fence = text.match(/```(?:json)?\s*([\s\S]*?)```/);
    if (fence) return fence[1].trim();
    // Scan for the first top-level JSON object or array.
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (ch !== "{" && ch !== "[") continue;
      const close = ch === "{" ? "}" : "]";
      let depth = 0;
      let inStr = false;
      for (let j = i; j < text.length; j++) {
        if (text[j] === '"' && text[j - 1] !== "\\") inStr = !inStr;
        if (inStr) continue;
        if (text[j] === ch || text[j] === "[" || text[j] === "{") depth++;
        else if (text[j] === close || text[j] === "]" || text[j] === "}") depth--;
        if (depth === 0) return text.slice(i, j + 1);
      }
      break; // first opener found but no matching closer — truncated
    }
    return null;
  }

  type Meta = {
    apr?: number | null; newBalance?: number | null; minPayment?: number | null;
    institution?: string | null; accountType?: string | null; last4?: string | null;
    periodFrom?: string | null; periodTo?: string | null;
  };

  try {
    const candidate = extractJson(responseText);
    if (!candidate) return NextResponse.json({ transactions: [], meta: null });
    const parsed = JSON.parse(candidate) as
      | { transactions: { date: string; payee: string; amount: number }[]; meta?: Meta }
      | { date: string; payee: string; amount: number }[];
    if (Array.isArray(parsed)) {
      return NextResponse.json({ transactions: parsed, meta: null });
    }
    return NextResponse.json({ transactions: parsed.transactions ?? [], meta: parsed.meta ?? null });
  } catch {
    const preview = responseText.slice(0, 300).replace(/\n/g, " ");
    console.error("[vision-extract] JSON parse failed. Response preview:", preview);
    return NextResponse.json(
      { error: `Statement format not recognized. Claude said: "${preview.slice(0, 120)}…"` },
      { status: 500 }
    );
  }
}
