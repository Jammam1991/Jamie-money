// Challengers expected to convert into a regular membership in a given month,
// from the gym dashboard (GET /api/members/challengers). Used only by the P&L
// Budget's opt-in variable-income forecast (?forecast=sales) — see
// CHALLENGE_CONVERSIONS_CAT in lib/computeBusinessProjections.ts.
//
// A 6-week challenge started last month finishes this month, so the gym
// returns last month's NEW challengers, each marked pending / converted /
// dropped, plus the median monthly price an active adult member pays. Only the
// pending ones are expected: a converted challenger's membership charge is
// already in the Stripe numbers, and a dropped one isn't coming.

import { gymFetch } from "./gym-dashboard-auth";

export type Challenger = {
  name: string;
  startOn: string | null;
  plan: string | null;
  status: "pending" | "converted" | "dropped";
};

export type ChallengeConversions = {
  startedIn: string;
  pricePerConversion: number;
  challengers: Challenger[];
  /** pending challengers × pricePerConversion */
  expected: number;
};

export async function fetchChallengeConversions(month: string): Promise<ChallengeConversions | null> {
  try {
    const res = await gymFetch(`/api/members/challengers?month=${encodeURIComponent(month)}`, "challengers");
    if (!res) return null;
    const json = (await res.json()) as {
      startedIn?: string;
      pricePerConversion?: number;
      challengers?: Challenger[];
    };
    const challengers = Array.isArray(json.challengers) ? json.challengers : [];
    const price = Number(json.pricePerConversion) || 0;
    const pending = challengers.filter((c) => c.status === "pending").length;
    return {
      startedIn: json.startedIn ?? "",
      pricePerConversion: price,
      challengers,
      expected: Math.round(pending * price),
    };
  } catch {
    return null;
  }
}
