import { NextResponse } from "next/server";

/**
 * Turn a thrown Stripe SDK error into a JSON response.
 *
 * Every Stripe call in these routes used to be a bare `await`. When Stripe
 * rejected one — a bad `expand` path for a balance-transaction type that
 * doesn't support it, a rate limit, an auth problem — the throw escaped the
 * route, Vercel served its own blank "HTTP ERROR 500" page, and the client's
 * `res.json()` choked on the HTML and reported a meaningless "network error".
 * The real message existed only in the function logs.
 *
 * Returning it as JSON means the failure is legible from the browser, and the
 * popover can show what actually went wrong.
 */
export function stripeErrorResponse(e: unknown, stage: string) {
  const err = e as {
    type?: string;
    code?: string;
    param?: string;
    statusCode?: number;
    message?: string;
  };
  return NextResponse.json(
    {
      error: "stripe_error",
      stage,
      stripe_type: err?.type ?? null,
      stripe_code: err?.code ?? null,
      stripe_param: err?.param ?? null,
      stripe_status: err?.statusCode ?? null,
      message: err?.message ?? String(e),
    },
    { status: 502 },
  );
}
