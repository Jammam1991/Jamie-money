"use client";

// ── The Career page ──────────────────────────────────────────────────────────
// Built around investigator work (Chris, 2026-12-05: "His main focus is for an
// investigator type role… a toggle that gives him an option to put priority
// one, priority two, priority three etc"). Five tabs:
//
//   Plan    his priorities in order, the next steps, this week, readiness
//   Roles   13 kinds of investigator work, each with the priority toggle and a
//           full pop-up; plus his own ideas, scored and prioritised too
//   Jobs    quick searches from his priorities, saved jobs by priority
//   Prep    PI license hours, certificates, skills, interviews, resumes
//   People  who to know, messages to copy, and his contacts
//
// What he picks and ticks is the career plan (careerPlan.ts) — one settings
// row, saved one change at a time. Paths, jobs, resumes and people keep their
// own tables, exactly as before.

import { useRef, useState, useTransition } from "react";
import { Briefcase, Building2, Compass, GraduationCap, Landmark, Search, Shield, Target, Users, type LucideIcon } from "lucide-react";
import { HubHero, HubKeys, HubSheet } from "../hub/Hub";
import { TONES, type HubTone } from "@/lib/hub";
import type { CareerPath, JobApplication, NetworkSource, Resume } from "@/lib/career";
import { ROLES, payRange, type RoleTrack } from "@/lib/careerRoles";
import { applyPlanOp, type CareerPlan, type PlanOp } from "@/lib/careerPlan";
import { updateCareerPlan, type ActionResult } from "@/lib/actions";
import { daysSince } from "@/lib/career";
import type { Act, TabKey } from "./bits";
import PlanTab, { rankedItems } from "./PlanTab";
import RolesTab, { RoleDetail, roleProgress, roleSheetId } from "./RolesTab";
import JobsTab, { type SearchPreset } from "./JobsTab";
import PrepTab from "./PrepTab";
import PeopleTab from "./PeopleTab";

const TABS: { key: TabKey; label: string; Icon: LucideIcon }[] = [
  { key: "plan", label: "Plan", Icon: Target },
  { key: "roles", label: "Roles", Icon: Compass },
  { key: "jobs", label: "Jobs", Icon: Briefcase },
  { key: "prep", label: "Prep", Icon: GraduationCap },
  { key: "people", label: "People", Icon: Users },
];

const isTab = (v: unknown): v is TabKey => TABS.some((t) => t.key === v);

const TRACK_LOOK: Record<RoleTrack, { tone: HubTone; Icon: LucideIcon }> = {
  private: { tone: "indigo", Icon: Search },
  company: { tone: "ocean", Icon: Building2 },
  government: { tone: "teal", Icon: Landmark },
  police: { tone: "grape", Icon: Shield },
};

const ACTIVE = new Set(["Interested", "Applied", "Interview", "Offer"]);

export default function CareerClient({
  initialPaths,
  initialResumes,
  initialApplications,
  initialSources,
  initialPlan,
  searchOn,
  initialTab,
}: {
  initialPaths: CareerPath[];
  initialResumes: Resume[];
  initialApplications: JobApplication[];
  initialSources: NetworkSource[];
  initialPlan: CareerPlan;
  /** Whether the search keys are set in Vercel. */
  searchOn: boolean;
  initialTab?: string;
}) {
  const [tab, setTab] = useState<TabKey>(isTab(initialTab) ? initialTab : "plan");
  const [paths, setPaths] = useState(initialPaths);
  const [resumes, setResumes] = useState(initialResumes);
  const [apps, setApps] = useState(initialApplications);
  const [sources, setSources] = useState(initialSources);
  const [plan, setPlan] = useState(initialPlan);
  const [preset, setPreset] = useState<SearchPreset | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [, startTransition] = useTransition();
  // The plan as the server last confirmed it — what goes back on screen when
  // a save fails.
  const saved = useRef(initialPlan);

  // Every save goes through here: the screen updates first, and if the server
  // says no the change is put back and the reason is said out loud. A save
  // that quietly fails looks exactly like a broken button.
  function run(
    action: () => Promise<ActionResult>,
    { onFail, onDone }: { onFail?: () => void; onDone?: (res: ActionResult) => void } = {}
  ) {
    setError(null);
    startTransition(async () => {
      const res = await action();
      if (!res.ok) {
        onFail?.();
        setError(res.error ?? "That didn't save. Give it another go.");
        return;
      }
      onDone?.(res);
    });
  }

  const act: Act = (op: PlanOp) => {
    setPlan((prev) => applyPlanOp(prev, op) ?? prev);
    run(() => updateCareerPlan(op), {
      onDone: () => {
        saved.current = applyPlanOp(saved.current, op) ?? saved.current;
      },
      onFail: () => setPlan(saved.current),
    });
  };

  function goTo(next: TabKey) {
    setTab(next);
    // Keep the tab in the address so a reload lands back on it — but not while
    // a pop-up owns the address's #hash; it's closing on its own.
    if (!window.location.hash.startsWith("#hub-")) {
      const url = new URL(window.location.href);
      if (next === "plan") url.searchParams.delete("tab");
      else url.searchParams.set("tab", next);
      window.history.replaceState(null, "", url.pathname + url.search);
    }
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function searchFor(what: string, roleId: string) {
    setPreset({ what, roleId, nonce: Date.now() });
    goTo("jobs");
  }

  // ── The hero ──────────────────────────────────────────────────────────────
  const ranked = rankedItems(plan, paths);
  const top = ranked[0];
  const topRole = top?.kind === "role" ? top.role : null;
  const p1Count = ranked.filter((r) => r.level === 1).length;
  const inPlay = apps.filter((a) => ACTIVE.has(a.status)).length;
  const sentThisWeek = apps.filter((a) => {
    const d = daysSince(a.appliedOn);
    return d !== null && d <= 6;
  }).length;

  return (
    <>
      <div className="space-y-4 pb-8">
        <HubKeys />
        <HubHero gradient="from-slate-800 via-blue-900 to-indigo-900">
          <p className="text-[11px] font-bold uppercase tracking-[0.16em] text-white/80">Career · Investigator track</p>
          {top ? (
            <>
              <p className="mt-2 text-[12px] font-bold uppercase tracking-[0.12em] text-rose-200">
                Priority {top.level}
                {p1Count > 1 && top.level === 1 ? ` · +${p1Count - 1} more` : ""}
              </p>
              <h1 className="mt-0.5 text-[28px] font-extrabold leading-[1.1] tracking-tight sm:text-4xl">
                {topRole ? `${topRole.emoji} ${topRole.short}` : top.kind === "path" ? top.path.name : ""}
              </h1>
              {topRole && (
                <p className="mt-1.5 text-[14px] font-semibold text-white/90">
                  {roleProgress(plan, topRole).pct}% of the way in · {payRange(topRole.pay)} a year
                </p>
              )}
            </>
          ) : (
            <>
              <h1 className="mt-1 text-[28px] font-extrabold leading-[1.1] tracking-tight sm:text-4xl">Become an investigator</h1>
              <p className="mt-2 text-[14px] font-semibold text-white/90">Pick your Priority 1 and the plan builds itself.</p>
            </>
          )}
          <div className="mt-5 grid grid-cols-3 gap-2 sm:gap-3">
            <HeroButton label="Priorities" value={String(ranked.length)} note={ranked.length ? "set" : "pick one"} onClick={() => goTo(ranked.length ? "plan" : "roles")} />
            <HeroButton label="This week" value={`${sentThisWeek}/${plan.weeklyGoal}`} note="applied" pct={(sentThisWeek / plan.weeklyGoal) * 100} onClick={() => goTo("plan")} />
            <HeroButton label="Jobs" value={String(inPlay)} note="in play" onClick={() => goTo("jobs")} />
          </div>
        </HubHero>

        {/* ── The five tabs ─────────────────────────────────────────────────── */}
        <div className="grid grid-cols-5 gap-1 rounded-2xl border border-border bg-card p-1 shadow-sm">
          {TABS.map(({ key, label, Icon }) => {
            const on = tab === key;
            return (
              <button
                key={key}
                type="button"
                onClick={() => goTo(key)}
                aria-current={on ? "page" : undefined}
                className={`flex flex-col items-center gap-0.5 rounded-xl px-1 py-2 transition-colors ${on ? "bg-text text-card" : "text-muted hover:bg-tint"}`}
              >
                <Icon size={17} />
                <span className="text-[11px] font-semibold">{label}</span>
              </button>
            );
          })}
        </div>

        {error && (
          <div className="rounded-2xl px-4 py-3 text-[14px] leading-snug" style={{ background: "var(--warn-bg)", color: "var(--warn)" }}>
            {error}
          </div>
        )}

        {tab === "plan" && <PlanTab plan={plan} act={act} apps={apps} paths={paths} goTo={goTo} />}
        {tab === "roles" && <RolesTab plan={plan} act={act} paths={paths} setPaths={setPaths} apps={apps} run={run} />}
        {tab === "jobs" && (
          <JobsTab
            apps={apps}
            setApps={setApps}
            resumes={resumes}
            paths={paths}
            plan={plan}
            act={act}
            run={run}
            setError={setError}
            searchOn={searchOn}
            preset={preset}
          />
        )}
        {tab === "prep" && <PrepTab plan={plan} act={act} resumes={resumes} setResumes={setResumes} run={run} setError={setError} />}
        {tab === "people" && <PeopleTab sources={sources} setSources={setSources} run={run} />}
      </div>

      {/* One pop-up per role. Outside the stack above: its margins would
          shorten a panel, and a panel must not sit inside a transform. */}
      {ROLES.map((r) => {
        const look = TRACK_LOOK[r.track];
        return (
          <HubSheet key={r.id} id={roleSheetId(r.id)} title="Investigator role" head={TONES[look.tone].head} Icon={look.Icon} value={`${r.emoji} ${r.short}`} sub={r.name}>
            <RoleDetail role={r} plan={plan} act={act} jobs={apps.filter((a) => plan.jobRoles[a.id] === r.id)} searchOn={searchOn} onSearch={searchFor} />
          </HubSheet>
        );
      })}
    </>
  );
}

function HeroButton({ label, value, note, pct, onClick }: { label: string; value: string; note: string; pct?: number; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="block min-w-0 rounded-2xl bg-white/15 px-3 py-2.5 text-left transition-colors hover:bg-white/25 active:scale-[0.98]"
    >
      <p className="truncate text-[10px] font-bold uppercase tracking-[0.12em] text-white/85">{label}</p>
      <p className="mt-0.5 truncate text-lg font-bold tabular-nums leading-tight sm:text-xl">{value}</p>
      {pct != null && (
        <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-white/20">
          <div className="h-full rounded-full bg-white" style={{ width: `${Math.max(0, Math.min(100, pct))}%` }} />
        </div>
      )}
      <p className="mt-1 truncate text-[11px] font-medium text-white/80">{note}</p>
    </button>
  );
}
