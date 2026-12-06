/**
 * Server-side PDF text extraction fallback.
 *
 * Used when the browser's pdfjs-dist can't read a PDF (e.g. some bank PDFs use
 * encoding that pdfjs can't handle). The file is extracted in-memory using
 * pdf-parse and the raw text is returned — nothing is stored, logged, or
 * forwarded anywhere.
 */
import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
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
    if (!file.name.toLowerCase().endsWith(".pdf"))
      throw new Error("Only PDF files are supported");
    if (file.size > 20 * 1024 * 1024)
      throw new Error("File too large (max 20 MB)");
    const arrayBuf = await file.arrayBuffer();
    buffer = Buffer.from(arrayBuf);
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Bad request" },
      { status: 400 }
    );
  }

  let text: string;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const pdfParse = require("pdf-parse") as (
      buf: Buffer
    ) => Promise<{ text: string }>;
    const result = await pdfParse(buffer);
    text = result.text ?? "";
  } catch (err) {
    return NextResponse.json(
      {
        error: `Could not read PDF: ${err instanceof Error ? err.message : String(err)}`,
      },
      { status: 422 }
    );
  }

  if (text.trim().length < 20) {
    return NextResponse.json(
      {
        error:
          "This PDF has no selectable text — it may be a scanned image. Try downloading a fresh copy from your bank's website.",
      },
      { status: 422 }
    );
  }

  // Return only the extracted text. Buffer is immediately eligible for GC.
  return NextResponse.json({ text });
}
