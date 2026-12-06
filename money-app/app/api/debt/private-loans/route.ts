import { NextRequest, NextResponse } from "next/server";
import { authenticateRequest } from "@/lib/api-auth";
import { jsonError, resolveUserId } from "@/lib/api-helpers";
import { isPerson } from "@/lib/person";
import { fetchAllRows } from "@/lib/supabase/fetch-all";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Upper bound on rows sent back. Read in pages: PostgREST caps a single
// response at 1,000 rows no matter what .limit() asks for, so the old
// .limit(2000) silently truncated once the Jamie-spend list passed 1,000.
const LIMIT = 20000;

// Only the people we actually lend to privately. A category is built from the
// name, so this is a whitelist rather than string-building on caller input —
// `?person=` must never be able to point the query at an arbitrary category.
const LOAN_CATEGORY: Partial<Record<string, string>> = {
  jamie: "Private Loans:Jamie",
  chris: "Private Loans:Chris",
};

// GET /api/debt/private-loans?person=jamie
//
// Read-only export of the money lent privately to one person, for external apps
// (jamie-money) to sync from via API key. Same dual auth as
// app/api/debt/export.
//
// Each loan carries the account it came out of, so the borrower can trace any
// single one back to a bank or card statement and check it.
//
// Sign convention, which is the easy thing to get backwards: in the ledger a
// negative amount is money leaving our account, i.e. money lent — so it *adds*
// to what they owe. A positive amount is a repayment coming back. The `amount`
// sent here is already flipped to read as debt: positive = borrowed more,
// negative = paid some back. Summing them gives the outstanding balance.
export async function GET(req: NextRequest) {
  const auth = await authenticateRequest(req);
  if (!auth.ok) return auth.response;

  const userId = await resolveUserId(auth, req);
  if (userId instanceof NextResponse) return userId;

  const personParam = req.nextUrl.searchParams.get("person") ?? "jamie";
  const category = isPerson(personParam) ? LOAN_CATEGORY[personParam] : undefined;
  if (!category) {
    return jsonError("person must be one of chris, jamie", 400);
  }

  // `account` rides along so the other end can say which bank or card the
  // money actually left from — without it a line can't be traced back to a
  // statement, which is the whole point of showing the transactions.
  //
  // Both queries mirror the Private Loans card on the Personal page: excluded
  // rows and split parents would each double-count against their real children.
  type LoanRow = { id: string; date: string; payee: string | null; account: string | null; amount: number | string };
  const base = (from: number, to: number) =>
    auth.supabase
      .from("transactions")
      .select("id, date, payee, account, amount")
      .eq("user_id", userId)
      .eq("exclusion", false)
      .or("is_split_parent.is.null,is_split_parent.eq.false")
      .order("date", { ascending: false })
      .order("id", { ascending: false })
      .range(from, to);

  const [loanRes, spendRes] = await Promise.all([
    fetchAllRows<LoanRow>((from, to) => base(from, to).eq("category", category), { maxRows: LIMIT }),
    // Everything else spent on this person that isn't a loan — gifts, and any
    // other category naming them. Matched on the name rather than a fixed list
    // so a category added later ("Relationship:Jamie") is picked up without a
    // code change here.
    fetchAllRows<LoanRow>(
      (from, to) => base(from, to).ilike("category", `%${personParam}%`).not("category", "like", "Private Loans:%"),
      { maxRows: LIMIT },
    ),
  ]);

  const { data, error } = loanRes;
  if (error) return jsonError(error.message, 500);
  if (spendRes.error) return jsonError(spendRes.error.message, 500);

  // Same shape for both, and the same sign flip: money out of the account is
  // stored negative, and reads more naturally as a positive amount spent.
  const shape = (rows: typeof data) =>
    (rows ?? []).map((r) => ({
      id: String(r.id),
      date: String(r.date),
      payee: (r.payee as string | null) ?? null,
      account: (r.account as string | null) ?? null,
      amount: -Number(r.amount),
    }));

  return NextResponse.json({
    category,
    loans: shape(data),
    // Spent on them but never treated as a loan — gifts and the like. Kept
    // apart from `loans` because it isn't debt and must not be added to it.
    spending: shape(spendRes.data),
  });
}
