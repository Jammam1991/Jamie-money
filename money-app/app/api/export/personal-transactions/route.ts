import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { getTopMode, getGlobalSub } from "@/lib/view";
import { getSelectedPerson } from "@/lib/person";

const VALID_USAGES = new Set(["Personal", "Joint", "Business", "Lennon Court", "Split"]);
const PAGE = 1000;

export async function GET(req: NextRequest) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return new NextResponse("Unauthorized", { status: 401 });

  const sp = req.nextUrl.searchParams;
  const view = sp.get("view") ?? undefined;
  const filter = sp.get("filter") ?? undefined;
  const account = sp.get("account") ?? undefined;
  const searchTerm = sp.get("q") ?? undefined;
  const status_f = sp.get("status_f") ?? undefined;
  const reviewed_f = sp.get("reviewed_f") ?? undefined;
  const amount_f = sp.get("amount_f") ?? undefined;
  const category = sp.get("category") ?? undefined;
  const month = sp.get("month") ?? undefined;
  const usageParam = sp.get("usage") ?? undefined;
  const tagFilter = sp.get("tag") ?? undefined;

  const showExcluded = view === "excluded";
  const showAll = view === "all";
  const showUncategorized = filter === "uncategorized";

  const [topMode, globalSub, person] = await Promise.all([getTopMode(), getGlobalSub(), getSelectedPerson()]);
  const cookieUsage =
    topMode === "personal" && person === "lennon" ? "Lennon Court" :
    topMode === "global" && globalSub === "business" ? "Business" :
    topMode === "global" && globalSub === "joint" ? "Joint" :
    "Personal";
  const usageFilter = usageParam && VALID_USAGES.has(usageParam) ? usageParam : cookieUsage;

  let monthStart: string | null = null;
  let monthEnd: string | null = null;
  if (month && /^\d{4}-\d{2}$/.test(month)) {
    const [y, m] = month.split("-").map(Number);
    monthStart = `${y}-${String(m!).padStart(2, "0")}-01`;
    const next = new Date(y!, m!, 1);
    monthEnd = `${next.getFullYear()}-${String(next.getMonth() + 1).padStart(2, "0")}-01`;
  }

  let tagIds: string[] | null = null;
  if (tagFilter) {
    const { data: tagTxRows } = await supabase
      .from("transaction_tags")
      .select("transaction_id")
      .eq("tag_id", tagFilter);
    tagIds = (tagTxRows ?? []).map((r: { transaction_id: string }) => r.transaction_id);
  }

  const all: Array<Record<string, unknown>> = [];

  for (let offset = 0; ; offset += PAGE) {
    let dbq = supabase
      .from("transactions")
      .select("date,account,payee,usage,category,exclusion,amount,status,reviewed");

    if (showExcluded) {
      dbq = dbq.eq("exclusion", true);
    } else if (!showAll) {
      dbq = dbq.eq("exclusion", false).eq("is_split_parent", false).eq("usage", usageFilter);
    }
    if (category) {
      dbq = dbq.eq("category", category);
    } else if (showUncategorized) {
      dbq = dbq.or("category.eq.NA,category.is.null");
    }
    if (monthStart && monthEnd) dbq = dbq.gte("date", monthStart).lt("date", monthEnd);
    if (account) dbq = dbq.eq("account", account);
    if (searchTerm) dbq = dbq.ilike("payee", `%${searchTerm}%`);
    if (status_f === "pending") dbq = dbq.eq("status", "Pending");
    else if (status_f === "cleared") dbq = dbq.or("status.is.null,status.neq.Pending");
    if (reviewed_f === "yes") dbq = dbq.eq("reviewed", true);
    else if (reviewed_f === "no") dbq = dbq.or("reviewed.is.null,reviewed.eq.false");
    if (amount_f === "pos") dbq = dbq.gt("amount", 0);
    else if (amount_f === "neg") dbq = dbq.lt("amount", 0);
    if (tagIds !== null) {
      if (tagIds.length === 0) break;
      dbq = dbq.in("id", tagIds);
    }
    // Secondary sort on id keeps pages stable — date alone isn't unique,
    // so pages could overlap/skip rows without it.
    dbq = dbq
      .order("date", { ascending: false })
      .order("id", { ascending: true })
      .range(offset, offset + PAGE - 1);

    const { data, error } = await dbq;
    // A query error must fail the request — breaking here silently truncated the CSV.
    if (error) return new NextResponse(`Export failed: ${error.message}`, { status: 500 });
    if (!data || data.length === 0) break;
    all.push(...(data as Array<Record<string, unknown>>));
    if (data.length < PAGE) break;
  }

  const header = ["Date", "Account", "Payee", "Category", "Usage", "Amount", "Status", "Reviewed", "Excluded"];
  const rows = all.map((t) => [
    String(t.date ?? ""),
    String(t.account ?? ""),
    String(t.payee ?? ""),
    t.category && t.category !== "NA" ? String(t.category) : "",
    String(t.usage ?? ""),
    Number(t.amount).toFixed(2),
    String(t.status ?? ""),
    t.reviewed ? "Yes" : "No",
    t.exclusion ? "Yes" : "No",
  ]);

  const csv = [header, ...rows]
    .map((r) => r.map((c) => `"${c.replace(/"/g, '""')}"`).join(","))
    .join("\n");

  const filename = `personal-transactions${month ? `-${month}` : ""}.csv`;
  return new NextResponse(csv, {
    headers: {
      "Content-Type": "text/csv;charset=utf-8;",
      "Content-Disposition": `attachment; filename="${filename}"`,
    },
  });
}
