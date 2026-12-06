import Anthropic from "@anthropic-ai/sdk";
import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { refuseNonOwner } from "@/lib/owner-access";

export const runtime = "nodejs";

type SummaryType = "business" | "personal" | "global" | "debt";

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

  const body = await req.json();
  const { type, data } = body as { type: SummaryType; data: Record<string, unknown> };

  let prompt: string;
  switch (type) {
    case "business": prompt = buildBusinessPrompt(data); break;
    case "personal": prompt = buildPersonalPrompt(data); break;
    case "global":   prompt = buildGlobalPrompt(data);   break;
    case "debt":     prompt = buildDebtPrompt(data);     break;
    default:         prompt = buildPersonalPrompt(data);
  }

  const anthropic = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });

  let message;
  try {
    message = await anthropic.messages.create({
      model: "claude-haiku-4-5-20251001",
      max_tokens: 600,
      system: `You write short money insights for a regular person who hates jargon.

Rules:
- Plain everyday English. Like you're talking to a friend.
- No abbreviations or finance jargon. Never say MTD, YTD, APR, MRR, CPL, COGS, P&L, net cash flow, gross margin, distribution, draw, principal, etc. Say things like "this month so far", "this year so far", "interest rate", "money you took out", "money paid down on loans".
- Short. Each bullet under 16 words. Lead with the point. No hedging ("might", "could", "may").
- Always include the actual dollar number when it matters.
- Always respond with valid JSON only. No markdown fences, no extra text. Output must start with { and end with }.`,
      messages: [{ role: "user", content: prompt }],
    });
  } catch (err) {
    console.error("[ai-summary] Anthropic API error:", err);
    return NextResponse.json({ error: "AI service unavailable" }, { status: 502 });
  }

  let raw = (message.content[0] as { type: string; text: string }).text.trim();
  // Strip markdown code fences if the model wraps the JSON anyway
  raw = raw.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "").trim();

  let parsed: { positives: string[]; warnings: string[]; actions: string[] };
  try {
    parsed = JSON.parse(raw);
  } catch {
    console.error("[ai-summary] JSON parse failed, raw:", raw.slice(0, 200));
    return NextResponse.json({ error: "Failed to parse AI response" }, { status: 500 });
  }

  return NextResponse.json(parsed);
}

const JSON_SHAPE = `Return JSON with exactly this shape:
{
  "positives": ["up to 3 short bullets on what looks good — include the dollar number"],
  "warnings": ["up to 3 short bullets on what to watch — include the dollar number"],
  "actions": ["1-2 concrete next steps in plain English"]
}`;

function fmt(n: number) {
  if (!Number.isFinite(n)) return "$0";
  // Always show whole dollars with commas so the model quotes precise figures.
  // The previous "$Xk" / "$X.XM" shorthand rounded $3,600 to "$4k", which the
  // model then echoed as "$4,000" — wrong by enough to upset the user.
  const rounded = Math.round(n);
  const formatted = Math.abs(rounded).toLocaleString("en-US");
  return rounded < 0 ? `-$${formatted}` : `$${formatted}`;
}

function buildBusinessPrompt(d: Record<string, unknown>) {
  const topIncome = (d.topIncome as Array<[string, number]> ?? [])
    .map(([name, amt]) => `${name}: ${fmt(amt)}`).join(", ");
  const topExpenses = (d.topExpenses as Array<[string, number]> ?? [])
    .map(([name, amt]) => `${name}: ${fmt(amt)}`).join(", ");
  // Marketing/advertising spend is split across many leaf accounts (Targeting,
  // Ad Manager, Flyer Distribution, etc.) — sum them and list the components
  // so the model treats them as one bucket instead of latching on to whichever
  // single leaf happens to be named "Advertising".
  const marketingSpend = (d.marketingSpend as number) ?? 0;
  const marketingBreakdown = (d.marketingBreakdown as Array<[string, number]> ?? [])
    .map(([name, amt]) => `${name} ${fmt(amt)}`).join(", ");

  return `Here's the business for ${d.period}:
- Money coming in: ${fmt(d.revenue as number)}
- Money going out (costs + bills): ${fmt(d.expenses as number)}
- What's left before owner pay: ${fmt(d.grossProfit as number)}
- Money Jamie took out: ${fmt(d.jamieDistribution as number)}
- What's left after Jamie: ${fmt(d.netProfit as number)}
- Cash in the bank: ${fmt(d.cashOnHand as number)}
- Top things people paid you for: ${topIncome || "nothing yet"}
- Top things you spent on: ${topExpenses || "nothing yet"}
- Total spent on advertising and marketing this period: ${fmt(marketingSpend)} (includes ${marketingBreakdown || "no marketing categories"}). Treat all of these as advertising/marketing — do NOT cite just one line item like "Advertising" in isolation.

${JSON_SHAPE}`;
}

function buildPersonalPrompt(d: Record<string, unknown>) {
  const topCats = (d.topVarCategories as Array<{ cat: string; total: number }> ?? [])
    .map((c) => `${c.cat}: ${fmt(c.total)}`).join(", ");
  const topRecurring = (d.topRecurring as Array<{ payee: string; avgAmount: number }> ?? [])
    .slice(0, 4).map((r) => `${r.payee}: ${fmt(r.avgAmount)} a month`).join(", ");

  return `Here's your personal money for ${d.period}:
- Money coming in: ${fmt(d.income as number)}
- Money spent (not counting loan paydown): ${fmt(d.spending as number)}
- Left over after spending, accrued interest and loan payments: ${fmt(d.cashFlowNet as number)}
- Money paid down on loans: ${fmt(d.principalPaid as number)}
- Total business debt you're carrying: ${fmt(d.bizDebtTotal as number)}
- Where the spending went: ${topCats || "nothing yet"}
- Bills that hit every month: ${topRecurring || "none tracked"}

${JSON_SHAPE}`;
}

function buildGlobalPrompt(d: Record<string, unknown>) {
  const personalNet = d.personalNet as number ?? 0;
  const jamieNet = d.jamieNet as number ?? 0;
  const lcNet = d.lcNet as number ?? 0;
  const businessCash = d.businessCash as number ?? 0;
  const businessDebt = d.businessDebt as number ?? 0;
  const businessAllTimeProfit = d.businessAllTimeProfit as number ?? 0;
  const newDebtThisPeriod = d.newDebtThisPeriod as number ?? 0;
  const personalSpendingThisMonth = d.personalSpendingThisMonth as number ?? 0;
  const personalIncomeThisMonth = d.personalIncomeThisMonth as number ?? 0;
  const personalIntoBizAllTime = d.personalIntoBizAllTime as number ?? 0;
  const billsUnpaidAmt = d.billsUnpaidAmt as number ?? 0;
  const billsOverdue = d.billsOverdue as number ?? 0;
  const billsPaid = d.billsPaid as number ?? 0;
  const billsTotal = d.billsTotal as number ?? 0;

  return `Here's the whole picture for ${d.period}:
- What you (Chris + Lennon Court + joint) are worth: ${fmt(personalNet)}
- What Jamie is worth: ${fmt(jamieNet)}
${lcNet !== 0 ? `- Lennon Court value: ${fmt(lcNet)}\n` : ""}- Business cash in the bank: ${fmt(businessCash)}
- Business total debt: ${fmt(businessDebt)}
- Business profit since starting: ${fmt(businessAllTimeProfit)}
- New business debt added in this window: ${fmt(newDebtThisPeriod)}
- Personal money you put into the business (lifetime): ${fmt(personalIntoBizAllTime)}
- Personal spending this month: ${fmt(personalSpendingThisMonth)}
- Personal income this month: ${fmt(personalIncomeThisMonth)}
- Bills this month: ${billsPaid} of ${billsTotal} paid, ${fmt(billsUnpaidAmt)} still owed, ${billsOverdue} overdue

${JSON_SHAPE}`;
}

function buildDebtPrompt(d: Record<string, unknown>) {
  const scopeLabel = d.scopeLabel as string ?? "your accounts";
  const accountCount = d.accountCount as number ?? 0;
  const totalBalance = d.totalBalance as number ?? 0;
  const avgRate = d.avgRate as number ?? 0;
  const effectiveAvgRate = d.effectiveAvgRate as number ?? avgRate;
  const minMonthly = d.minMonthly as number ?? 0;
  const monthlyInterestCharge = d.monthlyInterestCharge as number ?? 0;
  const thisMonthInterest = d.thisMonthInterest as number ?? 0;
  const lifetimeInterest = d.lifetimeInterest as number ?? 0;
  const topAccounts = (d.topAccounts as Array<{ name: string; balance: number; rate: number }> ?? [])
    .map((a) => `${a.name}: ${fmt(a.balance)} at ${a.rate.toFixed(1)}% interest`).join("; ");
  const byType = (d.byType as Array<{ type: string; total: number }> ?? [])
    .map((t) => `${t.type.replace(/_/g, " ")}: ${fmt(t.total)}`).join(", ");
  const expiringPromos = (d.expiringPromos as Array<{ name: string; days: number }> ?? [])
    .map((p) => `${p.name} (${p.days} days)`).join(", ");

  return `Here's the debt for ${scopeLabel}:
- ${accountCount} account${accountCount === 1 ? "" : "s"}
- Total owed: ${fmt(totalBalance)}
- Average interest rate (today, including any promo deals still active): ${effectiveAvgRate.toFixed(1)}%
- Average interest rate when promos end: ${avgRate.toFixed(1)}%
- Minimum payments owed each month: ${fmt(minMonthly)}
- Interest piling on each month at current rates: ${fmt(monthlyInterestCharge)}
- Interest already charged this month: ${fmt(thisMonthInterest)}
- Interest paid over the lifetime of these accounts: ${fmt(lifetimeInterest)}
- Biggest balances: ${topAccounts || "none"}
- Breakdown by kind of debt: ${byType || "none"}
- Promo / intro rates expiring within 60 days: ${expiringPromos || "none"}

${JSON_SHAPE}`;
}
