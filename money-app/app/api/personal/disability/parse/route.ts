/**
 * POST /api/personal/disability/parse
 * Accepts a Lincoln Financial "Claim Payment" PDF (multipart, field "file"),
 * returns the parsed + self-validated payment. Reads only — no DB writes.
 */
import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { parseLincolnPayment } from "@/lib/paystub/lincoln";
import { refuseNonOwner } from "@/lib/owner-access";

export const runtime = "nodejs";

export async function POST(req: Request) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const notOwner = await refuseNonOwner(user);
  if (notOwner) return notOwner;

  let buffer: Buffer;
  try {
    const formData = await req.formData();
    const file = formData.get("file") as File | null;
    if (!file) throw new Error("No file provided");
    if (!file.name.toLowerCase().endsWith(".pdf")) throw new Error("Only PDF files are supported");
    if (file.size > 20 * 1024 * 1024) throw new Error("File too large (max 20 MB)");
    buffer = Buffer.from(await file.arrayBuffer());
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : "Bad request" }, { status: 400 });
  }

  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const pdfParse = require("pdf-parse") as (b: Buffer) => Promise<{ text: string }>;
    const { text } = await pdfParse(buffer);
    const payment = parseLincolnPayment(text);
    if (payment.net == null || payment.adjustedGross == null) {
      return NextResponse.json(
        { error: "Couldn't read this Lincoln statement — unexpected layout." },
        { status: 422 },
      );
    }
    return NextResponse.json({ payment });
  } catch (err) {
    return NextResponse.json(
      { error: `Could not parse PDF: ${err instanceof Error ? err.message : String(err)}` },
      { status: 422 },
    );
  }
}
