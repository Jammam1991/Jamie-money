import Anthropic from "@anthropic-ai/sdk";
import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { refuseNonOwner } from "@/lib/owner-access";

export const runtime = "nodejs";

const PROMPT = `You are reading a commercial business lease. Extract the key highlights the business owner needs to know.

Format your response in clean markdown with these sections (skip any you can't find info for):

**TERM & DATES**
- Start and end dates, renewal options

**RENT & FEES**
- Base rent amount and frequency
- CAM (Common Area Maintenance) charges
- Any scheduled rent increases (escalations)

**WHAT TENANT PAYS**
- Utilities, insurance requirements, repair responsibilities

**WHAT LANDLORD PROVIDES**
- Maintenance, repairs, services covered by landlord

**RESTRICTIONS**
- Permitted use of the space
- Any subletting restrictions

**TERMINATION**
- Early exit options, notice periods required

**WATCH OUT FOR**
- Unusual clauses, penalties, or anything the business owner should be aware of

Be concise. Use bullet points. Focus on what matters to running the business, not legal formalities.

LEASE TEXT:
`;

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

  let leaseText: string;
  let leaseId: string;
  try {
    const body = await req.json();
    leaseText = body.leaseText as string;
    leaseId = body.leaseId as string;
    if (!leaseText?.trim() || !leaseId) throw new Error("missing fields");
  } catch {
    return NextResponse.json(
      { error: "Expected JSON body with { leaseText, leaseId }" },
      { status: 400 },
    );
  }

  const anthropic = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });

  let summary = "";
  try {
    const message = await anthropic.messages.create({
      model: "claude-sonnet-4-6",
      max_tokens: 2048,
      messages: [{ role: "user", content: PROMPT + leaseText }],
    });
    summary = message.content[0]?.type === "text" ? message.content[0].text : "";
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Claude API error";
    return NextResponse.json({ error: msg }, { status: 500 });
  }

  // Cache the summary in the database
  await supabase
    .from("business_lease")
    .update({ summary, summary_generated_at: new Date().toISOString() })
    .eq("id", leaseId)
    .eq("user_id", user.id);

  return NextResponse.json({ summary });
}
