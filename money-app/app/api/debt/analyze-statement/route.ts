import { NextResponse } from "next/server";
import Anthropic from "@anthropic-ai/sdk";
import { createClient } from "@/lib/supabase/server";
import { refuseNonOwner } from "@/lib/owner-access";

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
    const body = await req.json();
    text = body.text;
    if (typeof text !== "string" || text.trim().length < 20) throw new Error("No text");
    // Keep both head and tail — APR/rate disclosure is often on the last page of LOC statements
    if (text.length > 60_000) {
      text = text.slice(0, 40_000) + "\n\n...[middle truncated]...\n\n" + text.slice(-20_000);
    }
  } catch {
    return NextResponse.json({ error: "Expected { text: string }" }, { status: 400 });
  }

  const anthropic = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });

  const prompt = `You are analyzing a debt account statement to extract key financial data and generate actionable insights.

## APR for accounts with multiple rate tiers (CRITICAL)
Many credit cards have several segments with different APRs (e.g. Citi Flex Plans, balance transfers, purchase promos).
Using the highest rate for "apr" would massively overstate the true cost.

Instead, compute a **weighted average APR** from the Interest Charge Calculation table:
  weightedAPR = sum(balance_i × rate_i) / totalBalance
where balance_i and rate_i come from each row in the interest charge table.
Omit rows where the balance or rate is 0 or null.
Round to 2 decimal places.

Example — Citi with Flex Plans:
  Standard Purch   25.49%   $598.83
  Plan 4 (Flex)     8.99%  $5521.37
  Plan 7 (Flex)    15.99%  $1326.85
  BalTrnOffer 9     0.00%  $2994.93
  weightedAPR = (598.83×25.49 + 5521.37×8.99 + 1326.85×15.99 + 2994.93×0) / 10441.98 ≈ 8.53%

If there is only a single APR for the whole balance, use that directly.

## AMEX Platinum / American Express with Pay Over Time
These statements have TWO separate sections:
- "Pay In Full Portion" — new charges that MUST be paid this month (not revolving debt)
- "Pay Over Time Portion" — revolving balance that carries over with interest

For these statements:
- balance = Account Total New Balance (Pay In Full + Pay Over Time combined — this is the full amount owed)
- apr = APR from the "Interest Charge Calculation" table row "Pay Over Time option" (e.g. "28.49% (v)")
  → Do NOT use "Variable APRs will not exceed X%" — that is just the ceiling, not the actual rate
- minPayment = "Pay Over Time" Minimum Due (the revolving minimum only, e.g. $69.00)
  → Do NOT use the total "Minimum Payment Due" which bundles in the pay-in-full amount
- payInFullAmount = "Pay In Full" New Balance (what must be paid this month on top of minPayment)

## Standard credit cards (single APR)
- balance = New Balance
- apr = weighted average APR (see above) — or single purchase APR if only one rate applies
- minPayment = Minimum Payment Due (leave null if it exceeds 25% of balance — likely a pay-in-full requirement)

## Amortizing loans (mortgage, auto, personal loan, student loan)
- balance = Outstanding Principal Balance or Current Balance
- apr = Interest Rate / APR as a percentage number
- minPayment = Regular monthly payment amount
- payInFullAmount = null
- termMonths = Original loan term in months (e.g. 60 for a 5-year auto loan, 360 for a 30-year mortgage). Look for "Term", "Loan Term", "Number of Payments", or similar fields. Return null if not found.
- openedDate = Loan origination / disbursement date in YYYY-MM-DD format. Look for "Loan Date", "Origination Date", "Date Opened", "Funded", or the earliest date on the statement header. Return null if not found.

## Lines of Credit (HELOC, personal LOC, credit lines — e.g. Kinecta, PenFed, Key Bank, SoFi LOC)
These are REVOLVING credit (like a credit card), not amortizing loans. They have a Minimum Payment Due that varies each month, NOT a fixed regular payment. Be aggressive about extracting APR — it may appear in any of these forms anywhere on the statement:
  - "ANNUAL PERCENTAGE RATE" / "APR" / "Interest Rate"
  - "Rate" in a rate disclosure box (e.g. "Rate: 13.99%")
  - "% (V)" variable-rate marker (e.g. "13.99% (V)" or "13.99% V")
  - In a "Finance Charges" or "Interest Charge Calculation" table
  - On a separate rate-schedule page bundled with the statement
- balance = New Balance / Current Balance / Outstanding Balance / Principal Balance
- apr = the APR/Annual Percentage Rate (single rate, typically variable). If multiple tiers exist (rare for LOCs), use the weighted-average rule from the credit-card section above. NEVER return 0 unless the statement explicitly says the rate is 0%.
- minPayment = Minimum Payment Due / Required Payment / Total Amount Due (whichever is the smaller "minimum" — not the full balance)
- payInFullAmount = null
- termMonths = null (LOCs are revolving, not term loans)
- openedDate = Loan/Account opening date in YYYY-MM-DD format if shown, else null

## All statement types
- interestCharged: Total interest/finance charge for THIS billing period only (e.g. $78.03)
- interestYtd: The "Total interest charged in [year]" year-to-date cumulative figure from the statement (e.g. $363.74). Return null if not shown.
- dueDate: Payment due date in YYYY-MM-DD format, or null if not found
- statementDate: The statement closing date (the "New balance as of" date / last day of the billing period) in YYYY-MM-DD format, or null if not found
- overLimit: true if any credit limit is exceeded

## rateTiers — structured breakdown for cards with multiple rate segments
From the Interest Charge Calculation table, extract each row where balance > 0.
Return as an array sorted by balance descending (largest first).
Use a short readable label (e.g. "Citi Flex Loan Plan 4", "Balance Transfer", "Standard Purchases").
If the card/loan has only one rate, return rateTiers as an empty array [].

## Notes — generate 3 to 5 concise bullet strings
Focus on what is most important or actionable. Be specific with dollar amounts and dates. Good examples:
- "Weighted APR across 4 rate tiers: 8.53% — dominated by $5,521 Citi Flex Loan at 8.99%"
- "0% balance transfer ($2,994.93) expires 12/01/26 — pay before resets to standard rate"
- "Citi Flex Plans account for $6,848 of balance; fixed monthly plan payments are separate from the minimum due"
- "Balance of $10,733 is close to $11,000 credit limit — only $267 available"
- "AutoPay covers minimum only ($258.55); paying $366/month would save ~$5,908 in interest"

Statement text:
---
${text}
---

Return ONLY valid JSON — no explanation, no markdown fences:
{
  "apr": number_or_null,
  "balance": number_or_null,
  "minPayment": number_or_null,
  "payInFullAmount": number_or_null,
  "interestCharged": number_or_null,
  "interestYtd": number_or_null,
  "dueDate": "YYYY-MM-DD_or_null",
  "statementDate": "YYYY-MM-DD_or_null",
  "overLimit": boolean_or_null,
  "termMonths": number_or_null,
  "openedDate": "YYYY-MM-DD_or_null",
  "rateTiers": [{ "label": "string", "apr": 0.00, "balance": 0.00 }],
  "notes": ["bullet 1", "bullet 2", "..."]
}`;

  let responseText = "";
  try {
    const message = await anthropic.messages.create({
      model: "claude-sonnet-4-6",
      max_tokens: 2048,
      messages: [{ role: "user", content: prompt }],
    });
    responseText = message.content[0]?.type === "text" ? message.content[0].text : "";
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Claude API error";
    return NextResponse.json({ error: msg }, { status: 500 });
  }

  try {
    const jsonMatch = responseText.match(/\{[\s\S]*\}/);
    if (!jsonMatch) return NextResponse.json({ error: "No JSON in response." }, { status: 500 });
    const parsed = JSON.parse(jsonMatch[0]);
    return NextResponse.json(parsed);
  } catch {
    return NextResponse.json({ error: "Could not parse analysis response." }, { status: 500 });
  }
}
