"use client";

// ── People: who can get him in ───────────────────────────────────────────────
// In investigations most first jobs come through someone — an agency owner who
// takes on a trainee, an SIU manager who passes a resume along. Who's worth
// knowing, messages ready to copy, and his own list of contacts with a nudge
// for anyone gone quiet.

import { useState } from "react";
import { ExternalLink, Trash2 } from "lucide-react";
import { Card } from "../ui";
import { SOURCE_KINDS, daysSince, type NetworkSource, type SourceKind } from "@/lib/career";
import { TEMPLATES, WHO_TO_KNOW } from "@/lib/careerRoles";
import { addNetworkSource, deleteNetworkSource, updateNetworkSource } from "@/lib/actions";
import { AddButton, Box, CopyButton, Field, Picker, SaveCancel, SectionLabel, today, type Run } from "./bits";

const EMPTY_FORM = {
  name: "",
  kind: "Person" as SourceKind,
  company: "",
  howToReach: "",
  link: "",
  lastContact: "",
  nextStep: "",
  notes: "",
};

export default function PeopleTab({
  sources,
  setSources,
  run,
}: {
  sources: NetworkSource[];
  setSources: React.Dispatch<React.SetStateAction<NetworkSource[]>>;
  run: Run;
}) {
  const [adding, setAdding] = useState(false);
  const [form, setForm] = useState(EMPTY_FORM);
  const [openTemplate, setOpenTemplate] = useState<string | null>(null);

  // Anyone he hasn't spoken to in a month gets called out. A list of contacts
  // nobody follows up with isn't networking, it's a phone book.
  const stale = sources.filter((s) => {
    const d = daysSince(s.lastContact);
    return d === null || d >= 30;
  });

  function add() {
    const name = form.name.trim();
    if (!name) return;
    const d = { ...form, name };
    run(
      () =>
        addNetworkSource({
          name,
          kind: d.kind,
          company: d.company,
          howToReach: d.howToReach,
          link: d.link,
          lastContact: d.lastContact || null,
          nextStep: d.nextStep,
          notes: d.notes,
        }),
      {
        onDone: (res) => {
          setSources((prev) => [
            {
              id: res.id!,
              name,
              kind: d.kind,
              company: d.company.trim() || null,
              howToReach: d.howToReach.trim() || null,
              link: d.link.trim() || null,
              lastContact: d.lastContact || null,
              nextStep: d.nextStep.trim() || null,
              notes: d.notes.trim() || null,
            },
            ...prev,
          ]);
          setForm(EMPTY_FORM);
          setAdding(false);
        },
      }
    );
  }

  function patch(id: string, changes: Partial<NetworkSource>) {
    const before = sources;
    setSources((prev) => prev.map((s) => (s.id === id ? { ...s, ...changes } : s)));
    run(() => updateNetworkSource({ id, ...changes }), { onFail: () => setSources(before) });
  }

  function remove(id: string) {
    const before = sources;
    setSources((prev) => prev.filter((s) => s.id !== id));
    run(() => deleteNetworkSource(id), { onFail: () => setSources(before) });
  }

  function startFrom(who: (typeof WHO_TO_KNOW)[number]) {
    const group = /CALI|chapter/i.test(who.who);
    setForm({ ...EMPTY_FORM, name: who.who, kind: group ? "Group" : "Person", nextStep: who.how });
    setAdding(true);
    requestAnimationFrame(() => document.getElementById("career-add-person")?.scrollIntoView({ behavior: "smooth", block: "center" }));
  }

  return (
    <div className="space-y-6">
      <p className="px-1 text-[14px] leading-snug text-muted">
        In investigations, most first jobs come through someone. Keep the names here, and keep the conversations warm.
      </p>

      {sources.length > 0 && stale.length > 0 && (
        <div className="rounded-2xl bg-amber-50 px-4 py-3 text-[13px] font-medium text-amber-900 ring-1 ring-amber-200">
          {stale.length === 1 ? "1 person you haven't spoken to in a while." : `${stale.length} people you haven't spoken to in a while.`} A short message is enough.
        </div>
      )}

      <section>
        <SectionLabel>My people</SectionLabel>
        {sources.length === 0 ? (
          <Card>
            <p className="text-[14px] leading-snug text-muted">
              Nobody on the list yet. Start with the easy ones — old bosses, gym members who work in insurance or law enforcement, the friend who always knows somebody.
            </p>
          </Card>
        ) : (
          <div className="space-y-2.5">
            {sources.map((s) => {
              const d = daysSince(s.lastContact);
              return (
                <Card key={s.id}>
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <div className="text-[16px] font-medium">{s.name}</div>
                      <div className="text-[13px] text-muted">
                        {s.kind}
                        {s.company ? ` · ${s.company}` : ""}
                      </div>
                    </div>
                    <button type="button" onClick={() => remove(s.id)} aria-label={`Remove ${s.name}`} className="p-1 text-muted">
                      <Trash2 size={15} />
                    </button>
                  </div>
                  <div className="mt-2 space-y-1 text-[13px]">
                    {s.howToReach && <div className="text-muted">{s.howToReach}</div>}
                    {s.nextStep && (
                      <div>
                        <span className="text-muted">Next: </span>
                        {s.nextStep}
                      </div>
                    )}
                    {s.notes && <p className="whitespace-pre-wrap text-muted">{s.notes}</p>}
                  </div>
                  <div className="mt-2.5 flex items-center justify-between gap-2">
                    <span className="text-[12px]" style={{ color: d === null || d >= 30 ? "var(--warn)" : "var(--muted)" }}>
                      {d === null ? "Not spoken to yet" : d === 0 ? "Spoke to them today" : d === 1 ? "Spoke to them yesterday" : `${d} days since you spoke`}
                    </span>
                    <button type="button" onClick={() => patch(s.id, { lastContact: today() })} className="rounded-full border border-border px-3 py-1.5 text-[12px]">
                      Spoke today
                    </button>
                  </div>
                  {s.link && (
                    <a href={s.link} target="_blank" rel="noopener noreferrer" className="mt-2 inline-flex items-center gap-1 text-[13px] text-good">
                      Open <ExternalLink size={13} />
                    </a>
                  )}
                </Card>
              );
            })}
          </div>
        )}

        <div className="mt-2.5" id="career-add-person">
          {adding ? (
            <Card className="space-y-2">
              <Field label="Name" placeholder="Who or what is it" value={form.name} onChange={(v) => setForm({ ...form, name: v })} autoFocus />
              <Picker
                label="What kind?"
                value={form.kind}
                onChange={(v) => setForm({ ...form, kind: (v || "Person") as SourceKind })}
                options={SOURCE_KINDS.map((k) => ({ value: k, label: k }))}
              />
              <Field label="Where they work (optional)" value={form.company} onChange={(v) => setForm({ ...form, company: v })} />
              <Field label="How to reach them (optional)" placeholder="Phone, email, or where you message them" value={form.howToReach} onChange={(v) => setForm({ ...form, howToReach: v })} />
              <Field label="Link (optional)" placeholder="https://…" value={form.link} onChange={(v) => setForm({ ...form, link: v })} />
              <Field label="Last time you spoke (optional)" value={form.lastContact} onChange={(v) => setForm({ ...form, lastContact: v })} type="date" />
              <Field label="What's the next step? (optional)" placeholder="Ring them back, send the resume…" value={form.nextStep} onChange={(v) => setForm({ ...form, nextStep: v })} />
              <Field label="Notes (optional)" value={form.notes} onChange={(v) => setForm({ ...form, notes: v })} multiline />
              <SaveCancel
                onSave={add}
                onCancel={() => {
                  setAdding(false);
                  setForm(EMPTY_FORM);
                }}
                saveLabel="Add them"
              />
            </Card>
          ) : (
            <AddButton label="Add someone worth knowing" onClick={() => setAdding(true)} />
          )}
        </div>
      </section>

      <section>
        <SectionLabel>Who to know in investigations</SectionLabel>
        <Box>
          {WHO_TO_KNOW.map((w) => (
            <div key={w.who} className="flex items-start gap-3 border-b border-border px-3.5 py-3 last:border-b-0">
              <div className="min-w-0 flex-1">
                <p className="text-[14px] font-semibold">{w.who}</p>
                <p className="mt-0.5 text-[12px] leading-snug text-muted">{w.why}</p>
                <p className="mt-0.5 text-[12px] leading-snug text-text">→ {w.how}</p>
              </div>
              <button
                type="button"
                onClick={() => startFrom(w)}
                className="shrink-0 rounded-full border border-border px-2.5 py-1 text-[12px] font-semibold transition-colors hover:bg-tint"
              >
                + Add
              </button>
            </div>
          ))}
        </Box>
      </section>

      <section>
        <SectionLabel>Messages to copy</SectionLabel>
        <Box>
          {TEMPLATES.map((t) => {
            const open = openTemplate === t.id;
            return (
              <div key={t.id} className="border-b border-border last:border-b-0">
                <button
                  type="button"
                  onClick={() => setOpenTemplate(open ? null : t.id)}
                  aria-expanded={open}
                  className="flex w-full items-center justify-between gap-2 px-3.5 py-3 text-left text-[14px] font-medium transition-colors hover:bg-tint"
                >
                  {t.title}
                  <span className="text-[12px] text-faint">{open ? "Hide" : "Show"}</span>
                </button>
                {open && (
                  <div className="px-3.5 pb-3.5">
                    <p className="whitespace-pre-wrap rounded-xl bg-tint p-3 text-[13px] leading-relaxed">{t.text}</p>
                    <div className="mt-2 flex items-center justify-between gap-2">
                      <span className="text-[11px] text-faint">Fill in the [brackets] before sending.</span>
                      <CopyButton text={t.text} />
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </Box>
      </section>
    </div>
  );
}
