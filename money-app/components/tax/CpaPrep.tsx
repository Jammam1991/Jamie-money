"use client";

/**
 * CPA prep: the running list of things to raise with the accountant, plus the
 * paperwork that backs each one up.
 *
 * The file list and the upload button live in `TaxFiles.tsx`, shared with the
 * Global "What the CPA needs" checklist so a document uploaded on either screen
 * is the same row in the same bucket.
 */

import { useMemo, useState, useTransition } from "react";
import { createTaxNote, deleteTaxNote, updateTaxNote } from "@/lib/tax-center-actions";
import type {
  TaxDocument,
  TaxNote,
  TaxNotePatch,
  TaxSide,
} from "@/lib/tax-center-types";
import { TaxDocumentList, TaxFileUploader } from "./TaxFiles";

type Props = {
  /** Which side a NEW note is filed under. Existing notes carry their own. */
  side: TaxSide;
  year: number;
  notes: TaxNote[];
  documents: TaxDocument[];
  /**
   * Global mode: the list spans both sides, so each row says which one it came
   * from and the add form lets you pick. The Personal and Business pages leave
   * this off — there, the side is the page you're standing on.
   */
  spansSides?: boolean;
  /**
   * Global hides the documents card: files live on the checklist tab there,
   * attached to the line that asked for them, and a second unattached list on
   * the same screen is just somewhere for them to go missing.
   */
  showDocuments?: boolean;
};

const KIND_LABEL: Record<TaxNote["kind"], string> = {
  question: "Ask the CPA",
  note: "Context for the CPA",
  todo: "My to-do",
};

const STATUS_LABEL: Record<TaxNote["status"], string> = {
  open: "Open",
  asked: "Sent to CPA",
  resolved: "Answered",
};

const PRIORITY_ORDER: Record<TaxNote["priority"], number> = { high: 0, normal: 1, low: 2 };

/** Prompts worth having on the list, seeded with one tap each. */
const STARTERS = [
  "Should I elect S-corp for the gym to cut self-employment tax?",
  "How much of the home office is actually deductible?",
  "Which vehicle expenses can I write off — mileage or actual?",
  "How should the money I've lent the business be treated?",
  "Am I withholding enough, or should I start quarterly estimates?",
  "What does the divorce change about my filing status this year?",
  "Can prior-year business losses carry forward against this year?",
  "Are the contractor 1099s all filed and clean?",
];

const fmtDate = (iso: string) => {
  const [y, m, d] = iso.slice(0, 10).split("-");
  return `${m}/${d}/${y}`;
};

export function CpaPrep({
  side,
  year,
  notes,
  documents,
  spansSides = false,
  showDocuments = true,
}: Props) {
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [showResolved, setShowResolved] = useState(false);

  const [newTitle, setNewTitle] = useState("");
  const [newBody, setNewBody] = useState("");
  const [newKind, setNewKind] = useState<TaxNote["kind"]>("question");
  const [newPriority, setNewPriority] = useState<TaxNote["priority"]>("normal");
  // Business notes were always visible on the shared page and personal ones never
  // were, so each side opens on the behavior it already had. Sticky within the
  // session: filing several to share in a row shouldn't need several clicks.
  const [newShared, setNewShared] = useState(side === "business");
  // Only meaningful in global mode; elsewhere the page's own side is the answer.
  const [newSide, setNewSide] = useState<TaxSide>(side);

  const docsByNote = useMemo(() => {
    const map = new Map<string, TaxDocument[]>();
    for (const d of documents) {
      const key = d.note_id ?? "__loose__";
      map.set(key, [...(map.get(key) ?? []), d]);
    }
    return map;
  }, [documents]);

  const visible = useMemo(() => {
    const list = notes.filter((n) => showResolved || n.status !== "resolved");
    return [...list].sort((a, b) => {
      // Resolved items sink; within a bucket the loud stuff floats up.
      if ((a.status === "resolved") !== (b.status === "resolved")) {
        return a.status === "resolved" ? 1 : -1;
      }
      const p = PRIORITY_ORDER[a.priority] - PRIORITY_ORDER[b.priority];
      if (p !== 0) return p;
      return b.created_at.localeCompare(a.created_at);
    });
  }, [notes, showResolved]);

  const openCount = notes.filter((n) => n.status !== "resolved").length;
  const looseDocs = docsByNote.get("__loose__") ?? [];

  function add(title: string, body?: string) {
    if (!title.trim()) return;
    startTransition(async () => {
      const res = await createTaxNote({
        side: spansSides ? newSide : side,
        taxYear: year,
        title,
        body,
        kind: newKind,
        priority: newPriority,
        sharedWithCpa: newShared,
      });
      if (res.error) setError(res.error);
      else {
        setNewTitle("");
        setNewBody("");
        setError(null);
      }
    });
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-sm text-muted">
            {openCount === 0
              ? "Nothing on the list yet."
              : `${openCount} thing${openCount === 1 ? "" : "s"} to go over for ${year}.`}{" "}
            {documents.length > 0 && (
              <span className="text-faint">
                {documents.length} document{documents.length === 1 ? "" : "s"} attached.
              </span>
            )}
          </p>
        </div>
        <label className="flex items-center gap-1.5 text-xs text-muted cursor-pointer">
          <input
            type="checkbox"
            checked={showResolved}
            onChange={(e) => setShowResolved(e.target.checked)}
            className="accent-emerald-600"
          />
          Show answered
        </label>
      </div>

      {error && (
        <div className="rounded-xl bg-neg/10 border border-neg/30 p-3 text-xs text-neg">{error}</div>
      )}

      {/* ── Add ──────────────────────────────────────────────────────────── */}
      <div className="bg-card rounded-2xl border border-border shadow-sm p-4 space-y-3">
        <input
          value={newTitle}
          onChange={(e) => setNewTitle(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              add(newTitle, newBody);
            }
          }}
          placeholder="What do you want to ask or tell your CPA?"
          className="w-full text-sm px-3 py-2 rounded-xl bg-surface border border-border text-foreground placeholder:text-faint"
        />
        <textarea
          value={newBody}
          onChange={(e) => setNewBody(e.target.value)}
          placeholder="Details, numbers, background… (optional)"
          rows={2}
          className="w-full text-sm px-3 py-2 rounded-xl bg-surface border border-border text-foreground placeholder:text-faint resize-y"
        />
        <div className="flex flex-wrap items-center gap-2">
          <select
            value={newKind}
            onChange={(e) => setNewKind(e.target.value as TaxNote["kind"])}
            className="text-xs px-2 py-1.5 rounded-lg bg-surface border border-border text-foreground"
          >
            {(Object.keys(KIND_LABEL) as TaxNote["kind"][]).map((k) => (
              <option key={k} value={k}>
                {KIND_LABEL[k]}
              </option>
            ))}
          </select>
          <select
            value={newPriority}
            onChange={(e) => setNewPriority(e.target.value as TaxNote["priority"])}
            className="text-xs px-2 py-1.5 rounded-lg bg-surface border border-border text-foreground"
          >
            <option value="high">Important</option>
            <option value="normal">Normal</option>
            <option value="low">Whenever</option>
          </select>
          <label
            className="flex items-center gap-1.5 text-xs text-muted cursor-pointer select-none"
            title="Anyone on your shared-access list sees this note on their page, if you left their Questions and notes section on."
          >
            <input
              type="checkbox"
              checked={newShared}
              onChange={(e) => setNewShared(e.target.checked)}
              className="h-3.5 w-3.5 accent-emerald-600"
            />
            Share with my accountant
          </label>
          {spansSides && (
            <select
              value={newSide}
              onChange={(e) => setNewSide(e.target.value as TaxSide)}
              title="Which Tax Center this question also shows up on"
              className="text-xs px-2 py-1.5 rounded-lg bg-surface border border-border text-foreground"
            >
              <option value="personal">Files under Personal</option>
              <option value="business">Files under Business (the gym)</option>
            </select>
          )}
          <div className="flex-1" />
          <button
            onClick={() => add(newTitle, newBody)}
            disabled={pending || !newTitle.trim()}
            className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-emerald-600 text-white hover:bg-emerald-700 disabled:opacity-40"
          >
            Add to the list
          </button>
        </div>
      </div>

      {/* ── Starters ─────────────────────────────────────────────────────── */}
      {notes.length === 0 && (
        <div className="bg-surface rounded-2xl p-4">
          <p className="text-xs font-semibold text-muted mb-2">
            Not sure where to start? Tap any of these to add it.
          </p>
          <div className="flex flex-wrap gap-2">
            {STARTERS.map((s) => (
              <button
                key={s}
                onClick={() => add(s)}
                disabled={pending}
                className="text-left text-xs px-2.5 py-1.5 rounded-lg bg-card border border-border text-muted hover:text-foreground hover:border-emerald-500/50 transition-colors disabled:opacity-50"
              >
                {s}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* ── The list ─────────────────────────────────────────────────────── */}
      <div className="space-y-3">
        {visible.map((note) => (
          <NoteCard
            // Keying on updated_at remounts the card whenever the server row
            // changes, so a stale local draft can't shadow a saved edit —
            // cheaper and less fragile than syncing state back in an effect.
            key={`${note.id}:${note.updated_at}`}
            note={note}
            year={year}
            showSide={spansSides}
            documents={docsByNote.get(note.id) ?? []}
            onError={setError}
          />
        ))}
      </div>

      {/* ── Loose documents ──────────────────────────────────────────────── */}
      {showDocuments && (
        <div className="bg-card rounded-2xl border border-border shadow-sm overflow-hidden">
          <div className="px-4 py-2.5 bg-surface border-b border-border">
            <h2 className="text-sm font-semibold text-foreground">Documents for {year}</h2>
            <p className="text-[11px] text-faint mt-0.5">
              W-2s, 1099s, closing statements, receipts — anything to hand over.
            </p>
          </div>
          <div className="p-4 space-y-3">
            <TaxDocumentList documents={looseDocs} side={side} onError={setError} />
            <TaxFileUploader side={side} year={year} onError={setError} />
          </div>
        </div>
      )}
    </div>
  );
}

// ─── One item ─────────────────────────────────────────────────────────────────

function NoteCard({
  note,
  year,
  documents,
  showSide,
  onError,
}: {
  note: TaxNote;
  year: number;
  documents: TaxDocument[];
  /** Global mode shows which Tax Center this one belongs to. */
  showSide?: boolean;
  onError: (m: string | null) => void;
}) {
  // The note's OWN side, not the page's. On Global the two differ, and using
  // the page's would revalidate the wrong Tax Center after an edit.
  const side = note.side;
  const [pending, startTransition] = useTransition();
  const [editing, setEditing] = useState(false);
  const [title, setTitle] = useState(note.title);
  const [body, setBody] = useState(note.body ?? "");
  const [answer, setAnswer] = useState(note.cpa_answer ?? "");
  const [showAnswer, setShowAnswer] = useState(!!note.cpa_answer);

  const patch = (p: TaxNotePatch) =>
    startTransition(async () => {
      const res = await updateTaxNote(note.id, side, p);
      if (res.error) onError(res.error);
      else onError(null);
    });

  const resolved = note.status === "resolved";

  return (
    <div
      className={`bg-card rounded-2xl border shadow-sm overflow-hidden ${
        resolved
          ? "border-border opacity-70"
          : note.priority === "high"
            ? "border-warn/40"
            : "border-border"
      }`}
    >
      <div className="p-4 space-y-2.5">
        <div className="flex items-start gap-2.5">
          <button
            onClick={() => patch({ status: resolved ? "open" : "resolved" })}
            disabled={pending}
            title={resolved ? "Reopen" : "Mark answered"}
            className={`mt-0.5 w-4.5 h-4.5 shrink-0 rounded-md border flex items-center justify-center transition-colors ${
              resolved ? "bg-emerald-600 border-emerald-600" : "border-border hover:border-emerald-500"
            }`}
            style={{ width: 18, height: 18 }}
          >
            {resolved && (
              <svg className="w-3 h-3 text-white" viewBox="0 0 20 20" fill="currentColor">
                <path
                  fillRule="evenodd"
                  d="M16.7 5.3a1 1 0 010 1.4l-7.5 7.5a1 1 0 01-1.4 0L3.3 9.7a1 1 0 011.4-1.4l3.8 3.8 6.8-6.8a1 1 0 011.4 0z"
                  clipRule="evenodd"
                />
              </svg>
            )}
          </button>

          <div className="min-w-0 flex-1">
            {editing ? (
              <div className="space-y-2">
                <input
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  className="w-full text-sm px-2 py-1.5 rounded-lg bg-surface border border-border text-foreground"
                />
                <textarea
                  value={body}
                  onChange={(e) => setBody(e.target.value)}
                  rows={3}
                  placeholder="Details…"
                  className="w-full text-sm px-2 py-1.5 rounded-lg bg-surface border border-border text-foreground resize-y"
                />
                <div className="flex gap-2">
                  <button
                    onClick={() => {
                      patch({ title: title.trim() || note.title, body: body.trim() || null });
                      setEditing(false);
                    }}
                    className="px-2.5 py-1 rounded-lg text-xs font-semibold bg-emerald-600 text-white"
                  >
                    Save
                  </button>
                  <button
                    onClick={() => {
                      setTitle(note.title);
                      setBody(note.body ?? "");
                      setEditing(false);
                    }}
                    className="px-2.5 py-1 rounded-lg text-xs font-medium text-muted hover:text-foreground"
                  >
                    Cancel
                  </button>
                </div>
              </div>
            ) : (
              <>
                <p
                  className={`text-sm font-medium ${
                    resolved ? "text-muted line-through" : "text-foreground"
                  }`}
                >
                  {note.title}
                </p>
                {note.body && (
                  <p className="text-xs text-muted mt-1 whitespace-pre-wrap leading-relaxed">
                    {note.body}
                  </p>
                )}
              </>
            )}
          </div>

          {!editing && (
            <div className="flex items-center gap-1 shrink-0">
              <button
                onClick={() => setEditing(true)}
                className="text-[11px] font-medium text-muted hover:text-foreground px-1"
              >
                Edit
              </button>
              <button
                onClick={() =>
                  startTransition(async () => {
                    const res = await deleteTaxNote(note.id, side);
                    if (res.error) onError(res.error);
                  })
                }
                className="text-[11px] font-medium text-neg hover:underline px-1"
              >
                Delete
              </button>
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5 pl-7">
          <Chip>{KIND_LABEL[note.kind]}</Chip>
          {/* Only Global offers this: it's the one list spanning both Tax Centers,
              so it's the only place where sending a note to the other side
              doesn't make it vanish off the screen you're standing on. Keeps the
              chip's two colours so the list still sorts itself out at a glance. */}
          {showSide && (
            <select
              value={note.side}
              onChange={(e) => patch({ side: e.target.value as TaxSide })}
              disabled={pending}
              title="Which Tax Center this note is filed under. Moving it takes its files along."
              className={`text-[11px] px-1.5 py-0.5 rounded-md font-medium border-0 disabled:opacity-50 ${
                note.side === "business"
                  ? "bg-blue-500/15 text-blue-700"
                  : "bg-emerald-500/15 text-emerald-700"
              }`}
            >
              <option value="personal">Personal</option>
              <option value="business">Business</option>
            </select>
          )}
          {note.priority === "high" && <Chip tone="warn">Important</Chip>}
          {/* Flippable after the fact, and it says which state it's in rather than
              what clicking would do — you should be able to glance down the list
              and see what your accountant can read. */}
          <button
            onClick={() => patch({ shared_with_cpa: !note.shared_with_cpa })}
            disabled={pending}
            title={
              note.shared_with_cpa
                ? "Your accountant sees this note. Click to keep it private."
                : "Private to you. Click to share it with your accountant."
            }
            className={`px-1.5 py-0.5 rounded-md text-[10px] font-semibold uppercase tracking-wide transition-colors disabled:opacity-50 ${
              note.shared_with_cpa
                ? "bg-emerald-600/15 text-emerald-700 hover:bg-emerald-600/25"
                : "bg-surface text-faint hover:text-muted"
            }`}
          >
            {note.shared_with_cpa ? "Shared" : "Private"}
          </button>
          <select
            value={note.status}
            onChange={(e) => patch({ status: e.target.value as TaxNote["status"] })}
            className="text-[11px] px-1.5 py-0.5 rounded-md bg-surface border border-border text-muted"
          >
            {(Object.keys(STATUS_LABEL) as TaxNote["status"][]).map((s) => (
              <option key={s} value={s}>
                {STATUS_LABEL[s]}
              </option>
            ))}
          </select>
          <select
            value={note.priority}
            onChange={(e) => patch({ priority: e.target.value as TaxNote["priority"] })}
            className="text-[11px] px-1.5 py-0.5 rounded-md bg-surface border border-border text-muted"
          >
            <option value="high">Important</option>
            <option value="normal">Normal</option>
            <option value="low">Whenever</option>
          </select>
          <span className="text-[11px] text-faint">{fmtDate(note.created_at)}</span>
        </div>

        {/* CPA's answer */}
        <div className="pl-7">
          {showAnswer || note.cpa_answer ? (
            <div className="space-y-1.5">
              <p className="text-[11px] font-semibold text-muted">What the CPA said</p>
              <textarea
                value={answer}
                onChange={(e) => setAnswer(e.target.value)}
                onBlur={() => {
                  if (answer.trim() !== (note.cpa_answer ?? "")) {
                    patch({ cpa_answer: answer.trim() || null });
                  }
                }}
                rows={2}
                placeholder="Type their answer here so you don't lose it…"
                className="w-full text-xs px-2 py-1.5 rounded-lg bg-surface border border-border text-foreground placeholder:text-faint resize-y"
              />
            </div>
          ) : (
            <button
              onClick={() => setShowAnswer(true)}
              className="text-[11px] font-medium text-muted hover:text-foreground underline"
            >
              + Record their answer
            </button>
          )}
        </div>

        {/* Attachments */}
        <div className="pl-7 space-y-2">
          <TaxDocumentList documents={documents} side={side} onError={onError} compact />
          <TaxFileUploader side={side} year={year} noteId={note.id} onError={onError} compact />
        </div>
      </div>
    </div>
  );
}

function Chip({ children, tone }: { children: React.ReactNode; tone?: "warn" }) {
  const cls = tone === "warn" ? "bg-warn/15 text-warn" : "bg-surface text-muted";
  return (
    <span className={`text-[11px] px-1.5 py-0.5 rounded-md font-medium ${cls}`}>{children}</span>
  );
}
