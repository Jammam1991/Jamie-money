import { NextResponse } from "next/server";
import { todayLocalISO } from "@/lib/date-utils";
import Anthropic from "@anthropic-ai/sdk";
import { randomUUID } from "crypto";
import { createClient, createServiceClient } from "@/lib/supabase/server";
import { refuseNonOwner } from "@/lib/owner-access";

export const runtime = "nodejs";

const SCAN_PROMPT = `You are analyzing a financial document — an invoice, receipt, or bill.
Extract the following fields. Return ONLY a valid JSON object with no explanation or markdown fences:
{
  "vendor_name": <string — company or person who sent this, or null>,
  "amount": <total amount as a plain number in dollars e.g. 1250.00, or null>,
  "invoice_number": <invoice or receipt number as a string, or null>,
  "invoice_date": <date the document was issued as "YYYY-MM-DD", or null>,
  "due_date": <payment due date as "YYYY-MM-DD", or null>,
  "description": <brief 1-line summary of what was purchased or billed, or null>
}
Use null for any field you cannot determine with reasonable confidence.
Do NOT include currency symbols, commas, or units in numeric fields.`;

type Extracted = {
  vendor_name: string | null;
  amount: number | null;
  invoice_number: string | null;
  invoice_date: string | null;
  due_date: string | null;
  description: string | null;
};

export type TxSuggestion = {
  id: string;
  side: "personal" | "business";
  date: string;
  name: string | null;
  amount: number;
  category: string | null;
  score: number;
};

function vendorScore(a: string | null, b: string | null): number {
  if (!a || !b) return 0;
  const na = a.toLowerCase().replace(/[^a-z0-9]/g, "");
  const nb = b.toLowerCase().replace(/[^a-z0-9]/g, "");
  if (na === nb) return 2;
  if (na.length >= 4 && nb.includes(na.slice(0, 4))) return 1.5;
  if (nb.length >= 4 && na.includes(nb.slice(0, 4))) return 1;
  if (na.slice(0, 3) === nb.slice(0, 3)) return 0.5;
  return 0;
}

export async function POST(req: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const notOwner = await refuseNonOwner(user);
  if (notOwner) return notOwner;

  if (!process.env.ANTHROPIC_API_KEY) {
    return NextResponse.json({ error: "Missing ANTHROPIC_API_KEY" }, { status: 500 });
  }

  let formData: FormData;
  try {
    formData = await req.formData();
  } catch {
    return NextResponse.json({ error: "Could not parse form data" }, { status: 400 });
  }

  const file = formData.get("file");
  if (!(file instanceof File)) {
    return NextResponse.json({ error: "No file provided" }, { status: 400 });
  }
  if (file.size > 10 * 1024 * 1024) {
    return NextResponse.json({ error: "File must be under 10 MB" }, { status: 400 });
  }

  const service = createServiceClient();

  // Ensure bucket exists
  try {
    await service.storage.createBucket("invoice-files", {
      public: false,
      fileSizeLimit: 10 * 1024 * 1024,
    });
  } catch {
    // Already exists
  }

  const ext = file.name.split(".").pop()?.toLowerCase() ?? "bin";
  const filePath = `${user.id}/${randomUUID()}.${ext}`;
  const bytes = await file.arrayBuffer();
  const buffer = Buffer.from(bytes);

  const { error: uploadError } = await service.storage
    .from("invoice-files")
    .upload(filePath, buffer, { contentType: file.type, upsert: false });

  if (uploadError) {
    return NextResponse.json({ error: "Failed to upload file: " + uploadError.message }, { status: 500 });
  }

  // Scan with Claude
  const anthropic = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });
  const base64 = buffer.toString("base64");
  const isImage = file.type.startsWith("image/");

  let extracted: Extracted = {
    vendor_name: null, amount: null, invoice_number: null,
    invoice_date: null, due_date: null, description: null,
  };

  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const mediaBlock: any = isImage
      ? { type: "image", source: { type: "base64", media_type: file.type, data: base64 } }
      : { type: "document", source: { type: "base64", media_type: "application/pdf", data: base64 } };

    const message = await anthropic.messages.create({
      model: "claude-sonnet-4-6",
      max_tokens: 512,
      messages: [{ role: "user", content: [mediaBlock, { type: "text", text: SCAN_PROMPT }] }],
    });

    const text = message.content[0]?.type === "text" ? message.content[0].text : "";
    const jsonMatch = text.match(/\{[\s\S]*\}/);
    const parsed = JSON.parse(jsonMatch?.[0] ?? text);
    if (typeof parsed.amount === "string") {
      parsed.amount = parseFloat(String(parsed.amount).replace(/[^0-9.]/g, "")) || null;
    }
    extracted = { ...extracted, ...parsed };
  } catch {
    // Scan failed — still save the file record with nulls
  }

  // Find matching transactions (±30 days, ±5% amount)
  const suggestions: TxSuggestion[] = [];
  if (extracted.amount != null && extracted.amount > 0) {
    const anchor = extracted.invoice_date ?? todayLocalISO();
    const d = new Date(anchor);
    const dateFrom = new Date(d); dateFrom.setDate(d.getDate() - 30);
    const dateTo = new Date(d); dateTo.setDate(d.getDate() + 60);
    const amtMin = extracted.amount * 0.95;
    const amtMax = extracted.amount * 1.05;

    // Personal money out is stored negative, so an invoice's $500 is −$500
    // there (the old +$475..+$525 range only ever found deposits). Business
    // amounts are stored as a positive size, and business_transactions has no
    // category column (categories live on its lines): asking for one failed
    // the whole lookup, so no business match was ever offered and "Approve"
    // made a second expense.
    const [{ data: personal, error: pErr }, { data: business, error: bErr }] = await Promise.all([
      service.from("transactions")
        .select("id, date, payee, amount, category")
        .eq("user_id", user.id)
        .gte("date", dateFrom.toISOString().slice(0, 10))
        .lte("date", dateTo.toISOString().slice(0, 10))
        .gte("amount", -amtMax)
        .lte("amount", -amtMin)
        .limit(15),
      service.from("business_transactions")
        .select("id, date, name, amount")
        .eq("user_id", user.id)
        .gte("date", dateFrom.toISOString().slice(0, 10))
        .lte("date", dateTo.toISOString().slice(0, 10))
        .gte("amount", amtMin)
        .lte("amount", amtMax)
        .limit(15),
    ]);
    if (pErr) console.error("[invoices/scan] personal match lookup failed", pErr.message);
    if (bErr) console.error("[invoices/scan] business match lookup failed", bErr.message);

    for (const tx of personal ?? []) {
      suggestions.push({
        id: tx.id as string,
        side: "personal",
        date: tx.date as string,
        name: tx.payee as string | null,
        amount: tx.amount as number,
        category: tx.category as string | null,
        score: vendorScore(extracted.vendor_name, tx.payee as string),
      });
    }
    for (const tx of business ?? []) {
      suggestions.push({
        id: tx.id as string,
        side: "business",
        date: tx.date as string,
        name: tx.name as string | null,
        amount: tx.amount as number,
        category: null,
        score: vendorScore(extracted.vendor_name, tx.name as string),
      });
    }
    // By size: a personal match is negative.
    suggestions.sort((a, b) => b.score - a.score || Math.abs(Math.abs(a.amount) - extracted.amount!) - Math.abs(Math.abs(b.amount) - extracted.amount!));
  }

  const invoiceId = randomUUID();
  const autoMatch = suggestions[0]?.score >= 1 ? suggestions[0] : null;

  await service.from("vendor_invoice_uploads").insert({
    id: invoiceId,
    user_id: user.id,
    email_from: "__upload__",
    email_subject: file.name,
    vendor_name: extracted.vendor_name,
    amount: extracted.amount,
    invoice_number: extracted.invoice_number,
    invoice_date: extracted.invoice_date,
    due_date: extracted.due_date,
    raw_email_text: filePath,
    matched_transaction_id: autoMatch?.id ?? null,
    status: autoMatch ? "matched" : "pending",
  });

  return NextResponse.json({
    invoiceId,
    filePath,
    extracted,
    suggestions: suggestions.slice(0, 5),
    autoMatched: autoMatch,
  });
}
