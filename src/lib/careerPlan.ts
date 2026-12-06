// ── Jamie's career plan: what he's chosen, ticked and logged ─────────────────
// The Career page's own choices, kept as one JSON row in `settings` (key
// "career_plan") so there's no table to create — same as Projects and Cars.
//
//   priorities  Priority 1, 2, 3… on any role or idea (Chris, 2026-12-05: "a
//               toggle that gives him an option to put priority one, priority
//               two, priority three etc"). Levels, not a strict ranking: two
//               things can both be Priority 1, and within a level the one set
//               first stays first.
//   done        every checklist tick — roadmap steps, skills, interview
//               questions — by id, with the date it was ticked.
//   certs       where each certificate stands.
//   hours       paid investigative hours, logged toward a California PI license.
//   jobRoles    which kind of role each saved job is, and its own priority.
//
// Every save sends one change (a PlanOp); the server applies it to the latest
// saved plan with the same function the screen used, so two quick taps — or
// Jamie and Chris at once — can't overwrite each other's work.
//
// Shared by the server and the browser: no imports.

export const CAREER_PLAN_KEY = "career_plan";

export const PRIORITY_LEVELS = [1, 2, 3, 4, 5] as const;
export type PriorityLevel = (typeof PRIORITY_LEVELS)[number];

export const CERT_STATUSES = ["todo", "working", "done"] as const;
export type CertStatus = (typeof CERT_STATUSES)[number];

/** California's PI license hours: plain, with an associate degree, with a bachelor's. */
export const HOURS_TARGETS = [6000, 5000, 4000] as const;

export type HoursEntry = {
  id: string;
  /** ISO date the work was done (or the period ended). */
  date: string;
  hours: number;
  /** Who it was for / what it was. */
  what: string;
};

export type CareerPlan = {
  priorities: Record<string, { level: PriorityLevel; at: string }>;
  done: Record<string, string>;
  certs: Record<string, CertStatus>;
  hours: HoursEntry[];
  hoursTarget: number;
  /** Saved job id → role id. */
  jobRoles: Record<string, string>;
  /** Saved job id → its own priority, when he's set one. */
  jobPriority: Record<string, PriorityLevel>;
  /** Applications a week he's aiming for. */
  weeklyGoal: number;
  /** Where job searches look. */
  where: string;
  /** A note per role, in his own words. */
  notes: Record<string, string>;
};

export const EMPTY_PLAN: CareerPlan = {
  priorities: {},
  done: {},
  certs: {},
  hours: [],
  hoursTarget: 6000,
  jobRoles: {},
  jobPriority: {},
  weeklyGoal: 5,
  where: "Los Angeles, CA",
  notes: {},
};

export type PlanOp =
  | { kind: "priority"; id: string; level: PriorityLevel | null }
  | { kind: "check"; id: string; done: boolean }
  | { kind: "cert"; id: string; status: CertStatus }
  | { kind: "hours-add"; entry: HoursEntry }
  | { kind: "hours-remove"; id: string }
  | { kind: "hours-target"; target: number }
  | { kind: "job-role"; jobId: string; roleId: string | null }
  | { kind: "job-priority"; jobId: string; level: PriorityLevel | null }
  | { kind: "weekly-goal"; goal: number }
  | { kind: "where"; where: string }
  | { kind: "note"; id: string; text: string };

// Limits, so a stuck button can't grow the row without end.
const MAX_KEYS = 400;
const MAX_HOURS = 500;
const MAX_ID = 80;
const MAX_TEXT = 2000;

const isLevel = (v: unknown): v is PriorityLevel => PRIORITY_LEVELS.includes(v as PriorityLevel);
const isId = (v: unknown): v is string => typeof v === "string" && v.length > 0 && v.length <= MAX_ID;
const isDate = (v: unknown): v is string => typeof v === "string" && /^\d{4}-\d{2}-\d{2}/.test(v);

function record<T>(raw: unknown, keep: (v: unknown) => T | null): Record<string, T> {
  const out: Record<string, T> = {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
  for (const [k, v] of Object.entries(raw).slice(0, MAX_KEYS)) {
    if (!isId(k)) continue;
    const kept = keep(v);
    if (kept !== null) out[k] = kept;
  }
  return out;
}

function cleanHours(v: unknown): HoursEntry | null {
  if (!v || typeof v !== "object") return null;
  const e = v as Record<string, unknown>;
  const hours = Number(e.hours);
  if (!isId(e.id) || !isDate(e.date) || !Number.isFinite(hours) || hours <= 0 || hours > 10000) return null;
  return { id: e.id, date: String(e.date).slice(0, 10), hours: Math.round(hours * 10) / 10, what: String(e.what ?? "").slice(0, 200) };
}

/** Whatever was saved, made safe to use. Unknown or broken parts fall back. */
export function cleanPlan(raw: unknown): CareerPlan {
  if (!raw || typeof raw !== "object") return EMPTY_PLAN;
  const r = raw as Record<string, unknown>;
  const target = Number(r.hoursTarget);
  const goal = Number(r.weeklyGoal);
  return {
    priorities: record(r.priorities, (v) => {
      const p = v as { level?: unknown; at?: unknown } | null;
      return p && isLevel(p.level) ? { level: p.level, at: typeof p.at === "string" ? p.at : "" } : null;
    }),
    done: record(r.done, (v) => (isDate(v) ? String(v).slice(0, 10) : null)),
    certs: record(r.certs, (v) => (CERT_STATUSES.includes(v as CertStatus) ? (v as CertStatus) : null)),
    hours: Array.isArray(r.hours)
      ? r.hours.slice(0, MAX_HOURS).map(cleanHours).filter((e): e is HoursEntry => e !== null)
      : [],
    hoursTarget: HOURS_TARGETS.includes(target as (typeof HOURS_TARGETS)[number]) ? target : EMPTY_PLAN.hoursTarget,
    jobRoles: record(r.jobRoles, (v) => (isId(v) ? v : null)),
    jobPriority: record(r.jobPriority, (v) => (isLevel(v) ? v : null)),
    weeklyGoal: Number.isInteger(goal) && goal >= 1 && goal <= 50 ? goal : EMPTY_PLAN.weeklyGoal,
    where: typeof r.where === "string" && r.where.trim() ? r.where.trim().slice(0, 80) : EMPTY_PLAN.where,
    notes: record(r.notes, (v) => (typeof v === "string" && v.trim() ? v.slice(0, MAX_TEXT) : null)),
  };
}

function without<T>(rec: Record<string, T>, key: string): Record<string, T> {
  const next = { ...rec };
  delete next[key];
  return next;
}

function withKey<T>(rec: Record<string, T>, key: string, value: T): Record<string, T> | null {
  if (!(key in rec) && Object.keys(rec).length >= MAX_KEYS) return null;
  return { ...rec, [key]: value };
}

/**
 * The plan with one change made, or null when the change doesn't make sense
 * (a bad id, a number out of range). The screen and the server both call
 * this, so what Jamie sees is exactly what gets saved.
 */
export function applyPlanOp(plan: CareerPlan, op: PlanOp, now = new Date().toISOString()): CareerPlan | null {
  switch (op.kind) {
    case "priority": {
      if (!isId(op.id)) return null;
      if (op.level === null) return { ...plan, priorities: without(plan.priorities, op.id) };
      if (!isLevel(op.level)) return null;
      // Same level again keeps its place in the line; a new level goes to the back of it.
      const had = plan.priorities[op.id];
      const at = had && had.level === op.level ? had.at : now;
      const priorities = withKey(plan.priorities, op.id, { level: op.level, at });
      return priorities && { ...plan, priorities };
    }
    case "check": {
      if (!isId(op.id)) return null;
      if (!op.done) return { ...plan, done: without(plan.done, op.id) };
      const done = withKey(plan.done, op.id, now.slice(0, 10));
      return done && { ...plan, done };
    }
    case "cert": {
      if (!isId(op.id) || !CERT_STATUSES.includes(op.status)) return null;
      if (op.status === "todo") return { ...plan, certs: without(plan.certs, op.id) };
      const certs = withKey(plan.certs, op.id, op.status);
      return certs && { ...plan, certs };
    }
    case "hours-add": {
      const entry = cleanHours(op.entry);
      if (!entry || plan.hours.length >= MAX_HOURS) return null;
      return { ...plan, hours: [entry, ...plan.hours.filter((e) => e.id !== entry.id)] };
    }
    case "hours-remove":
      return { ...plan, hours: plan.hours.filter((e) => e.id !== op.id) };
    case "hours-target":
      return HOURS_TARGETS.includes(op.target as (typeof HOURS_TARGETS)[number]) ? { ...plan, hoursTarget: op.target } : null;
    case "job-role": {
      if (!isId(op.jobId)) return null;
      if (op.roleId === null) return { ...plan, jobRoles: without(plan.jobRoles, op.jobId) };
      if (!isId(op.roleId)) return null;
      const jobRoles = withKey(plan.jobRoles, op.jobId, op.roleId);
      return jobRoles && { ...plan, jobRoles };
    }
    case "job-priority": {
      if (!isId(op.jobId)) return null;
      if (op.level === null) return { ...plan, jobPriority: without(plan.jobPriority, op.jobId) };
      if (!isLevel(op.level)) return null;
      const jobPriority = withKey(plan.jobPriority, op.jobId, op.level);
      return jobPriority && { ...plan, jobPriority };
    }
    case "weekly-goal":
      return Number.isInteger(op.goal) && op.goal >= 1 && op.goal <= 50 ? { ...plan, weeklyGoal: op.goal } : null;
    case "where": {
      const where = String(op.where ?? "").trim().slice(0, 80);
      return where ? { ...plan, where } : null;
    }
    case "note": {
      if (!isId(op.id)) return null;
      const text = String(op.text ?? "").slice(0, MAX_TEXT);
      if (!text.trim()) return { ...plan, notes: without(plan.notes, op.id) };
      const notes = withKey(plan.notes, op.id, text);
      return notes && { ...plan, notes };
    }
    default:
      // Anything else came from somewhere it shouldn't have.
      return null;
  }
}

// ── Reading priorities ───────────────────────────────────────────────────────

/** Custom paths (rows in career_paths) share the priority list under this prefix. */
export const pathKey = (pathId: string) => `path:${pathId}`;

export function priorityOf(plan: CareerPlan, id: string): PriorityLevel | null {
  return plan.priorities[id]?.level ?? null;
}

/** Every id with a priority, Priority 1 first; within a level, the first set first. */
export function rankedIds(plan: CareerPlan): string[] {
  return Object.entries(plan.priorities)
    .sort(([, a], [, b]) => a.level - b.level || a.at.localeCompare(b.at))
    .map(([id]) => id);
}

/** A saved job's priority: its own if he set one, otherwise its role's. */
export function jobPriorityOf(plan: CareerPlan, jobId: string, pathId: string | null): PriorityLevel | null {
  const own = plan.jobPriority[jobId];
  if (own) return own;
  const role = plan.jobRoles[jobId];
  if (role) return priorityOf(plan, role);
  return pathId ? priorityOf(plan, pathKey(pathId)) : null;
}

export function totalHours(plan: CareerPlan): number {
  return Math.round(plan.hours.reduce((sum, e) => sum + e.hours, 0) * 10) / 10;
}
