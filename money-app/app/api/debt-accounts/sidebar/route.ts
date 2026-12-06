import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { getSelectedPerson } from "@/lib/person";
import { getGlobalSub } from "@/lib/view";
import { expiringPromoTiers, rateTiersFromJson, scopesForPerson } from "@/lib/debt";
import { todayLocalISO } from "@/lib/date-utils";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** How far ahead the Debt badge looks — same window as the debt page's promo banner. */
const PROMO_ALERT_DAYS = 60;

/** One promo rate running out soon, as the Debt badge's hover text lists it (Sidebar.tsx has the same shape). */
type PromoAlert = {
  name: string;
  /** null for a whole-card intro rate (no separate balance for it). */
  balance: number | null;
  apr: number | null;
  endsOn: string;
};

export async function GET(req: Request) {
  const url = new URL(req.url);
  const mode = url.searchParams.get("mode") ?? "personal";

  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ accounts: [] });

  const base = supabase
    .from("debt_accounts")
    .select("id, name, balance, type, intro_rate, intro_rate_expires, rate_tiers")
    .eq("user_id", user.id);

  let query;
  if (mode === "business") {
    query = base.in("scope", ["business"]);
  } else if (mode === "global") {
    // Follow the Global sub-tab, as /global/debt does — listing everyone's
    // debts under "Jamie only" led to cards whose page then 404'd.
    const globalSub = await getGlobalSub();
    query = base.in(
      "scope",
      globalSub === "chrisonly" ? ["chris", "lennon", "business"]
        : globalSub === "jamie" ? ["jamie"]
        : ["chris", "jamie", "joint", "business", "lennon"],
    );
  } else {
    const person = await getSelectedPerson();
    const scopes = scopesForPerson(person);
    if (person === "lennon") {
      query = base.or("scope.eq.lennon,section.eq.Lennon Court");
    } else if (person === "combined" || person === "joint") {
      query = base.or(`scope.in.(${scopes.join(",")}),section.eq.Lennon Court`);
    } else {
      // CM/JM: exclude joint accounts that carry a section tag (those belong to LC/Real Estate)
      query = base.or(`scope.eq.${person},and(scope.eq.joint,section.is.null)`);
    }
  }

  const { data } = await query;
  // A to Z within each group, so a card is found by name rather than hunted
  // for in a list that reshuffled every time a balance moved. Ignores case:
  // Plaid names come in ALL CAPS ("JPMCB CARD") next to "Barclays View®".
  const rows = (data ?? []).sort((a, b) =>
    String(a.name ?? "").localeCompare(String(b.name ?? ""), "en", { sensitivity: "base", numeric: true }),
  );

  // Promo rates running out within 60 days, Pacific dates (a UTC "today" flips
  // to tomorrow at 4-5pm and dropped a promo ending today a few hours early).
  const todayStr = todayLocalISO();
  const cutoff = new Date(`${todayStr}T00:00:00Z`);
  cutoff.setUTCDate(cutoff.getUTCDate() + PROMO_ALERT_DAYS);
  const cutoffStr = cutoff.toISOString().slice(0, 10);

  // Same accounts as the menu, so the badge follows the side / person / Global
  // sub-tab being shown — it used to read every debt the user has, so a
  // personal card's promo lit up the Business sidebar too. Open balances only,
  // the same set the debt page's promo banner looks at. Rate tiers are a jsonb
  // array on debt_accounts (there is no tier table), so one read covers both
  // kinds of promo. A card counts once even with two promos running out; the
  // hover text lists each one.
  const promoAlerts: PromoAlert[] = [];
  let promoAlertCount = 0;
  for (const r of rows) {
    if (!(Number(r.balance) > 0)) continue;
    const found: PromoAlert[] = [];
    const intro = (r.intro_rate_expires as string | null)?.slice(0, 10) ?? null;
    if (intro && intro >= todayStr && intro <= cutoffStr) {
      found.push({
        name: String(r.name ?? ""),
        balance: null,
        apr: r.intro_rate == null ? null : Number(r.intro_rate),
        endsOn: intro,
      });
    }
    for (const t of expiringPromoTiers(rateTiersFromJson(r.rate_tiers), todayStr, cutoffStr)) {
      found.push({ name: String(r.name ?? ""), balance: t.balance, apr: t.apr, endsOn: t.promo_expires as string });
    }
    if (found.length > 0) {
      promoAlertCount++;
      promoAlerts.push(...found);
    }
  }
  promoAlerts.sort((a, b) => a.endsOn.localeCompare(b.endsOn));

  // The menu only needs these four; the rate fields stay server-side.
  const accounts = rows.map(({ id, name, balance, type }) => ({ id, name, balance, type }));

  return NextResponse.json({ accounts, promoAlertCount, promoAlerts });
}
