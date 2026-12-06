/**
 * The saved shape of a Refinance & Payoff plan.
 *
 * Stored as one jsonb document per user in `refinance_plans`. It comes back
 * from the database as untyped JSON that an older version of the app may have
 * written, so everything goes through `sanitizePlan` before it's trusted.
 */

import { isDebtScope, type DebtScope, type DebtSecuredBy } from "@/lib/debt";
import { DEFAULT_LOAN_APR, DEFAULT_LOAN_TERM, type Lump, type Wave } from "@/lib/refinance";
import { todayLocalISO } from "@/lib/date-utils";

/**
 * Who a debt belongs to, for planning purposes. Personal scopes are just the
 * scope; business debt splits by who personally signed for it, because "the
 * business owes it" and "Chris is on the hook if it goes bad" are different
 * facts and the second one is what decides whether it belongs in a plan.
 */
export type PlanOwner =
  | "chris"
  | "jamie"
  | "joint"
  | "lennon"
  | "business:chris"
  | "business:jamie"
  | "business:joint"
  | "business:none";

/** Canonical order every owner list is rendered and stored in. */
export const PLAN_OWNERS: PlanOwner[] = [
  "chris",
  "jamie",
  "joint",
  "lennon",
  "business:chris",
  "business:jamie",
  "business:joint",
  "business:none",
];

export const BUSINESS_OWNERS: PlanOwner[] = PLAN_OWNERS.filter((o) => o.startsWith("business:"));

export const PLAN_OWNER_LABEL: Record<PlanOwner, string> = {
  chris: "Chris",
  jamie: "Jamie",
  joint: "Joint",
  lennon: "Lennon",
  "business:chris": "Business · Chris secured",
  "business:jamie": "Business · Jamie secured",
  "business:joint": "Business · both secured",
  "business:none": "Business · unsecured",
};

/** Short form for chips and prose, where the card already says "Business". */
export const PLAN_OWNER_SHORT: Record<PlanOwner, string> = {
  chris: "Chris",
  jamie: "Jamie",
  joint: "Joint",
  lennon: "Lennon",
  "business:chris": "Biz · Chris",
  "business:jamie": "Biz · Jamie",
  "business:joint": "Biz · both",
  "business:none": "Biz · unsecured",
};

export function isPlanOwner(v: string): v is PlanOwner {
  return (PLAN_OWNERS as string[]).includes(v);
}

/** Which bucket a debt falls in. Business debt is keyed by its guarantor. */
export function planOwnerOf(scope: DebtScope, securedBy?: DebtSecuredBy | null): PlanOwner {
  if (scope !== "business") return scope;
  return `business:${securedBy ?? "none"}` as PlanOwner;
}

export type RefinancePlan = {
  waves: Wave[];
  lumps: Lump[];
  skipMortgages: boolean;
  skipAutoLoans: boolean;
  skipHeloc: boolean;
  /**
   * Whose debt the plan covers. Any combination — Chris alone, Chris + Joint,
   * either of those plus the business debt Chris personally secured, and so
   * on. An empty list means nothing is checked, which is a real (if temporary)
   * state, not "everyone".
   */
  owners: PlanOwner[];
  /**
   * Debts the auto-plan button is never allowed to touch. Manual assignment
   * still works on these — this only takes them out of the highest-rate-first
   * math, for a debt someone wants to keep control of by hand (Jamie's cards,
   * say) even though its rate would otherwise make it the first target.
   */
  autoPlanExcludedIds: string[];
  /**
   * Dollars of a debt's balance the auto-plan button won't dip into, keyed by
   * debt id. Auto-plan can still use whatever's above that floor. Ignored for
   * a debt that's also in `autoPlanExcludedIds` — fully excluded already
   * covers it.
   */
  autoPlanProtected: Record<string, number>;
  /**
   * Debts off-limits for this plan entirely — unlike `autoPlanExcludedIds`,
   * money can't land on these by hand either. Toggling one on clears any
   * lumps already assigned to it. The debt still exists and still counts in
   * what it costs today; it's just never a payoff target in this plan.
   */
  skippedDebtIds: string[];
};

/** The three waves Chris expects. Amounts start blank — he fills them in. */
export const DEFAULT_WAVES: Wave[] = [
  { id: "w1", label: "Wave 1", date: "2026-11-30", amount: 0, kind: "income", source: "other" },
  { id: "w2", label: "Wave 2", date: "2027-04-15", amount: 0, kind: "income", source: "other" },
  { id: "w3", label: "Wave 3", date: "2027-07-20", amount: 0, kind: "income", source: "other" },
];

export const EMPTY_PLAN: RefinancePlan = {
  waves: DEFAULT_WAVES,
  lumps: [],
  skipMortgages: true,
  skipAutoLoans: false,
  skipHeloc: false,
  owners: PLAN_OWNERS,
  autoPlanExcludedIds: [],
  autoPlanProtected: {},
  skippedDebtIds: [],
};

const WAVE_KINDS = new Set(["income", "asset", "loan"]);
const SOURCES = new Set([
  "refinance",
  "severance",
  "taxes",
  "medical",
  "savings",
  "asset_sale",
  "other",
]);

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function posNum(v: unknown, fallback = 0): number {
  const n = typeof v === "number" ? v : parseFloat(String(v ?? ""));
  return Number.isFinite(n) && n >= 0 ? n : fallback;
}

function date(v: unknown, fallback: string): string {
  const s = String(v ?? "");
  return DATE_RE.test(s) ? s : fallback;
}

/**
 * Owners the plan covers, read forward through two older shapes rather than
 * reset — resetting would silently widen a Chris-only plan to everyone.
 *
 * - `owners`: the current shape.
 * - `scopes`: a list of plain scopes, from before business split by guarantor.
 *   "business" there meant all of it, so it expands to every business bucket.
 * - `scope`: a single string, from before owners were a multi-select.
 */
function planOwners(o: Record<string, unknown>): PlanOwner[] {
  const expand = (scopes: DebtScope[]): PlanOwner[] => {
    const picked = new Set<PlanOwner>();
    for (const s of scopes) {
      if (s === "business") BUSINESS_OWNERS.forEach((b) => picked.add(b));
      else picked.add(s);
    }
    return PLAN_OWNERS.filter((owner) => picked.has(owner));
  };

  if (Array.isArray(o.owners)) {
    const picked = new Set(o.owners.map((v) => String(v)).filter(isPlanOwner));
    return PLAN_OWNERS.filter((owner) => picked.has(owner));
  }
  if (Array.isArray(o.scopes)) {
    return expand(o.scopes.map((v) => String(v)).filter(isDebtScope));
  }
  const legacy = String(o.scope ?? "all");
  return isDebtScope(legacy) ? expand([legacy]) : PLAN_OWNERS;
}

/** Coerce whatever came out of the database into a plan we can render. */
export function sanitizePlan(raw: unknown): RefinancePlan {
  if (!raw || typeof raw !== "object") return EMPTY_PLAN;
  const o = raw as Record<string, unknown>;

  const today = todayLocalISO(); // California's date, not UTC's

  const waves: Wave[] = Array.isArray(o.waves)
    ? o.waves
        .filter((w): w is Record<string, unknown> => !!w && typeof w === "object")
        .map((w, i) => {
          const kind = WAVE_KINDS.has(String(w.kind)) ? (String(w.kind) as Wave["kind"]) : "income";
          const wave: Wave = {
            id: String(w.id ?? `w${i + 1}`),
            label: String(w.label ?? `Wave ${i + 1}`),
            date: date(w.date, today),
            amount: posNum(w.amount),
            kind,
            source: SOURCES.has(String(w.source))
              ? (String(w.source) as Wave["source"])
              : "other",
          };
          if (kind === "loan") {
            wave.apr = posNum(w.apr, DEFAULT_LOAN_APR);
            wave.termMonths = Math.max(1, Math.round(posNum(w.termMonths, DEFAULT_LOAN_TERM)));
            if (typeof w.replacesDebtId === "string" && w.replacesDebtId) {
              wave.replacesDebtId = w.replacesDebtId;
            }
          }
          if (Array.isArray(w.excludedDebtIds)) {
            const ids = Array.from(
              new Set(w.excludedDebtIds.map((v) => String(v)).filter((v) => v !== "")),
            );
            if (ids.length) wave.excludedDebtIds = ids;
          }
          return wave;
        })
        .filter((w) => w.id !== "")
    : [];

  const waveIds = new Set(waves.map((w) => w.id));

  const lumps: Lump[] = Array.isArray(o.lumps)
    ? o.lumps
        .filter((l): l is Record<string, unknown> => !!l && typeof l === "object")
        .map((l) => {
          const waveId = String(l.waveId ?? "");
          const to = l.toDebtId == null ? null : String(l.toDebtId);
          return {
            debtId: String(l.debtId ?? ""),
            waveId,
            amount: posNum(l.amount),
            // Always the wave's date. Moving a wave used to leave its lumps
            // behind on the old date, paying debts before the money arrived.
            date: waves.find((w) => w.id === waveId)?.date ?? date(l.date, today),
            // A transfer into itself would be a no-op that reads as a real move.
            toDebtId: to && to !== String(l.debtId ?? "") ? to : null,
            full: typeof l.full === "boolean" ? l.full : false,
            locked: typeof l.locked === "boolean" ? l.locked : false,
          };
        })
        .filter((l) => l.debtId !== "" && waveIds.has(l.waveId))
    : [];

  const autoPlanExcludedIds: string[] = Array.isArray(o.autoPlanExcludedIds)
    ? Array.from(new Set(o.autoPlanExcludedIds.map((v) => String(v)).filter((v) => v !== "")))
    : [];

  const skippedDebtIds: string[] = Array.isArray(o.skippedDebtIds)
    ? Array.from(new Set(o.skippedDebtIds.map((v) => String(v)).filter((v) => v !== "")))
    : [];

  const autoPlanProtected: Record<string, number> = {};
  if (o.autoPlanProtected && typeof o.autoPlanProtected === "object") {
    for (const [id, v] of Object.entries(o.autoPlanProtected as Record<string, unknown>)) {
      const n = posNum(v, 0);
      if (id && n > 0) autoPlanProtected[id] = n;
    }
  }

  return {
    // A plan with every money event removed stays empty. Only a plan saved
    // before events existed at all gets the starter ones.
    waves: Array.isArray(o.waves) ? waves : DEFAULT_WAVES,
    lumps,
    skipMortgages: typeof o.skipMortgages === "boolean" ? o.skipMortgages : true,
    skipAutoLoans: typeof o.skipAutoLoans === "boolean" ? o.skipAutoLoans : false,
    skipHeloc: typeof o.skipHeloc === "boolean" ? o.skipHeloc : false,
    owners: planOwners(o),
    autoPlanExcludedIds,
    autoPlanProtected,
    skippedDebtIds,
  };
}

// ── Versions ─────────────────────────────────────────────────────────────
//
// Several whole plans side by side ("Version 1", "Sell the house", …), one of
// them active. Stored in `refinance_plans.versions`; the active one is also
// written to the `plan` column so everything that reads a single plan keeps
// working unchanged.

export type PlanVersion = { id: string; label: string; plan: RefinancePlan };
export type PlanBook = { activeId: string; versions: PlanVersion[] };

export const MAX_PLAN_VERSIONS = 12;
export const MAX_VERSION_LABEL = 40;

/** "Version N" with the lowest N no other version is already called. */
export function nextVersionLabel(versions: PlanVersion[]): string {
  const taken = new Set(versions.map((v) => v.label.trim().toLowerCase()));
  let n = versions.length + 1;
  for (let i = 1; i <= versions.length + 1; i++) {
    if (!taken.has(`version ${i}`)) {
      n = i;
      break;
    }
  }
  return `Version ${n}`;
}

export function cleanVersionLabel(raw: unknown, fallback: string): string {
  const s = String(raw ?? "").replace(/\s+/g, " ").trim().slice(0, MAX_VERSION_LABEL);
  return s || fallback;
}

/** A blank slate: the default waves, no money assigned, default filters. */
export function blankPlan(): RefinancePlan {
  return { ...EMPTY_PLAN, waves: DEFAULT_WAVES.map((w) => ({ ...w })) };
}

/**
 * Build the version set from the two stored columns. `activePlanRaw` (the
 * `plan` column) always wins for the active version — an older copy of the
 * app only ever writes that column. With no versions stored yet, the existing
 * plan becomes "Version 1", so nothing anyone already built goes missing.
 */
export function sanitizeBook(versionsRaw: unknown, activePlanRaw: unknown): PlanBook {
  const active = activePlanRaw ? sanitizePlan(activePlanRaw) : EMPTY_PLAN;
  const o = versionsRaw && typeof versionsRaw === "object" ? (versionsRaw as Record<string, unknown>) : {};
  const seen = new Set<string>();
  const versions: PlanVersion[] = (Array.isArray(o.list) ? o.list : [])
    .filter((v): v is Record<string, unknown> => !!v && typeof v === "object")
    .map((v, i) => ({
      id: String(v.id ?? "").slice(0, 64),
      label: cleanVersionLabel(v.label, `Version ${i + 1}`),
      plan: sanitizePlan(v.plan),
    }))
    .filter((v) => {
      if (!v.id || seen.has(v.id)) return false;
      seen.add(v.id);
      return true;
    })
    .slice(0, MAX_PLAN_VERSIONS);

  if (versions.length === 0) {
    return { activeId: "v1", versions: [{ id: "v1", label: "Version 1", plan: active }] };
  }

  const wanted = String(o.activeId ?? "");
  const activeId = versions.some((v) => v.id === wanted) ? wanted : versions[0].id;
  return {
    activeId,
    versions: versions.map((v) => (v.id === activeId ? { ...v, plan: active } : v)),
  };
}

export function activePlanOf(book: PlanBook): RefinancePlan {
  return (book.versions.find((v) => v.id === book.activeId) ?? book.versions[0])?.plan ?? EMPTY_PLAN;
}
