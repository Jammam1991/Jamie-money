"use client";

// ── Prep: everything that makes him hireable ─────────────────────────────────
// The PI license hours, the certificates, the skills, interview practice, and
// the resume — the gym turned into investigator experience, the words his
// priorities' postings look for, and the resumes he keeps.

import { useMemo, useRef, useState } from "react";
import { ChevronDown, ExternalLink, FileText, Trash2, Upload } from "lucide-react";
import { Card } from "../ui";
import type { Resume } from "@/lib/career";
import { CERTS, INTERVIEW, LINKS, ROLES, SKILLS, TRANSFERABLE, roleById } from "@/lib/careerRoles";
import { HOURS_TARGETS, priorityOf, rankedIds, totalHours, type CareerPlan, type CertStatus } from "@/lib/careerPlan";
import { deleteResume, uploadResume } from "@/lib/actions";
import {
  AddButton,
  Box,
  CheckRow,
  Chip,
  CopyButton,
  Field,
  Meter,
  PriorityBadge,
  SaveCancel,
  SectionLabel,
  shortDate,
  today,
  type Act,
  type Run,
} from "./bits";

const CERT_STATUS_LABEL: Record<CertStatus, string> = { todo: "Not yet", working: "Working on it", done: "Done" };

export default function PrepTab({
  plan,
  act,
  resumes,
  setResumes,
  run,
  setError,
}: {
  plan: CareerPlan;
  act: Act;
  resumes: Resume[];
  setResumes: React.Dispatch<React.SetStateAction<Resume[]>>;
  run: Run;
  setError: (m: string | null) => void;
}) {
  const ranked = useMemo(
    () =>
      rankedIds(plan)
        .map((id) => roleById(id))
        .filter((r): r is NonNullable<typeof r> => r !== null),
    [plan]
  );

  // Which certificates his priorities call for, best priority first.
  const certLevel = useMemo(() => {
    const m = new Map<string, number>();
    for (const r of ranked) {
      const lvl = priorityOf(plan, r.id) ?? 9;
      for (const c of r.certs) if (!m.has(c) || m.get(c)! > lvl) m.set(c, lvl);
    }
    return m;
  }, [ranked, plan]);
  const certs = [...CERTS].sort((a, b) => (certLevel.get(a.id) ?? 9) - (certLevel.get(b.id) ?? 9));

  const skillsDone = SKILLS.filter((sk) => plan.done[`skill:${sk.id}`]).length;
  const qsDone = INTERVIEW.filter((q) => plan.done[`q:${q.id}`]).length;
  const roleQs = ranked.slice(0, 2).flatMap((r) => r.interview.map((q) => ({ q, role: r })));
  const words = [...new Set(ranked.slice(0, 3).flatMap((r) => r.resumeWords))];

  return (
    <div className="space-y-6">
      <Hours plan={plan} act={act} />

      <section>
        <SectionLabel right={<span className="text-[11px] text-faint">Tap to change</span>}>Certificates and licenses</SectionLabel>
        <Box>
          {certs.map((c) => {
            const st = plan.certs[c.id] ?? "todo";
            const lvl = certLevel.get(c.id);
            return (
              <div key={c.id} className="border-b border-border px-3.5 py-3 last:border-b-0">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <a href={c.link} target="_blank" rel="noopener noreferrer" className="text-[14px] font-semibold hover:underline">
                        {c.name}
                      </a>
                      {lvl !== undefined && lvl < 9 && <PriorityBadge level={lvl as 1 | 2 | 3 | 4 | 5} />}
                    </div>
                    <p className="mt-0.5 text-[12px] leading-snug text-muted">{c.what}</p>
                    <p className="mt-0.5 text-[11px] text-faint">{c.effort}</p>
                  </div>
                </div>
                <div className="mt-2 grid grid-cols-3 gap-1 rounded-full bg-tint p-0.5 text-[12px] font-semibold">
                  {(["todo", "working", "done"] as CertStatus[]).map((v) => (
                    <button
                      key={v}
                      type="button"
                      onClick={() => act({ kind: "cert", id: c.id, status: v })}
                      className={`rounded-full py-1.5 transition-colors ${
                        st === v ? (v === "done" ? "bg-emerald-600 text-white" : v === "working" ? "bg-amber-400 text-amber-950" : "bg-card shadow-sm") : "text-muted"
                      }`}
                    >
                      {CERT_STATUS_LABEL[v]}
                    </button>
                  ))}
                </div>
              </div>
            );
          })}
        </Box>
        <p className="mt-1.5 px-1 text-[11px] text-faint">A P-badge means one of your priority roles asks for it.</p>
      </section>

      <section>
        <SectionLabel right={<span className="text-[12px] font-semibold tabular-nums text-muted">{skillsDone}/{SKILLS.length} strong</span>}>Skills to build</SectionLabel>
        <Box>
          {SKILLS.map((sk) => (
            <SkillRow key={sk.id} skill={sk} done={!!plan.done[`skill:${sk.id}`]} onToggle={() => act({ kind: "check", id: `skill:${sk.id}`, done: !plan.done[`skill:${sk.id}`] })} />
          ))}
        </Box>
        <p className="mt-1.5 px-1 text-[11px] text-faint">Tick one once you&apos;d be comfortable talking about it in an interview.</p>
      </section>

      <section>
        <SectionLabel right={<span className="text-[12px] font-semibold tabular-nums text-muted">{qsDone}/{INTERVIEW.length} practiced</span>}>Interview practice</SectionLabel>
        <Box>
          {INTERVIEW.map((q) => (
            <CheckRow key={q.id} done={!!plan.done[`q:${q.id}`]} onToggle={() => act({ kind: "check", id: `q:${q.id}`, done: !plan.done[`q:${q.id}`] })} detail={q.tip}>
              {q.q}
            </CheckRow>
          ))}
        </Box>
        {roleQs.length > 0 && (
          <div className="mt-3">
            <p className="mb-1.5 px-1 text-[12px] font-semibold text-muted">For your top priorities</p>
            <Box>
              {roleQs.map(({ q, role }) => {
                const id = `rq:${role.id}:${role.interview.indexOf(q)}`;
                return (
                  <CheckRow key={id} done={!!plan.done[id]} onToggle={() => act({ kind: "check", id, done: !plan.done[id] })} tag={<span className="shrink-0 text-[16px]">{role.emoji}</span>}>
                    {q}
                  </CheckRow>
                );
              })}
            </Box>
          </div>
        )}
        <p className="mt-1.5 px-1 text-[11px] text-faint">Say each answer out loud: what happened, what you did, how it turned out. Two minutes, max.</p>
      </section>

      <section>
        <SectionLabel>Your resume</SectionLabel>
        <Card className="space-y-4">
          <div>
            <p className="text-[14px] font-semibold">Turn what you&apos;ve done into investigator experience</p>
            <p className="mt-0.5 text-[12px] text-muted">Only use the ones that are true. Copy the line and make it yours.</p>
            <div className="mt-2.5 space-y-2">
              {TRANSFERABLE.map((t) => (
                <div key={t.did} className="rounded-xl bg-tint p-3">
                  <p className="text-[11px] font-bold uppercase tracking-[0.1em] text-faint">If you {t.did.charAt(0).toLowerCase() + t.did.slice(1)}</p>
                  <div className="mt-1 flex items-start justify-between gap-2">
                    <p className="text-[14px] leading-snug">{t.write}</p>
                    <CopyButton text={t.write} />
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div>
            <p className="text-[14px] font-semibold">Words the postings look for</p>
            <p className="mt-0.5 text-[12px] text-muted">
              {words.length ? "From your top priorities. Software screens resumes for these — use the ones that fit you." : "Set a priority on the Roles tab to see the words those postings look for."}
            </p>
            {words.length > 0 && (
              <div className="mt-2 flex flex-wrap gap-1.5">
                {words.map((w) => (
                  <Chip key={w} className="bg-violet-50 text-violet-800">
                    {w}
                  </Chip>
                ))}
              </div>
            )}
          </div>

          <div>
            <p className="text-[14px] font-semibold">Investigator resume checklist</p>
            <ul className="mt-1.5 space-y-1 text-[13px] leading-snug text-muted">
              <li>• One page. Clean, plain layout — no photos or graphics.</li>
              <li>• A two-line summary at the top that says &ldquo;investigator&rdquo; and names the role.</li>
              <li>• Numbers wherever you can: cases, dollars, people, hours.</li>
              <li>• Clean driving record, Spanish, licenses and certificates near the top if you have them.</li>
              <li>• One version per kind of role — an SIU resume and a loss prevention one read differently.</li>
              <li>• Save as PDF and name it &ldquo;Jamie [Last name] – Resume – [Role].pdf&rdquo;.</li>
            </ul>
          </div>
        </Card>
      </section>

      <ResumeShelf resumes={resumes} setResumes={setResumes} run={run} setError={setError} />

      <section>
        <SectionLabel>Useful places</SectionLabel>
        <Box>
          {LINKS.map((l) => (
            <a
              key={l.href}
              href={l.href}
              target="_blank"
              rel="noopener noreferrer"
              className="flex items-center gap-3 border-b border-border px-3.5 py-2.5 transition-colors last:border-b-0 hover:bg-tint"
            >
              <span className="min-w-0 flex-1">
                <span className="block text-[14px] font-medium">{l.label}</span>
                <span className="block text-[12px] text-muted">{l.note}</span>
              </span>
              <ExternalLink size={14} className="shrink-0 text-faint" />
            </a>
          ))}
        </Box>
      </section>
    </div>
  );
}

function SkillRow({ skill, done, onToggle }: { skill: (typeof SKILLS)[number]; done: boolean; onToggle: () => void }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="border-b border-border last:border-b-0">
      <div className="flex items-start gap-3 px-3.5 py-3">
        <button
          type="button"
          role="checkbox"
          aria-checked={done}
          aria-label={`I'm good at ${skill.name}`}
          onClick={onToggle}
          className={`mt-0.5 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full border-2 text-[11px] font-black transition-colors ${
            done ? "border-emerald-600 bg-emerald-600 text-white" : "border-border bg-card"
          }`}
        >
          {done ? "✓" : ""}
        </button>
        <button type="button" onClick={() => setOpen(!open)} className="min-w-0 flex-1 text-left" aria-expanded={open}>
          <span className="flex items-center justify-between gap-2">
            <span className="text-[14px] font-medium">
              {skill.emoji} {skill.name}
            </span>
            <ChevronDown size={14} className={`shrink-0 text-faint transition-transform ${open ? "rotate-180" : ""}`} />
          </span>
          <span className="mt-0.5 block text-[12px] leading-snug text-muted">{skill.why}</span>
          {open && <span className="mt-1.5 block rounded-lg bg-tint px-2.5 py-2 text-[12px] leading-snug text-text">How to practice: {skill.practice}</span>}
        </button>
      </div>
    </div>
  );
}

// ── PI license hours ─────────────────────────────────────────────────────────

const TARGET_LABEL: Record<number, string> = { 6000: "6,000 · no degree", 5000: "5,000 · AA degree", 4000: "4,000 · BA / law degree" };

function Hours({ plan, act }: { plan: CareerPlan; act: Act }) {
  const [adding, setAdding] = useState(false);
  const [form, setForm] = useState({ date: today(), hours: "", what: "" });
  const [showAll, setShowAll] = useState(false);
  const total = totalHours(plan);
  const pct = Math.min(100, (total / plan.hoursTarget) * 100);
  const left = Math.max(0, plan.hoursTarget - total);
  // A full-time year is about 2,000 paid hours.
  const yearsLeft = left / 2000;
  const shown = showAll ? plan.hours : plan.hours.slice(0, 4);
  const relevant = ["pi", "surveillance", "defense-investigator"].some((id) => priorityOf(plan, id) !== null);

  function add() {
    const hours = Number(form.hours);
    if (!form.date || !Number.isFinite(hours) || hours <= 0) return;
    act({ kind: "hours-add", entry: { id: crypto.randomUUID(), date: form.date, hours, what: form.what.trim() } });
    setForm({ date: today(), hours: "", what: "" });
    setAdding(false);
  }

  return (
    <section>
      <SectionLabel>Hours toward a PI license</SectionLabel>
      <Card className={`space-y-3 ${relevant ? "border-indigo-200" : ""}`}>
        <div className="flex items-end justify-between gap-3">
          <div>
            <p className="text-[30px] font-black leading-none tabular-nums">
              {total.toLocaleString("en-US")}
              <span className="text-[15px] font-semibold text-muted"> / {plan.hoursTarget.toLocaleString("en-US")} hrs</span>
            </p>
            <p className="mt-1 text-[12px] text-muted">
              {total === 0
                ? "Start counting from your first paid investigator job."
                : left === 0
                  ? "That's enough to apply to BSIS. 🎉"
                  : `${left.toLocaleString("en-US")} to go — about ${yearsLeft < 1 ? `${Math.max(1, Math.round(yearsLeft * 12))} months` : `${yearsLeft.toFixed(1)} years`} full time.`}
            </p>
          </div>
          <span className="text-[22px] font-extrabold tabular-nums text-indigo-700">{Math.floor(pct)}%</span>
        </div>
        <Meter pct={pct} className="bg-indigo-500" />

        <div className="grid grid-cols-3 gap-1 rounded-full bg-tint p-0.5 text-[11px] font-semibold">
          {HOURS_TARGETS.map((t) => (
            <button
              key={t}
              type="button"
              onClick={() => act({ kind: "hours-target", target: t })}
              className={`rounded-full px-1 py-1.5 leading-tight ${plan.hoursTarget === t ? "bg-card shadow-sm" : "text-muted"}`}
            >
              {TARGET_LABEL[t]}
            </button>
          ))}
        </div>

        {plan.hours.length > 0 && (
          <div className="overflow-hidden rounded-xl border border-border">
            {shown.map((e) => (
              <div key={e.id} className="flex items-center gap-3 border-b border-border px-3 py-2 text-[13px] last:border-b-0">
                <span className="w-24 shrink-0 text-muted">{shortDate(e.date)}</span>
                <span className="min-w-0 flex-1 truncate">{e.what || "Investigative work"}</span>
                <span className="shrink-0 font-semibold tabular-nums">{e.hours.toLocaleString("en-US")} h</span>
                <button type="button" onClick={() => act({ kind: "hours-remove", id: e.id })} aria-label="Remove this entry" className="shrink-0 p-0.5 text-faint">
                  <Trash2 size={13} />
                </button>
              </div>
            ))}
            {plan.hours.length > 4 && (
              <button type="button" onClick={() => setShowAll(!showAll)} className="w-full py-2 text-[12px] font-semibold text-muted">
                {showAll ? "Show fewer" : `Show all ${plan.hours.length}`}
              </button>
            )}
          </div>
        )}

        {adding ? (
          <div className="space-y-2 rounded-xl bg-tint p-3">
            <div className="grid grid-cols-2 gap-2">
              <Field label="Date (or week ending)" type="date" value={form.date} onChange={(v) => setForm({ ...form, date: v })} />
              <Field label="Hours" numeric placeholder="40" value={form.hours} onChange={(v) => setForm({ ...form, hours: v })} autoFocus />
            </div>
            <Field label="Who for / what (optional)" placeholder="e.g. ABC Investigations — surveillance" value={form.what} onChange={(v) => setForm({ ...form, what: v })} />
            <SaveCancel onSave={add} onCancel={() => setAdding(false)} saveLabel="Log the hours" />
          </div>
        ) : (
          <AddButton label="Log paid hours" onClick={() => setAdding(true)} />
        )}

        <p className="text-[11px] leading-snug text-faint">
          Only paid investigative work counts (an agency, an insurer&apos;s SIU, law enforcement, a public defender…). Keep pay stubs — BSIS asks employers to confirm
          your hours.
        </p>
      </Card>
    </section>
  );
}

// ── The resumes he keeps ─────────────────────────────────────────────────────

function ResumeShelf({
  resumes,
  setResumes,
  run,
  setError,
}: {
  resumes: Resume[];
  setResumes: React.Dispatch<React.SetStateAction<Resume[]>>;
  run: Run;
  setError: (m: string | null) => void;
}) {
  const [adding, setAdding] = useState(false);
  const [label, setLabel] = useState("");
  const [aimedAt, setAimedAt] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);

  function upload() {
    const file = fileRef.current?.files?.[0];
    if (!file) {
      setError("Pick a file first.");
      return;
    }
    if (!label.trim()) {
      setError("Give this resume a name so you can tell them apart.");
      return;
    }
    const data = new FormData();
    data.set("file", file);
    data.set("label", label.trim());
    data.set("aimedAt", aimedAt.trim());
    const snapshot = { label: label.trim(), aimedAt: aimedAt.trim(), fileName: file.name };
    run(() => uploadResume(data), {
      onDone: (res) => {
        setResumes((prev) => [
          {
            id: res.id!,
            label: snapshot.label,
            aimedAt: snapshot.aimedAt || null,
            fileName: snapshot.fileName,
            uploadedAt: new Date().toISOString(),
            // The download link is signed on the server. This one hasn't been
            // through a page load yet, so there's nothing to link to until it has.
            url: null,
          },
          ...prev,
        ]);
        setLabel("");
        setAimedAt("");
        if (fileRef.current) fileRef.current.value = "";
        setAdding(false);
      },
    });
  }

  function remove(id: string) {
    const before = resumes;
    setResumes((prev) => prev.filter((r) => r.id !== id));
    run(() => deleteResume(id), { onFail: () => setResumes(before) });
  }

  return (
    <section>
      <SectionLabel>My resumes</SectionLabel>
      {resumes.length === 0 ? (
        <Card>
          <p className="text-[14px] leading-snug text-muted">No resumes saved yet. Keep one per kind of role — a version written for the work always beats one general copy.</p>
        </Card>
      ) : (
        <div className="space-y-2.5">
          {resumes.map((r) => (
            <Card key={r.id}>
              <div className="flex items-start gap-3">
                <div className="mt-0.5 text-muted">
                  <FileText size={18} />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="text-[15px] font-medium">{r.label}</div>
                  {r.aimedAt && <div className="text-[13px] text-muted">For: {r.aimedAt}</div>}
                  <div className="truncate text-[12px] text-faint">{r.fileName}</div>
                  {r.url ? (
                    <a href={r.url} target="_blank" rel="noopener noreferrer" className="mt-1.5 inline-flex items-center gap-1 text-[13px] text-good">
                      Open it <ExternalLink size={13} />
                    </a>
                  ) : (
                    <div className="mt-1.5 text-[12px] text-faint">Saved — reload the page to open it.</div>
                  )}
                </div>
                <button type="button" onClick={() => remove(r.id)} aria-label={`Delete ${r.label}`} className="p-1 text-muted">
                  <Trash2 size={15} />
                </button>
              </div>
            </Card>
          ))}
        </div>
      )}

      <div className="mt-2.5">
        {adding ? (
          <Card className="space-y-2">
            <Field label="Name this version" placeholder="e.g. Insurance SIU — 2026" value={label} onChange={setLabel} autoFocus />
            <Field label="What kind of job is it written for? (optional)" placeholder="e.g. SIU and claims investigator roles" value={aimedAt} onChange={setAimedAt} />
            <div>
              <div className="mb-1.5 text-[13px] text-muted">The file — PDF or Word, up to 5 MB</div>
              <input
                ref={fileRef}
                type="file"
                accept=".pdf,.doc,.docx,application/pdf,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
                className="w-full rounded-xl border border-border bg-bg px-3 py-2.5 text-[14px] file:mr-3 file:rounded-lg file:border-0 file:bg-tint file:px-3 file:py-1.5 file:text-[13px]"
              />
            </div>
            <SaveCancel onSave={upload} onCancel={() => setAdding(false)} saveLabel="Save it" />
          </Card>
        ) : (
          <AddButton label="Add a resume" icon={<Upload size={15} />} onClick={() => setAdding(true)} />
        )}
      </div>
    </section>
  );
}

// Used by the Plan tab's summary.
export function prepSummary(plan: CareerPlan) {
  return {
    skills: SKILLS.filter((sk) => plan.done[`skill:${sk.id}`]).length,
    skillsTotal: SKILLS.length,
    questions: INTERVIEW.filter((q) => plan.done[`q:${q.id}`]).length,
    questionsTotal: INTERVIEW.length,
    certsDone: CERTS.filter((c) => plan.certs[c.id] === "done").length,
    certsWorking: CERTS.filter((c) => plan.certs[c.id] === "working").length,
    hours: totalHours(plan),
    roles: ROLES.length,
  };
}
