"use client";

// ── Jobs: find them, save them, chase them ───────────────────────────────────
// Quick searches built from his priorities, the in-app search (when the keys
// are set) plus one-tap links to the big boards, and every saved job with its
// priority, its kind of role, and a nudge when it's time to follow up.
//
// Jobs live in `job_postings`, the same list Job vs Business reads. Which role
// a job is and its own priority live in the career plan (careerPlan.ts).

import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { ChevronDown, ExternalLink, Search, Trash2, Wand2 } from "lucide-react";
import { Card } from "../ui";
import { APPLICATION_STATUSES, daysSince, type ApplicationStatus, type CareerPath, type JobApplication, type Resume } from "@/lib/career";
import { BOARDS, ROLES, roleById, type BoardId } from "@/lib/careerRoles";
import { jobPriorityOf, rankedIds, type CareerPlan, type PriorityLevel } from "@/lib/careerPlan";
import { addJobApplication, deleteJobApplication, previewJobLink, searchJobs, updateJobApplication } from "@/lib/actions";
import type { JobHit, LinkPreview } from "@/lib/jobSearch";
import {
  AddButton,
  Field,
  Picker,
  PriorityBadge,
  PriorityPicker,
  SaveCancel,
  SectionLabel,
  shortDate,
  today,
  type Act,
  type PickerOption,
  type Run,
} from "./bits";
import { roleSheetId } from "./RolesTab";

export type SearchPreset = { what: string; roleId: string | null; nonce: number };

const STATUS_ORDER: Record<ApplicationStatus, number> = { Offer: 0, Interview: 1, Applied: 2, Interested: 3, Rejected: 4 };
const DEFAULT_BOARDS: BoardId[] = ["indeed", "linkedin", "google", "ziprecruiter", "usajobs"];
const FOLLOW_UP_DAYS = 7;

/** A sent application that's gone quiet long enough to chase. */
export function needsFollowUp(a: JobApplication): number | null {
  if (a.status !== "Applied") return null;
  const d = daysSince(a.appliedOn);
  return d !== null && d >= FOLLOW_UP_DAYS && d <= 45 ? d : null;
}

export default function JobsTab({
  apps,
  setApps,
  resumes,
  paths,
  plan,
  act,
  run,
  setError,
  searchOn,
  preset,
}: {
  apps: JobApplication[];
  setApps: React.Dispatch<React.SetStateAction<JobApplication[]>>;
  resumes: Resume[];
  paths: CareerPath[];
  plan: CareerPlan;
  act: Act;
  run: Run;
  setError: (m: string | null) => void;
  searchOn: boolean;
  preset: SearchPreset | null;
}) {
  const [adding, setAdding] = useState(false);
  const [filter, setFilter] = useState<PriorityLevel | "all" | "none">("all");
  const [showClosed, setShowClosed] = useState(false);

  const kindOptions: PickerOption[] = [
    ...ROLES.map((r) => ({ value: `role:${r.id}`, label: `${r.emoji} ${r.short}`, group: "Investigator roles" })),
    ...paths.map((p) => ({ value: `path:${p.id}`, label: p.name, group: "Your own ideas" })),
  ];

  const prio = (a: JobApplication) => jobPriorityOf(plan, a.id, a.pathId);

  const counts = useMemo(() => {
    const m = new Map<ApplicationStatus, number>(APPLICATION_STATUSES.map((st) => [st, 0]));
    for (const a of apps) m.set(a.status, (m.get(a.status) ?? 0) + 1);
    return m;
  }, [apps]);

  const levelsUsed = useMemo(() => {
    const set = new Set<PriorityLevel>();
    for (const a of apps) {
      const p = jobPriorityOf(plan, a.id, a.pathId);
      if (p) set.add(p);
    }
    return [...set].sort();
  }, [apps, plan]);

  const sorted = useMemo(
    () =>
      apps
        .filter((a) => {
          if (filter === "all") return true;
          const p = jobPriorityOf(plan, a.id, a.pathId);
          return filter === "none" ? p === null : p === filter;
        })
        .sort(
          (a, b) =>
            STATUS_ORDER[a.status] - STATUS_ORDER[b.status] ||
            (jobPriorityOf(plan, a.id, a.pathId) ?? 9) - (jobPriorityOf(plan, b.id, b.pathId) ?? 9) ||
            b.createdAt.localeCompare(a.createdAt)
        ),
    [apps, plan, filter]
  );
  const open = sorted.filter((a) => a.status !== "Rejected");
  const closed = sorted.filter((a) => a.status === "Rejected");

  function patch(id: string, changes: Partial<JobApplication>) {
    const before = apps;
    setApps((prev) => prev.map((a) => (a.id === id ? { ...a, ...changes } : a)));
    run(() => updateJobApplication({ id, ...changes }), { onFail: () => setApps(before) });
  }

  function remove(id: string) {
    const before = apps;
    setApps((prev) => prev.filter((a) => a.id !== id));
    run(() => deleteJobApplication(id), { onFail: () => setApps(before) });
    if (plan.jobRoles[id]) act({ kind: "job-role", jobId: id, roleId: null });
    if (plan.jobPriority[id]) act({ kind: "job-priority", jobId: id, level: null });
  }

  /** "role:x" / "path:y" / "" from the kind picker. */
  function setKind(a: JobApplication, value: string) {
    if (value.startsWith("role:")) {
      act({ kind: "job-role", jobId: a.id, roleId: value.slice(5) });
      if (a.pathId) patch(a.id, { pathId: null });
    } else {
      if (plan.jobRoles[a.id]) act({ kind: "job-role", jobId: a.id, roleId: null });
      const pathId = value.startsWith("path:") ? value.slice(5) : null;
      if (pathId !== a.pathId) patch(a.id, { pathId });
    }
  }

  function saveHit(hit: JobHit, roleId: string | null) {
    run(
      () =>
        addJobApplication({
          companyName: hit.company || hit.source,
          roleTitle: hit.title,
          salary: hit.salary ?? undefined,
          link: hit.url,
          notes: hit.location ? `Where: ${hit.location}` : undefined,
          status: "Interested",
        }),
      {
        onDone: (res) => {
          setApps((prev) => [
            {
              id: res.id!,
              companyName: hit.company || hit.source,
              roleTitle: hit.title,
              salary: hit.salary,
              link: hit.url,
              status: "Interested",
              notes: hit.location ? `Where: ${hit.location}` : null,
              appliedOn: null,
              resumeId: null,
              pathId: null,
              createdAt: new Date().toISOString(),
            },
            ...prev,
          ]);
          if (roleId) act({ kind: "job-role", jobId: res.id!, roleId });
        },
      }
    );
  }

  const savedLinks = useMemo(() => new Set(apps.map((a) => a.link).filter(Boolean) as string[]), [apps]);

  return (
    <div className="space-y-5">
      <JobFinder searchOn={searchOn} plan={plan} act={act} savedLinks={savedLinks} onSave={saveHit} setError={setError} preset={preset} />

      {apps.length > 0 && (
        <section>
          <SectionLabel>Where things stand</SectionLabel>
          <div className="grid grid-cols-5 gap-1.5 text-center">
            {APPLICATION_STATUSES.map((st) => (
              <div key={st} className={`rounded-2xl border border-border py-2.5 ${st === "Offer" && (counts.get(st) ?? 0) > 0 ? "bg-emerald-50" : "bg-card"}`}>
                <div className="text-[20px] font-extrabold leading-none tabular-nums">{counts.get(st) ?? 0}</div>
                <div className="mt-1 text-[10px] font-semibold text-muted">{st === "Interested" ? "Saved" : st}</div>
              </div>
            ))}
          </div>
        </section>
      )}

      <section>
        <SectionLabel>Jobs I&apos;m going for</SectionLabel>
        {levelsUsed.length > 0 && (
          <div className="-mx-1 mb-2.5 flex gap-1.5 overflow-x-auto px-1 [scrollbar-width:none]">
            {(["all", ...levelsUsed, "none"] as const).map((f) => (
              <button
                key={String(f)}
                type="button"
                onClick={() => setFilter(f)}
                className={`shrink-0 rounded-full px-3 py-1.5 text-[13px] font-medium ${filter === f ? "bg-text text-card" : "border border-border bg-card text-muted"}`}
              >
                {f === "all" ? "All" : f === "none" ? "No priority" : `Priority ${f}`}
              </button>
            ))}
          </div>
        )}

        {apps.length === 0 ? (
          <Card>
            <p className="text-[14px] leading-snug text-muted">
              No jobs saved yet. Search above, or add one the moment you spot it — even before you apply — so nothing gets forgotten.
            </p>
          </Card>
        ) : open.length === 0 && closed.length === 0 ? (
          <Card>
            <p className="text-[14px] text-muted">Nothing with that priority.</p>
          </Card>
        ) : (
          <div className="space-y-2.5">
            {open.map((a) => (
              <JobCard
                key={a.id}
                job={a}
                level={prio(a)}
                plan={plan}
                act={act}
                resumes={resumes}
                paths={paths}
                kindOptions={kindOptions}
                onPatch={(c) => patch(a.id, c)}
                onKind={(v) => setKind(a, v)}
                onDelete={() => remove(a.id)}
              />
            ))}
            {closed.length > 0 && (
              <div>
                <button type="button" onClick={() => setShowClosed(!showClosed)} className="px-1 text-[13px] text-muted">
                  {showClosed ? "Hide" : "Show"} the {closed.length} that didn&apos;t work out
                </button>
                {showClosed && (
                  <div className="mt-2.5 space-y-2.5">
                    {closed.map((a) => (
                      <JobCard
                        key={a.id}
                        job={a}
                        level={prio(a)}
                        plan={plan}
                        act={act}
                        resumes={resumes}
                        paths={paths}
                        kindOptions={kindOptions}
                        onPatch={(c) => patch(a.id, c)}
                        onKind={(v) => setKind(a, v)}
                        onDelete={() => remove(a.id)}
                      />
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </section>

      {adding ? (
        <AddJob
          resumes={resumes}
          kindOptions={kindOptions}
          run={run}
          act={act}
          setError={setError}
          onAdded={(job) => {
            setApps((prev) => [job, ...prev]);
            setAdding(false);
          }}
          onCancel={() => setAdding(false)}
        />
      ) : (
        <AddButton label="Add a job by hand" onClick={() => setAdding(true)} />
      )}
    </div>
  );
}

// ── One saved job ────────────────────────────────────────────────────────────

function JobCard({
  job: a,
  level,
  plan,
  act,
  resumes,
  paths,
  kindOptions,
  onPatch,
  onKind,
  onDelete,
}: {
  job: JobApplication;
  level: PriorityLevel | null;
  plan: CareerPlan;
  act: Act;
  resumes: Resume[];
  paths: CareerPath[];
  kindOptions: PickerOption[];
  onPatch: (c: Partial<JobApplication>) => void;
  onKind: (v: string) => void;
  onDelete: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [notes, setNotes] = useState(a.notes ?? "");
  const role = roleById(plan.jobRoles[a.id] ?? "");
  const path = a.pathId ? paths.find((p) => p.id === a.pathId) : null;
  const resume = a.resumeId ? resumes.find((r) => r.id === a.resumeId) : null;
  const chase = needsFollowUp(a);
  const kindValue = role ? `role:${role.id}` : path ? `path:${path.id}` : "";

  return (
    <div className={`overflow-hidden rounded-[1.375rem] border bg-card shadow-sm ${level === 1 ? "border-rose-300" : "border-border"}`}>
      <div className="px-4 pb-3 pt-3.5">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <span className="truncate text-[16px] font-semibold">{a.companyName}</span>
              <PriorityBadge level={level} solid />
            </div>
            <div className="text-[13px] text-muted">
              {a.roleTitle}
              {a.salary ? ` · ${a.salary}` : ""}
            </div>
          </div>
        </div>

        {(role || path) && (
          <div className="mt-1.5">
            {role ? (
              <a
                href={`#hub-${roleSheetId(role.id)}`}
                data-hub-open={roleSheetId(role.id)}
                className="inline-flex items-center gap-1 rounded-full bg-blue-50 px-2 py-0.5 text-[11px] font-semibold text-blue-800"
              >
                {role.emoji} {role.short}
              </a>
            ) : (
              <span className="inline-flex rounded-full bg-tint px-2 py-0.5 text-[11px] font-semibold">{path!.name}</span>
            )}
          </div>
        )}

        <div className="mt-2.5 flex flex-wrap gap-1.5">
          {APPLICATION_STATUSES.map((st) => (
            <button
              key={st}
              type="button"
              onClick={() =>
                onPatch({
                  status: st,
                  // Moving it to "Applied" without a date on file stamps today —
                  // otherwise the date is a guess later.
                  ...(st === "Applied" && !a.appliedOn ? { appliedOn: today() } : {}),
                })
              }
              className="rounded-full px-2.5 py-1 text-[12px] transition-colors"
              style={a.status === st ? { background: "var(--good)", color: "#fff" } : { border: "1px solid var(--border)", color: "var(--muted)" }}
            >
              {st === "Interested" ? "Saved" : st}
            </button>
          ))}
        </div>

        {chase !== null && (
          <div className="mt-2.5 rounded-xl bg-amber-50 px-3 py-2 text-[12px] font-medium text-amber-900 ring-1 ring-amber-200">
            Sent {chase} days ago with no answer — time for a short follow-up. (People tab has a message to copy.)
          </div>
        )}

        <div className="mt-2 space-y-0.5 text-[12px] text-muted">
          {a.appliedOn && <div>Sent {shortDate(a.appliedOn)}</div>}
          {resume && <div>Resume: {resume.label}</div>}
          {a.notes && !open && <p className="line-clamp-2 whitespace-pre-wrap text-text">{a.notes}</p>}
        </div>

        <div className="mt-2 flex items-center justify-between">
          {a.link ? (
            <a href={a.link} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-[13px] font-medium text-good">
              Open the posting <ExternalLink size={13} />
            </a>
          ) : (
            <span />
          )}
          <button type="button" onClick={() => setOpen(!open)} aria-expanded={open} className="flex items-center gap-0.5 text-[12px] font-semibold text-muted">
            {open ? "Less" : "Edit"} <ChevronDown size={14} className={`transition-transform ${open ? "rotate-180" : ""}`} />
          </button>
        </div>
      </div>

      {open && (
        <div className="space-y-3 border-t border-border bg-bg/50 px-4 py-3.5">
          <PriorityPicker
            value={plan.jobPriority[a.id] ?? null}
            onChange={(l) => act({ kind: "job-priority", jobId: a.id, level: l })}
          />
          {!plan.jobPriority[a.id] && level && <p className="-mt-1.5 px-0.5 text-[11px] text-faint">Showing P{level} from its role — pick one to set this job&apos;s own.</p>}
          <Picker label="What kind of role is it?" value={kindValue} onChange={onKind} empty="Not sure / other" options={kindOptions} />
          <Picker
            label="Which resume did you send?"
            value={a.resumeId ?? ""}
            onChange={(v) => onPatch({ resumeId: v || null })}
            empty="Not sure yet"
            options={resumes.map((r) => ({ value: r.id, label: r.label }))}
          />
          <label className="block">
            <span className="mb-1.5 block text-[13px] text-muted">Notes</span>
            <textarea
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              onBlur={() => notes !== (a.notes ?? "") && onPatch({ notes })}
              rows={3}
              placeholder="Who you spoke to, what they said, interview date…"
              className="w-full rounded-xl border border-border bg-card px-3 py-2 text-[15px]"
            />
          </label>
          <button type="button" onClick={onDelete} className="flex items-center gap-1.5 text-[13px] text-muted">
            <Trash2 size={14} /> Remove this job
          </button>
        </div>
      )}
    </div>
  );
}

// ── Adding one by hand ───────────────────────────────────────────────────────

function AddJob({
  resumes,
  kindOptions,
  run,
  act,
  setError,
  onAdded,
  onCancel,
}: {
  resumes: Resume[];
  kindOptions: PickerOption[];
  run: Run;
  act: Act;
  setError: (m: string | null) => void;
  onAdded: (job: JobApplication) => void;
  onCancel: () => void;
}) {
  const [form, setForm] = useState({ companyName: "", roleTitle: "", salary: "", link: "", appliedOn: "", resumeId: "", kind: "", notes: "" });

  function add() {
    const companyName = form.companyName.trim();
    const roleTitle = form.roleTitle.trim();
    if (!companyName || !roleTitle) {
      setError("Needs at least a company and a job title.");
      return;
    }
    const d = { ...form };
    const pathId = d.kind.startsWith("path:") ? d.kind.slice(5) : null;
    const roleId = d.kind.startsWith("role:") ? d.kind.slice(5) : null;
    const status: ApplicationStatus = d.appliedOn ? "Applied" : "Interested";
    run(
      () =>
        addJobApplication({
          companyName,
          roleTitle,
          salary: d.salary,
          link: d.link,
          appliedOn: d.appliedOn || null,
          resumeId: d.resumeId || null,
          pathId,
          notes: d.notes,
          status,
        }),
      {
        onDone: (res) => {
          onAdded({
            id: res.id!,
            companyName,
            roleTitle,
            salary: d.salary.trim() || null,
            link: d.link.trim() || null,
            status,
            notes: d.notes.trim() || null,
            appliedOn: d.appliedOn || null,
            resumeId: d.resumeId || null,
            pathId,
            createdAt: new Date().toISOString(),
          });
          if (roleId) act({ kind: "job-role", jobId: res.id!, roleId });
        },
      }
    );
  }

  return (
    <Card className="space-y-2">
      <LinkPaste
        setError={setError}
        onRead={(preview) =>
          setForm((f) => ({
            ...f,
            // Only fill what's still blank, so a re-read can't wipe something
            // he already typed himself.
            companyName: f.companyName || preview.companyName || "",
            roleTitle: f.roleTitle || preview.roleTitle || "",
            salary: f.salary || preview.salary || "",
            link: preview.url,
            notes: f.notes || (preview.location ? `Where: ${preview.location}` : ""),
          }))
        }
      />
      <Field label="Company" placeholder="Who's hiring" value={form.companyName} onChange={(v) => setForm({ ...form, companyName: v })} />
      <Field label="Job title" placeholder="What the role is called" value={form.roleTitle} onChange={(v) => setForm({ ...form, roleTitle: v })} />
      <div className="grid grid-cols-2 gap-2">
        <Field label="Pay (optional)" placeholder="$25/hr" value={form.salary} onChange={(v) => setForm({ ...form, salary: v })} />
        <Field label="Date sent (optional)" value={form.appliedOn} onChange={(v) => setForm({ ...form, appliedOn: v })} type="date" />
      </div>
      <Field label="Link to the posting (optional)" placeholder="https://…" value={form.link} onChange={(v) => setForm({ ...form, link: v })} />
      <Picker label="What kind of role is it?" value={form.kind} onChange={(v) => setForm({ ...form, kind: v })} empty="Not sure / other" options={kindOptions} />
      <Picker
        label="Which resume did you send?"
        value={form.resumeId}
        onChange={(v) => setForm({ ...form, resumeId: v })}
        empty="Not sure yet"
        options={resumes.map((r) => ({ value: r.id, label: r.label }))}
      />
      <Field label="Notes (optional)" placeholder="Who you spoke to, what they said…" value={form.notes} onChange={(v) => setForm({ ...form, notes: v })} multiline />
      <SaveCancel onSave={add} onCancel={onCancel} saveLabel="Add the job" />
    </Card>
  );
}

// ── Finding jobs ─────────────────────────────────────────────────────────────
// The in-app search covers the free aggregators (Adzuna, Jooble) when their
// keys are set. Indeed and LinkedIn can't be searched from in here — Indeed
// closed its API and LinkedIn's is partner-only — so they're one tap away as
// links with the search already filled in.

function JobFinder({
  searchOn,
  plan,
  act,
  savedLinks,
  onSave,
  setError,
  preset,
}: {
  searchOn: boolean;
  plan: CareerPlan;
  act: Act;
  savedLinks: Set<string>;
  onSave: (hit: JobHit, roleId: string | null) => void;
  setError: (m: string | null) => void;
  preset: SearchPreset | null;
}) {
  const [what, setWhat] = useState(preset?.what ?? "");
  const [where, setWhere] = useState(plan.where);
  const [roleId, setRoleId] = useState<string | null>(preset?.roleId ?? null);
  const [hits, setHits] = useState<JobHit[] | null>(null);
  const [notes, setNotes] = useState<string[]>([]);
  const [busy, startSearch] = useTransition();
  const ran = useRef<number | null>(null);

  // Quick searches: his priorities first; with none set, the roles he could start now.
  const quick = useMemo(() => {
    const ranked = rankedIds(plan)
      .map((id) => roleById(id))
      .filter((r): r is NonNullable<typeof r> => r !== null);
    const list = ranked.length ? ranked : ROLES.filter((r) => r.speed === "now");
    return list.slice(0, 6).map((r) => ({ role: r, level: plan.priorities[r.id]?.level ?? null }));
  }, [plan]);

  function go(w = what, rid = roleId) {
    const q = w.trim();
    if (!q) {
      setError("Type what kind of work you're after.");
      return;
    }
    setError(null);
    if (where.trim() && where.trim() !== plan.where) act({ kind: "where", where: where.trim() });
    if (!searchOn) return;
    startSearch(async () => {
      const res = await searchJobs({ what: q, where });
      if (!res.ok) {
        setHits(null);
        setNotes([]);
        setError(res.error ?? "The search didn't come back.");
        return;
      }
      setHits(res.hits ?? []);
      setNotes(res.problems ?? []);
      setRoleId(rid);
    });
  }

  // A search started from a role's pop-up arrives here once.
  useEffect(() => {
    if (!preset || ran.current === preset.nonce) return;
    ran.current = preset.nonce;
    setWhat(preset.what);
    setRoleId(preset.roleId);
    go(preset.what, preset.roleId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [preset]);

  const role = roleId ? roleById(roleId) : null;
  const boards = role ? role.boards : DEFAULT_BOARDS;
  const q = what.trim();

  return (
    <Card className="space-y-3">
      <div className="flex items-center justify-between">
        <div className="text-[15px] font-semibold">🔍 Find investigator jobs</div>
        {!searchOn && <span className="text-[11px] text-faint">Opens the job sites</span>}
      </div>

      <div>
        <p className="mb-1.5 text-[12px] text-muted">{quick.some((x) => x.level) ? "Your priorities" : "Good places to start"}</p>
        <div className="flex flex-wrap gap-1.5">
          {quick.map(({ role: r, level }) => (
            <button
              key={r.id}
              type="button"
              onClick={() => {
                setWhat(r.searchTerms[0]);
                setRoleId(r.id);
                go(r.searchTerms[0], r.id);
              }}
              className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[12px] font-medium transition-colors ${
                roleId === r.id ? "bg-text text-card" : "border border-border bg-card text-text"
              }`}
            >
              {level && <PriorityBadge level={level} solid />}
              {r.emoji} {r.short}
            </button>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-2 gap-2">
        <input
          value={what}
          onChange={(e) => {
            setWhat(e.target.value);
            setRoleId(null);
          }}
          onKeyDown={(e) => e.key === "Enter" && go()}
          placeholder="Job title"
          className="w-full rounded-xl border border-border bg-bg px-3 py-2.5 text-[16px]"
        />
        <input
          value={where}
          onChange={(e) => setWhere(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && go()}
          placeholder="Where?"
          className="w-full rounded-xl border border-border bg-bg px-3 py-2.5 text-[16px]"
        />
      </div>

      {searchOn && (
        <button
          type="button"
          onClick={() => go()}
          disabled={busy}
          className="flex w-full items-center justify-center gap-1.5 rounded-xl py-2.5 text-[15px] font-medium text-white disabled:opacity-60"
          style={{ background: "var(--good)" }}
        >
          <Search size={15} /> {busy ? "Looking…" : "Search"}
        </button>
      )}

      {q && (
        <div>
          <p className="mb-1.5 text-[12px] text-muted">
            {searchOn ? "Also look on" : "Search"} &ldquo;{q}&rdquo; near {where || plan.where}:
          </p>
          <div className="flex flex-wrap gap-1.5">
            {boards.map((b) => (
              <a
                key={b}
                href={BOARDS[b].url(q, where || plan.where)}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 rounded-full border border-border px-2.5 py-1 text-[12px] font-semibold text-text hover:bg-tint"
              >
                {BOARDS[b].label} <ExternalLink size={11} />
              </a>
            ))}
          </div>
        </div>
      )}

      {notes.map((n) => (
        <p key={n} className="text-[12px]" style={{ color: "var(--warn)" }}>
          {n}
        </p>
      ))}

      {hits !== null && hits.length === 0 && <p className="text-[14px] text-muted">Nothing came back for that. Try another title from the role, or a bigger area.</p>}

      {hits !== null && hits.length > 0 && (
        <div className="space-y-2.5 pt-1">
          <p className="text-[12px] text-muted">
            {hits.length} found · tap Save to add one to your list{role ? ` as ${role.short}` : ""}
          </p>
          {hits.map((hit) => {
            const already = savedLinks.has(hit.url);
            return (
              <div key={hit.externalId} className="rounded-xl border border-border p-3">
                <div className="text-[15px] font-medium leading-snug">{hit.title}</div>
                <div className="mt-0.5 text-[13px] text-muted">{[hit.company, hit.location].filter(Boolean).join(" · ") || hit.source}</div>
                {hit.salary && (
                  <div className="mt-0.5 text-[13px]" style={{ color: "var(--good)" }}>
                    {hit.salary}
                  </div>
                )}
                {hit.snippet && <p className="mt-1.5 text-[13px] leading-snug text-muted">{hit.snippet}</p>}
                <div className="mt-2.5 flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => onSave(hit, roleId)}
                    disabled={already}
                    className="rounded-full px-3 py-1.5 text-[13px] font-medium disabled:opacity-60"
                    style={already ? { background: "var(--tint)", color: "var(--muted)" } : { background: "var(--good)", color: "#fff" }}
                  >
                    {already ? "Already saved" : "Save it"}
                  </button>
                  <a href={hit.url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-[13px] text-muted">
                    Open <ExternalLink size={13} />
                  </a>
                  <span className="ml-auto text-[11px] text-faint">via {hit.source}</span>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </Card>
  );
}

// ── Paste a link, let the app fill the form in ───────────────────────────────
// Reads the job page's own listing data — the same thing Google reads to build
// its job results — so most boards and company career pages fill themselves in.

function LinkPaste({ onRead, setError }: { onRead: (preview: LinkPreview) => void; setError: (m: string | null) => void }) {
  const [url, setUrl] = useState("");
  const [done, setDone] = useState(false);
  const [busy, startRead] = useTransition();

  function read() {
    if (!url.trim()) {
      setError("Paste a link first.");
      return;
    }
    setError(null);
    setDone(false);
    startRead(async () => {
      const res = await previewJobLink(url);
      if (!res.ok || !res.preview) {
        setError(res.error ?? "Couldn't read that page.");
        return;
      }
      onRead(res.preview);
      setDone(true);
    });
  }

  return (
    <div className="rounded-xl bg-tint p-3">
      <div className="mb-1.5 text-[13px] font-medium">Got a link? Paste it and skip the typing</div>
      <input
        value={url}
        onChange={(e) => {
          setUrl(e.target.value);
          setDone(false);
        }}
        onKeyDown={(e) => e.key === "Enter" && read()}
        placeholder="https://…"
        autoFocus
        className="w-full rounded-lg border border-border bg-card px-3 py-2 text-[16px]"
      />
      <button
        type="button"
        onClick={read}
        disabled={busy}
        className="mt-2 flex w-full items-center justify-center gap-1.5 rounded-lg border border-border bg-card py-2 text-[14px] disabled:opacity-60"
      >
        <Wand2 size={14} /> {busy ? "Reading the page…" : "Fill it in for me"}
      </button>
      {done && (
        <p className="mt-1.5 text-[12px]" style={{ color: "var(--good)" }}>
          Filled in below — check it over before saving.
        </p>
      )}
    </div>
  );
}
