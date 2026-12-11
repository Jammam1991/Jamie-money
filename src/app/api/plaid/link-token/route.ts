import { NextResponse } from "next/server";
import { isLoggedIn } from "@/lib/auth";
import { linkTokenRequest, plaidClient, plaidReady } from "@/lib/plaid";

export const runtime = "nodejs";

// POST /api/plaid/link-token → { link_token }
// Creates the short-lived token that opens Plaid's "connect your bank" popup.
// Chris or Jamie: Jamie links his own bank from the "Link your bank" page.
export async function POST() {
  if (!(await isLoggedIn())) {
    return NextResponse.json({ error: "Please log in first." }, { status: 401 });
  }
  if (!(await plaidReady())) {
    return NextResponse.json(
      { error: "Plaid isn't set up yet. Open Link your bank to do it step by step.", setup: true },
      { status: 503 },
    );
  }
  try {
    const resp = await (await plaidClient()).linkTokenCreate(linkTokenRequest());
    return NextResponse.json({ link_token: resp.data.link_token });
  } catch (err) {
    const e = err as { response?: { data?: unknown }; message?: string };
    console.error("[plaid/link-token]", JSON.stringify(e.response?.data ?? e.message ?? String(err)));
    return NextResponse.json({ error: "Couldn't start the bank connection." }, { status: 500 });
  }
}
