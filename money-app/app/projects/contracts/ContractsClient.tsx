"use client";

import { Fragment, createContext, useContext, useEffect, useImperativeHandle, useMemo, useRef, useState, useTransition, type ReactNode, type Ref } from "react";
import { flushSync } from "react-dom";
import { useBackdropClose } from "@/lib/use-backdrop-close";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { SOFT_AMBER, SOFT_BLUE, SOFT_GREEN, softCard } from "@/lib/soft-card";
import { actionErrorMessage } from "@/lib/action-error";
import { createClient } from "@/lib/supabase/client";
import {
  CONTRACT_ACCEPT, CONTRACT_SIDES, CONTRACTS_BUCKET, KIND_LABEL, KINDS_FOR, MAX_CHAT_BYTES, MAX_CHAT_CONTRACTS,
  MAX_TOTAL_BYTES, NO_MARKS, SIDE_LABEL, contractMime, dateText, firstMarkedLine, liveStop, personText, sameSet, sentences, spotKey, summaryLines,
  type ChatRow, type ContractArea, type ContractComparison, type ContractKind, type ContractRow, type ContractSide, type FolderRow,
  type MarkSpot, type QuestionRow, type ReadingMark, type ReadingMarks,
} from "@/lib/contracts";
import {
  createFolder, deleteChat, deleteContract, deleteFolder, deleteQuestion, discardContractReplace,
  finishContractReplace, renameFolder, saveReadingMarks, startContractReplace, startContractUpload, updateContract, type ContractPatch,
} from "./actions";
import { FileViewer } from "./FileViewer";

type Result = { ok: true } | { ok: false; message: string };
/** Where a link from the Today card scrolls the opened document to. */
type Jump = "stop" | "followup" | "highlight";
type Filter = "all" | ContractSide;
/** Which folder the list shows: every contract, the ones in no folder, or one folder's id. */
type FolderFilter = "all" | "none" | string;

const inputCls =
  "w-full px-2 py-1.5 rounded-lg border border-card-border bg-card text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-accent/40";
const primaryBtn = "px-3 py-1.5 rounded-lg text-xs font-medium transition bg-accent text-white hover:bg-accent-hover disabled:opacity-50";
const ghostBtn = "px-3 py-1.5 rounded-lg text-xs font-medium transition border border-card-border text-foreground hover:bg-surface-2 disabled:opacity-50";
const dangerBtn = "px-3 py-1.5 rounded-lg text-xs font-medium transition border border-neg/30 text-neg hover:bg-neg/10 disabled:opacity-50";

const fmtDate = (d: string) =>
  new Date(`${d}T12:00:00`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
const daysBetween = (a: string, b: string) =>
  Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 86400000);
const isIsoDate = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s);

/** A "reading" job that hasn't finished in this long most likely died — offer to try again. */
const STUCK_MS = 5 * 60 * 1000;

// The same screen runs Contracts, Estate and Health records; only the words differ.
const COPY = {
  contracts: {
    title: "Contracts",
    backHref: "/projects", backLabel: "← Back to Projects", tileLabel: "Contracts",
    endWords: { past: "Ended", today: "Ends today", future: "Ends" },
    intro: "Every contract in one place. Upload one to keep it, and have Claude read it and tell you what matters whenever you want.",
    one: "contract", many: "contracts",
    sql: "supabase/contracts.sql",
    namePlaceholder: "e.g. Gym lease",
    withLabel: "With (the other side)", withPrefix: "with ",
    startLabel: "Starts", endLabel: "Ends",
    askPlaceholder: "e.g. Can I sublet? What's the late fee?",
    folderPlaceholder: "Folder name, e.g. Insurance",
    suggested: [
      "How do I cancel, and what does it cost?",
      "What happens if I pay late?",
      "When does it end, and does it renew on its own?",
      "What am I personally on the hook for?",
      "Can they raise the price?",
    ],
    suggestedMany: [
      "What's different between these?",
      "Which one costs less over a year?",
      "Which of these renew on their own, and how do I stop that?",
      "What ends soonest, and what do I need to do before then?",
    ],
    money: "Money", youMust: "What you have to do", theyMust: "What they have to do", getOut: "How to get out of it",
  },
  estate: {
    title: "Estate",
    backHref: "/projects", backLabel: "← Back to Projects", tileLabel: "Documents",
    endWords: { past: "Ended", today: "Ends today", future: "Ends" },
    intro: "Your will, trust, powers of attorney and the rest of your estate papers in one place. Upload them, have Claude read them, and ask anything.",
    one: "document", many: "documents",
    sql: "supabase/estate.sql",
    namePlaceholder: "e.g. Estate plan v1",
    withLabel: "Lawyer / firm", withPrefix: "",
    startLabel: "Signed / dated", endLabel: "Deadline",
    askPlaceholder: "e.g. Who is the backup trustee? What happens to the house?",
    folderPlaceholder: "Folder name, e.g. Signed originals",
    suggested: [
      "Who is in charge if I die?",
      "Who gets what?",
      "What do I still need to do to finish this?",
      "Who makes medical decisions if I can't?",
      "What does this cost, and what's included?",
    ],
    suggestedMany: [
      "What's different between these?",
      "Do these agree with each other?",
      "What's missing from my estate plan?",
      "What do I still need to sign or do?",
    ],
    money: "Money and assets", youMust: "What you still have to do", theyMust: "What the lawyer / trustee has to do", getOut: "How to change it",
  },
  health: {
    title: "Health records",
    backHref: "/projects/health", backLabel: "← Back to Health", tileLabel: "Records",
    endWords: { past: "Follow-up was", today: "Follow up today", future: "Follow up by" },
    intro: "Lab results, visit notes, scans, prescriptions, bills and other medical papers in one place. Upload them, have Claude read them, and ask anything.",
    one: "record", many: "records",
    sql: "supabase/health.sql",
    namePlaceholder: "e.g. Blood test Nov 2026",
    withLabel: "Doctor / clinic / lab", withPrefix: "",
    startLabel: "Date", endLabel: "Follow up by",
    askPlaceholder: "e.g. What do these results mean? Is anything high?",
    folderPlaceholder: "Folder name, e.g. Lab results",
    suggested: [
      "What does this say, in plain words?",
      "Is anything high, low or worrying?",
      "What should I ask my doctor?",
      "What do I need to do next?",
      "What do I owe, and does the bill look right?",
    ],
    suggestedMany: [
      "What changed between these?",
      "Are my numbers getting better or worse?",
      "What should I bring up at my next visit?",
      "Do these bills match what insurance paid?",
    ],
    money: "Costs", youMust: "What you need to do next", theyMust: "What the doctor / office will do", getOut: "How to change it",
  },
} as const;
const AreaContext = createContext<ContractArea>("contracts");
const useCopy = () => COPY[useContext(AreaContext)];
/** Health records only: names already used anywhere in Health, most used first, for the "Who is it for?" box. */
const PeopleContext = createContext<string[]>([]);
const PERSON_PILL = "bg-accent/15 text-accent";
/** Health records say whose they are; Contracts and Estate say which side of the books. */
const OwnerPill = ({ c }: { c: ContractRow }) => {
  const area = useContext(AreaContext);
  if (area === "health") return c.person ? <Pill cls={PERSON_PILL}>{c.person}</Pill> : null;
  return <Pill cls={SIDE_PILL[c.side]}>{SIDE_LABEL[c.side]}</Pill>;
};
/** The free-text "who" box with the names already used, so the same person is spelled the same way. */
function PersonInput({ value, onChange, disabled }: { value: string; onChange: (v: string) => void; disabled?: boolean }) {
  const people = useContext(PeopleContext);
  return (
    <>
      <input className={inputCls} value={value} onChange={(e) => onChange(e.target.value)} disabled={disabled}
        list="health-people" placeholder="e.g. Me, or a family member" />
      <datalist id="health-people">{people.map((p) => <option key={p} value={p} />)}</datalist>
    </>
  );
}

const SIDE_PILL: Record<ContractSide, string> = {
  personal: "bg-accent/15 text-accent",
  business: "bg-[#3b6ea5]/15 text-[#3b6ea5]",
  jamie: "bg-warn/15 text-warn",
};
const Pill = ({ cls, children }: { cls: string; children: ReactNode }) => (
  <span className={`inline-block px-2 py-0.5 rounded-full text-[11px] font-medium whitespace-nowrap ${cls}`}>{children}</span>
);

function endsLabel(c: ContractRow, today: string, w: { past: string; today: string; future: string }): { text: string; tone: "neg" | "warn" | "muted" } | null {
  if (!c.end_date) return null;
  const n = daysBetween(today, c.end_date);
  if (n < 0) return { text: `${w.past} ${fmtDate(c.end_date)}`, tone: "muted" };
  if (n === 0) return { text: w.today, tone: "neg" };
  if (n <= 90) return { text: `${w.future} ${fmtDate(c.end_date)} (in ${n} day${n === 1 ? "" : "s"})`, tone: n <= 30 ? "neg" : "warn" };
  return { text: `${w.future} ${fmtDate(c.end_date)}`, tone: "muted" };
}
const TONE_CLS = { neg: "text-neg", warn: "text-warn", muted: "text-muted-foreground" } as const;

export function ContractsClient({ area = "contracts", people = [], ...props }: {
  area?: ContractArea;
  /** Health records only: names already used anywhere in Health, most used first. */
  people?: string[];
  contracts: ContractRow[]; questions: QuestionRow[]; chats: ChatRow[] | null; folders: FolderRow[]; setupError: string | null;
  /** Per contract id; null before supabase/contract-reading-marks.sql runs (the tools stay hidden). */
  readingMarks: Record<string, ReadingMarks> | null;
  today: string; nowMs: number; initialId: string | null;
  /** Open initialId scrolled to its bookmark, first follow-up or first highlight (links from the Today card). */
  initialJump?: Jump | null;
}) {
  return (
    <AreaContext.Provider value={area}>
      <PeopleContext.Provider value={people}><ContractsScreen {...props} /></PeopleContext.Provider>
    </AreaContext.Provider>
  );
}

function ContractsScreen({ contracts, questions, chats, folders, setupError, readingMarks, today, nowMs, initialId, initialJump }: {
  contracts: ContractRow[]; questions: QuestionRow[]; chats: ChatRow[] | null; folders: FolderRow[]; setupError: string | null;
  readingMarks: Record<string, ReadingMarks> | null;
  today: string; nowMs: number; initialId: string | null; initialJump?: Jump | null;
}) {
  const router = useRouter();
  const area = useContext(AreaContext);
  const t = COPY[area];
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const [filter, setFilter] = useState<Filter>("all");
  // Health records filter by whose record it is instead of by side of the books.
  const health = area === "health";
  const [who, setWho] = useState<string>("all");
  const people = useContext(PeopleContext);
  const [search, setSearch] = useState("");
  const [folder, setFolder] = useState<FolderFilter>("all");
  const [openId, setOpenId] = useState<string | null>(initialId);
  const [sheet, setSheet] = useState<"upload" | "version" | "edit" | null>(null);
  // The "Ask Claude / Compare" panel and the contracts it's looking at, in the order picked.
  const [asking, setAsking] = useState(false);
  const [askSel, setAskSel] = useState<string[]>([]);
  const openAsk = (sel: string[]) => { setOpenId(null); setAskSel(sel); setAsking(true); };
  // Contracts this tab is waiting on Claude to read, so the page shows "reading…" even
  // before the database catches up.
  const [reading, setReading] = useState<Set<string>>(new Set());
  // Bookmarks, highlights and follow-ups, kept here so they survive flipping between documents.
  // The ref is the latest copy for back-to-back taps; saves go out one at a time, in order.
  const [marksById, setMarksById] = useState(readingMarks);
  const marksRef = useRef(readingMarks);
  const saveQueue = useRef<Promise<void>>(Promise.resolve());
  const changeMarks = (id: string, fn: (cur: ReadingMarks) => ReadingMarks) => {
    if (!marksRef.current) return;
    const next = fn(marksRef.current[id] ?? NO_MARKS);
    marksRef.current = { ...marksRef.current, [id]: next };
    setMarksById(marksRef.current);
    saveQueue.current = saveQueue.current.then(async () => {
      try {
        const r = await saveReadingMarks(id, next);
        if (!r.ok) setError(r.message);
      } catch (e) {
        setError(actionErrorMessage(e));
      }
    });
  };

  const run = (fn: () => Promise<Result>, after?: () => void) => {
    setError(null);
    startTransition(async () => {
      try {
        const r = await fn();
        if (!r.ok) setError(r.message);
        else { after?.(); router.refresh(); }
      } catch (e) {
        setError(actionErrorMessage(e));
      }
    });
  };

  const summarize = async (id: string, newVersion = false) => {
    setReading((s) => new Set(s).add(id));
    try {
      const res = await fetch("/api/contracts/summarize", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id, newVersion }),
      });
      if (!res.ok) {
        const j = await res.json().catch(() => null);
        setError(j?.error ?? `Claude couldn't read that ${t.one}. Try again.`);
      }
    } catch (e) {
      setError(actionErrorMessage(e));
    } finally {
      setReading((s) => { const n = new Set(s); n.delete(id); return n; });
      router.refresh();
    }
  };

  // Arrived from the Today card: once the document is on the page, scroll to the line.
  const jumped = useRef(false);
  useEffect(() => {
    if (jumped.current || !initialJump) return;
    const c = contracts.find((x) => x.id === initialId);
    if (!c) return;
    jumped.current = true;
    const rm = readingMarks?.[c.id];
    const sp = initialJump === "stop" ? liveStop(c, rm)
      : firstMarkedLine(c, rm, initialJump === "followup" ? (m) => !!m.follow_up : (m) => !!m.highlight);
    requestAnimationFrame(() => {
      if (sp) jumpToSpot(sp);
      // Follow-ups whose lines a newer read dropped still sit in the To follow up list.
      else if (initialJump === "followup") document.getElementById("follow-ups")?.scrollIntoView({ block: "center", behavior: "smooth" });
    });
  }, [initialJump, initialId, contracts, readingMarks]);

  const qsByContract = useMemo(() => {
    const m = new Map<string, QuestionRow[]>();
    for (const q of questions) m.set(q.contract_id, [...(m.get(q.contract_id) ?? []), q]);
    return m;
  }, [questions]);

  if (setupError) {
    return (
      <div className="max-w-5xl mx-auto p-4 sm:p-6">
        <Link href={t.backHref} className="text-xs text-accent hover:underline">{t.backLabel}</Link>
        <h1 className="text-3xl font-bold text-foreground mt-2">{t.title}</h1>
        <div role="alert" className="mt-4 rounded-lg border border-neg/30 bg-neg/10 text-neg text-sm px-3 py-2">
          {setupError === "not-set-up"
            ? `This page's database tables aren't set up yet. Ask Claude to run ${t.sql}.`
            : `Couldn't load: ${setupError}`}
        </div>
      </div>
    );
  }

  const open = contracts.find((c) => c.id === openId) ?? null;
  const folderName = new Map(folders.map((f) => [f.id, f.name]));
  // A contract whose folder was deleted in another tab counts as "No folder".
  const folderOf = (c: ContractRow) => (c.folder_id && folderName.has(c.folder_id) ? c.folder_id : null);
  const activeFolder = folder !== "all" && folder !== "none" && !folderName.has(folder) ? "all" : folder;
  const q = search.trim().toLowerCase();
  // Whose records are on this page (Health), in the order the whole Health section uses them.
  const recordPeople = health
    ? [...new Set(contracts.map((c) => c.person?.trim()).filter((p): p is string => !!p))]
        .sort((a, b) => (people.indexOf(a) + 1 || 1e9) - (people.indexOf(b) + 1 || 1e9) || a.localeCompare(b))
    : [];
  const activeWho = who !== "all" && !recordPeople.includes(who) ? "all" : who;
  const noOwnerFilter = health ? activeWho === "all" : filter === "all";
  const shown = contracts.filter((c) =>
    (health ? activeWho === "all" || c.person?.trim() === activeWho : filter === "all" || c.side === filter) &&
    (activeFolder === "all" || (activeFolder === "none" ? !folderOf(c) : folderOf(c) === activeFolder)) &&
    (!q || [c.title, c.other_party, KIND_LABEL[c.kind], c.notes, c.summary?.summary, folderName.get(c.folder_id ?? ""), c.person]
      .some((s) => s?.toLowerCase().includes(q))),
  );
  // "All folders" lists each folder under its own heading, then the contracts in no folder.
  const groups: { key: string; name: string | null; items: ContractRow[] }[] =
    activeFolder === "all" && folders.length > 0
      ? [
          ...folders.map((f) => ({ key: f.id, name: f.name, items: shown.filter((c) => folderOf(c) === f.id) })),
          { key: "none", name: "No folder", items: shown.filter((c) => !folderOf(c)) },
        ].filter((g) => g.items.length > 0)
      : [{ key: "list", name: null, items: shown }];
  const asked = questions.length + (chats ?? []).filter((ch) => ch.kind === "ask").length;
  const endingSoon = contracts.filter((c) => c.end_date && c.end_date >= today && daysBetween(today, c.end_date) <= 90);
  const autoRenew = contracts.filter((c) => c.summary?.auto_renews && !/^(no|none|does not|doesn't|it does not)\b/i.test(c.summary.auto_renews.trim()));
  const readCount = contracts.filter((c) => c.summary).length;
  const toDo = contracts.reduce((n, c) => n + (c.summary?.you_must?.length ?? 0), 0);

  // Opens a document and scrolls to a spot on it. flushSync puts the document on the page
  // first, so there's something to scroll to.
  const openAndGo = (id: string, go: () => void) => {
    flushSync(() => { setOpenId(id); setAsking(false); });
    go();
  };
  /** To a document's first follow-up line; if a newer read dropped them all, to its list of them. */
  const goToFirstFollowUp = (c: ContractRow) => openAndGo(c.id, () => {
    const sp = firstMarkedLine(c, marksById?.[c.id], (m) => !!m.follow_up);
    if (sp) jumpToSpot(sp);
    else document.getElementById("follow-ups")?.scrollIntoView({ block: "center", behavior: "smooth" });
  });
  /** To a document's first highlighted line; if a newer read dropped them all, to the top of its summary. */
  const goToFirstHighlight = (c: ContractRow) => openAndGo(c.id, () => {
    const sp = firstMarkedLine(c, marksById?.[c.id], (m) => !!m.highlight);
    if (sp) jumpToSpot(sp);
    else document.getElementById("what-it-says")?.scrollIntoView({ block: "start", behavior: "smooth" });
  });

  return (
    <div className="max-w-6xl mx-auto p-4 sm:p-6">
      <Link href={t.backHref} className="text-xs text-accent hover:underline">{t.backLabel}</Link>
      <div className="flex flex-wrap items-end justify-between gap-3 mt-2">
        <div>
          <h1 className="text-3xl font-bold text-foreground">{t.title}</h1>
          <p className="text-sm text-muted-foreground mt-1">{t.intro}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {contracts.length > 0 && (
            <button className={`${ghostBtn} text-sm px-4 py-2`} onClick={() => openAsk(askSel.length ? askSel : contracts.map((c) => c.id))}>Ask Claude / Compare</button>
          )}
          <button className={`${primaryBtn} text-sm px-4 py-2`} onClick={() => setSheet("upload")}>+ Upload a {t.one}</button>
        </div>
      </div>

      {error && (
        <div role="alert" className="mt-4 rounded-lg border border-neg/30 bg-neg/10 text-neg text-sm px-3 py-2 flex items-start justify-between gap-3">
          <span>{error}</span>
          <button className="text-neg/70 hover:text-neg" onClick={() => setError(null)} aria-label="Dismiss">×</button>
        </div>
      )}

      <div className={`grid ${marksById ? "grid-cols-2 sm:grid-cols-3" : "grid-cols-3"} gap-3 mt-5`}>
        <Tile color={SOFT_GREEN} label={t.tileLabel} value={String(contracts.length)} sub={`${asked} question${asked === 1 ? "" : "s"} asked`} />
        {area !== "contracts" ? (
          <>
            <Tile color={SOFT_BLUE} label="Read by Claude" value={`${readCount} of ${contracts.length}`} sub={readCount < contracts.length ? `tap a ${t.one} to have it read` : "all read"} />
            <Tile color={toDo ? SOFT_AMBER : SOFT_BLUE} label="Still to do" value={String(toDo)} sub="per Claude's read" />
          </>
        ) : (
          <>
            <Tile color={endingSoon.length ? SOFT_AMBER : SOFT_BLUE} label="Ending in 90 days" value={String(endingSoon.length)} sub={endingSoon[0] ? endingSoon[0].title : "none"} />
            <Tile color={SOFT_BLUE} label="Renew on their own" value={String(autoRenew.length)} sub="per Claude's read" />
          </>
        )}
        {marksById && (() => {
          // Lines you tagged "? Follow up" across every document on this page.
          const has = (c: ContractRow) => !!marksById[c.id]?.marks.some((m) => m.follow_up);
          const per = contracts.map((c) => marksById[c.id]?.marks.filter((m) => m.follow_up).length ?? 0);
          const total = per.reduce((a, n) => a + n, 0), docs = per.filter(Boolean).length;
          // Tap: the first document in the list as shown that has one (any, if filters hide them all).
          const first = groups.flatMap((g) => g.items).find(has) ?? contracts.find(has);
          return (
            <Tile color={SOFT_BLUE} label="To follow up" value={String(total)}
              sub={total ? `in ${docs} ${docs === 1 ? t.one : t.many}` : "tap a line to tag one"}
              onClick={first ? () => goToFirstFollowUp(first) : undefined} />
          );
        })()}
        {marksById && (() => {
          // Documents with a bookmark on a line still in Claude's read. Tap: the first in the list as shown.
          const marked = contracts.filter((c) => liveStop(c, marksById[c.id]));
          const first = groups.flatMap((g) => g.items).find((c) => marked.includes(c)) ?? marked[0];
          return (
            <Tile color={SOFT_GREEN} label="Bookmarked" value={String(marked.length)}
              sub={first ? `pick up in ${first.title}` : "tap a line, then “I stopped here”"}
              onClick={first ? () => openAndGo(first.id, () => jumpToSpot(liveStop(first, marksById[first.id])!)) : undefined} />
          );
        })()}
        {marksById && (() => {
          // Highlighted lines across every document on this page. Tap: the first document in the list as shown that has one.
          const has = (c: ContractRow) => !!marksById[c.id]?.marks.some((m) => m.highlight);
          const per = contracts.map((c) => marksById[c.id]?.marks.filter((m) => m.highlight).length ?? 0);
          const total = per.reduce((a, n) => a + n, 0), docs = per.filter(Boolean).length;
          const first = groups.flatMap((g) => g.items).find(has) ?? contracts.find(has);
          return (
            <Tile color="#ca8a04" label="Highlighted" value={String(total)}
              sub={total ? `in ${docs} ${docs === 1 ? t.one : t.many}` : "tap a line, then Highlight"}
              onClick={first ? () => goToFirstHighlight(first) : undefined} />
          );
        })()}
      </div>

      <div className="grid lg:grid-cols-[minmax(0,320px)_minmax(0,1fr)] gap-4 mt-5">
        {/* List — hidden on a phone while a contract or the Ask panel is open */}
        <div className={open || asking ? "hidden lg:block" : ""}>
          {health ? (
            // Only worth showing once records belong to more than one person.
            recordPeople.length > 1 && (
              <div className="flex flex-wrap gap-1.5 mb-2">
                {["all", ...recordPeople].map((p) => (
                  <button
                    key={p}
                    onClick={() => setWho(p)}
                    className={`px-3 py-1 rounded-full text-xs font-medium border transition ${activeWho === p ? "bg-accent text-white border-accent" : "border-card-border text-foreground hover:bg-surface-2"}`}
                  >
                    {p === "all" ? "Everyone" : p}
                  </button>
                ))}
              </div>
            )
          ) : (
            <div className="flex flex-wrap gap-1.5 mb-2">
              {(["all", ...CONTRACT_SIDES] as Filter[]).map((f) => (
                <button
                  key={f}
                  onClick={() => setFilter(f)}
                  className={`px-3 py-1 rounded-full text-xs font-medium border transition ${filter === f ? "bg-accent text-white border-accent" : "border-card-border text-foreground hover:bg-surface-2"}`}
                >
                  {f === "all" ? "All" : SIDE_LABEL[f]}
                </button>
              ))}
            </div>
          )}
          <FolderBar
            folders={folders}
            counts={(id) => contracts.filter((c) => (id === "none" ? !folderOf(c) : folderOf(c) === id)).length}
            active={activeFolder}
            setActive={setFolder}
            onError={setError}
            refresh={() => router.refresh()}
          />
          <input className={`${inputCls} mb-3`} placeholder={`Search ${t.many}…`} value={search} onChange={(e) => setSearch(e.target.value)} />
          {shown.length === 0 ? (
            <p className="rounded-2xl border border-dashed border-card-border p-4 text-sm text-muted-foreground">
              {contracts.length === 0 ? `No ${t.many} yet. Tap “Upload a ${t.one}” to add your first one.`
                : activeFolder !== "all" && !q && noOwnerFilter ? `Nothing in this folder yet. Open a ${t.one} and pick this folder to move it here.`
                : "Nothing matches."}
            </p>
          ) : groups.map((g) => (
            <div key={g.key} className={g.name ? "mb-4" : ""}>
              {g.name && (
                <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground mb-1.5 px-1">
                  {g.name} <span className="font-normal">({g.items.length})</span>
                </p>
              )}
            <ul className="space-y-2">
              {g.items.map((c) => {
                const ends = endsLabel(c, today, t.endWords);
                // A "working" status that's gone quiet for a while died; don't say it's still reading.
                const busy = reading.has(c.id) || (c.summary_status === "working" && nowMs - Date.parse(c.updated_at) <= STUCK_MS);
                const cm = marksById?.[c.id];
                const marks = cm?.marks ?? [];
                const followUps = marks.filter((m) => m.follow_up).length;
                const highlights = marks.filter((m) => m.highlight).length;
                const stop = liveStop(c, cm);
                // The whole card is the button that opens it; the pills are shortcuts to a spot on it
                // (the document page has its own buttons for these too).
                const openAt = (e: { stopPropagation: () => void }, go: () => void) => { e.stopPropagation(); openAndGo(c.id, go); };
                return (
                  <li key={c.id}>
                    <button
                      onClick={() => { setOpenId(c.id); setAsking(false); }}
                      className={`w-full text-left rounded-2xl border p-3 transition ${openId === c.id ? "border-accent bg-accent/5" : "border-card-border bg-card hover:bg-surface-2"}`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <p className="font-medium text-foreground text-sm break-words">{c.title}</p>
                        <OwnerPill c={c} />
                      </div>
                      <p className="text-xs text-muted-foreground mt-0.5">
                        {KIND_LABEL[c.kind] ?? c.kind}{c.other_party ? ` · ${c.other_party}` : ""}
                      </p>
                      {busy && <p className="text-xs text-accent mt-1">Claude is reading it…</p>}
                      {!busy && c.summary_status === "failed" && <p className="text-xs text-neg mt-1">Couldn&apos;t read it — open to try again</p>}
                      {ends && <p className={`text-xs mt-1 ${TONE_CLS[ends.tone]}`}>{ends.text}</p>}
                      {(stop || followUps > 0 || highlights > 0) && (
                        <p className="mt-1.5 flex flex-wrap gap-1.5">
                          {stop && (
                            <span title="Jump to where you stopped"
                              className="inline-flex items-center gap-1 rounded-full bg-accent text-white px-2 py-0.5 text-[11px] font-semibold cursor-pointer hover:bg-accent-hover"
                              onClick={(e) => openAt(e, () => jumpToSpot(stop))}>
                              <BookmarkIcon /> Bookmarked ›
                            </span>
                          )}
                          {followUps > 0 && (
                            // To the first follow-up line in reading order; if a newer read dropped them all, to the list of them.
                            <span title="Jump to the first follow-up"
                              className="inline-block rounded-full bg-[#3b6ea5]/15 text-[#3b6ea5] px-2 py-0.5 text-[11px] font-semibold cursor-pointer hover:bg-[#3b6ea5]/25"
                              onClick={(e) => { e.stopPropagation(); goToFirstFollowUp(c); }}>
                              ? {followUps} to follow up ›
                            </span>
                          )}
                          {highlights > 0 && (
                            // To the first highlighted line in reading order; if a newer read dropped them all, to the summary.
                            <span title="Jump to the first highlight"
                              className={`inline-block rounded-full ${HIGHLIGHT} text-foreground px-2 py-0.5 text-[11px] font-semibold cursor-pointer hover:bg-[#fde047]`}
                              onClick={(e) => { e.stopPropagation(); goToFirstHighlight(c); }}>
                              {highlights} highlighted ›
                            </span>
                          )}
                        </p>
                      )}
                    </button>
                  </li>
                );
              })}
            </ul>
            </div>
          ))}
        </div>

        {/* Detail */}
        <div className={open || asking ? "" : "hidden lg:block"}>
          {asking && !open ? (
            <AskAcross
              contracts={contracts}
              chats={chats}
              sel={askSel}
              setSel={setAskSel}
              onBack={() => setAsking(false)}
              onDeleteChat={(id) => run(() => deleteChat(id))}
            />
          ) : open ? (
            <ContractDetail
              key={open.id}
              c={open}
              folders={folders}
              folderId={folderOf(open)}
              onMove={(folder_id) => run(() => updateContract(open.id, { folder_id }))}
              questions={qsByContract.get(open.id) ?? []}
              marks={marksById ? (marksById[open.id] ?? NO_MARKS) : null}
              onMarks={(fn) => changeMarks(open.id, fn)}
              chats={(chats ?? []).filter((ch) => ch.contract_ids.includes(open.id))}
              nameOf={(id) => contracts.find((x) => x.id === id)?.title ?? `a deleted ${t.one}`}
              onOpenAsk={openAsk}
              onDeleteChat={(id) => run(() => deleteChat(id))}
              today={today}
              nowMs={nowMs}
              reading={reading.has(open.id)}
              pending={pending}
              onBack={() => setOpenId(null)}
              onEdit={() => setSheet("edit")}
              onNewVersion={() => setSheet("version")}
              onSummarize={() => summarize(open.id)}
              onCompare={contracts.length > 1 ? () => openAsk([open.id]) : undefined}
              onDelete={() => {
                if (!confirm(`Delete "${open.title}", its file and every question asked about it? This can't be undone.`)) return;
                run(() => deleteContract(open.id), () => setOpenId(null));
              }}
              onDeleteQuestion={(id) => run(() => deleteQuestion(id))}
            />
          ) : (
            <div className="rounded-2xl border border-dashed border-card-border p-8 text-center text-sm text-muted-foreground">
              Pick a {t.one} to see it, read Claude&apos;s summary and ask it questions.
              {contracts.length > 0 && (
                <>
                  {" "}Or{" "}
                  <button className="text-accent hover:underline" onClick={() => openAsk(askSel.length ? askSel : contracts.map((c) => c.id))}>ask Claude about several at once, or compare two</button>.
                </>
              )}
            </div>
          )}
        </div>
      </div>

      {(sheet === "upload" || (sheet === "version" && open)) && (
        <UploadSheet
          from={sheet === "version" ? open : null}
          defaultSide={filter === "all" ? "personal" : filter}
          defaultPerson={health ? (activeWho !== "all" ? activeWho : people[0] ?? "Me") : ""}
          folders={folders}
          defaultFolder={activeFolder === "all" || activeFolder === "none" ? null : activeFolder}
          onClose={() => setSheet(null)}
          onUploaded={(id, read, replaced) => {
            setSheet(null);
            setOpenId(id);
            router.refresh();
            if (read) void summarize(id, replaced);
          }}
        />
      )}
      {sheet === "edit" && open && (
        <EditSheet
          c={open}
          folders={folders}
          folderId={folderOf(open)}
          pending={pending}
          onClose={() => setSheet(null)}
          onSave={(patch) => run(() => updateContract(open.id, patch), () => setSheet(null))}
        />
      )}
    </div>
  );
}

// ── One contract ─────────────────────────────────────────────────────────

function ContractDetail({ c, folders, folderId, onMove, questions, marks, onMarks, chats, nameOf, today, nowMs, reading, pending, onBack, onEdit, onNewVersion, onSummarize, onCompare, onOpenAsk, onDelete, onDeleteQuestion, onDeleteChat }: {
  c: ContractRow; folders: FolderRow[]; folderId: string | null; onMove: (folderId: string | null) => void;
  questions: QuestionRow[]; marks: ReadingMarks | null; onMarks: (fn: (cur: ReadingMarks) => ReadingMarks) => void;
  chats: ChatRow[]; nameOf: (id: string) => string;
  today: string; nowMs: number; reading: boolean; pending: boolean;
  onBack: () => void; onEdit: () => void; onNewVersion: () => void; onSummarize: () => void; onCompare?: () => void; onOpenAsk: (ids: string[]) => void;
  onDelete: () => void; onDeleteQuestion: (id: string) => void; onDeleteChat: (id: string) => void;
}) {
  const router = useRouter();
  const t = useCopy();
  // Answers that came back in this visit, shown before the page refresh brings them in.
  const [fresh, setFresh] = useState<QuestionRow[]>([]);
  const [gone, setGone] = useState<Set<string>>(new Set());
  const [openKeys, setOpenKeys] = useState<Set<string>>(new Set());
  const history = useMemo<HistoryItem[]>(() => {
    const ids = new Set(questions.map((q) => q.id));
    const qs = [...questions, ...fresh.filter((q) => !ids.has(q.id))];
    return [
      ...qs.map((row): HistoryItem => ({ key: `q-${row.id}`, at: row.created_at, kind: "q", row })),
      ...chats.map((row): HistoryItem => ({ key: `c-${row.id}`, at: row.created_at, kind: "chat", row })),
    ].filter((it) => !gone.has(it.key)).sort((a, b) => b.at.localeCompare(a.at));
  }, [questions, fresh, chats, gone]);

  const askRef = useRef<AskHandle>(null);
  // The bookmark, if its line is still in Claude's current read.
  const stop = liveStop(c, marks);

  const ends = endsLabel(c, today, t.endWords);
  const stuck = c.summary_status === "working" && !reading && nowMs - Date.parse(c.updated_at) > STUCK_MS;
  const busy = reading || (c.summary_status === "working" && !stuck);

  return (
    <div className="space-y-4">
      <button onClick={onBack} className="lg:hidden text-xs text-accent hover:underline">← All {t.many}</button>

      <div className="rounded-2xl border border-card-border bg-card p-4">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0">
            <h2 className="text-xl font-semibold text-foreground break-words">{c.title}</h2>
            <p className="text-sm text-muted-foreground mt-0.5">
              {KIND_LABEL[c.kind] ?? c.kind}{c.other_party ? ` · ${t.withPrefix}${c.other_party}` : ""}
            </p>
          </div>
          <OwnerPill c={c} />
        </div>
        <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs mt-2">
          {c.start_date && <span className="text-muted-foreground">{t.startLabel} {fmtDate(c.start_date)}</span>}
          {ends && <span className={TONE_CLS[ends.tone]}>{ends.text}</span>}
        </div>
        {folders.length > 0 && (
          <label className="flex items-center gap-2 mt-2 text-xs text-muted-foreground">
            Folder
            <select className={`${inputCls} w-auto py-1 text-xs`} value={folderId ?? ""} disabled={pending}
              onChange={(e) => onMove(e.target.value || null)}>
              <option value="">No folder</option>
              {folders.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
            </select>
          </label>
        )}
        {c.notes && <p className="text-sm text-foreground mt-2 whitespace-pre-wrap">{c.notes}</p>}
        <div className="flex flex-wrap gap-2 mt-3">
          {stop && !busy && (
            <button className={`${primaryBtn} inline-flex items-center gap-1`} onClick={() => jumpToSpot(stop)}>
              <BookmarkIcon /> Pick up where I stopped
            </button>
          )}
          <button className={ghostBtn} onClick={onEdit} disabled={pending}>Edit details</button>
          <button className={ghostBtn} onClick={onNewVersion} disabled={pending || busy}>Upload a newer version</button>
          {onCompare && <button className={ghostBtn} onClick={onCompare}>Compare with another…</button>}
          <button className={dangerBtn} onClick={onDelete} disabled={pending}>Delete</button>
        </div>
      </div>

      <FileViewer contractId={c.id} files={c.files} />

      <AskBox
        ref={askRef}
        c={c}
        hasHistory={history.length > 0}
        disabled={busy}
        onAnswered={(row) => {
          setFresh((f) => [...f, row]);
          setOpenKeys((k) => new Set(k).add(`q-${row.id}`));
          router.refresh();
          requestAnimationFrame(() => document.getElementById(`h-q-${row.id}`)?.scrollIntoView({ block: "nearest", behavior: "smooth" }));
        }}
      />

      <HistoryCard
        c={c}
        items={history}
        nameOf={nameOf}
        openKeys={openKeys}
        setOpenKeys={setOpenKeys}
        onDeleteQuestion={(id) => { setGone((g) => new Set(g).add(`q-${id}`)); onDeleteQuestion(id); }}
        onDeleteChat={(id) => { setGone((g) => new Set(g).add(`c-${id}`)); onDeleteChat(id); }}
        onOpenAsk={onOpenAsk}
      />

      <div id="what-it-says" className="rounded-2xl border border-card-border bg-card p-4 scroll-mt-24">
        <div className="flex items-center justify-between gap-2">
          <h3 className="font-semibold text-foreground">What it says</h3>
          {!busy && c.files.length > 0 && (
            <button className={c.summary ? ghostBtn : primaryBtn} onClick={onSummarize}>{c.summary ? "Read it again" : "Have Claude read it"}</button>
          )}
        </div>
        {busy ? (
          <p className="text-sm text-muted-foreground mt-3">
            Claude is reading the {t.one}… This usually takes under a minute, longer for a big one. You can leave this page — it keeps going.
          </p>
        ) : stuck ? (
          <p className="text-sm text-neg mt-3">Reading it seems to have stopped partway. Tap “Have Claude read it” to try again.</p>
        ) : c.summary_status === "failed" ? (
          <p className="text-sm text-neg mt-3">{c.summary_error ?? "Claude couldn't read it."} Tap “Have Claude read it” to try again.</p>
        ) : c.summary ? (
          <SummaryView s={c.summary} marks={marks} onMarks={onMarks} onAsk={(q) => askRef.current?.fill(q)} />
        ) : (
          <p className="text-sm text-muted-foreground mt-3">Saved, not read yet. Tap “Have Claude read it” for a plain-English summary — or just ask a question below.</p>
        )}
        {c.summarized_at && !busy && (
          <p className="text-[11px] text-muted-foreground mt-4">
            Read by Claude {new Date(c.summarized_at).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}. Claude can miss things — check the {t.one} before acting on anything important.
          </p>
        )}
      </div>
    </div>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="mt-4">
      <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground mb-1">{title}</p>
      {children}
    </div>
  );
}
/** A list; with a section, inside a summary, each bullet can be marked. */
const Bullets = ({ section = "", items }: { section?: string; items: string[] }) => (
  <ul className="list-disc pl-5 space-y-1 text-sm text-foreground">{items.map((t, i) => <li key={i}><Line section={section} text={t} /></li>)}</ul>
);

function SummaryView({ s, marks, onMarks, onAsk }: {
  s: NonNullable<ContractRow["summary"]>;
  marks: ReadingMarks | null; onMarks: (fn: (cur: ReadingMarks) => ReadingMarks) => void; onAsk: (question: string) => void;
}) {
  const t = useCopy();
  const [sel, setSel] = useState<string | null>(null);
  const has = (a?: unknown[]) => Array.isArray(a) && a.length > 0;
  const api: MarkApi | null = marks && {
    marks, sel, setSel,
    update: (sp, patch) => onMarks((cur) => {
      const k = spotKey(sp);
      const old = cur.marks.find((m) => spotKey(m) === k);
      const next: ReadingMark = { ...(old ?? { section: sp.section, text: sp.text }), ...patch, at: new Date().toISOString() };
      if (!next.follow_up) delete next.note;
      const rest = cur.marks.filter((m) => spotKey(m) !== k);
      return { ...cur, marks: next.highlight || next.follow_up ? [...rest, next] : rest };
    }),
    setStop: (sp) => onMarks((cur) => ({ ...cur, stop: sp && { section: sp.section, text: sp.text, at: new Date().toISOString() } })),
    ask: (sp, note) => onAsk(note
      ? `${note}\n\n(This is about this part of the summary: "${sp.text}")`
      : `Can you explain this part in more detail, and what it means for me: "${sp.text}"`),
  };
  return (
    <MarkCtx.Provider value={api}>
      {api && <MarkPanel s={s} api={api} />}
      {s.summary && <Para section="summary" text={s.summary} className="text-sm text-foreground mt-3 leading-relaxed" />}
      {has(s.key_points) && <Section title="Key points"><Bullets section="key_points" items={s.key_points} /></Section>}
      {has(s.people) && (
        <Section title="Who's named">
          <ul className="space-y-1 text-sm text-foreground">
            {s.people!.map((p, i) => (
              <li key={i}><Line section="people" text={personText(p)}><span className="font-medium">{p.role}</span> — {p.name}</Line></li>
            ))}
          </ul>
        </Section>
      )}
      {has(s.who_gets_what) && <Section title="Who gets what"><Bullets section="who_gets_what" items={s.who_gets_what!} /></Section>}
      {has(s.money) && <Section title={t.money}><Bullets section="money" items={s.money} /></Section>}
      {has(s.important_dates) && (
        <Section title="Important dates">
          <ul className="space-y-1 text-sm text-foreground">
            {s.important_dates.map((d, i) => (
              <li key={i}>
                <Line section="important_dates" text={dateText(d)}>
                  <span className="font-medium">{isIsoDate(d.date) ? fmtDate(d.date) : d.date}</span> — {d.what}
                </Line>
              </li>
            ))}
          </ul>
        </Section>
      )}
      {has(s.you_must) && <Section title={t.youMust}><Bullets section="you_must" items={s.you_must} /></Section>}
      {has(s.they_must) && <Section title={t.theyMust}><Bullets section="they_must" items={s.they_must} /></Section>}
      {s.how_to_get_out && <Section title={t.getOut}><Para section="how_to_get_out" text={s.how_to_get_out} className="text-sm text-foreground" /></Section>}
      {s.auto_renews && <Section title="Does it renew on its own?"><Para section="auto_renews" text={s.auto_renews} className="text-sm text-foreground" /></Section>}
      {has(s.watch_out) && (
        <Section title="Watch out for">
          <div className="rounded-xl p-3" style={softCard(SOFT_AMBER)}><Bullets section="watch_out" items={s.watch_out} /></div>
        </Section>
      )}
    </MarkCtx.Provider>
  );
}

// ── Reading marks: where I stopped, highlights, questions to follow up ───

const spotId = (sp: MarkSpot) => {
  const k = spotKey(sp);
  let h = 5381;
  for (let i = 0; i < k.length; i++) h = ((h << 5) + h + k.charCodeAt(i)) | 0;
  return `mk-${(h >>> 0).toString(36)}`;
};
/** Scrolls to a marked line and flashes it so the eye lands on it. */
function jumpToSpot(sp: MarkSpot) {
  const el = document.getElementById(spotId(sp));
  if (!el) return;
  el.scrollIntoView({ block: "center", behavior: "smooth" });
  el.animate?.([{ backgroundColor: "rgba(47, 111, 78, 0.35)" }, { backgroundColor: "rgba(47, 111, 78, 0)" }], { duration: 1800, delay: 300 });
}

type MarkApi = {
  marks: ReadingMarks;
  /** The line whose tools are open (its spotKey). */
  sel: string | null;
  setSel: (k: string | null) => void;
  update: (sp: MarkSpot, patch: { highlight?: boolean; follow_up?: boolean; note?: string }) => void;
  setStop: (sp: MarkSpot | null) => void;
  ask: (sp: MarkSpot, note: string) => void;
};
const MarkCtx = createContext<MarkApi | null>(null);

const HIGHLIGHT = "bg-[#fde047]/70";
const chip = (on: boolean) =>
  `px-2.5 py-1 rounded-full text-xs font-medium border transition ${on ? "border-accent bg-accent text-white" : "border-card-border bg-card text-foreground hover:bg-surface-2"}`;

function BookmarkIcon({ className = "" }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" width="12" height="12" fill="currentColor" aria-hidden className={`inline-block shrink-0 ${className}`}>
      <path d="M6 2h12a1 1 0 0 1 1 1v19l-7-4.5L5 22V3a1 1 0 0 1 1-1z" />
    </svg>
  );
}
const FollowUpBadge = () => (
  <span className="ml-1 inline-block rounded-full bg-[#3b6ea5]/15 text-[#3b6ea5] px-1.5 text-[10px] font-semibold align-middle whitespace-nowrap">? Follow up</span>
);
const StopBadge = () => (
  <span className="ml-1 inline-flex items-center gap-0.5 rounded-full bg-accent text-white px-1.5 py-px text-[10px] font-semibold align-middle whitespace-nowrap">
    <BookmarkIcon /> Stopped here
  </span>
);

/** A paragraph whose sentences can each be marked. */
function Para({ section, text, className }: { section: string; text: string; className: string }) {
  const parts = sentences(text);
  return (
    <div className={className}>
      {parts.map((p, i) => <Fragment key={i}>{i > 0 && " "}<Line section={section} text={p} inline /></Fragment>)}
    </div>
  );
}

/** One line of the summary. Tap it to bookmark, highlight or tag it. */
function Line({ section, text, inline, children }: { section: string; text: string; inline?: boolean; children?: ReactNode }) {
  const api = useContext(MarkCtx);
  if (!api || !section) return <>{children ?? text}</>;
  const sp = { section, text };
  const k = spotKey(sp);
  const mark = api.marks.marks.find((m) => spotKey(m) === k);
  const isStop = !!api.marks.stop && spotKey(api.marks.stop) === k;
  const open = api.sel === k;
  const toggle = () => api.setSel(open ? null : k);
  return (
    <>
      <span id={spotId(sp)} role="button" tabIndex={0} aria-expanded={open} onClick={toggle}
        onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); toggle(); } }}
        className={`cursor-pointer rounded-sm box-decoration-clone ${mark?.highlight ? HIGHLIGHT : "hover:bg-surface-2"} ${open ? "underline decoration-accent decoration-2 underline-offset-4" : ""}`}>
        {children ?? text}
      </span>
      {mark?.follow_up && <FollowUpBadge />}
      {isStop && <StopBadge />}
      {!inline && mark?.note && <span className="block text-xs text-[#3b6ea5] mt-0.5">Your question: {mark.note}</span>}
      {open && <MarkTools key={k} sp={sp} mark={mark} isStop={isStop} />}
    </>
  );
}

/** The buttons under a tapped line. Spans, not divs, since a line can sit mid-paragraph. */
function MarkTools({ sp, mark, isStop }: { sp: MarkSpot; mark?: ReadingMark; isStop: boolean }) {
  const api = useContext(MarkCtx)!;
  const [note, setNote] = useState(mark?.note ?? "");
  const fu = !!mark?.follow_up;
  const saveNote = () => { if (fu && note.trim() !== (mark?.note ?? "")) api.update(sp, { note: note.trim() }); };
  return (
    <span className="block my-2 rounded-xl border border-card-border bg-surface-2 p-2 text-sm">
      <span className="flex flex-wrap gap-1.5">
        <button type="button" className={`${chip(isStop)} inline-flex items-center gap-1`}
          onClick={() => { api.setStop(isStop ? null : sp); if (!isStop) api.setSel(null); }}>
          <BookmarkIcon /> {isStop ? "Remove bookmark" : "I stopped here"}
        </button>
        <button type="button" className={chip(!!mark?.highlight)}
          onClick={() => { api.update(sp, { highlight: !mark?.highlight }); if (!mark?.highlight) api.setSel(null); }}>
          {mark?.highlight ? "Remove highlight" : "Highlight"}
        </button>
        <button type="button" className={chip(fu)} onClick={() => api.update(sp, { follow_up: !fu })}>
          {fu ? "Remove follow-up" : "? Follow up"}
        </button>
        <button type="button" className="px-2 py-1 text-xs text-muted-foreground hover:text-foreground" onClick={() => api.setSel(null)}>Close</button>
      </span>
      {fu && (
        <span className="flex gap-1.5 mt-2">
          <input className={inputCls} autoFocus={!mark?.note} placeholder="What do you want to ask? (optional)" value={note} maxLength={1000}
            onChange={(e) => setNote(e.target.value)} onBlur={saveNote}
            onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }} />
          <button type="button" className={`${primaryBtn} whitespace-nowrap`} onClick={() => { saveNote(); api.ask(sp, note.trim()); }}>Ask Claude</button>
        </span>
      )}
    </span>
  );
}

/** Top of the summary: where you stopped, what you want to follow up on, and how to mark lines. */
function MarkPanel({ s, api }: { s: NonNullable<ContractRow["summary"]>; api: MarkApi }) {
  const order = new Map(summaryLines(s).map((sp, i) => [spotKey(sp), i] as const));
  const stop = api.marks.stop && order.has(spotKey(api.marks.stop)) ? api.marks.stop : null;
  // In reading order; lines a newer read dropped go last, so the question isn't lost.
  const followUps = api.marks.marks.filter((m) => m.follow_up)
    .sort((a, b) => (order.get(spotKey(a)) ?? Infinity) - (order.get(spotKey(b)) ?? Infinity));
  return (
    <>
      {stop && (
        <div className="mt-3 flex items-center gap-2 rounded-xl border border-accent/30 bg-accent/5 p-2.5">
          <BookmarkIcon className="text-accent" />
          <p className="min-w-0 flex-1 text-xs text-foreground line-clamp-2">
            <span className="font-semibold">You stopped at:</span> <span className="text-muted-foreground">“{stop.text}”</span>
          </p>
          <button className={ghostBtn} onClick={() => jumpToSpot(stop)}>Jump there</button>
        </div>
      )}
      {followUps.length > 0 && (
        <div id="follow-ups" className="mt-3 rounded-xl p-3" style={softCard(SOFT_BLUE)}>
          <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">To follow up ({followUps.length})</p>
          <ul className="mt-2 space-y-3">
            {followUps.map((m) => {
              const here = order.has(spotKey(m));
              return (
                <li key={spotKey(m)} className="text-sm">
                  <p className="text-foreground line-clamp-2">“{m.text}”</p>
                  {m.note && <p className="text-xs text-[#3b6ea5] font-medium mt-0.5">{m.note}</p>}
                  {!here && <p className="text-[11px] text-muted-foreground mt-0.5">Not in Claude&apos;s latest read anymore.</p>}
                  <div className="flex flex-wrap gap-1.5 mt-1.5">
                    {here && <button className={chip(false)} onClick={() => jumpToSpot(m)}>Show me</button>}
                    <button className={chip(false)} onClick={() => api.ask(m, m.note ?? "")}>Ask Claude</button>
                    <button className={chip(false)} onClick={() => api.update(m, { follow_up: false })}>Done</button>
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
      )}
      <p className="text-[11px] text-muted-foreground mt-3">
        Tap any line to mark where you stopped, highlight it, or tag a question to follow up.
      </p>
    </>
  );
}

// ── Ask Claude ───────────────────────────────────────────────────────────

type AskHandle = { fill: (question: string) => void };

function AskBox({ ref, c, hasHistory, disabled, onAnswered }: {
  ref?: Ref<AskHandle>; c: ContractRow; hasHistory: boolean; disabled: boolean; onAnswered: (row: QuestionRow) => void;
}) {
  const t = useCopy();
  const [text, setText] = useState("");
  const boxRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  // A follow-up's "Ask Claude" puts the question here to check over, then you tap Ask.
  useImperativeHandle(ref, () => ({
    fill: (question) => {
      setText(question);
      boxRef.current?.scrollIntoView({ block: "center", behavior: "smooth" });
      requestAnimationFrame(() => inputRef.current?.focus({ preventScroll: true }));
    },
  }), []);
  const [asking, setAsking] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const ask = async (question: string) => {
    const qText = question.trim();
    if (!qText || asking) return;
    setErr(null);
    setAsking(qText);
    setText("");
    try {
      const res = await fetch("/api/contracts/ask", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: c.id, question: qText }),
      });
      const j = await res.json().catch(() => null);
      if (!res.ok || !j?.row) {
        setErr(j?.error ?? "Claude couldn't answer. Try again.");
        setText(qText);
      } else {
        onAnswered(j.row as QuestionRow);
      }
    } catch (e) {
      setErr(actionErrorMessage(e));
      setText(qText);
    } finally {
      setAsking(null);
    }
  };

  return (
    <div ref={boxRef} className="rounded-2xl p-4" style={softCard(SOFT_BLUE)}>
      <h3 className="font-semibold text-foreground">Ask Claude about this {t.one}</h3>
      <p className="text-xs text-muted-foreground mt-0.5">Anything at all — Claude reads the whole {t.one} to answer. Every answer is saved in History below.</p>

      {asking && (
        <div className="mt-3">
          <p className="text-sm font-medium text-foreground">{asking}</p>
          <p className="mt-1 rounded-xl border border-card-border bg-card p-3 text-sm text-muted-foreground">Claude is reading the {t.one} to answer…</p>
        </div>
      )}

      {err && <p role="alert" className="text-sm text-neg mt-3">{err}</p>}

      {!hasHistory && !asking && (
        <div className="flex flex-wrap gap-1.5 mt-3">
          {t.suggested.map((s) => (
            <button key={s} disabled={disabled} onClick={() => ask(s)}
              className="px-2.5 py-1 rounded-full text-xs border border-card-border bg-card text-foreground hover:bg-surface-2 disabled:opacity-50">
              {s}
            </button>
          ))}
        </div>
      )}

      <form className="flex gap-2 mt-3" onSubmit={(e) => { e.preventDefault(); void ask(text); }}>
        <textarea
          ref={inputRef}
          className={`${inputCls} min-h-[42px] resize-y`}
          rows={text.length > 60 || text.includes("\n") ? 4 : 1}
          placeholder={disabled ? "Wait for Claude to finish reading it…" : t.askPlaceholder}
          value={text}
          disabled={!!asking}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); void ask(text); } }}
        />
        <button type="submit" className={`${primaryBtn} text-sm px-4`} disabled={!!asking || !text.trim() || c.files.length === 0}>
          {asking ? "Asking…" : "Ask"}
        </button>
      </form>
    </div>
  );
}

// ── History: everything Claude has answered about one contract ───────────

type HistoryItem =
  | { key: string; at: string; kind: "q"; row: QuestionRow }
  | { key: string; at: string; kind: "chat"; row: ChatRow };

const fmtWhen = (iso: string) =>
  new Date(iso).toLocaleString("en-US", { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" });

function HistoryCard({ c, items, nameOf, openKeys, setOpenKeys, onDeleteQuestion, onDeleteChat, onOpenAsk }: {
  c: ContractRow; items: HistoryItem[]; nameOf: (id: string) => string;
  openKeys: Set<string>; setOpenKeys: (k: Set<string>) => void;
  onDeleteQuestion: (id: string) => void; onDeleteChat: (id: string) => void; onOpenAsk: (ids: string[]) => void;
}) {
  const t = useCopy();
  const [search, setSearch] = useState("");
  const others = (row: ChatRow) => row.contract_ids.filter((id) => id !== c.id).map(nameOf);
  const label = (it: HistoryItem) => {
    if (it.kind === "q") return it.row.question;
    if (it.row.kind === "compare") return `Compared with ${others(it.row).join(", ") || `another ${t.one}`}`;
    const rest = others(it.row);
    return rest.length ? `${it.row.question} (asked with ${rest.join(", ")})` : it.row.question ?? "";
  };
  const q = search.trim().toLowerCase();
  const shown = q
    ? items.filter((it) => [label(it), it.kind === "chat" && it.row.comparison ? JSON.stringify(it.row.comparison) : (it.row.answer ?? "")]
        .some((s) => s.toLowerCase().includes(q)))
    : items;
  const toggle = (k: string) => {
    const n = new Set(openKeys);
    if (n.has(k)) n.delete(k); else n.add(k);
    setOpenKeys(n);
  };
  const allOpen = shown.length > 0 && shown.every((it) => openKeys.has(it.key));

  return (
    <div id="contract-history" className="rounded-2xl border border-card-border bg-card p-4">
      <div className="flex items-center justify-between gap-2">
        <h3 className="font-semibold text-foreground">History{items.length ? ` (${items.length})` : ""}</h3>
        {shown.length > 1 && (
          <button className="text-xs text-accent hover:underline"
            onClick={() => setOpenKeys(allOpen ? new Set() : new Set(shown.map((it) => it.key)))}>
            {allOpen ? "Close all" : "Open all"}
          </button>
        )}
      </div>
      {items.length === 0 ? (
        <p className="text-sm text-muted-foreground mt-2">
          Nothing asked yet. Every question Claude answers about this {t.one} — and every comparison with it — is saved here so you can come back to it.
        </p>
      ) : (
        <>
          {items.length > 4 && (
            <input className={`${inputCls} mt-3`} placeholder="Search questions and answers…" value={search} onChange={(e) => setSearch(e.target.value)} />
          )}
          {shown.length === 0 && <p className="text-sm text-muted-foreground mt-3">Nothing matches.</p>}
          <ul className="mt-2 divide-y divide-card-border">
            {shown.map((it) => {
              const isOpen = openKeys.has(it.key);
              const chat = it.kind === "chat" ? it.row : null;
              return (
                <li key={it.key} id={`h-${it.key}`} className="py-2">
                  <button className="w-full text-left flex items-start gap-2" onClick={() => toggle(it.key)} aria-expanded={isOpen}>
                    <span className="text-muted-foreground text-xs mt-0.5 w-3 shrink-0">{isOpen ? "▾" : "▸"}</span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-sm font-medium text-foreground break-words">{label(it)}</span>
                      <span className="block text-[11px] text-muted-foreground mt-0.5">
                        {fmtWhen(it.at)}{chat ? (chat.kind === "compare" ? " · Comparison" : " · Asked about several") : ""}
                      </span>
                    </span>
                  </button>
                  {isOpen && (
                    <div className="mt-2 ml-5">
                      <div className="rounded-xl border border-card-border bg-surface-2/40 p-3">
                        {chat?.kind === "compare" && chat.comparison
                          ? <CompareView cmp={chat.comparison} a={nameOf(chat.contract_ids[0])} b={nameOf(chat.contract_ids[1])} />
                          : <RichText text={it.row.answer ?? ""} />}
                      </div>
                      <div className="flex flex-wrap gap-3 mt-2 text-xs">
                        {chat && (
                          <button className="text-accent hover:underline" onClick={() => onOpenAsk(chat.contract_ids)}>
                            {chat.kind === "compare" ? "Ask more about these two" : "Ask more about these"}
                          </button>
                        )}
                        <button className="text-muted-foreground hover:text-neg"
                          onClick={() => {
                            if (!confirm(chat?.kind === "compare" ? "Delete this comparison?" : "Delete this question and its answer?")) return;
                            if (chat) onDeleteChat(chat.id); else onDeleteQuestion(it.row.id);
                          }}>
                          Delete
                        </button>
                      </div>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </>
      )}
    </div>
  );
}

// ── Ask Claude about several contracts / compare two ─────────────────────

const LETTERS = "ABCDEFGH";

function AskAcross({ contracts, chats, sel, setSel, onBack, onDeleteChat }: {
  contracts: ContractRow[]; chats: ChatRow[] | null; sel: string[]; setSel: (ids: string[]) => void;
  onBack: () => void; onDeleteChat: (id: string) => void;
}) {
  const router = useRouter();
  const t = useCopy();
  const [text, setText] = useState("");
  const [busy, setBusy] = useState<{ kind: "ask" | "compare"; question?: string } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  // Answers that came back in this tab, shown before the page refresh brings them in.
  const [fresh, setFresh] = useState<ChatRow[]>([]);
  const endRef = useRef<HTMLDivElement>(null);

  const byId = useMemo(() => new Map(contracts.map((c) => [c.id, c])), [contracts]);
  const all = useMemo(() => {
    const ids = new Set((chats ?? []).map((c) => c.id));
    return [...(chats ?? []), ...fresh.filter((c) => !ids.has(c.id))];
  }, [chats, fresh]);
  const thread = sel.length ? all.filter((c) => sameSet(c.contract_ids, sel)) : [];
  // Other sets of contracts asked about before, newest first, to jump back to.
  const earlier = useMemo(() => {
    const sets: string[][] = [];
    for (const c of [...all].reverse()) {
      if (!c.contract_ids.every((id) => byId.has(id)) || sets.some((s) => sameSet(s, c.contract_ids))) continue;
      sets.push(c.contract_ids);
    }
    return sets.filter((s) => !sameSet(s, sel)).slice(0, 6);
  }, [all, byId, sel]);

  useEffect(() => {
    if (busy || fresh.length) endRef.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [busy, fresh.length]);

  const picked = sel.map((id) => byId.get(id)).filter((c): c is ContractRow => !!c);
  const bytes = picked.reduce((s, c) => s + c.files.reduce((t, f) => t + (f.size ?? 0), 0), 0);
  const blocked =
    picked.length === 0 ? `Pick at least one ${t.one} above.`
    : picked.length > MAX_CHAT_CONTRACTS ? `Pick ${MAX_CHAT_CONTRACTS} ${t.many} or fewer.`
    : bytes > MAX_CHAT_BYTES ? `Those files are too big to read all at once. Pick fewer ${t.many}.`
    : picked.some((c) => c.files.length === 0) ? `One of the picked ${t.many} has no file attached.`
    : null;
  const nameOf = (id: string) => byId.get(id)?.title ?? `a deleted ${t.one}`;

  const toggle = (id: string) => setSel(sel.includes(id) ? sel.filter((x) => x !== id) : [...sel, id]);

  const send = async (mode: "ask" | "compare", question = "") => {
    const qText = question.trim();
    if (busy || blocked || (mode === "ask" && !qText)) return;
    setErr(null);
    setBusy({ kind: mode, question: qText });
    if (mode === "ask") setText("");
    try {
      const res = await fetch("/api/contracts/chat", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ids: sel, mode, question: qText }),
      });
      const j = await res.json().catch(() => null);
      if (!res.ok || !j?.row) {
        setErr(j?.error ?? "Claude couldn't answer. Try again.");
        if (mode === "ask") setText(qText);
      } else {
        setFresh((f) => [...f, j.row as ChatRow]);
        router.refresh();
      }
    } catch (e) {
      setErr(actionErrorMessage(e));
      if (mode === "ask") setText(qText);
    } finally {
      setBusy(null);
    }
  };

  if (chats === null) {
    return (
      <div className="rounded-2xl border border-card-border bg-card p-4 text-sm text-neg">
        This part isn&apos;t set up in the database yet. Ask Claude to run supabase/contract-chats.sql.
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <button onClick={onBack} className="lg:hidden text-xs text-accent hover:underline">← All {t.many}</button>

      <div className="rounded-2xl p-4" style={softCard(SOFT_BLUE)}>
        <div className="flex items-start justify-between gap-2">
          <div>
            <h2 className="text-xl font-semibold text-foreground">Ask Claude about your {t.many}</h2>
            <p className="text-xs text-muted-foreground mt-0.5">
              Pick the {t.many} Claude should read — one or several. Pick two to compare them side by side.
            </p>
          </div>
          <button onClick={onBack} className="hidden lg:block text-muted-foreground hover:text-foreground text-xl leading-none px-2" aria-label="Close">×</button>
        </div>

        <div className="flex flex-wrap gap-1.5 mt-3">
          {contracts.map((c) => {
            const i = sel.indexOf(c.id);
            return (
              <button
                key={c.id}
                disabled={!!busy}
                onClick={() => toggle(c.id)}
                className={`px-2.5 py-1 rounded-full text-xs border transition max-w-full truncate disabled:opacity-60 ${i >= 0 ? "bg-accent text-white border-accent" : "border-card-border bg-card text-foreground hover:bg-surface-2"}`}
              >
                {i >= 0 && sel.length > 1 && i < LETTERS.length ? `${LETTERS[i]} · ` : ""}{c.title}
              </button>
            );
          })}
        </div>
        <div className="flex flex-wrap items-center gap-3 mt-2 text-xs">
          {sel.length < contracts.length && (
            <button className="text-accent hover:underline disabled:opacity-50" disabled={!!busy}
              onClick={() => setSel(contracts.map((c) => c.id))}>Pick all</button>
          )}
          {sel.length > 0 && (
            <button className="text-accent hover:underline disabled:opacity-50" disabled={!!busy} onClick={() => setSel([])}>Clear</button>
          )}
          {sel.length === 2 ? (
            <button className={`${primaryBtn} ml-auto`} disabled={!!busy || !!blocked} onClick={() => send("compare")}>
              Compare these two side by side
            </button>
          ) : (
            <span className="text-muted-foreground ml-auto">Pick exactly two to compare them.</span>
          )}
        </div>

        {earlier.length > 0 && (
          <div className="mt-3">
            <p className="text-[11px] text-muted-foreground mb-1">Asked about before:</p>
            <div className="flex flex-wrap gap-1.5">
              {earlier.map((ids) => (
                <button key={ids.join()} disabled={!!busy} onClick={() => setSel(ids)}
                  className="px-2.5 py-1 rounded-full text-[11px] border border-dashed border-card-border bg-card text-muted-foreground hover:bg-surface-2 max-w-full truncate disabled:opacity-60">
                  {ids.map(nameOf).join(" + ")}
                </button>
              ))}
            </div>
          </div>
        )}

        {thread.length > 0 && (
          <div className="space-y-3 mt-4">
            {thread.map((row) => (
              <div key={row.id} className="group">
                <div className="flex items-start justify-between gap-2">
                  <p className="text-sm font-medium text-foreground">
                    {row.kind === "compare" ? `Comparing ${nameOf(row.contract_ids[0])} (A) with ${nameOf(row.contract_ids[1])} (B)` : row.question}
                  </p>
                  <button
                    className="text-xs text-muted-foreground hover:text-neg opacity-60 group-hover:opacity-100"
                    onClick={() => {
                      if (!confirm(row.kind === "compare" ? "Delete this comparison?" : "Delete this question and its answer?")) return;
                      setFresh((f) => f.filter((x) => x.id !== row.id));
                      onDeleteChat(row.id);
                    }}
                    aria-label="Delete"
                  >
                    ×
                  </button>
                </div>
                <div className="mt-1 rounded-xl border border-card-border bg-card p-3">
                  {row.kind === "compare" && row.comparison
                    ? <CompareView cmp={row.comparison} a={nameOf(row.contract_ids[0])} b={nameOf(row.contract_ids[1])} />
                    : <RichText text={row.answer ?? ""} />}
                </div>
              </div>
            ))}
          </div>
        )}
        {busy && (
          <div className="mt-3">
            <p className="text-sm font-medium text-foreground">{busy.kind === "compare" ? "Comparing…" : busy.question}</p>
            <p className="mt-1 rounded-xl border border-card-border bg-card p-3 text-sm text-muted-foreground">
              {busy.kind === "compare"
                ? `Claude is reading both ${t.many} and lining them up point by point… This can take a minute or two.`
                : `Claude is reading ${picked.length === 1 ? `the ${t.one}` : `all ${picked.length} ${t.many}`} to answer…`}
            </p>
          </div>
        )}
        <div ref={endRef} />

        {err && <p role="alert" className="text-sm text-neg mt-3">{err}</p>}
        {blocked && sel.length > 0 && <p className="text-xs text-neg mt-3">{blocked}</p>}

        {thread.length === 0 && !busy && picked.length > 1 && (
          <div className="flex flex-wrap gap-1.5 mt-3">
            {t.suggestedMany.map((q) => (
              <button key={q} disabled={!!blocked} onClick={() => send("ask", q)}
                className="px-2.5 py-1 rounded-full text-xs border border-card-border bg-card text-foreground hover:bg-surface-2 disabled:opacity-50">
                {q}
              </button>
            ))}
          </div>
        )}

        <form className="flex gap-2 mt-3" onSubmit={(e) => { e.preventDefault(); void send("ask", text); }}>
          <textarea
            className={`${inputCls} min-h-[42px] resize-y`}
            rows={1}
            placeholder={sel.length === 0 ? `Pick a ${t.one} first…` : `Ask anything about the picked ${t.many}`}
            value={text}
            disabled={!!busy}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); void send("ask", text); } }}
          />
          <button type="submit" className={`${primaryBtn} text-sm px-4`} disabled={!!busy || !!blocked || !text.trim()}>
            {busy?.kind === "ask" ? "Asking…" : "Ask"}
          </button>
        </form>
      </div>
    </div>
  );
}

const EDGE_CLS = "rounded-lg bg-accent/10 ring-1 ring-accent/30 px-1.5 py-0.5 -mx-1.5";

function CompareView({ cmp, a, b }: { cmp: ContractComparison; a: string; b: string }) {
  const t = useCopy();
  const has = (x?: unknown[]) => Array.isArray(x) && x.length > 0;
  const cell = (text: string, win: boolean) => (
    <div className={`text-sm text-foreground min-w-0 break-words ${win ? EDGE_CLS : ""}`}>
      {text}
      {win && <span className="ml-1 text-[10px] font-semibold uppercase tracking-wide text-accent">better</span>}
    </div>
  );
  return (
    <div>
      {cmp.overview && <p className="text-sm text-foreground leading-relaxed">{cmp.overview}</p>}
      {has(cmp.rows) && (
        <div className="mt-3 rounded-xl border border-card-border overflow-hidden">
          <div className="grid grid-cols-2 sm:grid-cols-[minmax(0,0.7fr)_minmax(0,1fr)_minmax(0,1fr)] gap-x-3 px-3 py-2 bg-surface-2 text-xs font-semibold text-foreground">
            <span className="hidden sm:block" />
            <span className="min-w-0 break-words">A · {a}</span>
            <span className="min-w-0 break-words">B · {b}</span>
          </div>
          {cmp.rows.map((r, i) => (
            <div key={i} className="grid grid-cols-2 sm:grid-cols-[minmax(0,0.7fr)_minmax(0,1fr)_minmax(0,1fr)] gap-x-3 gap-y-1 px-3 py-2 border-t border-card-border">
              <p className="col-span-2 sm:col-span-1 text-xs font-semibold text-muted-foreground">{r.topic}</p>
              {cell(r.first, r.edge === "first")}
              {cell(r.second, r.edge === "second")}
            </div>
          ))}
        </div>
      )}
      {(has(cmp.only_first) || has(cmp.only_second)) && (
        <div className="grid sm:grid-cols-2 gap-x-4">
          {has(cmp.only_first) && <Section title={`Only in A · ${a}`}><Bullets items={cmp.only_first} /></Section>}
          {has(cmp.only_second) && <Section title={`Only in B · ${b}`}><Bullets items={cmp.only_second} /></Section>}
        </div>
      )}
      {cmp.bottom_line && (
        <Section title="Bottom line">
          <div className="rounded-xl p-3 text-sm text-foreground" style={softCard(SOFT_GREEN)}>{cmp.bottom_line}</div>
        </Section>
      )}
      {has(cmp.questions_to_ask) && <Section title="Ask them before you decide"><Bullets items={cmp.questions_to_ask} /></Section>}
      <p className="text-[11px] text-muted-foreground mt-4">Claude can miss things — check the {t.many} before deciding.</p>
    </div>
  );
}

/** Bold (**x**) and "- " / "1. " list lines — all the formatting the answers are told to use. */
function RichText({ text }: { text: string }) {
  const inline = (s: string) =>
    s.split(/(\*\*[^*]+\*\*)/g).map((part, i) =>
      part.startsWith("**") && part.endsWith("**") && part.length > 4
        ? <strong key={i} className="font-semibold">{part.slice(2, -2)}</strong>
        : <span key={i}>{part}</span>,
    );
  const blocks: ReactNode[] = [];
  let list: { ordered: boolean; items: string[] } | null = null;
  const flush = () => {
    if (!list) return;
    const items = list.items.map((t, i) => <li key={i}>{inline(t)}</li>);
    blocks.push(list.ordered
      ? <ol key={blocks.length} className="list-decimal pl-5 space-y-1">{items}</ol>
      : <ul key={blocks.length} className="list-disc pl-5 space-y-1">{items}</ul>);
    list = null;
  };
  for (const raw of text.split("\n")) {
    const line = raw.trimEnd();
    const bullet = /^\s*[-*•]\s+(.*)$/.exec(line);
    const num = /^\s*\d+[.)]\s+(.*)$/.exec(line);
    if (bullet || num) {
      const ordered = !bullet;
      if (list && list.ordered !== ordered) flush();
      list ??= { ordered, items: [] };
      list.items.push((bullet ?? num)![1]);
      continue;
    }
    flush();
    if (line.trim()) blocks.push(<p key={blocks.length}>{inline(line.replace(/^#+\s*/, ""))}</p>);
  }
  flush();
  return <div className="space-y-2 text-sm text-foreground leading-relaxed">{blocks}</div>;
}

// ── Sheets ───────────────────────────────────────────────────────────────

/**
 * Uploads a contract. With `from`, it's a newer version of that contract: either it
 * replaces the old file, or it's kept as its own contract next to the old one.
 */
function UploadSheet({ from, defaultSide, defaultPerson, folders, defaultFolder, onClose, onUploaded }: {
  from: ContractRow | null; defaultSide: ContractSide; defaultPerson: string; folders: FolderRow[]; defaultFolder: string | null;
  onClose: () => void; onUploaded: (id: string, read: boolean, replaced: boolean) => void;
}) {
  const area = useContext(AreaContext);
  const t = COPY[area];
  const [mode, setMode] = useState<"replace" | "both">("replace");
  const replacing = !!from && mode === "replace";
  const [files, setFiles] = useState<File[]>([]);
  const [title, setTitle] = useState(from ? `${from.title} (new version)` : "");
  const [notes, setNotes] = useState("");
  const [side, setSide] = useState<ContractSide>(from?.side ?? defaultSide);
  const [person, setPerson] = useState(from ? from.person ?? "" : defaultPerson);
  const [folderId, setFolderId] = useState<string>(from ? (from.folder_id && folders.some((f) => f.id === from.folder_id) ? from.folder_id : "") : defaultFolder ?? "");
  // Off unless ticked: Claude reads a contract only when asked to.
  const [readNow, setReadNow] = useState(false);
  const [step, setStep] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const total = files.reduce((s, f) => s + f.size, 0);

  const pick = (list: FileList | null) => {
    setErr(null);
    const next = [...files, ...Array.from(list ?? [])];
    const bad = next.find((f) => !contractMime(f.name, f.type));
    if (bad) { setErr(`"${bad.name}" can't be read. Use a PDF, a photo (JPG/PNG), a Word file (.docx) or a .txt file.`); return; }
    setFiles(next);
  };

  const upload = async () => {
    const read = readNow;
    if (files.length === 0) { setErr("Pick a file first."); return; }
    if (total > MAX_TOTAL_BYTES) { setErr(`That's too big — keep a ${t.one} under 20 MB.`); return; }
    setErr(null);
    setStep("Getting ready…");
    const picked = files.map((f) => ({ name: f.name, type: f.type, size: f.size }));
    const bucket = createClient().storage.from(CONTRACTS_BUCKET);
    const send = async (uploads: { path: string; token: string }[]) => {
      for (let i = 0; i < files.length; i++) {
        setStep(files.length > 1 ? `Uploading ${i + 1} of ${files.length}…` : "Uploading…");
        const f = files[i];
        const { error } = await bucket.uploadToSignedUrl(uploads[i].path, uploads[i].token, f, {
          contentType: contractMime(f.name, f.type) ?? f.type,
        });
        if (error) throw new Error(error.message);
      }
    };

    if (from && replacing) {
      let paths: string[] = [];
      try {
        const r = await startContractReplace(from.id, picked);
        if (!r.ok) { setErr(r.message); setStep(null); return; }
        paths = r.uploads.map((u) => u.path);
        await send(r.uploads);
        setStep("Swapping in the new file…");
        const done = await finishContractReplace(from.id, r.files);
        if (!done.ok) throw new Error(done.message);
        onUploaded(from.id, read, true);
      } catch (e) {
        // The contract keeps its old file; clear out whatever new files made it up.
        if (paths.length) await discardContractReplace(from.id, paths).catch(() => {});
        setErr(`Upload failed: ${actionErrorMessage(e)}`);
        setStep(null);
      }
      return;
    }

    let id: string | null = null;
    try {
      const r = await startContractUpload({
        area, title, side, folderId: folderId || null, files: picked,
        ...(from ? { kind: from.kind, otherParty: from.other_party ?? "", notes } : {}),
        ...(area === "health" ? { person } : {}),
      });
      if (!r.ok) { setErr(r.message); setStep(null); return; }
      id = r.id;
      await send(r.uploads);
      onUploaded(r.id, read, false);
    } catch (e) {
      // Don't leave a document behind with a missing file.
      if (id) await deleteContract(id).catch(() => {});
      setErr(`Upload failed: ${actionErrorMessage(e)}`);
      setStep(null);
    }
  };

  return (
    <Sheet title={from ? "Upload a newer version" : `Upload a ${t.one}`} onClose={step ? () => {} : onClose}>
      <div className="space-y-3">
        {from && (
          <div className="grid grid-cols-2 gap-2">
            {([
              ["replace", "Replace this one", "The new file takes the old one's place."],
              ["both", "Keep both", `Add it as its own ${t.one}, with its own name.`],
            ] as const).map(([m, label, sub]) => (
              <button key={m} type="button" disabled={!!step} onClick={() => setMode(m)}
                className={`text-left rounded-xl border p-3 transition disabled:opacity-60 ${mode === m ? "border-accent bg-accent/5 ring-1 ring-accent/40" : "border-card-border hover:bg-surface-2"}`}>
                <span className="block text-sm font-medium text-foreground">{label}</span>
                <span className="block text-xs text-muted-foreground mt-0.5">{sub}</span>
              </button>
            ))}
          </div>
        )}
        <label className="block rounded-2xl border-2 border-dashed border-card-border p-5 text-center cursor-pointer hover:bg-surface-2">
          <input type="file" multiple accept={CONTRACT_ACCEPT} className="hidden" disabled={!!step}
            onChange={(e) => { pick(e.target.files); e.target.value = ""; }} />
          <span className="text-sm font-medium text-accent">Choose a file</span>
          <span className="block text-xs text-muted-foreground mt-1">PDF, Word, or photos of each page (pick them in order)</span>
        </label>
        {files.length > 0 && (
          <ul className="text-sm space-y-1">
            {files.map((f, i) => (
              <li key={i} className="flex items-center justify-between gap-2">
                <span className="truncate">{files.length > 1 ? `${i + 1}. ` : ""}{f.name}</span>
                {!step && (
                  <button className="text-muted-foreground hover:text-neg text-xs" onClick={() => setFiles(files.filter((_, j) => j !== i))}>Remove</button>
                )}
              </li>
            ))}
          </ul>
        )}
        {replacing ? (
          <p className="text-xs text-muted-foreground">
            “{from!.title}” keeps its name, details, folder and question history. The old file and Claude&apos;s old summary are removed.
          </p>
        ) : (
          <>
            <Field label={from ? "Name" : "Name (optional — uses the file name if you leave this blank)"}>
              <input className={inputCls} value={title} onChange={(e) => setTitle(e.target.value)} placeholder={t.namePlaceholder} disabled={!!step} />
            </Field>
            {from && (
              <Field label="Details (optional)">
                <textarea className={`${inputCls} min-h-[64px]`} value={notes} onChange={(e) => setNotes(e.target.value)} disabled={!!step}
                  placeholder="e.g. Updated version signed Oct 2026 — new fee" />
              </Field>
            )}
            {area === "health" ? (
              <Field label="Who is it for?">
                <PersonInput value={person} onChange={setPerson} disabled={!!step} />
              </Field>
            ) : (
              <Field label="Whose is it?">
                <select className={inputCls} value={side} onChange={(e) => setSide(e.target.value as ContractSide)} disabled={!!step}>
                  {CONTRACT_SIDES.map((s) => <option key={s} value={s}>{SIDE_LABEL[s]}</option>)}
                </select>
              </Field>
            )}
            {folders.length > 0 && (
              <Field label="Folder">
                <select className={inputCls} value={folderId} onChange={(e) => setFolderId(e.target.value)} disabled={!!step}>
                  <option value="">No folder</option>
                  {folders.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
                </select>
              </Field>
            )}
          </>
        )}
        <label className="flex items-start gap-2 text-sm text-foreground cursor-pointer">
          <input type="checkbox" className="mt-0.5" checked={readNow} onChange={(e) => setReadNow(e.target.checked)} disabled={!!step} />
          <span>
            Have Claude read it now
            <span className="block text-xs text-muted-foreground">Leave this off to just keep the file. You can tap “Have Claude read it” any time later.</span>
          </span>
        </label>
        {err && <p role="alert" className="text-sm text-neg">{err}</p>}
        <div className="flex justify-end gap-2 pt-1">
          <button className={ghostBtn} onClick={onClose} disabled={!!step}>Cancel</button>
          <button className={`${primaryBtn} text-sm px-4`} onClick={upload} disabled={files.length === 0 || !!step}>
            {step ?? (replacing ? (readNow ? "Replace & have Claude read it" : "Replace") : readNow ? "Save & have Claude read it" : "Save")}
          </button>
        </div>
      </div>
    </Sheet>
  );
}

function EditSheet({ c, folders, folderId, pending, onClose, onSave }: {
  c: ContractRow; folders: FolderRow[]; folderId: string | null; pending: boolean;
  onClose: () => void; onSave: (patch: ContractPatch) => void;
}) {
  const area = useContext(AreaContext);
  const t = COPY[area];
  const [f, setF] = useState({
    title: c.title, side: c.side, folder_id: folderId ?? "", kind: c.kind, other_party: c.other_party ?? "",
    start_date: c.start_date ?? "", end_date: c.end_date ?? "", notes: c.notes ?? "", person: c.person ?? "",
  });
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((p) => ({ ...p, [k]: v }));
  return (
    <Sheet title="Edit details" onClose={onClose}>
      <div className="grid sm:grid-cols-2 gap-3">
        <Field label="Name" wide><input className={inputCls} value={f.title} onChange={(e) => set("title", e.target.value)} /></Field>
        {area === "health" ? (
          <Field label="Who is it for?"><PersonInput value={f.person} onChange={(v) => set("person", v)} /></Field>
        ) : (
          <Field label="Whose is it?">
            <select className={inputCls} value={f.side} onChange={(e) => set("side", e.target.value as ContractSide)}>
              {CONTRACT_SIDES.map((s) => <option key={s} value={s}>{SIDE_LABEL[s]}</option>)}
            </select>
          </Field>
        )}
        {folders.length > 0 && (
          <Field label="Folder">
            <select className={inputCls} value={f.folder_id} onChange={(e) => set("folder_id", e.target.value)}>
              <option value="">No folder</option>
              {folders.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
            </select>
          </Field>
        )}
        <Field label="Type">
          <select className={inputCls} value={f.kind} onChange={(e) => set("kind", e.target.value as ContractKind)}>
            {KINDS_FOR[area].map((k) => <option key={k} value={k}>{KIND_LABEL[k]}</option>)}
          </select>
        </Field>
        <Field label={t.withLabel} wide><input className={inputCls} value={f.other_party} onChange={(e) => set("other_party", e.target.value)} /></Field>
        <Field label={t.startLabel}><input type="date" className={inputCls} value={f.start_date} onChange={(e) => set("start_date", e.target.value)} /></Field>
        <Field label={t.endLabel}><input type="date" className={inputCls} value={f.end_date} onChange={(e) => set("end_date", e.target.value)} /></Field>
        <Field label="Your notes" wide><textarea className={`${inputCls} min-h-[80px]`} value={f.notes} onChange={(e) => set("notes", e.target.value)} /></Field>
      </div>
      <div className="flex justify-end gap-2 mt-4">
        <button className={ghostBtn} onClick={onClose}>Cancel</button>
        <button className={`${primaryBtn} text-sm px-4`} disabled={pending}
          onClick={() => {
            const { person, ...rest } = f;
            onSave({ ...rest, ...(area === "health" ? { person } : {}), folder_id: f.folder_id || null, start_date: f.start_date || null, end_date: f.end_date || null });
          }}>
          Save
        </button>
      </div>
    </Sheet>
  );
}

// ── Folders ──────────────────────────────────────────────────────────────

function FolderBar({ folders, counts, active, setActive, onError, refresh }: {
  folders: FolderRow[]; counts: (id: string) => number; active: FolderFilter; setActive: (f: FolderFilter) => void;
  onError: (m: string | null) => void; refresh: () => void;
}) {
  const area = useContext(AreaContext);
  const t = COPY[area];
  // What's being typed: a new folder's name, or a new name for the open folder.
  const [editing, setEditing] = useState<{ mode: "new" | "rename"; name: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const current = folders.find((f) => f.id === active) ?? null;
  const noneCount = counts("none");

  const save = async () => {
    if (!editing || busy) return;
    const name = editing.name.trim();
    if (!name) { setEditing(null); return; }
    setBusy(true);
    onError(null);
    try {
      if (editing.mode === "new") {
        const r = await createFolder(name, area);
        if (!r.ok) { onError(r.message); return; }
        setActive(r.id);
      } else if (current) {
        const r = await renameFolder(current.id, name);
        if (!r.ok) { onError(r.message); return; }
      }
      setEditing(null);
      refresh();
    } catch (e) {
      onError(actionErrorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!current || busy) return;
    const n = counts(current.id);
    if (!confirm(`Delete the folder "${current.name}"?${n ? ` The ${n} ${n === 1 ? t.one : t.many} in it stay — they just move to No folder.` : ""}`)) return;
    setBusy(true);
    onError(null);
    try {
      const r = await deleteFolder(current.id);
      if (!r.ok) { onError(r.message); return; }
      setActive("all");
      refresh();
    } catch (e) {
      onError(actionErrorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const chip = (key: FolderFilter, label: string, n?: number) => (
    <button
      key={key}
      onClick={() => { setActive(key); setEditing(null); }}
      className={`px-3 py-1 rounded-lg text-xs font-medium border transition max-w-full truncate ${active === key ? "bg-foreground text-background border-foreground" : "border-card-border bg-card text-foreground hover:bg-surface-2"}`}
    >
      {label}{n !== undefined ? <span className="opacity-60"> {n}</span> : null}
    </button>
  );

  return (
    <div className="mb-2">
      <div className="flex flex-wrap gap-1.5">
        {folders.length > 0 && chip("all", "All folders")}
        {folders.map((f) => chip(f.id, f.name, counts(f.id)))}
        {folders.length > 0 && noneCount > 0 && chip("none", "No folder", noneCount)}
        {!editing && (
          <button onClick={() => setEditing({ mode: "new", name: "" })}
            className="px-3 py-1 rounded-lg text-xs font-medium border border-dashed border-card-border text-accent hover:bg-surface-2">
            + New folder
          </button>
        )}
      </div>
      {editing && (
        <form className="flex gap-2 mt-2" onSubmit={(e) => { e.preventDefault(); void save(); }}>
          <input
            autoFocus
            className={inputCls}
            placeholder={editing.mode === "new" ? t.folderPlaceholder : "New name"}
            value={editing.name}
            maxLength={80}
            disabled={busy}
            onChange={(e) => setEditing({ ...editing, name: e.target.value })}
            onKeyDown={(e) => { if (e.key === "Escape") setEditing(null); }}
          />
          <button type="submit" className={primaryBtn} disabled={busy || !editing.name.trim()}>{editing.mode === "new" ? "Add" : "Save"}</button>
          <button type="button" className={ghostBtn} disabled={busy} onClick={() => setEditing(null)}>Cancel</button>
        </form>
      )}
      {current && !editing && (
        <div className="flex gap-3 mt-1.5 text-xs">
          <button className="text-accent hover:underline" disabled={busy} onClick={() => setEditing({ mode: "rename", name: current.name })}>Rename folder</button>
          <button className="text-muted-foreground hover:text-neg" disabled={busy} onClick={remove}>Delete folder</button>
        </div>
      )}
    </div>
  );
}

function Tile({ color, label, value, sub, onClick, className = "" }: {
  color: string; label: string; value: string; sub: string; onClick?: () => void; className?: string;
}) {
  const body = (
    <>
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="text-xl font-bold text-foreground mt-1 truncate">{value}</p>
      {/* A tappable tile ends in ›, kept outside the cut-off so a long name can't hide it. */}
      <p className="text-xs text-muted-foreground mt-0.5 flex min-w-0">
        <span className="truncate">{sub}</span>{onClick && <span className="shrink-0">&nbsp;›</span>}
      </p>
    </>
  );
  return onClick ? (
    <button type="button" onClick={onClick} className={`rounded-2xl p-4 min-w-0 text-left transition hover:brightness-[0.97] active:brightness-95 ${className}`} style={softCard(color)}>
      {body}
    </button>
  ) : (
    <div className={`rounded-2xl p-4 min-w-0 ${className}`} style={softCard(color)}>{body}</div>
  );
}

function Sheet({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const backdrop = useBackdropClose(onClose);
  return (
    <div className="fixed inset-0 z-[70] flex items-end sm:items-center justify-center bg-black/40" {...backdrop}>
      <div
        role="dialog"
        aria-label={title}
        className="w-full sm:max-w-lg max-h-[90vh] overflow-y-auto rounded-t-2xl sm:rounded-2xl border border-card-border bg-card shadow-xl p-4 sm:p-5"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between mb-3">
          <h2 className="text-lg font-semibold text-foreground">{title}</h2>
          <button onClick={onClose} className="text-muted-foreground hover:text-foreground text-xl leading-none px-2" aria-label="Close">×</button>
        </div>
        {children}
      </div>
    </div>
  );
}

function Field({ label, children, wide }: { label: string; children: ReactNode; wide?: boolean }) {
  return (
    <label className={`block ${wide ? "sm:col-span-2" : ""}`}>
      <span className="block text-xs text-muted-foreground mb-1">{label}</span>
      {children}
    </label>
  );
}
