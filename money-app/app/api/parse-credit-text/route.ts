// Server-side entry point for the Experian copy-paste flow.
//
// The Import CR modal parses pasted text in the browser (so the raw report
// never leaves the device) via lib/parse-credit-text.ts. This route exists for
// callers that can't run that client-side; it delegates to the same parser so
// both paths stay in step.
import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { parseCreditText } from "@/lib/parse-credit-text";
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

  let text: string;
  try {
    const body = await req.json();
    text = typeof body.text === "string" ? body.text : "";
    if (text.trim().length < 20) throw new Error("No text provided");
  } catch {
    return NextResponse.json({ error: "Expected JSON body with a 'text' field" }, { status: 400 });
  }

  const report = parseCreditText(text);

  if (report.accounts.length === 0) {
    return NextResponse.json(
      {
        error:
          "No accounts found. Make sure you selected all (Cmd+A) from the Experian credit report page before copying.",
      },
      { status: 422 },
    );
  }

  return NextResponse.json(report);
}
