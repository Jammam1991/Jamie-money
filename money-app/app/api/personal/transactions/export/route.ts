import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { getListPeriodRange } from "@/lib/period";
import { nowPacific } from "@/lib/date-utils";
import { getSelectedPerson } from "@/lib/person";
import { getTopMode, getGlobalSub } from "@/lib/view";
import { buildAccountLabel } from "@/lib/account-classify";
import type { PeriodValue } from "@/lib/period";
import { personalSearchClause } from "@/lib/search";

export async function GET(req: NextRequest) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const sp = req.nextUrl.searchParams;
  const q = sp.get("q") ?? undefined;
  const reviewedParam = sp.get("reviewed");
  const reviewed =
    reviewedParam === "true" ? "true" : reviewedParam === "false" ? "false" : undefined;
  const view = sp.get("view");
  const showExcluded = view === "excluded";
  const showIncluded = view === "included";
  const showAll = !showExcluded && !showIncluded;
  const splitOnly = sp.get("split") === "1";
  const flagOnly = sp.get("flagged") === "1";
  const bizRelatedOnly = sp.get("biz") === "1";
  // The rest of the list's filters, same names as app/personal/transactions/page.tsx.
  // The download ignored them, so a "Moved from Business" or confidence view
  // exported every row in the period.
  const confFilter = (["high", "medium", "low"] as const).find((v) => v === sp.get("conf")) ?? null;
  const movedOnly = sp.get("moved") === "1";
  const movedCard = movedOnly ? sp.get("mcard") ?? undefined : undefined;
  const acct = sp.get("acct") ?? undefined;
  const categoryParam = sp.get("category");
  const category = categoryParam && categoryParam !== "Other" ? categoryParam : undefined;
  const sortParam = sp.get("sort");
  const SORT_COLS = ["date", "amount", "payee"] as const;
  type SortCol = (typeof SORT_COLS)[number];
  const sortCol: SortCol = SORT_COLS.includes(sortParam as SortCol)
    ? (sortParam as SortCol)
    : "date";
  const ascending = sp.get("dir") === "asc";
  const period = (sp.get("period") as PeriodValue | undefined) ?? "this_month";
  const from = sp.get("from") ?? undefined;
  const to = sp.get("to") ?? undefined;
  const now = nowPacific();
  const range = getListPeriodRange(period, now, from, to);

  const [topMode, globalSub, sidebarPerson] = await Promise.all([
    getTopMode(),
    getGlobalSub(),
    getSelectedPerson(),
  ]);
  type ActivePerson = "chris" | "jamie" | "joint" | "lennon" | "combined" | "all" | "business";
  // Same rule as the Transactions page: Global "Chris only" = Chris + the rental.
  const activePerson: ActivePerson = topMode === "personal" ? sidebarPerson : (globalSub === "chrisonly" ? "combined" : globalSub as ActivePerson);

  const { data: acctOwnerRows } = await supabase
    .from("plaid_accounts")
    .select("id, owner, name, custom_name, type, is_excluded, plaid_items(institution_name)")
    .eq("user_id", user.id);

  type PlaidAcctRow = {
    id: string;
    owner: string | null;
    name: string | null;
    custom_name: string | null;
    type: string | null;
    is_excluded: boolean | null;
    plaid_items: { institution_name?: string | null } | null;
  };
  const acctOwnerList = (acctOwnerRows ?? []) as PlaidAcctRow[];

  const ownersForActive: string[] =
    activePerson === "all"
      ? ["chris", "lennon", "jamie", "joint"]
      : activePerson === "combined"
      ? ["chris", "lennon", "joint"]
      : activePerson === "joint"
        ? ["chris", "jamie", "joint"]
        : activePerson === "lennon"
          ? ["lennon"]
          : [activePerson, "joint"];
  const ownerSet = new Set(ownersForActive);
  const myAcctIds = acctOwnerList
    .filter((a) => a.owner && ownerSet.has(a.owner))
    .map((a) => a.id);
  const otherAcctIds = acctOwnerList
    .filter((a) => a.owner && !ownerSet.has(a.owner))
    .map((a) => a.id);
  const excludedAcctIds = acctOwnerList
    .filter((a) => a.is_excluded === true)
    .map((a) => a.id);
  const accountLabelById = new Map(acctOwnerList.map((a) => [a.id, buildAccountLabel(a)]));

  let query = supabase
    .from("transactions")
    .select(
      "id,date,account,payee,usage,category,exclusion,amount,status,reviewed,reviewed_at,is_split,notes,plaid_account_id,flagged,business_related",
    )
    .eq("is_split_parent", false)
    .gte("date", range.start)
    .lte("date", range.end)
    .order(sortCol, { ascending })
    .order("id", { ascending: true });

  // Mirror the list page: Excluded shows only excluded rows; All and Included
  // show only counted ones. The list stopped showing excluded rows on All, and
  // the download kept them, so the file had rows the screen didn't.
  if (showExcluded) {
    query = query.eq("exclusion", true);
  } else {
    query = query.eq("exclusion", false);
  }

  // Owner isolation applies on EVERY view (All / Included / Excluded), same
  // as the list page — otherwise the All-view export leaks other owners' rows
  // that never appear on screen.
  if (activePerson !== "business" && otherAcctIds.length > 0) {
    query = query.or(
      `plaid_account_id.is.null,plaid_account_id.not.in.(${otherAcctIds.join(",")})`,
    );
  }

  if (!showAll) {
    if (activePerson === "business") {
      query = query.eq("usage", "Business");
    } else {
      const usageFallback: string[] =
        activePerson === "chris"
          ? ["Personal", "Business"]
          : activePerson === "combined"
            ? ["Personal", "Business", "Lennon Court", "Joint"]
            : activePerson === "joint"
              ? ["Personal", "Business", "Lennon Court", "Joint"]
              : activePerson === "lennon"
                ? ["Lennon Court"]
                : [];
      const orParts: string[] = [];
      if (myAcctIds.length > 0) orParts.push(`plaid_account_id.in.(${myAcctIds.join(",")})`);
      if (usageFallback.length > 0) {
        const quoted = usageFallback.map((v) => `"${v}"`).join(",");
        orParts.push(`usage.in.(${quoted})`);
      }
      if (orParts.length === 0) {
        query = query.eq("id", "00000000-0000-0000-0000-000000000000");
      } else {
        query = query.or(orParts.join(","));
      }
    }
  }

  if (splitOnly) query = query.eq("is_split", true);
  if (flagOnly) query = query.eq("flagged", true);
  if (bizRelatedOnly) query = query.eq("business_related", true);
  if (confFilter) query = query.eq("confidence", confFilter);
  if (movedOnly) query = query.eq("created_via", "biz-personal");
  if (movedCard) query = query.eq("account", movedCard);
  if (category) {
    if (category === "Uncategorized") {
      query = query.or("category.is.null,category.eq.NA,category.eq.,category.eq.Uncategorized");
    } else {
      query = query.eq("category", category);
    }
  }
  // The list's search (word starts in payee/notes, the category, the amount).
  const searchClause = q ? personalSearchClause(q) : null;
  if (searchClause) query = query.or(searchClause);
  // Filter on the `reviewed` boolean like the list page — reviewed_at has
  // historically drifted from it, so filtering on the timestamp exported a
  // different row set than the screen showed.
  if (reviewed === "true") query = query.eq("reviewed", true);
  if (reviewed === "false") query = query.or("reviewed.is.null,reviewed.eq.false");
  if (acct) {
    query = query.eq("plaid_account_id", acct);
  } else if (showIncluded && excludedAcctIds.length > 0) {
    query = query.or(
      `plaid_account_id.is.null,plaid_account_id.not.in.(${excludedAcctIds.join(",")})`,
    );
  }

  // Page past the ~1000-row server cap — a single request silently truncated
  // "All time" exports to the first 1000 rows.
  type TxRow = {
    id: string;
    date: string;
    account: string | null;
    payee: string | null;
    category: string | null;
    exclusion: boolean | null;
    amount: number | string;
    reviewed: boolean | null;
    is_split: boolean | null;
    notes: string | null;
    plaid_account_id: string | null;
    flagged: boolean | null;
    business_related: boolean | null;
  };
  const PAGE = 1000;
  const txData: TxRow[] = [];
  for (let page = 0; ; page++) {
    const { data, error } = await query.range(page * PAGE, (page + 1) * PAGE - 1);
    if (error) {
      return NextResponse.json({ error: "Failed to fetch transactions" }, { status: 500 });
    }
    txData.push(...((data ?? []) as TxRow[]));
    if (!data || data.length < PAGE) break;
  }

  const escape = (v: string | number | boolean | null | undefined): string => {
    if (v == null) return "";
    const s = String(v);
    if (s.includes(",") || s.includes('"') || s.includes("\n") || s.includes("\r")) {
      return `"${s.replace(/"/g, '""')}"`;
    }
    return s;
  };

  const headers = [
    "Date",
    "Payee",
    "Category",
    "Account",
    "Amount",
    "Reviewed",
    "Excluded",
    "Split",
    "Flagged",
    "Business Related",
    "Notes",
  ];

  const csvRows = [
    headers.join(","),
    ...txData.map((t) => {
      const acctName =
        (t.plaid_account_id && accountLabelById.get(t.plaid_account_id)) || t.account || "";
      return [
        escape(t.date),
        escape(t.payee),
        escape(t.category),
        escape(acctName),
        Number(t.amount).toFixed(2),
        t.reviewed ? "Yes" : "No",
        t.exclusion ? "Yes" : "No",
        t.is_split ? "Yes" : "No",
        t.flagged ? "Yes" : "No",
        t.business_related ? "Yes" : "No",
        escape(t.notes),
      ].join(",");
    }),
  ];

  const csv = csvRows.join("\r\n");
  const filename = `transactions-${period}-${now.toISOString().slice(0, 10)}.csv`;

  return new NextResponse(csv, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${filename}"`,
    },
  });
}
