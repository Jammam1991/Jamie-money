"use client";

// ── Plan: the one screen that says what to do next ──────────────────────────
// His priorities in order (P1 first), the next few steps across them, how the
// week is going against his application goal, and how ready he is — each one
// a tap away from the tab that has the detail.

import { ChevronRight, Minus, Plus } from "lucide-react";
import { Card } from "../ui";
import { daysSince, pathScore, type CareerPath, type JobApplication } from "@/lib/career";
import { ROLES, SPEEDS, payRange, roleById, type InvestigatorRole } from "@/lib/careerRoles";
import { jobPriorityOf, pathKey, rankedIds, type CareerPlan, type PriorityLevel } from "@/lib/careerPlan";
import { Box, CheckRow, Meter, PRIO, PriorityBadge, SectionLabel, type Act, type TabKey } from "./bits";
import { roleProgress, roleSheetId } from "./RolesTab";
import { needsFollowUp } from "./JobsTab";
import { prepSummary } from "./PrepTab";

type Ranked =
  | { kind: "role"; id: string; level: PriorityLevel; role: InvestigatorRole }
  | { kind: "path"; id: string; level: PriorityLevel; path: CareerPath };

export function rankedItems(plan: CareerPlan, paths: CareerPath[]): Ranked[] {
  return rankedIds(plan).flatMap((id): Ranked[] => {
    const level = plan.priorities[id].level;
    if (id.startsWith("path:")) {
      const path = paths.find((p) => pathKey(p.id) === id);
      return path ? [{ kind: "path", id, level, path }] : [];
    }
    const role = roleById(id);
    return role ? [{ kind: "role", id, level, role }] : [];
  });
}

const STARTERS = ["surveillance", "loss-prevention", "claims-adjuster"];

export default function PlanTab({
  plan,
  act,
  apps,
  paths,
  goTo,
}: {
  plan: CareerPlan;
  act: Act;
  apps: JobApplication[];
  paths: CareerPath[];
  goTo: (tab: TabKey) => void;
}) {
  const ranked = rankedItems(plan, paths);
  const rankedRoles = ranked.flatMap((r) => (r.kind === "role" ? [r] : []));

  // The next steps: the first unticked ones on each priority role, P1's first.
  const next = rankedRoles
    .flatMap((r) => r.role.steps.filter((st) => !plan.done[st.id]).slice(0, 2).map((st) => ({ st, r })))
    .slice(0, 5);

  const sentThisWeek = apps.filter((a) => {
    const d = daysSince(a.appliedOn);
    return d !== null && d <= 6;
  }).length;
  const chase = apps.flatMap((a) => {
    const d = needsFollowUp(a);
    return d === null ? [] : [{ a, d }];
  });
  const interviews = apps.filter((a) => a.status === "Interview");
  const prep = prepSummary(plan);
  const goalPct = Math.min(100, (sentThisWeek / plan.weeklyGoal) * 100);

  return (
    <div className="space-y-6">
      {/* ── Priorities ─────────────────────────────────────────────────────── */}
      <section>
        <SectionLabel
          right={
            <button type="button" onClick={() => goTo("roles")} className="text-[12px] font-semibold text-blue-700">
              Change
            </button>
          }
        >
          My priorities
        </SectionLabel>
        {ranked.length === 0 ? (
          <Card className="space-y-3">
            <div>
              <p className="text-[16px] font-semibold">Pick your Priority 1</p>
              <p className="mt-0.5 text-[13px] leading-snug text-muted">
                There are {ROLES.length} kinds of investigator work on the Roles tab. Give the one you want most Priority 1, the next Priority 2, and so on — the
                plan builds itself around them.
              </p>
            </div>
            <div>
              <p className="mb-1.5 text-[11px] font-bold uppercase tracking-[0.12em] text-faint">Ones you could start soon</p>
              <Box>
                {STARTERS.map((id) => {
                  const r = roleById(id)!;
                  return (
                    <div key={id} className="flex items-center gap-3 border-b border-border px-3 py-2.5 last:border-b-0">
                      <span className="text-[20px]" aria-hidden>
                        {r.emoji}
                      </span>
                      <a href={`#hub-${roleSheetId(id)}`} data-hub-open={roleSheetId(id)} className="min-w-0 flex-1">
                        <span className="block text-[14px] font-semibold">{r.short}</span>
                        <span className="block text-[12px] text-muted">
                          {payRange(r.pay)} · {SPEEDS[r.speed].label}
                        </span>
                      </a>
                      <button
                        type="button"
                        onClick={() => act({ kind: "priority", id, level: 1 })}
                        className="shrink-0 rounded-full bg-rose-600 px-2.5 py-1 text-[12px] font-bold text-white"
                      >
                        Make P1
                      </button>
                    </div>
                  );
                })}
              </Box>
            </div>
            <button type="button" onClick={() => goTo("roles")} className="flex w-full items-center justify-center gap-1 rounded-xl bg-text py-2.5 text-[14px] font-semibold text-card">
              See all {ROLES.length} roles <ChevronRight size={15} />
            </button>
          </Card>
        ) : (
          <div className="space-y-2">
            {ranked.map((item) =>
              item.kind === "role" ? (
                <RoleRow key={item.id} item={item} plan={plan} jobs={apps.filter((a) => plan.jobRoles[a.id] === item.id).length} />
              ) : (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => goTo("roles")}
                  className="flex w-full items-center gap-3 rounded-2xl border border-border bg-card px-3.5 py-3 text-left shadow-sm"
                >
                  <span className={`inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-[13px] font-extrabold ${PRIO[item.level].solid}`}>P{item.level}</span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[15px] font-semibold">{item.path.name}</span>
                    <span className="block text-[12px] text-muted">Your own idea · {pathScore(item.path)}% fit</span>
                  </span>
                  <ChevronRight size={16} className="shrink-0 text-faint" />
                </button>
              )
            )}
          </div>
        )}
      </section>

      {/* ── Next steps ─────────────────────────────────────────────────────── */}
      {rankedRoles.length > 0 && (
        <section>
          <SectionLabel>Next steps</SectionLabel>
          {next.length === 0 ? (
            <Card>
              <p className="text-[14px] text-muted">Every step on your priority roles is ticked. 🎉 Time to apply — or add another priority.</p>
            </Card>
          ) : (
            <Box>
              {next.map(({ st, r }) => (
                <CheckRow
                  key={st.id}
                  done={!!plan.done[st.id]}
                  onToggle={() => act({ kind: "check", id: st.id, done: true })}
                  detail={st.detail}
                  tag={<PriorityBadge level={r.level} />}
                >
                  {st.text}
                  <span className="ml-1 text-[12px] font-normal text-faint">· {r.role.short}</span>
                </CheckRow>
              ))}
            </Box>
          )}
        </section>
      )}

      {/* ── This week ──────────────────────────────────────────────────────── */}
      <section>
        <SectionLabel>This week</SectionLabel>
        <Card className="space-y-3">
          <div className="flex items-end justify-between gap-3">
            <div>
              <p className="text-[11px] font-bold uppercase tracking-[0.12em] text-faint">Applications sent</p>
              <p className="mt-0.5 text-[30px] font-black leading-none tabular-nums">
                {sentThisWeek}
                <span className="text-[15px] font-semibold text-muted"> of {plan.weeklyGoal}</span>
              </p>
            </div>
            <div className="flex items-center gap-1.5">
              <span className="text-[11px] text-faint">Goal</span>
              <button
                type="button"
                aria-label="Lower the weekly goal"
                onClick={() => plan.weeklyGoal > 1 && act({ kind: "weekly-goal", goal: plan.weeklyGoal - 1 })}
                className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-tint"
              >
                <Minus size={14} />
              </button>
              <span className="w-6 text-center text-[15px] font-bold tabular-nums">{plan.weeklyGoal}</span>
              <button
                type="button"
                aria-label="Raise the weekly goal"
                onClick={() => plan.weeklyGoal < 50 && act({ kind: "weekly-goal", goal: plan.weeklyGoal + 1 })}
                className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-tint"
              >
                <Plus size={14} />
              </button>
            </div>
          </div>
          <Meter pct={goalPct} className={goalPct >= 100 ? "bg-emerald-500" : "bg-blue-500"} />
          <p className="text-[12px] text-muted">
            {sentThisWeek >= plan.weeklyGoal
              ? "Goal hit this week. 💪"
              : `${plan.weeklyGoal - sentThisWeek} more to hit your goal. Counts anything marked Applied in the last 7 days.`}
          </p>

          {(interviews.length > 0 || chase.length > 0) && (
            <div className="space-y-1.5 border-t border-border pt-3">
              {interviews.map((a) => (
                <button key={a.id} type="button" onClick={() => goTo("jobs")} className="flex w-full items-center gap-2 text-left text-[13px]">
                  <span>🎤</span>
                  <span className="min-w-0 flex-1 truncate">
                    Interview: <b>{a.companyName}</b> — {a.roleTitle}
                  </span>
                  <PriorityBadge level={jobPriorityOf(plan, a.id, a.pathId)} />
                </button>
              ))}
              {chase.map(({ a, d }) => (
                <button key={a.id} type="button" onClick={() => goTo("jobs")} className="flex w-full items-center gap-2 text-left text-[13px]">
                  <span>📨</span>
                  <span className="min-w-0 flex-1 truncate">
                    Follow up: <b>{a.companyName}</b> · sent {d} days ago
                  </span>
                  <PriorityBadge level={jobPriorityOf(plan, a.id, a.pathId)} />
                </button>
              ))}
            </div>
          )}
          <button type="button" onClick={() => goTo("jobs")} className="flex w-full items-center justify-center gap-1 rounded-xl border border-border py-2 text-[13px] font-semibold">
            Find jobs <ChevronRight size={14} />
          </button>
        </Card>
      </section>

      {/* ── Getting ready ──────────────────────────────────────────────────── */}
      <section>
        <SectionLabel>Getting ready</SectionLabel>
        <button type="button" onClick={() => goTo("prep")} className="grid w-full grid-cols-2 gap-2 text-left">
          <Ready label="Skills" value={`${prep.skills}/${prep.skillsTotal}`} pct={(prep.skills / prep.skillsTotal) * 100} tone="bg-emerald-500" />
          <Ready label="Interview practice" value={`${prep.questions}/${prep.questionsTotal}`} pct={(prep.questions / prep.questionsTotal) * 100} tone="bg-violet-500" />
          <Ready
            label="Certificates"
            value={prep.certsDone ? `${prep.certsDone} done` : prep.certsWorking ? `${prep.certsWorking} started` : "None yet"}
            note={prep.certsDone && prep.certsWorking ? `${prep.certsWorking} in progress` : undefined}
          />
          <Ready label="PI license hours" value={prep.hours.toLocaleString("en-US")} pct={(prep.hours / plan.hoursTarget) * 100} tone="bg-indigo-500" note={`of ${plan.hoursTarget.toLocaleString("en-US")}`} />
        </button>
      </section>
    </div>
  );
}

function RoleRow({ item, plan, jobs }: { item: Extract<Ranked, { kind: "role" }>; plan: CareerPlan; jobs: number }) {
  const { role, level } = item;
  const prog = roleProgress(plan, role);
  const nextStep = role.steps.find((st) => !plan.done[st.id]);
  const sheet = roleSheetId(role.id);
  return (
    <a
      href={`#hub-${sheet}`}
      data-hub-open={sheet}
      className={`block rounded-2xl border bg-card px-3.5 py-3 shadow-sm transition-colors hover:bg-tint/50 ${level === 1 ? "border-rose-300" : "border-border"}`}
    >
      <div className="flex items-center gap-3">
        <span className={`inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-[13px] font-extrabold ${PRIO[level].solid}`}>P{level}</span>
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-1.5">
            <span className="text-[16px]" aria-hidden>
              {role.emoji}
            </span>
            <span className="truncate text-[15px] font-semibold">{role.short}</span>
          </span>
          <span className="block text-[12px] text-muted">
            {payRange(role.pay)} · {SPEEDS[role.speed].short}
            {jobs > 0 ? ` · ${jobs} saved ${jobs === 1 ? "job" : "jobs"}` : ""}
          </span>
        </span>
        <span className="shrink-0 text-right">
          <span className="block text-[15px] font-extrabold tabular-nums">{prog.pct}%</span>
          <span className="block text-[10px] text-faint">ready</span>
        </span>
      </div>
      <div className="mt-2">
        <Meter pct={prog.pct} className={PRIO[level].bar} />
      </div>
      {nextStep && <p className="mt-1.5 truncate text-[12px] text-muted">Next: {nextStep.text}</p>}
    </a>
  );
}

function Ready({ label, value, pct, tone, note }: { label: string; value: string; pct?: number; tone?: string; note?: string }) {
  return (
    <div className="rounded-2xl border border-border bg-card p-3 shadow-sm">
      <p className="text-[10px] font-bold uppercase tracking-[0.12em] text-faint">{label}</p>
      <p className="mt-0.5 text-[18px] font-extrabold tabular-nums leading-tight">{value}</p>
      {pct !== undefined && (
        <div className="mt-1.5">
          <Meter pct={pct} className={tone} />
        </div>
      )}
      {note && <p className="mt-1 text-[11px] text-muted">{note}</p>}
    </div>
  );
}
