import Anthropic from "@anthropic-ai/sdk";
import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { refuseNonOwner } from "@/lib/owner-access";

export const runtime = "nodejs";

export interface ScannedReceipt {
  merchant: string | null;
  date: string | null;
  total: number | null;
  category: string | null;
  memo: string | null;
}

const PROMPT = `You are reading a receipt image. Extract the following fields only.

Return ONLY a valid JSON object with this exact structure — no explanation, no markdown fences:
{
  "merchant": <store or vendor name as string, or null if not found>,
  "date": <transaction date as "YYYY-MM-DD" string, or null if not found>,
  "total": <final grand total as a positive number in dollars (e.g. 24.99), or null if not found>,
  "category": <best-guess spending category, one of: "Groceries", "Dining & Drinks", "Auto & Transport:Gas & Fuel", "Shopping", "Entertainment", "Travel", "Health & Medical", "Home", "Auto & Transport", "Services", "Shopping:Electronics", "Other">,
  "memo": <short one-line description of what was purchased, 3-8 words, or null>
}

Use null for any value that cannot be determined. Total should be the final amount after tax, not a subtotal.`;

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

  let image: string;
  let mediaType: "image/jpeg" | "image/png" | "image/webp" | "image/gif";
  try {
    const body = await req.json();
    image = body.image as string;
    mediaType = (body.mediaType as typeof mediaType) ?? "image/jpeg";
    if (!image) throw new Error("missing image");
  } catch {
    return NextResponse.json({ error: "Expected JSON body with { image: string, mediaType?: string }" }, { status: 400 });
  }

  const anthropic = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });

  let responseText = "";
  try {
    const message = await anthropic.messages.create({
      model: "claude-sonnet-4-6",
      max_tokens: 1024,
      messages: [
        {
          role: "user",
          content: [
            { type: "image", source: { type: "base64", media_type: mediaType, data: image } },
            { type: "text", text: PROMPT },
          ],
        },
      ],
    });
    responseText = message.content[0]?.type === "text" ? message.content[0].text : "";
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Claude API error";
    return NextResponse.json({ error: msg }, { status: 500 });
  }

  try {
    const jsonMatch = responseText.match(/\{[\s\S]*\}/);
    const parsed: ScannedReceipt = JSON.parse(jsonMatch?.[0] ?? responseText);
    return NextResponse.json(parsed);
  } catch {
    return NextResponse.json({ error: "Could not parse Claude response" }, { status: 500 });
  }
}
