"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { fetchAllRows } from "@/lib/supabase/fetch-all";
import { getSelectedPerson, type Person } from "@/lib/person";
import { todayLocalISO } from "@/lib/date-utils";
import { periodKeyFor, periodsInYear, type Cadence } from "@/lib/benefits";

type BenefitPerson = "chris" | "jamie";

/** Which stored `person` values a given profile tab should show. Card
 *  benefits only ever belong to Chris or Jamie individually (no joint cards),
 *  so the aggregate tabs just union the two. */
function personsToShowFor(p: Person): BenefitPerson[] {
  if (p === "all" || p === "joint") return ["chris", "jamie"];
  if (p === "combined") return ["chris"];
  if (p === "lennon") return [];
  return p === "jamie" ? ["jamie"] : ["chris"];
}

/** Which person a NEW benefit/points entry gets tagged with, based on the tab it was added from. */
function creatorPersonFor(p: Person): BenefitPerson {
  return p === "jamie" ? "jamie" : "chris";
}

const STARTER_BENEFITS: Array<{
  card: string;
  name: string;
  amount: number;
  cadence: Cadence;
  enrollment_required: boolean;
  notes: string | null;
}> = [
  // Amex Personal Platinum — figures pulled from public 2026 benefit guides;
  // double-check against your actual card terms and edit anything that's off.
  { card: "Amex Personal Platinum", name: "Uber Cash", amount: 15, cadence: "monthly", enrollment_required: true, notes: "$15/mo (Dec is $35) for Uber rides/Eats in the U.S. — add card in Uber app." },
  { card: "Amex Personal Platinum", name: "Digital Entertainment Credit", amount: 20, cadence: "monthly", enrollment_required: true, notes: "$240/yr split monthly — Disney+, Hulu, ESPN+, NYT, WSJ, Peacock." },
  { card: "Amex Personal Platinum", name: "Hotel Credit (FHR / Hotel Collection)", amount: 100, cadence: "semiannual", enrollment_required: false, notes: "Prepaid 2+ night bookings via Amex Travel." },
  { card: "Amex Personal Platinum", name: "Airline Fee Credit", amount: 200, cadence: "annual", enrollment_required: true, notes: "Pick one qualifying airline; covers bags/inflight, not airfare." },
  { card: "Amex Personal Platinum", name: "CLEAR Plus Credit", amount: 189, cadence: "annual", enrollment_required: false, notes: "Covers CLEAR annual membership." },
  { card: "Amex Personal Platinum", name: "Equinox Credit", amount: 300, cadence: "annual", enrollment_required: true, notes: "Active Equinox membership required." },
  { card: "Amex Personal Platinum", name: "Walmart+ Credit", amount: 155, cadence: "annual", enrollment_required: true, notes: "Covers Walmart+ monthly membership." },
  { card: "Amex Personal Platinum", name: "Uber One Credit", amount: 10, cadence: "monthly", enrollment_required: true, notes: "Up to $120/yr toward an auto-renewing Uber One membership." },
  { card: "Amex Personal Platinum", name: "Global Entry / TSA PreCheck", amount: 100, cadence: "once", enrollment_required: false, notes: "Reimburses application fee; resets every ~4-5 years." },
  // Amex Business Platinum (Chris's — used personally, so it lives on his tab)
  { card: "Amex Business Platinum", name: "Wireless Credit", amount: 10, cadence: "monthly", enrollment_required: true, notes: "Up to $120/yr toward a U.S. wireless carrier bill." },
  { card: "Amex Business Platinum", name: "Indeed Credit", amount: 90, cadence: "quarterly", enrollment_required: true, notes: "Up to $360/yr for Indeed job postings." },
  { card: "Amex Business Platinum", name: "Hilton Credit", amount: 50, cadence: "quarterly", enrollment_required: true, notes: "Up to $200/yr for prepaid Hilton stays." },
  { card: "Amex Business Platinum", name: "Hotel Credit (FHR / Hotel Collection)", amount: 300, cadence: "semiannual", enrollment_required: true, notes: "Prepaid 2+ night bookings via Amex Travel." },
  { card: "Amex Business Platinum", name: "Airline Fee Credit", amount: 200, cadence: "annual", enrollment_required: true, notes: "Pick one qualifying airline; covers bags/inflight, not airfare." },
  { card: "Amex Business Platinum", name: "Dell Technologies Credit", amount: 150, cadence: "annual", enrollment_required: true, notes: "Plus a further $1,000 credit after $5,000+ spent with Dell in the year." },
  { card: "Amex Business Platinum", name: "Adobe Credit", amount: 250, cadence: "annual", enrollment_required: true, notes: "Requires $600+ Adobe spend to unlock." },
  { card: "Amex Business Platinum", name: "ChatGPT Business Credit", amount: 25, cadence: "monthly", enrollment_required: true, notes: "Covers a ChatGPT Business/Team subscription, credited monthly." },
  { card: "Amex Business Platinum", name: "CLEAR Plus Credit", amount: 219, cadence: "annual", enrollment_required: true, notes: "Covers CLEAR annual membership." },
  { card: "Amex Business Platinum", name: "Global Entry / TSA PreCheck", amount: 120, cadence: "once", enrollment_required: false, notes: "Reimburses application fee; resets every ~4 years." },
];

export type PeriodEntry = {
  usage_id: string;
  period_key: string;
  period_end: string | null;
  used: boolean;
  used_at: string | null;
  is_current: boolean;
};

export type BenefitRow = {
  id: string;
  card: string;
  name: string;
  amount: number;
  cadence: Cadence;
  enrollment_required: boolean;
  notes: string | null;
  sort_order: number;
  periods: PeriodEntry[];
};

export type PointsEntry = {
  id: string;
  program: string;
  balance: number;
  note: string | null;
  recorded_at: string;
};

/** Seeds the researched starter list the first time Chris's tab has zero benefits defined. */
async function ensureSeeded(
  supabase: Awaited<ReturnType<typeof createClient>>,
  userId: string,
) {
  const { count } = await supabase
    .from("card_benefits")
    .select("id", { count: "exact", head: true })
    .eq("user_id", userId)
    .eq("person", "chris");
  if (count && count > 0) return;

  await supabase.from("card_benefits").insert(
    STARTER_BENEFITS.map((b, i) => ({
      user_id: userId,
      person: "chris" as const,
      card: b.card,
      name: b.name,
      amount: b.amount,
      cadence: b.cadence,
      enrollment_required: b.enrollment_required,
      notes: b.notes,
      sort_order: (i + 1) * 10,
    })),
  );
}

/** Ensures a card_benefit_usage row exists for every period of `year` for every active benefit. */
async function ensureYearPeriodsGenerated(
  supabase: Awaited<ReturnType<typeof createClient>>,
  userId: string,
  year: number,
) {
  const { data: benefits } = await supabase
    .from("card_benefits")
    .select("id, cadence")
    .eq("user_id", userId)
    .eq("active", true);
  if (!benefits || benefits.length === 0) return;

  // Every page: a row per benefit per period adds up over the years, and one
  // read stops at 1,000 — then periods looked missing and ticks did nothing.
  const { data: existing } = await fetchAllRows<{ benefit_id: string; period_key: string }>((from, to) =>
    supabase
      .from("card_benefit_usage")
      .select("benefit_id, period_key")
      .eq("user_id", userId)
      .order("id", { ascending: true })
      .range(from, to),
  );
  const have = new Set((existing ?? []).map((r) => `${r.benefit_id}|${r.period_key}`));

  const toInsert: Array<{ user_id: string; benefit_id: string; period_key: string; period_end: string | null }> = [];
  for (const b of benefits) {
    for (const p of periodsInYear(year, b.cadence as Cadence)) {
      const dedupeKey = `${b.id}|${p.period_key}`;
      if (have.has(dedupeKey)) continue;
      have.add(dedupeKey);
      toInsert.push({ user_id: userId, benefit_id: b.id, period_key: p.period_key, period_end: p.period_end });
    }
  }

  if (toInsert.length > 0) {
    await supabase.from("card_benefit_usage").insert(toInsert);
  }
}

export async function loadBenefits(): Promise<{ rows: BenefitRow[]; points: PointsEntry[] }> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) throw new Error("Unauthorized");

  const person = await getSelectedPerson();
  const todayIso = todayLocalISO();
  const year = Number(todayIso.slice(0, 4));

  await ensureSeeded(supabase, user.id);
  await ensureYearPeriodsGenerated(supabase, user.id, year);

  const showPersons = personsToShowFor(person);
  let benefits: Array<{ id: string; card: string; name: string; amount: number; cadence: string; enrollment_required: boolean; notes: string | null; sort_order: number | null }> = [];
  if (showPersons.length > 0) {
    const { data } = await supabase
      .from("card_benefits")
      .select("id, card, name, amount, cadence, enrollment_required, notes, sort_order")
      .eq("user_id", user.id)
      .eq("active", true)
      .in("person", showPersons)
      .order("sort_order", { ascending: true });
    benefits = data ?? [];
  }

  const benefitIds = benefits.map((b) => b.id);
  let usageRows: Array<{ id: string; benefit_id: string; period_key: string; period_end: string | null; used: boolean; used_at: string | null }> = [];
  if (benefitIds.length > 0) {
    const { data } = await fetchAllRows<{ id: string; benefit_id: string; period_key: string; period_end: string | null; used: boolean; used_at: string | null }>((from, to) =>
      supabase
        .from("card_benefit_usage")
        .select("id, benefit_id, period_key, period_end, used, used_at")
        .eq("user_id", user.id)
        .in("benefit_id", benefitIds)
        .order("id", { ascending: true })
        .range(from, to),
    );
    usageRows = data ?? [];
  }

  const rows: BenefitRow[] = benefits.map((b) => {
    const cadence = b.cadence as Cadence;
    const currentKey = periodKeyFor(todayIso, cadence);
    const wantedPeriods = periodsInYear(year, cadence);
    const usageForBenefit = usageRows.filter((u) => u.benefit_id === b.id);
    const periods: PeriodEntry[] = wantedPeriods.map((wp) => {
      const u = usageForBenefit.find((x) => x.period_key === wp.period_key);
      return {
        usage_id: u?.id ?? "",
        period_key: wp.period_key,
        period_end: u?.period_end ?? wp.period_end,
        used: !!u?.used,
        used_at: u?.used_at ?? null,
        is_current: wp.period_key === currentKey,
      };
    });
    return {
      id: b.id,
      card: b.card,
      name: b.name,
      amount: Number(b.amount),
      cadence,
      enrollment_required: !!b.enrollment_required,
      notes: b.notes,
      sort_order: b.sort_order ?? 0,
      periods,
    };
  });

  let points: PointsEntry[] = [];
  if (showPersons.length > 0) {
    const { data: pointsRows } = await supabase
      .from("points_balances_log")
      .select("id, program, balance, note, recorded_at")
      .eq("user_id", user.id)
      .in("person", showPersons)
      .order("recorded_at", { ascending: false })
      .order("created_at", { ascending: false })
      .limit(20);
    points = (pointsRows ?? []).map((p) => ({
      id: p.id,
      program: p.program,
      balance: Number(p.balance),
      note: p.note,
      recorded_at: p.recorded_at,
    }));
  }

  return { rows, points };
}

export async function toggleBenefitUsed(usageId: string, used: boolean) {
  if (!usageId) return;
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) throw new Error("Unauthorized");

  await supabase
    .from("card_benefit_usage")
    .update({ used, used_at: used ? new Date().toISOString() : null })
    .eq("id", usageId)
    .eq("user_id", user.id);

  revalidatePath("/personal/benefits");
}

export type BenefitInput = {
  card: string;
  name: string;
  amount: number;
  cadence: Cadence;
  enrollment_required: boolean;
  notes: string | null;
};

export async function createBenefit(input: BenefitInput) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) throw new Error("Unauthorized");

  const card = input.card.trim();
  const name = input.name.trim();
  if (!card || !name) throw new Error("Card and benefit name are required");

  const person = creatorPersonFor(await getSelectedPerson());

  const { data: maxRow } = await supabase
    .from("card_benefits")
    .select("sort_order")
    .eq("user_id", user.id)
    .order("sort_order", { ascending: false })
    .limit(1)
    .maybeSingle();
  const sort_order = ((maxRow?.sort_order as number) ?? 0) + 10;

  await supabase.from("card_benefits").insert({
    user_id: user.id,
    person,
    card,
    name,
    amount: Math.abs(input.amount) || 0,
    cadence: input.cadence,
    enrollment_required: !!input.enrollment_required,
    notes: input.notes?.trim() || null,
    sort_order,
  });

  revalidatePath("/personal/benefits");
}

export async function updateBenefit(id: string, input: BenefitInput) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) throw new Error("Unauthorized");

  const card = input.card.trim();
  const name = input.name.trim();
  if (!card || !name) throw new Error("Card and benefit name are required");

  await supabase
    .from("card_benefits")
    .update({
      card,
      name,
      amount: Math.abs(input.amount) || 0,
      cadence: input.cadence,
      enrollment_required: !!input.enrollment_required,
      notes: input.notes?.trim() || null,
      updated_at: new Date().toISOString(),
    })
    .eq("id", id)
    .eq("user_id", user.id);

  revalidatePath("/personal/benefits");
}

export async function deleteBenefit(id: string) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) throw new Error("Unauthorized");

  await supabase.from("card_benefits").update({ active: false }).eq("id", id).eq("user_id", user.id);

  revalidatePath("/personal/benefits");
}

export async function logPointsBalance(program: string, balance: number, note: string | null) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) throw new Error("Unauthorized");
  if (!Number.isFinite(balance) || balance < 0) throw new Error("Enter a valid points balance");

  const person = creatorPersonFor(await getSelectedPerson());

  await supabase.from("points_balances_log").insert({
    user_id: user.id,
    person,
    program: program.trim() || "Amex Membership Rewards",
    balance: Math.round(balance),
    note: note?.trim() || null,
    recorded_at: todayLocalISO(),
  });

  revalidatePath("/personal/benefits");
}
