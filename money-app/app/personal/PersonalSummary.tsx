import { cache } from "react";
import { createClient } from "@/lib/supabase/server";
import { BASE_PERSONS, PERSON_LABELS, type Person } from "@/lib/person";
import { getPreferences } from "@/lib/preferences";
import { scopesForPerson } from "@/lib/debt";
import { isHelocAccount } from "@/lib/heloc";
import { isInterestTracking, netWorthOwnersForPerson, plaidAssetOwner, propertyAssetRows, vehicleAssetRows } from "@/lib/net-worth";
import { todayLocalISO } from "@/lib/date-utils";
import { AddBalanceModal } from "./AddBalanceModal";
import { NetWorthHeroCard } from "@/components/NetWorthHeroCard";

type Balance = {
  owner: Person;
  kind: "asset" | "debt";
  amount: number;
  name: string;
};

function totals(rows: Balance[]) {
  const assets = rows.filter((b) => b.kind === "asset").reduce((s, b) => s + b.amount, 0);
  const debts = rows.filter((b) => b.kind === "debt").reduce((s, b) => s + b.amount, 0);
  return { assets, debts, net: assets - debts };
}

function fmtSnapshotDate(dateStr: string): string {
  const [yyyy, mm] = dateStr.split("-");
  const labels = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
  return `${labels[parseInt(mm, 10) - 1]} '${yyyy.slice(2)}`;
}


export async function PersonalSummary({ person, sinceDate, helocExcluded = false }: { person: Person; sinceDate?: string | null; helocExcluded?: boolean }) {
  const d = await loadPersonalSummary(person, sinceDate ?? null, helocExcluded);
  if (!d) return null;
  return (
    <NetWorthHeroCard
      title={d.title}
      net={d.net}
      assets={d.assets}
      debts={d.debts}
      lines={d.lines}
      delta={d.delta}
      priorValue={d.priorValue}
      chartData={d.chartData}
      action={<AddBalanceModal defaultOwner={person} />}
    />
  );
}

/** Just the net worth figure, for the Overview's Net Worth card. Same numbers
 *  as <PersonalSummary> (one load per request, shared). */
export async function PersonalNetWorthValue({ person, sinceDate, helocExcluded = false }: { person: Person; sinceDate?: string | null; helocExcluded?: boolean }) {
  const d = await loadPersonalSummary(person, sinceDate ?? null, helocExcluded);
  if (!d) return <>—</>;
  return <>{`${d.net < 0 ? "−" : ""}$${fmtWhole(Math.abs(d.net))}`}</>;
}

/** The plain-words line under that figure: how it moved since the period began. */
export async function PersonalNetWorthChange({ person, sinceDate, helocExcluded = false }: { person: Person; sinceDate?: string | null; helocExcluded?: boolean }) {
  const d = await loadPersonalSummary(person, sinceDate ?? null, helocExcluded);
  if (!d) return null;
  if (d.delta === null || Math.round(d.delta) === 0) {
    return <>{`Own $${fmtWhole(d.assets)} · owe $${fmtWhole(d.debts)}`}</>;
  }
  return <>{`${d.delta > 0 ? "Up" : "Down"} $${fmtWhole(Math.abs(d.delta))} this period`}</>;
}

function fmtWhole(n: number) {
  return Math.round(n).toLocaleString("en-US");
}

/**
 * Starts loading the card before the page that holds it has finished its own
 * work. A server component nested in a page only begins once the page returns,
 * so on the Personal overview this card's queries used to wait for every one
 * of the page's queries first. Call it with the same three values the page
 * then passes to <PersonalSummary>: the work is shared per request, so the
 * card picks up the load already in flight instead of starting a second one.
 */
export function preloadPersonalSummary(person: Person, sinceDate: string | null | undefined, helocExcluded: boolean): void {
  // The card awaits the same promise and reports any failure itself; this
  // only keeps an early failure from also showing up as an unhandled one.
  loadPersonalSummary(person, sinceDate ?? null, helocExcluded).catch(() => {});
}

const loadPersonalSummary = cache(async (person: Person, sinceDate: string | null, helocExcluded: boolean) => {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return null;

  const { hideHiddenAccounts } = await getPreferences();

  const isCombined = person === "combined";
  const isAll = person === "all";
  // The `section` column is legacy bucket-by-naming-convention; `owner` is
  // the source of truth now. We filter section only to drop business
  // accounts (section='BUSINESS'); the LC/CM/JM split happens downstream via
  // the per-owner `visible` filter. Must include BOTH 'PERSONAL' and
  // 'LENNON COURT' — the Rental Property asset sits under section='LENNON
  // COURT', so a 'PERSONAL'-only filter silently dropped it from the Rental
  // net-worth assets total.
  const sectionFilter = ["PERSONAL", "LENNON COURT"];

  const priorQuery = isCombined || isAll
    ? Promise.resolve({ data: null })
    : sinceDate
    ? supabase
        .from("net_worth_snapshots")
        .select("net_worth")
        .eq("user_id", user.id)
        .eq("person", person)
        .lte("snapshot_date", sinceDate)
        .order("snapshot_date", { ascending: false })
        .limit(1)
        .maybeSingle()
    : supabase
        .from("net_worth_snapshots")
        .select("net_worth")
        .eq("user_id", user.id)
        .eq("person", person)
        .order("snapshot_date", { ascending: true })
        .limit(1)
        .maybeSingle();

  // Real-estate person tags follow the same tab hierarchy as the net-worth
  // owner filter further down: joint household properties show in CM and JM
  // (their two co-owners) plus in P and Joint.
  const personsToInclude =
    isAll
      ? ["chris", "jamie", "joint", "lennon"]
      : person === "joint"
      ? ["chris", "jamie", "joint"]
      : isCombined
      ? ["chris", "lennon", "joint"]
      : person === "lennon"
      ? ["lennon"]
      : [person, "joint"];

  // Debts come from `debt_accounts` (canonical source, same as /personal/debt
  // page) so net worth and the debt page never disagree. The debt page
  // auto-syncs plaid liabilities into `debt_accounts`, so plaid-backed credit
  // cards / loans are still included — we just skip them in the plaid query
  // below to avoid double-counting.
  //
  // LC debts are stored as `scope='joint' + section='Lennon Court'` (until the
  // CHECK constraint accepts scope='lennon' directly). Tab routing folds both
  // signals together — same pattern as /personal/page.tsx:
  //   LC      → scope='lennon' OR section='Lennon Court'
  //   P/Joint → scope IN (...) OR section='Lennon Court'
  //   CM, JM  → scope IN (...) AND section IS NULL/non-LC  (LC stays out)
  const debtScopes = scopesForPerson(person);
  const debtQuery =
    person === "lennon"
      ? supabase
          .from("debt_accounts")
          .select("name, balance, scope, section")
          .eq("user_id", user.id)
          .or("scope.eq.lennon,section.eq.Lennon Court")
      : isCombined || isAll || person === "joint"
      ? supabase
          .from("debt_accounts")
          .select("name, balance, scope, section")
          .eq("user_id", user.id)
          .or(`scope.in.(${debtScopes.join(",")}),section.eq.Lennon Court`)
      : supabase
          .from("debt_accounts")
          .select("name, balance, scope, section")
          .eq("user_id", user.id)
          .in("scope", debtScopes)
          .or("section.is.null,section.neq.Lennon Court");

  const [manualRes, plaidRes, debtRes, { data: snapData }, { data: priorSnap }, realEstateRes, vehicleRes] =
    await Promise.all([
      // Every owner: the tab filter below narrows the rows, and the Vehicles
      // rule needs every hand-entered label to avoid counting a car twice.
      supabase
        .from("personal_balances")
        .select("owner,kind,amount,label")
        .eq("user_id", user.id),
      isCombined || isAll
        ? (() => {
            let q = supabase
              .from("plaid_accounts")
              .select("name, type, subtype, current_balance, owner, section")
              .eq("user_id", user.id)
              .eq("is_excluded", false)
              .not("type", "in", "(credit,loan)")
              .in("section", ["PERSONAL", "LENNON COURT"]);
            if (hideHiddenAccounts) q = q.eq("is_hidden", false);
            return q;
          })()
        : (() => {
            let q = supabase
              .from("plaid_accounts")
              .select("name, type, subtype, current_balance, owner, section")
              .eq("user_id", user.id)
              .eq("is_excluded", false)
              .not("type", "in", "(credit,loan)")
              .in("section", sectionFilter)
              .or(`owner.in.(${personsToInclude.join(",")}),owner.is.null`);
            if (hideHiddenAccounts) q = q.eq("is_hidden", false);
            return q;
          })(),
      debtQuery,
      isCombined || isAll
        ? Promise.resolve({ data: [] })
        : supabase
            .from("net_worth_snapshots")
            .select("snapshot_date, net_worth")
            .eq("user_id", user.id)
            .eq("person", person)
            // Newest first: the chart keeps the last 12 months, so an
            // ascending limit would freeze it once 366 daily snapshots exist.
            .order("snapshot_date", { ascending: false })
            .limit(366),
      priorQuery,
      supabase
        .from("real_estate")
        .select("id, person, current_value, nickname, address")
        .eq("user_id", user.id)
        .in("person", personsToInclude),
      supabase
        .from("vehicles")
        .select("id, person, name, model, current_value")
        .eq("user_id", user.id),
    ]);
  const manualData = manualRes.data;
  const plaidData = plaidRes.data;
  const debtData = debtRes.data;
  const realEstateData = realEstateRes.data;
  // A failed read would otherwise land in history as a real $0 (Jamie's
  // 08/15/2026 snapshot saved $0 of debt), so it blocks today's snapshot.
  const anyReadFailed = [manualRes, plaidRes, debtRes, realEstateRes, vehicleRes].some((r) => r.error);

  const manualRows: Balance[] = (manualData ?? []).map((r) => ({
    owner: r.owner as Person,
    kind: r.kind as "asset" | "debt",
    amount: Number(r.amount),
    name: (r as { label?: string | null }).label ?? "Manual entry",
  }));

  // Respect the per-account `owner` tag (set via AccountOwnerToggle). Fall
  // back to a section-based default when unset: LENNON COURT accounts are
  // implicitly Lennon-owned, PERSONAL accounts are implicitly joint between
  // CM and JM. This is what makes the visible filter below correctly exclude
  // e.g. an LC-tagged TD Bank mortgage from CM's net worth.
  // Interest-tracking accounts (e.g. cumulative interest paid on a loan held
  // elsewhere) aren't real assets — see /personal/accounts, which excludes
  // them from its net-worth total the same way.
  const plaidAssets = (plaidData ?? []).filter((a) => !isInterestTracking(a));
  const plaidRows: Balance[] = plaidAssets.map((a) => ({
    owner: plaidAssetOwner(a) as Person,
    kind: "asset" as const,
    amount: Number(a.current_balance ?? 0),
    name: (a as { name?: string | null }).name ?? "Account",
  }));

  // The HELOC switch (Rental / Personal tabs) is a view: rows it hides are
  // marked, not dropped, so the saved snapshot below stays the full figure.
  const helocSwitchApplies = helocExcluded && (person === "lennon" || person === "combined");
  // debt_accounts.scope maps 1:1 to Person, EXCEPT section='Lennon Court' is
  // the LC marker that overrides scope (LC mortgages are stored as
  // scope='joint' + section='Lennon Court' — without this override they'd
  // leak into CM/JM via owner='joint').
  const debtRows: (Balance & { helocHidden?: boolean })[] = ((debtData ?? []) as Array<Record<string, unknown>>)
    .map((r) => {
      const section = (r as { section?: string | null }).section ?? null;
      const scope = String(r.scope ?? "joint");
      const owner: Person = section === "Lennon Court" ? "lennon" : (scope as Person);
      const name = String(r.name ?? "Debt account");
      return {
        owner,
        kind: "debt" as const,
        amount: Number(r.balance ?? 0),
        name,
        helocHidden: helocSwitchApplies && isHelocAccount(name),
      };
    });

  const realEstateRows: Balance[] = propertyAssetRows(
    ((realEstateData ?? []) as Array<{ id: string; person: string | null; current_value: number | null; nickname: string | null; address: string | null }>),
    plaidAssets,
  ).map((r) => ({ owner: r.owner as Person, kind: "asset" as const, amount: r.amount, name: r.name }));

  const vehicleRows: Balance[] = vehicleAssetRows(
    (vehicleRes.data ?? []) as Array<{ id: string; person: string | null; name: string | null; model: string | null; current_value: number | null }>,
    manualRows.filter((r) => r.kind === "asset").map((r) => ({ owner: r.owner, label: r.name })),
  ).map((r) => ({ owner: r.owner as Person, kind: "asset" as const, amount: r.amount, name: r.name }));

  const allRows: (Balance & { helocHidden?: boolean })[] = [...manualRows, ...plaidRows, ...debtRows, ...realEstateRows, ...vehicleRows];
  // Tab routing for net worth — same hierarchy as transactions / debt:
  //   CM    → chris + joint    (joint = shared household, visible in CM)
  //   LC    → lennon
  //   P     → chris + lennon + joint    (CM + LC)
  //   JM    → jamie + joint    (joint visible in JM too)
  //   Joint → chris + jamie + joint
  //   Total → everyone
  // (netWorthOwnersForPerson — the Accounts page filters by the same rule.)
  const tabOwners: Set<string> = netWorthOwnersForPerson(person) ?? new Set(BASE_PERSONS);
  const tabRows = allRows.filter((b) => tabOwners.has(b.owner));
  const visible = tabRows.filter((b) => !b.helocHidden);

  const full = totals(tabRows);
  const summary = totals(visible);
  // What the HELOC switch adds back. History is saved without the switch, so
  // the chart and the change badge shift by it to compare like with like.
  const helocShift = summary.net - full.net;

  const today = todayLocalISO();
  if (!isCombined && !isAll && !anyReadFailed) {
    await supabase.from("net_worth_snapshots").upsert(
      { user_id: user.id, person, snapshot_date: today, net_worth: full.net, assets: full.assets, debts: full.debts },
      { onConflict: "user_id,person,snapshot_date" }
    );
  }

  // Build chart: latest snapshot per month + today's value always included
  const byMonth = new Map<string, { date: string; value: number }>();
  for (const s of snapData ?? []) {
    const monthKey = s.snapshot_date.slice(0, 7);
    const cur = byMonth.get(monthKey);
    if (!cur || s.snapshot_date > cur.date) {
      byMonth.set(monthKey, { date: s.snapshot_date, value: Number(s.net_worth) + helocShift });
    }
  }
  // Ensure today is always in the chart (uses freshly computed value)
  const todayMonth = today.slice(0, 7);
  byMonth.set(todayMonth, { date: today, value: summary.net });

  const chartData = [...byMonth.values()]
    .sort((a, b) => a.date.localeCompare(b.date))
    .slice(-12)
    .map((s) => ({ month: fmtSnapshotDate(s.date), value: s.value }));

  const priorValue = priorSnap ? Number(priorSnap.net_worth) + helocShift : null;
  const delta = priorValue !== null ? summary.net - priorValue : null;

  return {
    title: isAll
      ? "Combined Net Worth"
      : person === "joint"
      ? "Joint Net Worth"
      : isCombined
      ? "CM + LC Net Worth"
      : `${PERSON_LABELS[person]}'s Net Worth`,
    net: summary.net,
    assets: summary.assets,
    debts: summary.debts,
    lines: visible.map((b) => ({ name: b.name, kind: b.kind, amount: b.amount, owner: b.owner })),
    delta,
    priorValue,
    chartData,
  };
});
