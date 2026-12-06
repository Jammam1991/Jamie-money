import { NextResponse, type NextRequest } from "next/server";
import { createClient, createServiceClient } from "@/lib/supabase/server";
import { CONTRACTS_BUCKET, type ContractFile } from "@/lib/contracts";

export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "private, no-store" };
const say = (text: string, status: number) => new NextResponse(text, { status, headers: NO_STORE });

/**
 * A lasting address for one file of a contract / estate paper / medical record:
 *   GET /api/contracts/file?id=<record id>&i=<file number, from 0>[&download=1]
 * Checks the file is yours, then sends the browser on to a storage link that works
 * for an hour. Pages can show the file and link to it with this address, which
 * never goes stale the way a storage link does.
 */
export async function GET(req: NextRequest) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return say("Sign in to MoneyApp first, then try again.", 401);

  const params = req.nextUrl.searchParams;
  const id = params.get("id") ?? "";
  const index = Number(params.get("i") ?? "0");
  if (!id || !Number.isInteger(index) || index < 0) return say("That file isn't there.", 404);

  const { data: row } = await supabase.from("contracts").select("files").eq("id", id).eq("user_id", user.id).maybeSingle();
  const file = ((row?.files ?? []) as ContractFile[])[index];
  if (!file || !file.path.startsWith(`${user.id}/`)) return say("That file isn't there anymore.", 404);

  const { data, error } = await createServiceClient().storage.from(CONTRACTS_BUCKET)
    .createSignedUrl(file.path, 3600, params.get("download") === "1" ? { download: file.name } : undefined);
  if (error || !data) return say(error?.message ?? "Couldn't open the file.", 502);
  return NextResponse.redirect(data.signedUrl, { status: 302, headers: NO_STORE });
}
