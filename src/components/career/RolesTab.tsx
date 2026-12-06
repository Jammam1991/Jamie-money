"use client";

// ── Roles: every kind of investigator work, and his own ideas ───────────────
// The library (careerRoles.ts) as cards, each with the priority toggle right
// on it, and a full pop-up per role: the day, who hires, pay, what it takes,
// the step-by-step way in, and where to find the jobs. Below them, the paths
// he's added himself, scored the same three ways as before and with a
// priority of their own.

import { useMemo, useState, type ReactNode } from "react";
import { ChevronRight, ExternalLink, Search, Trash2 } from "lucide-react";
import { Card } from "../ui";
import {
  PATH_STATUSES,
  pathScore,
  sortPaths,
  type CareerPath,
  type JobApplication,
  type PathStatus,
} from "@/lib/career";
import {
  BOARDS,
  CERTS,
  INTERVIEW,
  ROLES,
  SKILLS,
  SPEEDS,
  TRACKS,
  payRange,
  type InvestigatorRole,
  type RoleTrack,
} from "@/lib/careerRoles";
import { pathKey, priorityOf, type CareerPlan, type CertStatus } from "@/lib/careerPlan";
import { addCareerPath, deleteCareerPath, updateCareerPath } from "@/lib/actions";
import {
  AddButton,
  Box,
  CheckRow,
  Chip,
  Field,
  Meter,
  PriorityBadge,
  PriorityPicker,
  SaveCancel,
  SectionLabel,
  money,
  type Act,
  type Run,
} from "./bits";

export const roleSheetId = (id: string) => `role-${id}`;

/** Steps ticked off on a role's way in. */
export function roleProgress(plan: CareerPlan, role: InvestigatorRole) {
  const done = role.steps.filter((st) => plan.done[st.id]).length;
  return { done, total: role.steps.length, pct: Math.round((done / role.steps.length) * 100) };
}

type Filter = "all" | "now" | "ranked" | RoleTrack;

const FILTERS: [Filter, string][] = [
  ["all", "All"],
  ["ranked", "My priorities"],
  ["now", "Start now"],
  ["private", "Private"],
  ["company", "Company"],
  ["government", "Government"],
  ["police", "Law enforcement"],
];

export default function RolesTab({
  plan,
  act,
  paths,
  setPaths,
  apps,
  run,
}: {
  plan: CareerPlan;
  act: Act;
  paths: CareerPath[];
  setPaths: React.Dispatch<React.SetStateAction<CareerPath[]>>;
  apps: JobApplication[];
  run: Run;
}) {
  const [filter, setFilter] = useState<Filter>("all");

  // Priorities first (P1 at the top), then the quickest to start.
  const shown = useMemo(() => {
    const list = ROLES.filter((r) => {
      if (filter === "all") return true;
      if (filter === "ranked") return priorityOf(plan, r.id) !== null;
      if (filter === "now") return r.speed === "now";
      return r.track === filter;
    });
    return list.sort((a, b) => {
      const pa = priorityOf(plan, a.id) ?? 9;
      const pb = priorityOf(plan, b.id) ?? 9;
      return pa - pb || (plan.priorities[a.id]?.at ?? "").localeCompare(plan.priorities[b.id]?.at ?? "") || SPEEDS[a.speed].order - SPEEDS[b.speed].order;
    });
  }, [filter, plan]);

  const jobsFor = (roleId: string) => apps.filter((a) => plan.jobRoles[a.id] === roleId).length;

  return (
    <div className="space-y-5">
      <p className="px-1 text-[14px] leading-snug text-muted">
        {ROLES.length} kinds of investigator work around LA. Give the ones you&apos;d go for a priority — <b className="text-text">1 is the one you want most</b>. Tap a card for
        everything about it.
      </p>

      <div className="-mx-1 flex gap-1.5 overflow-x-auto px-1 pb-1 [scrollbar-width:none]">
        {FILTERS.map(([key, label]) => (
          <button
            key={key}
            type="button"
            onClick={() => setFilter(key)}
            className={`shrink-0 rounded-full px-3 py-1.5 text-[13px] font-medium transition-colors ${
              filter === key ? "bg-text text-card" : "border border-border bg-card text-muted"
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {shown.length === 0 ? (
        <Card>
          <p className="text-[14px] text-muted">
            {filter === "ranked" ? "Nothing has a priority yet. Pick one below — tap 1 on the role you want most." : "Nothing here."}
          </p>
        </Card>
      ) : (
        <div className="space-y-3">
          {shown.map((r) => (
            <RoleCard key={r.id} role={r} plan={plan} act={act} jobs={jobsFor(r.id)} />
          ))}
        </div>
      )}

      <OwnPaths paths={paths} setPaths={setPaths} run={run} plan={plan} act={act} />
    </div>
  );
}

function RoleCard({ role, plan, act, jobs }: { role: InvestigatorRole; plan: CareerPlan; act: Act; jobs: number }) {
  const level = priorityOf(plan, role.id);
  const prog = roleProgress(plan, role);
  const sheet = roleSheetId(role.id);
  return (
    <div className={`overflow-hidden rounded-[1.375rem] border bg-card shadow-sm ${level === 1 ? "border-rose-300 ring-1 ring-rose-200" : "border-border"}`}>
      <a href={`#hub-${sheet}`} data-hub-open={sheet} className="block px-4 pb-2 pt-3.5 transition-colors hover:bg-tint/60">
        <div className="flex items-start gap-3">
          <span className="mt-0.5 text-[26px] leading-none" aria-hidden>
            {role.emoji}
          </span>
          <div className="min-w-0 flex-1">
            <div className="flex items-start justify-between gap-2">
              <span className="text-[16px] font-semibold leading-snug">{role.name}</span>
              <PriorityBadge level={level} solid />
            </div>
            <p className="mt-0.5 line-clamp-2 text-[13px] leading-snug text-muted">{role.oneLine}</p>
            <div className="mt-2 flex flex-wrap gap-1.5">
              <Chip className="font-semibold text-emerald-800">{payRange(role.pay)}</Chip>
              <Chip className={role.speed === "now" ? "bg-emerald-50 text-emerald-800 ring-1 ring-emerald-200" : ""}>{SPEEDS[role.speed].label}</Chip>
              <Chip>
                {TRACKS[role.track].emoji} {TRACKS[role.track].label}
              </Chip>
              {jobs > 0 && <Chip className="bg-blue-50 text-blue-800">{jobs} saved {jobs === 1 ? "job" : "jobs"}</Chip>}
            </div>
            {prog.done > 0 && (
              <div className="mt-2.5 flex items-center gap-2">
                <div className="flex-1">
                  <Meter pct={prog.pct} className="bg-emerald-500" />
                </div>
                <span className="text-[11px] font-semibold tabular-nums text-muted">
                  {prog.done}/{prog.total} steps
                </span>
              </div>
            )}
          </div>
        </div>
      </a>
      <div className="flex items-center justify-between gap-2 border-t border-border px-4 py-2.5">
        <PriorityPicker compact value={level} onChange={(l) => act({ kind: "priority", id: role.id, level: l })} />
        <a href={`#hub-${sheet}`} data-hub-open={sheet} className="flex shrink-0 items-center text-[12px] font-semibold text-blue-700">
          More <ChevronRight size={14} />
        </a>
      </div>
    </div>
  );
}

// ── The pop-up for one role ──────────────────────────────────────────────────

function Block({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section>
      <h3 className="mb-1.5 px-1 text-[11px] font-bold uppercase tracking-[0.14em] text-faint">{title}</h3>
      {children}
    </section>
  );
}

function Bullets({ items, numbered = false }: { items: string[]; numbered?: boolean }) {
  return (
    <Box>
      <ul className="divide-y divide-border">
        {items.map((t, i) => (
          <li key={i} className="flex gap-2.5 px-3.5 py-2.5 text-[14px] leading-snug">
            <span className="w-4 shrink-0 text-center font-bold text-faint">{numbered ? i + 1 : "•"}</span>
            <span className="min-w-0 flex-1">{t}</span>
          </li>
        ))}
      </ul>
    </Box>
  );
}

const CERT_WORD: Record<CertStatus, string> = { todo: "Not yet", working: "Working on it", done: "Done ✓" };
const NEXT_CERT: Record<CertStatus, CertStatus> = { todo: "working", working: "done", done: "todo" };

export function RoleDetail({
  role,
  plan,
  act,
  jobs,
  searchOn,
  onSearch,
}: {
  role: InvestigatorRole;
  plan: CareerPlan;
  act: Act;
  jobs: JobApplication[];
  searchOn: boolean;
  /** Opens the Jobs tab with this search ready. */
  onSearch: (what: string, roleId: string) => void;
}) {
  const level = priorityOf(plan, role.id);
  const prog = roleProgress(plan, role);
  const [note, setNote] = useState(plan.notes[role.id] ?? "");
  const [term, setTerm] = useState(role.searchTerms[0]);
  const shared = INTERVIEW.slice(0, 3);

  return (
    <div className="space-y-5">
      <div className={`rounded-2xl border p-3.5 ${level ? "border-rose-200 bg-rose-50/60" : "border-border bg-card"}`}>
        <PriorityPicker value={level} onChange={(l) => act({ kind: "priority", id: role.id, level: l })} />
      </div>

      <div className="grid grid-cols-2 gap-2">
        <Fact label="Pay around LA" value={payRange(role.pay)} note={role.pay.note ?? "Rough range — check real postings"} />
        <Fact label="How soon" value={SPEEDS[role.speed].short} note={role.startNote} />
      </div>

      <Block title="A day in the job">
        <Bullets items={role.day} numbered />
      </Block>

      <Block title="Who hires around LA">
        <Bullets items={role.employers} />
      </Block>

      <Block title="What it takes">
        <Bullets items={role.needs} />
        <div className="mt-2 rounded-2xl bg-blue-50 px-3.5 py-3 text-[13px] leading-snug text-blue-900 ring-1 ring-blue-100">
          <b>License:</b> {role.license}
        </div>
      </Block>

      <Block title={`Your way in · ${prog.done} of ${prog.total} done`}>
        <div className="mb-2 px-1">
          <Meter pct={prog.pct} className="bg-emerald-500" />
        </div>
        <Box>
          {role.steps.map((st, i) => (
            <CheckRow key={st.id} done={!!plan.done[st.id]} onToggle={() => act({ kind: "check", id: st.id, done: !plan.done[st.id] })} detail={st.detail}>
              <span className="mr-1 text-faint">{i + 1}.</span> {st.text}
            </CheckRow>
          ))}
        </Box>
      </Block>

      <Block title="Find these jobs">
        <Box className="space-y-3 p-3.5">
          <div className="flex flex-wrap gap-1.5">
            {role.searchTerms.map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => setTerm(t)}
                className={`rounded-full px-2.5 py-1 text-[12px] font-medium transition-colors ${term === t ? "bg-text text-card" : "bg-tint text-text"}`}
              >
                {t}
              </button>
            ))}
          </div>
          {searchOn && (
            <a
              href="#_"
              data-hub-close
              onClick={() => onSearch(term, role.id)}
              className="flex w-full items-center justify-center gap-1.5 rounded-xl bg-emerald-700 py-2.5 text-[14px] font-semibold text-white"
            >
              <Search size={15} /> Search &ldquo;{term}&rdquo; here
            </a>
          )}
          <div>
            <p className="mb-1.5 text-[12px] text-muted">
              Open &ldquo;{term}&rdquo; near {plan.where} on:
            </p>
            <div className="flex flex-wrap gap-1.5">
              {role.boards.map((b) => (
                <a
                  key={b}
                  href={BOARDS[b].url(term, plan.where)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 rounded-full border border-border px-2.5 py-1 text-[12px] font-semibold text-text hover:bg-tint"
                >
                  {BOARDS[b].label} <ExternalLink size={11} />
                </a>
              ))}
            </div>
          </div>
          {jobs.length > 0 && (
            <p className="text-[12px] text-muted">
              Saved for this role: {jobs.map((j) => j.companyName).join(", ")}
            </p>
          )}
        </Box>
      </Block>

      <Block title="Certificates that help">
        <Box>
          {role.certs.map((id) => {
            const c = CERTS.find((x) => x.id === id);
            if (!c) return null;
            const st = plan.certs[id] ?? "todo";
            return (
              <div key={id} className="flex items-start gap-3 border-b border-border px-3.5 py-3 last:border-b-0">
                <div className="min-w-0 flex-1">
                  <a href={c.link} target="_blank" rel="noopener noreferrer" className="text-[14px] font-semibold hover:underline">
                    {c.name}
                  </a>
                  <p className="mt-0.5 text-[12px] leading-snug text-muted">{c.what}</p>
                  <p className="mt-0.5 text-[11px] text-faint">{c.effort}</p>
                </div>
                <button
                  type="button"
                  onClick={() => act({ kind: "cert", id, status: NEXT_CERT[st] })}
                  className={`shrink-0 rounded-full px-2.5 py-1 text-[11px] font-bold ${
                    st === "done" ? "bg-emerald-600 text-white" : st === "working" ? "bg-amber-100 text-amber-900" : "bg-tint text-muted"
                  }`}
                >
                  {CERT_WORD[st]}
                </button>
              </div>
            );
          })}
        </Box>
      </Block>

      <Block title="Skills that matter most">
        <div className="flex flex-wrap gap-1.5 px-0.5">
          {role.skills.map((id) => {
            const sk = SKILLS.find((x) => x.id === id);
            if (!sk) return null;
            const good = !!plan.done[`skill:${id}`];
            return (
              <span key={id} className={`rounded-full px-2.5 py-1 text-[12px] font-medium ${good ? "bg-emerald-50 text-emerald-800 ring-1 ring-emerald-200" : "bg-tint text-text"}`}>
                {sk.emoji} {sk.name}
                {good ? " ✓" : ""}
              </span>
            );
          })}
        </div>
      </Block>

      <Block title="Words for your resume">
        <div className="flex flex-wrap gap-1.5 px-0.5">
          {role.resumeWords.map((w) => (
            <Chip key={w} className="bg-violet-50 text-violet-800">
              {w}
            </Chip>
          ))}
        </div>
      </Block>

      <Block title="Interview questions to prepare">
        <Bullets items={[...role.interview, ...shared.map((q) => q.q)]} />
      </Block>

      <Block title="Where it leads">
        <div className="flex flex-wrap items-center gap-1 px-0.5 text-[13px]">
          {role.ladder.map((step, i) => (
            <span key={step} className="flex items-center gap-1">
              {i > 0 && <ChevronRight size={14} className="text-faint" />}
              <span className="rounded-lg bg-card px-2 py-1 font-medium ring-1 ring-border">{step}</span>
            </span>
          ))}
        </div>
      </Block>

      <div className="grid gap-2 sm:grid-cols-2">
        <div className="rounded-2xl bg-emerald-50 p-3.5 ring-1 ring-emerald-100">
          <p className="text-[11px] font-bold uppercase tracking-[0.12em] text-emerald-800">You&apos;d like it if</p>
          <ul className="mt-1 space-y-1 text-[13px] leading-snug text-emerald-950">
            {role.goodFit.map((t) => (
              <li key={t}>• {t}</li>
            ))}
          </ul>
        </div>
        <div className="rounded-2xl bg-amber-50 p-3.5 ring-1 ring-amber-100">
          <p className="text-[11px] font-bold uppercase tracking-[0.12em] text-amber-800">Watch out for</p>
          <ul className="mt-1 space-y-1 text-[13px] leading-snug text-amber-950">
            {role.watchOut.map((t) => (
              <li key={t}>• {t}</li>
            ))}
          </ul>
        </div>
      </div>

      <Block title="Your notes">
        <textarea
          value={note}
          onChange={(e) => setNote(e.target.value)}
          onBlur={() => note !== (plan.notes[role.id] ?? "") && act({ kind: "note", id: role.id, text: note })}
          rows={3}
          placeholder="What you like about it, who you know there, questions to ask…"
          className="w-full rounded-2xl border border-border bg-card px-3.5 py-2.5 text-[15px]"
        />
      </Block>
    </div>
  );
}

function Fact({ label, value, note }: { label: string; value: string; note: string }) {
  return (
    <div className="rounded-2xl border border-border bg-card p-3">
      <p className="text-[10px] font-bold uppercase tracking-[0.12em] text-faint">{label}</p>
      <p className="mt-0.5 text-[18px] font-extrabold tabular-nums leading-tight">{value}</p>
      <p className="mt-1 text-[11px] leading-snug text-muted">{note}</p>
    </div>
  );
}

// ── His own ideas (career_paths) ─────────────────────────────────────────────

const STATUS_STYLE: Record<PathStatus, { bg: string; fg: string }> = {
  Exploring: { bg: "var(--tint)", fg: "var(--muted)" },
  Shortlist: { bg: "var(--good-bg)", fg: "var(--good)" },
  "Ruled out": { bg: "var(--tint)", fg: "var(--faint)" },
};

function scoreColor(score: number): string {
  if (score >= 80) return "var(--good)";
  if (score >= 60) return "var(--reg)";
  if (score >= 40) return "var(--warn)";
  return "var(--faint)";
}

function OwnPaths({
  paths,
  setPaths,
  run,
  plan,
  act,
}: {
  paths: CareerPath[];
  setPaths: React.Dispatch<React.SetStateAction<CareerPath[]>>;
  run: Run;
  plan: CareerPlan;
  act: Act;
}) {
  const [adding, setAdding] = useState(false);
  const [form, setForm] = useState({ name: "", whatItIs: "", whatItTakes: "", payLow: "", payHigh: "" });
  const [openId, setOpenId] = useState<string | null>(null);
  const [showRuledOut, setShowRuledOut] = useState(false);
  const live = paths.filter((p) => p.status !== "Ruled out");
  const out = paths.filter((p) => p.status === "Ruled out");

  function add() {
    const name = form.name.trim();
    if (!name) return;
    const payLow = form.payLow ? Number(form.payLow) : null;
    const payHigh = form.payHigh ? Number(form.payHigh) : null;
    const draft = { ...form };
    run(() => addCareerPath({ name, whatItIs: draft.whatItIs, whatItTakes: draft.whatItTakes, payLow, payHigh }), {
      onDone: (res) => {
        setPaths((prev) =>
          sortPaths([
            ...prev,
            {
              id: res.id!,
              name,
              whatItIs: draft.whatItIs.trim() || null,
              whatItTakes: draft.whatItTakes.trim() || null,
              payLow,
              payHigh,
              wantIt: 3,
              paysEnough: 3,
              easyToStart: 3,
              status: "Exploring",
              notes: null,
            },
          ])
        );
        setForm({ name: "", whatItIs: "", whatItTakes: "", payLow: "", payHigh: "" });
        setAdding(false);
      },
    });
  }

  function patch(id: string, changes: Partial<CareerPath>) {
    const before = paths;
    setPaths((prev) => sortPaths(prev.map((p) => (p.id === id ? { ...p, ...changes } : p))));
    run(() => updateCareerPath({ id, ...changes }), { onFail: () => setPaths(before) });
  }

  function remove(id: string) {
    const before = paths;
    setPaths((prev) => prev.filter((p) => p.id !== id));
    if (plan.priorities[pathKey(id)]) act({ kind: "priority", id: pathKey(id), level: null });
    run(() => deleteCareerPath(id), { onFail: () => setPaths(before) });
  }

  const card = (p: CareerPath) => (
    <PathCard
      key={p.id}
      path={p}
      level={priorityOf(plan, pathKey(p.id))}
      onPriority={(l) => act({ kind: "priority", id: pathKey(p.id), level: l })}
      open={openId === p.id}
      onToggle={() => setOpenId(openId === p.id ? null : p.id)}
      onPatch={(changes) => patch(p.id, changes)}
      onDelete={() => remove(p.id)}
    />
  );

  return (
    <section>
      <SectionLabel>Your own ideas</SectionLabel>
      <p className="mb-2.5 px-1 text-[13px] leading-snug text-muted">
        Anything outside the list — investigator or not. Score each one the same three ways and give it a priority too.
      </p>
      <div className="space-y-2.5">
        {live.map(card)}
        {adding ? (
          <Card className="space-y-2">
            <Field label="What's the idea?" placeholder="e.g. Arson investigator" value={form.name} onChange={(v) => setForm({ ...form, name: v })} autoFocus />
            <Field label="What is it, in your words? (optional)" placeholder="What the day actually looks like" value={form.whatItIs} onChange={(v) => setForm({ ...form, whatItIs: v })} multiline />
            <Field label="What would it take to start? (optional)" placeholder="Course, license, hours, gear…" value={form.whatItTakes} onChange={(v) => setForm({ ...form, whatItTakes: v })} multiline />
            <div className="grid grid-cols-2 gap-2">
              <Field label="Pay — low end a year" placeholder="40000" value={form.payLow} onChange={(v) => setForm({ ...form, payLow: v })} numeric />
              <Field label="Pay — good year" placeholder="80000" value={form.payHigh} onChange={(v) => setForm({ ...form, payHigh: v })} numeric />
            </div>
            <SaveCancel onSave={add} onCancel={() => setAdding(false)} saveLabel="Add it" />
          </Card>
        ) : (
          <AddButton label="Add an idea of your own" onClick={() => setAdding(true)} />
        )}
        {out.length > 0 && (
          <div>
            <button type="button" onClick={() => setShowRuledOut(!showRuledOut)} className="px-1 text-[13px] text-muted">
              {showRuledOut ? "Hide" : "Show"} the {out.length} you&apos;ve ruled out
            </button>
            {showRuledOut && <div className="mt-2.5 space-y-2.5">{out.map(card)}</div>}
          </div>
        )}
      </div>
    </section>
  );
}

function PathCard({
  path,
  level,
  onPriority,
  open,
  onToggle,
  onPatch,
  onDelete,
}: {
  path: CareerPath;
  level: ReturnType<typeof priorityOf>;
  onPriority: (l: ReturnType<typeof priorityOf>) => void;
  open: boolean;
  onToggle: () => void;
  onPatch: (changes: Partial<CareerPath>) => void;
  onDelete: () => void;
}) {
  const score = pathScore(path);
  const color = scoreColor(score);
  const [notes, setNotes] = useState(path.notes ?? "");

  return (
    <div className={`overflow-hidden rounded-[1.375rem] border border-border bg-card shadow-sm ${path.status === "Ruled out" ? "opacity-60" : ""}`}>
      <button type="button" onClick={onToggle} className="w-full px-4 pb-2.5 pt-3.5 text-left">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <span className="text-[16px] font-semibold">{path.name}</span>
              <PriorityBadge level={level} solid />
            </div>
            {(path.payLow || path.payHigh) && (
              <div className="mt-0.5 text-[13px] text-muted">
                {path.payLow && path.payHigh ? `${money(path.payLow)} – ${money(path.payHigh)} a year` : `${money(path.payLow ?? path.payHigh ?? 0)} a year`}
              </div>
            )}
          </div>
          <div className="text-right">
            <div className="text-[22px] font-semibold leading-none" style={{ color }}>
              {score}%
            </div>
            <div className="mt-0.5 text-[11px] text-muted">fit</div>
          </div>
        </div>
        <div className="mt-2.5 h-2 overflow-hidden rounded-full bg-tint">
          <div className="h-full rounded-full transition-all duration-500" style={{ width: `${score}%`, background: color }} />
        </div>
        <div className="mt-2 flex items-center justify-between">
          <span className="rounded-full px-2.5 py-1 text-[12px] font-medium" style={{ background: STATUS_STYLE[path.status].bg, color: STATUS_STYLE[path.status].fg }}>
            {path.status}
          </span>
          <span className="text-[12px] text-muted">{open ? "Tap to close" : "Tap to score it"}</span>
        </div>
      </button>
      <div className="border-t border-border px-4 py-2.5">
        <PriorityPicker compact value={level} onChange={onPriority} />
      </div>

      {open && (
        <div className="space-y-4 border-t border-border px-4 pb-4 pt-4">
          {path.whatItIs && <p className="whitespace-pre-wrap text-[14px] leading-snug">{path.whatItIs}</p>}
          {path.whatItTakes && (
            <div className="rounded-xl bg-tint p-3">
              <div className="text-[12px] font-medium text-muted">To get started</div>
              <p className="mt-1 whitespace-pre-wrap text-[14px] leading-snug">{path.whatItTakes}</p>
            </div>
          )}
          <Rating label="Do I actually want to do this?" low="Not really" high="Love it" value={path.wantIt} onChange={(v) => onPatch({ wantIt: v })} />
          <Rating label="Does the money work for my life?" low="Not close" high="Plenty" value={path.paysEnough} onChange={(v) => onPatch({ paysEnough: v })} />
          <Rating label="How easy is it to start?" low="Years away" high="Could start now" value={path.easyToStart} onChange={(v) => onPatch({ easyToStart: v })} />
          <div>
            <div className="mb-1.5 text-[13px] text-muted">Where it stands</div>
            <div className="flex flex-wrap gap-1.5">
              {PATH_STATUSES.map((st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => onPatch({ status: st })}
                  className="rounded-full px-3 py-1.5 text-[13px] transition-colors"
                  style={path.status === st ? { background: "var(--text)", color: "var(--card)" } : { border: "1px solid var(--border)", color: "var(--muted)" }}
                >
                  {st}
                </button>
              ))}
            </div>
          </div>
          <div>
            <div className="mb-1.5 text-[13px] text-muted">Notes to yourself</div>
            <textarea
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              onBlur={() => notes !== (path.notes ?? "") && onPatch({ notes })}
              rows={2}
              placeholder="Anything you want to remember about this one"
              className="w-full rounded-xl border border-border bg-bg px-3 py-2 text-[15px]"
            />
          </div>
          <button type="button" onClick={onDelete} className="flex items-center gap-1.5 text-[13px] text-muted">
            <Trash2 size={14} /> Take this off the list
          </button>
        </div>
      )}
    </div>
  );
}

// Five taps instead of a slider: one tap is one save, and a thumb hits a
// button far more reliably than it drags a track on a phone.
function Rating({ label, low, high, value, onChange }: { label: string; low: string; high: string; value: number; onChange: (v: number) => void }) {
  return (
    <div>
      <div className="mb-1.5 text-[14px]">{label}</div>
      <div className="flex gap-1.5">
        {[1, 2, 3, 4, 5].map((n) => (
          <button
            key={n}
            type="button"
            onClick={() => onChange(n)}
            aria-label={`${label} — ${n} out of 5`}
            className="h-10 flex-1 rounded-xl text-[14px] font-medium transition-colors"
            style={n <= value ? { background: "var(--good)", color: "#fff" } : { background: "var(--tint)", color: "var(--faint)" }}
          >
            {n}
          </button>
        ))}
      </div>
      <div className="mt-1 flex justify-between text-[11px] text-faint">
        <span>{low}</span>
        <span>{high}</span>
      </div>
    </div>
  );
}
