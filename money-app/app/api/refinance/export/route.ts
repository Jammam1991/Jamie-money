import { NextRequest, NextResponse } from "next/server";
import { authenticateRequest } from "@/lib/api-auth";
import { jsonError, resolveUserId } from "@/lib/api-helpers";
import { loadPlannerAccounts } from "@/lib/refinance-accounts";
import { EMPTY_PLAN, sanitizePlan } from "@/lib/refinance-plan";
import { planFuture } from "@/lib/refinance-future";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// GET /api/refinance/export
//
// Read-only: where every household debt stands once the saved Refinance &
// Payoff plan's waves have landed (see lib/refinance-future). Same session /
// api-key dual auth as /api/debt/export, for external apps (jamie-money) to
// read with an API key.
//
// Returns:
//   asOf      — today, the day the run starts from
//   date      — the last wave's date, when "after the waves" is read. Null when
//               the plan has no waves still to come; `debts` is then today's.
//   waves     — the waves counted, oldest first. Each carries its id, source,
//               `payments` (what it pays, debt by debt: { debtId, amount,
//               full, toDebtId }) and `loan` (a loan wave's new debt and the
//               size it starts at), so a reader can switch waves on and off.
//   debts     — every open debt with a balance today: { id, balance } on `date`.
//               Ids are Money App's debt account ids, the same ones
//               /api/debt/export sends.
//   newLoans  — debts the plan's loan waves take on, with their balance on
//               `date`. Money App books these as Chris's.
export async function GET(req: NextRequest) {
  const auth = await authenticateRequest(req);
  if (!auth.ok) return auth.response;

  const userId = await resolveUserId(auth, req);
  if (userId instanceof NextResponse) return userId;

  const [accounts, planRow] = await Promise.all([
    loadPlannerAccounts(auth.supabase, userId),
    auth.supabase.from("refinance_plans").select("plan").eq("user_id", userId).maybeSingle(),
  ]);
  if (planRow.error) return jsonError(planRow.error.message, 500);

  const plan = planRow.data?.plan ? sanitizePlan(planRow.data.plan) : EMPTY_PLAN;
  return NextResponse.json(planFuture(accounts, plan));
}
