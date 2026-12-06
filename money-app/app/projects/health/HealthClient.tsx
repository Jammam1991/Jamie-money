"use client";

import { useMemo, useState, useTransition, type ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { SOFT_AMBER, SOFT_BLUE, SOFT_GREEN, softCard } from "@/lib/soft-card";
import { actionErrorMessage } from "@/lib/action-error";
import { KIND_LABEL, type ContractKind } from "@/lib/contracts";
import {
  BILL_STATUS_LABEL, VISIT_KIND_LABEL, VISIT_STATUS_LABEL, billLeft, billOwed, categoryLeaf, isHsaCategory,
  type BillRow, type BillStatus, type MedicationRow, type ProviderRow, type RecordRef, type SpendRow, type VisitRow,
} from "@/lib/health";
import { deleteBill, deleteMedication, deleteProvider, deleteVisit, markBillPaid, stopMedication } from "./actions";
import {
  BillForm, DoctorForm, MedicineForm, Sheet, VisitForm, dangerBtn, daysBetween, fmtDate, fmtMoney, fmtTime, ghostBtn, inputCls, primaryBtn,
} from "./HealthForms";

export type HealthTab = "overview" | "visits" | "bills" | "doctors" | "medicines" | "spending";
const TABS: HealthTab[] = ["overview", "visits", "bills", "doctors", "medicines", "spending"];
const TAB_LABEL: Record<HealthTab, string> = {
  overview: "Overview", visits: "Visits", bills: "Bills", doctors: "Doctors", medicines: "Medicines", spending: "Spending",
};

type SheetState =
  | { kind: "visit"; row: VisitRow | null; preset?: Partial<VisitRow> }
  | { kind: "bill"; row: BillRow | null; preset?: Partial<BillRow> }
  | { kind: "doctor"; row: ProviderRow | null }
  | { kind: "medicine"; row: MedicationRow | null };
type Result = { ok: true } | { ok: false; message: string };

const RECORDS = "/projects/health/records";
const recordHref = (id: string) => `${RECORDS}?c=${encodeURIComponent(id)}`;
const addDays = (iso: string, n: number) => new Date(Date.parse(`${iso}T12:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const kindLabel = (k: string) => KIND_LABEL[k as ContractKind] ?? k;

/** "Today", "Tomorrow", "in 5 days", "3 days ago" — next to the full date. */
function relDay(date: string, today: string): string {
  const n = daysBetween(today, date);
  if (n === 0) return "today";
  if (n === 1) return "tomorrow";
  if (n === -1) return "yesterday";
  return n > 0 ? `in ${n} days` : `${-n} days ago`;
}

const Pill = ({ cls, children }: { cls: string; children: ReactNode }) => (
  <span className={`inline-block px-2 py-0.5 rounded-full text-[11px] font-medium whitespace-nowrap ${cls}`}>{children}</span>
);
const PERSON_PILL = "bg-accent/15 text-accent";
const BILL_PILL: Record<BillStatus, string> = {
  open: "bg-neg/10 text-neg",
  insurance: "bg-[#3b6ea5]/15 text-[#3b6ea5]",
  plan: "bg-warn/15 text-warn",
  disputed: "bg-warn/15 text-warn",
  paid: "bg-pos/15 text-pos",
};
const TONE = { neg: "text-neg", warn: "text-warn", muted: "text-muted" } as const;

function Tile({ color, label, value, sub, onClick }: { color: string; label: string; value: string; sub: string; onClick?: () => void }) {
  const body = (
    <>
      <span className="block text-xs text-muted">{label}</span>
      <span className="block text-xl font-bold text-foreground mt-1 truncate">{value}</span>
      <span className="block text-xs text-muted mt-0.5 truncate">{sub}</span>
    </>
  );
  return onClick ? (
    <button onClick={onClick} className="rounded-2xl p-4 min-w-0 text-left hover:brightness-[0.98] transition" style={softCard(color)}>{body}</button>
  ) : (
    <div className="rounded-2xl p-4 min-w-0" style={softCard(color)}>{body}</div>
  );
}

function Card({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
  return (
    <section className="rounded-2xl border border-card-border bg-card p-4">
      <div className="flex items-center justify-between gap-2 mb-3">
        <h2 className="font-semibold text-foreground">{title}</h2>
        {action}
      </div>
      {children}
    </section>
  );
}

const Empty = ({ children }: { children: ReactNode }) => (
  <p className="rounded-2xl border border-dashed border-card-border p-4 text-sm text-muted">{children}</p>
);
const SectionLabel = ({ children }: { children: ReactNode }) => (
  <p className="text-xs font-semibold uppercase tracking-wide text-muted mb-1.5 mt-5 first:mt-0 px-1">{children}</p>
);

export function HealthClient({ providers, visits, bills, meds, records, spend, people, setupError, today, initialTab }: {
  providers: ProviderRow[]; visits: VisitRow[]; bills: BillRow[]; meds: MedicationRow[]; records: RecordRef[];
  /** Health lines from the bank; null if they couldn't be loaded. */
  spend: SpendRow[] | null;
  /** Every "who" name used in Health, most used first. */
  people: string[];
  setupError: string | null; today: string; initialTab: HealthTab;
}) {
  const router = useRouter();
  const [tab, setTab] = useState<HealthTab>(initialTab);
  const [who, setWho] = useState("all");
  const [sheet, setSheet] = useState<SheetState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  // The tab lives in the address (so a refresh or a shared link opens it) without reloading
  // the page — everything each tab needs is already here.
  const pickTab = (t: HealthTab) => {
    setTab(t);
    const url = new URL(window.location.href);
    if (t === "overview") url.searchParams.delete("tab");
    else url.searchParams.set("tab", t);
    const next = `${url.pathname}${url.search}`;
    if (next !== `${window.location.pathname}${window.location.search}`) window.history.replaceState(null, "", next);
  };

  const run = (fn: () => Promise<Result>, confirmText?: string) => {
    if (confirmText && !window.confirm(confirmText)) return;
    setError(null);
    startTransition(async () => {
      try {
        const r = await fn();
        if (!r.ok) setError(r.message);
        else router.refresh();
      } catch (e) {
        setError(actionErrorMessage(e));
      }
    });
  };

  const providerById = useMemo(() => new Map(providers.map((p) => [p.id, p])), [providers]);
  const recordById = useMemo(() => new Map(records.map((r) => [r.id, r])), [records]);
  const spendById = useMemo(() => new Map((spend ?? []).map((s) => [s.id, s])), [spend]);
  const billsByVisit = useMemo(() => {
    const m = new Map<string, BillRow[]>();
    for (const b of bills) if (b.visit_id) m.set(b.visit_id, [...(m.get(b.visit_id) ?? []), b]);
    return m;
  }, [bills]);
  const billers = useMemo(
    () => [...new Set([...bills.map((b) => b.biller), ...providers.map((p) => p.practice ?? "")].filter(Boolean))].sort(),
    [bills, providers],
  );

  if (setupError) {
    return (
      <div className="max-w-5xl mx-auto p-4 sm:p-6">
        <Link href="/projects" className="text-xs text-accent hover:underline">← Back to Projects</Link>
        <h1 className="text-3xl font-bold text-foreground mt-2">Health</h1>
        <div role="alert" className="mt-4 rounded-lg border border-neg/30 bg-neg/10 text-neg text-sm px-3 py-2">
          {setupError === "not-set-up"
            ? "This page's database tables aren't set up yet. Ask Claude to run supabase/health.sql."
            : `Couldn't load: ${setupError}`}
        </div>
      </div>
    );
  }

  // Everything but bank spending can be narrowed to one person.
  const activeWho = who !== "all" && !people.includes(who) ? "all" : who;
  const mine = (p: string | null) => activeWho === "all" || (p ?? "").trim() === activeWho;
  const showWho = people.length > 1;
  const V = visits.filter((v) => mine(v.person));
  const B = bills.filter((b) => mine(b.person));
  const M = meds.filter((m) => mine(m.person));
  // A doctor with no "whose" belongs to everyone.
  const D = providers.filter((p) => !p.person.trim() || mine(p.person));
  const R = records.filter((r) => mine(r.person));

  const taking = M.filter((m) => !m.stopped || m.stopped > today);
  const openBills = B.filter((b) => b.status !== "paid");
  const leftToPay = openBills.reduce((s, b) => s + billLeft(b), 0);
  const nothingYet = visits.length + bills.length + meds.length + providers.length + records.length === 0;

  const doctorName = (id: string | null) => (id ? providerById.get(id)?.name ?? null : null);
  const visitTitle = (v: VisitRow) => doctorName(v.provider_id) ?? v.place ?? VISIT_KIND_LABEL[v.kind];
  const whoPill = (p: string | null) => (showWho && p?.trim() ? <Pill cls={PERSON_PILL}>{p.trim()}</Pill> : null);

  // New entries start out for whoever the page is showing.
  const presetWho = activeWho !== "all" ? { person: activeWho } : {};
  const addButton: Record<HealthTab, { label: string; open: () => void } | null> = {
    overview: { label: "+ Add a visit", open: () => setSheet({ kind: "visit", row: null, preset: presetWho }) },
    visits: { label: "+ Add a visit", open: () => setSheet({ kind: "visit", row: null, preset: presetWho }) },
    bills: { label: "+ Add a bill", open: () => setSheet({ kind: "bill", row: null, preset: presetWho }) },
    doctors: { label: "+ Add a doctor", open: () => setSheet({ kind: "doctor", row: null }) },
    medicines: { label: "+ Add a medicine", open: () => setSheet({ kind: "medicine", row: null }) },
    spending: null,
  };
  const add = addButton[tab];

  return (
    <div className="max-w-6xl mx-auto p-4 sm:p-6">
      <Link href="/projects" className="text-xs text-accent hover:underline">← Back to Projects</Link>
      <div className="flex flex-wrap items-end justify-between gap-3 mt-2">
        <div>
          <h1 className="text-3xl font-bold text-foreground">Health</h1>
          <p className="text-sm text-muted mt-1">Doctor visits, medical bills, records, doctors and medicines in one place — for you and anyone you look after.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link href={RECORDS} className={`${ghostBtn} text-sm px-4 py-2`}>Records ({R.length}) ›</Link>
          {add && <button className={`${primaryBtn} text-sm px-4 py-2`} onClick={add.open}>{add.label}</button>}
        </div>
      </div>

      {error && (
        <div role="alert" className="mt-4 rounded-lg border border-neg/30 bg-neg/10 text-neg text-sm px-3 py-2 flex items-start justify-between gap-3">
          <span>{error}</span>
          <button className="text-neg/70 hover:text-neg" onClick={() => setError(null)} aria-label="Dismiss">×</button>
        </div>
      )}

      {showWho && (
        <div className="flex flex-wrap items-center gap-1.5 mt-4">
          <span className="text-xs text-muted mr-1">Showing:</span>
          {["all", ...people].map((p) => (
            <button key={p} onClick={() => setWho(p)}
              className={`px-3 py-1 rounded-full text-xs font-medium border transition ${activeWho === p ? "bg-accent text-white border-accent" : "border-card-border text-foreground hover:bg-surface-2"}`}>
              {p === "all" ? "Everyone" : p}
            </button>
          ))}
        </div>
      )}

      <nav className="flex gap-1 mt-4 overflow-x-auto border-b border-card-border" aria-label="Health sections">
        {TABS.map((t) => {
          const count = t === "visits" ? V.length : t === "bills" ? openBills.length : t === "doctors" ? D.filter((p) => p.active).length : t === "medicines" ? taking.length : 0;
          return (
            <button key={t} onClick={() => pickTab(t)} aria-current={tab === t ? "page" : undefined}
              className={`px-3 py-2 text-sm font-medium whitespace-nowrap border-b-2 -mb-px transition ${tab === t ? "border-accent text-accent" : "border-transparent text-muted hover:text-foreground"}`}>
              {TAB_LABEL[t]}{count > 0 && <span className="ml-1 text-xs opacity-70">{count}</span>}
            </button>
          );
        })}
        <Link href={RECORDS} className="px-3 py-2 text-sm font-medium whitespace-nowrap border-b-2 border-transparent -mb-px text-muted hover:text-foreground">
          Records ›
        </Link>
      </nav>

      <div className="mt-5">
        {tab === "overview" && (
          <Overview
            V={V} B={B} M={M} R={R} visits={visits} spend={spend} today={today} nothingYet={nothingYet}
            leftToPay={leftToPay} openCount={openBills.length} taking={taking}
            doctorName={doctorName} visitTitle={visitTitle} whoPill={whoPill}
            setSheet={setSheet} pickTab={pickTab} presetWho={presetWho}
          />
        )}
        {tab === "visits" && (
          <VisitsTab
            V={V} today={today} pending={pending} billsByVisit={billsByVisit} recordById={recordById}
            visitTitle={visitTitle} whoPill={whoPill} setSheet={setSheet} run={run}
          />
        )}
        {tab === "bills" && (
          <BillsTab
            B={B} today={today} pending={pending} leftToPay={leftToPay} visitsById={new Map(visits.map((v) => [v.id, v]))}
            spendById={spendById} recordById={recordById} doctorName={doctorName} visitTitle={visitTitle} whoPill={whoPill}
            setSheet={setSheet} run={run}
          />
        )}
        {tab === "doctors" && (
          <DoctorsTab D={D} visits={visits} today={today} pending={pending} whoPill={whoPill} setSheet={setSheet} run={run} />
        )}
        {tab === "medicines" && (
          <MedicinesTab M={M} today={today} pending={pending} doctorName={doctorName} whoPill={whoPill} setSheet={setSheet} run={run} />
        )}
        {tab === "spending" && <SpendingTab spend={spend} today={today} filtered={activeWho !== "all"} />}
      </div>

      {sheet?.kind === "visit" && (
        <Sheet title={sheet.row ? "Edit visit" : "Add a visit"} onClose={() => setSheet(null)}>
          <VisitForm row={sheet.row} preset={sheet.preset} providers={providers} records={records} people={people} today={today} onDone={() => setSheet(null)} />
        </Sheet>
      )}
      {sheet?.kind === "bill" && (
        <Sheet title={sheet.row ? "Edit bill" : "Add a bill"} onClose={() => setSheet(null)}>
          <BillForm row={sheet.row} preset={sheet.preset} providers={providers} visits={visits} records={records} spend={spend}
            people={people} billers={billers} today={today} onDone={() => setSheet(null)} />
        </Sheet>
      )}
      {sheet?.kind === "doctor" && (
        <Sheet title={sheet.row ? "Edit doctor" : "Add a doctor"} onClose={() => setSheet(null)}>
          <DoctorForm row={sheet.row} people={people} onDone={() => setSheet(null)} />
        </Sheet>
      )}
      {sheet?.kind === "medicine" && (
        <Sheet title={sheet.row ? "Edit medicine" : "Add a medicine"} onClose={() => setSheet(null)}>
          <MedicineForm row={sheet.row} providers={providers} people={people} onDone={() => setSheet(null)} />
        </Sheet>
      )}
    </div>
  );
}

type WhoPill = (p: string | null) => ReactNode;
type SetSheet = (s: SheetState | null) => void;
type Run = (fn: () => Promise<Result>, confirmText?: string) => void;

// ── Overview ─────────────────────────────────────────────────────────────

type Upcoming = { key: string; date: string; what: string; title: string; detail: string; person: string; tone: keyof typeof TONE; open: () => void };

function Overview({ V, B, M, R, visits, spend, today, nothingYet, leftToPay, openCount, taking, doctorName, visitTitle, whoPill, setSheet, pickTab, presetWho }: {
  V: VisitRow[]; B: BillRow[]; M: MedicationRow[]; R: RecordRef[]; visits: VisitRow[]; spend: SpendRow[] | null; today: string;
  nothingYet: boolean; leftToPay: number; openCount: number; taking: MedicationRow[];
  doctorName: (id: string | null) => string | null; visitTitle: (v: VisitRow) => string; whoPill: WhoPill;
  setSheet: SetSheet; pickTab: (t: HealthTab) => void; presetWho: { person?: string };
}) {
  const items: Upcoming[] = [];
  for (const v of V) {
    if (v.status === "scheduled") {
      const late = v.visit_date < today;
      items.push({
        key: `v-${v.id}`, date: v.visit_date, what: late ? "Did this visit happen?" : "Visit",
        title: visitTitle(v), detail: [VISIT_KIND_LABEL[v.kind], v.visit_time ? fmtTime(v.visit_time) : "", v.reason ?? ""].filter(Boolean).join(" · "),
        person: v.person, tone: late ? "warn" : "muted", open: () => setSheet({ kind: "visit", row: v }),
      });
    }
    // A follow-up counts as handled once a later visit (same person, same doctor if one was picked) is on the books.
    if (v.follow_up_date && v.status !== "canceled" && v.follow_up_date >= addDays(today, -30)) {
      const handled = visits.some((o) => o.id !== v.id && o.status !== "canceled" && o.visit_date > v.visit_date
        && o.person.trim() === v.person.trim() && (!v.provider_id || o.provider_id === v.provider_id));
      if (!handled) {
        items.push({
          key: `f-${v.id}`, date: v.follow_up_date, what: "Follow-up",
          title: `Follow up with ${doctorName(v.provider_id) ?? v.place ?? "the doctor"}`,
          detail: v.next_steps ?? `After the ${fmtDate(v.visit_date)} visit`,
          person: v.person, tone: v.follow_up_date < today ? "warn" : "muted",
          open: () => setSheet({ kind: "visit", row: null, preset: { person: v.person, provider_id: v.provider_id, kind: v.kind, place: v.place, visit_date: v.follow_up_date ?? today, reason: "Follow-up" } }),
        });
      }
    }
  }
  for (const b of B) {
    const left = billLeft(b);
    if (b.status !== "paid" && b.due_date && left > 0) {
      items.push({
        key: `b-${b.id}`, date: b.due_date, what: "Bill due", title: `${b.biller} — ${fmtMoney(left)}`,
        detail: BILL_STATUS_LABEL[b.status], person: b.person, tone: b.due_date < today ? "neg" : "muted",
        open: () => setSheet({ kind: "bill", row: b }),
      });
    }
  }
  for (const m of M) {
    if ((!m.stopped || m.stopped > today) && m.refill_date && m.refill_date <= addDays(today, 14)) {
      items.push({
        key: `m-${m.id}`, date: m.refill_date, what: "Refill", title: `${m.name}${m.dose ? ` ${m.dose}` : ""}`,
        detail: m.pharmacy ?? "", person: m.person, tone: m.refill_date < today ? "warn" : "muted",
        open: () => setSheet({ kind: "medicine", row: m }),
      });
    }
  }
  items.sort((a, b) => a.date.localeCompare(b.date));
  const nextVisit = V.filter((v) => v.status === "scheduled" && v.visit_date >= today).sort((a, b) => a.visit_date.localeCompare(b.visit_date))[0];
  const recent = V.filter((v) => v.status === "done").slice(0, 5);
  const refillsSoon = taking.filter((m) => m.refill_date && m.refill_date <= addDays(today, 14)).length;

  const year = today.slice(0, 4);
  const lastYear = String(Number(year) - 1);
  const spentIn = (y: string) => -(spend ?? []).filter((s) => s.date.startsWith(y) && !isHsaCategory(s.category)).reduce((a, s) => a + s.amount, 0);

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <Tile color={items.some((i) => i.tone !== "muted") ? SOFT_AMBER : SOFT_GREEN} label="Coming up" value={String(items.length)}
          sub={nextVisit ? `next visit ${fmtDate(nextVisit.visit_date)}` : "no visits booked"} onClick={() => pickTab("visits")} />
        <Tile color={leftToPay > 0 ? SOFT_AMBER : SOFT_BLUE} label="Left to pay on bills" value={fmtMoney(leftToPay)}
          sub={openCount ? `${openCount} open bill${openCount === 1 ? "" : "s"}` : "nothing owed"} onClick={() => pickTab("bills")} />
        <Tile color={SOFT_BLUE} label={`Spent on health in ${year}`} value={spend ? fmtMoney(spentIn(year)) : "—"}
          sub={spend ? `${fmtMoney(spentIn(lastYear))} in ${lastYear}` : "couldn't load bank lines"} onClick={() => pickTab("spending")} />
        <Tile color={refillsSoon ? SOFT_AMBER : SOFT_GREEN} label="Medicines" value={String(taking.length)}
          sub={refillsSoon ? `${refillsSoon} refill${refillsSoon === 1 ? "" : "s"} due soon` : "taking now"} onClick={() => pickTab("medicines")} />
      </div>

      {nothingYet && (
        <Card title="Getting started">
          <ol className="space-y-3 text-sm text-foreground list-decimal pl-5">
            <li>
              <span className="font-medium">Add your doctors</span> — name, phone, and their patient website (like MyCS-Link).{" "}
              <button className="text-accent hover:underline" onClick={() => setSheet({ kind: "doctor", row: null })}>Add a doctor</button>
            </li>
            <li>
              <span className="font-medium">Log your visits</span> — past ones and ones coming up, with what the doctor said.{" "}
              <button className="text-accent hover:underline" onClick={() => setSheet({ kind: "visit", row: null, preset: presetWho })}>Add a visit</button>
            </li>
            <li>
              <span className="font-medium">Upload your records</span> — in MyCS-Link, open Test Results, Visits or Document Center, download the PDF, and upload it here. Claude can read it and explain it.{" "}
              <Link href={RECORDS} className="text-accent hover:underline">Go to Records</Link>
            </li>
            <li>
              <span className="font-medium">Track your bills</span> — what was charged, what insurance paid, and what you still owe.{" "}
              <button className="text-accent hover:underline" onClick={() => setSheet({ kind: "bill", row: null, preset: presetWho })}>Add a bill</button>
            </li>
          </ol>
        </Card>
      )}

      <div className="grid lg:grid-cols-2 gap-5">
        <Card title="Coming up">
          {items.length === 0 ? (
            <p className="text-sm text-muted">Nothing coming up. Visits you book, follow-ups, bill due dates and refills show here.</p>
          ) : (
            <ul className="divide-y divide-card-border">
              {items.slice(0, 12).map((it) => (
                <li key={it.key}>
                  <button onClick={it.open} className="w-full text-left py-2 flex items-start justify-between gap-3 hover:bg-surface-2 rounded-lg px-2 -mx-2">
                    <span className="min-w-0">
                      <span className={`block text-[11px] font-semibold uppercase tracking-wide ${TONE[it.tone]}`}>{it.what}</span>
                      <span className="block text-sm font-medium text-foreground break-words">{it.title}</span>
                      {it.detail && <span className="block text-xs text-muted break-words">{it.detail}</span>}
                    </span>
                    <span className="text-right shrink-0">
                      <span className={`block text-xs font-medium ${TONE[it.tone]}`}>{fmtDate(it.date)}</span>
                      <span className="block text-[11px] text-muted">{relDay(it.date, today)}</span>
                      <span className="block mt-0.5">{whoPill(it.person)}</span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
          {items.length > 12 && <p className="text-xs text-muted mt-2">+ {items.length - 12} more</p>}
        </Card>

        <div className="space-y-5">
          <Card title="Recent visits" action={V.length > 0 ? <button className="text-xs text-accent hover:underline" onClick={() => pickTab("visits")}>All visits ›</button> : undefined}>
            {recent.length === 0 ? (
              <p className="text-sm text-muted">No visits logged yet.</p>
            ) : (
              <ul className="space-y-2">
                {recent.map((v) => (
                  <li key={v.id}>
                    <button onClick={() => setSheet({ kind: "visit", row: v })} className="w-full text-left flex items-start justify-between gap-3 hover:bg-surface-2 rounded-lg px-2 py-1 -mx-2">
                      <span className="min-w-0">
                        <span className="block text-sm font-medium text-foreground break-words">{visitTitle(v)}</span>
                        <span className="block text-xs text-muted break-words">{[VISIT_KIND_LABEL[v.kind], v.reason].filter(Boolean).join(" · ")}</span>
                      </span>
                      <span className="text-right shrink-0">
                        <span className="block text-xs text-muted">{fmtDate(v.visit_date)}</span>
                        <span className="block mt-0.5">{whoPill(v.person)}</span>
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </Card>

          <Card title="Newest records" action={<Link href={RECORDS} className="text-xs text-accent hover:underline">All records ›</Link>}>
            {R.length === 0 ? (
              <p className="text-sm text-muted">
                No records yet. <Link href={RECORDS} className="text-accent hover:underline">Upload one</Link> — lab results, visit notes, scans or bills. Claude can read them for you.
              </p>
            ) : (
              <ul className="space-y-2">
                {R.slice(0, 5).map((r) => (
                  <li key={r.id}>
                    <Link href={recordHref(r.id)} className="flex items-start justify-between gap-3 hover:bg-surface-2 rounded-lg px-2 py-1 -mx-2">
                      <span className="min-w-0">
                        <span className="block text-sm font-medium text-foreground break-words">{r.title}</span>
                        <span className="block text-xs text-muted break-words">{kindLabel(r.kind)}{r.other_party ? ` · ${r.other_party}` : ""}</span>
                      </span>
                      <span className="text-right shrink-0">
                        <span className="block text-xs text-muted">{fmtDate(r.start_date ?? r.created_at.slice(0, 10))}</span>
                        <span className="block mt-0.5">{whoPill(r.person)}</span>
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      </div>
    </div>
  );
}

// ── Visits ───────────────────────────────────────────────────────────────

function VisitsTab({ V, today, pending, billsByVisit, recordById, visitTitle, whoPill, setSheet, run }: {
  V: VisitRow[]; today: string; pending: boolean; billsByVisit: Map<string, BillRow[]>; recordById: Map<string, RecordRef>;
  visitTitle: (v: VisitRow) => string; whoPill: WhoPill; setSheet: SetSheet; run: Run;
}) {
  const [q, setQ] = useState("");
  const [openId, setOpenId] = useState<string | null>(null);
  const s = q.trim().toLowerCase();
  const shown = V.filter((v) => !s || [visitTitle(v), v.place, v.reason, v.notes, v.next_steps, v.person, VISIT_KIND_LABEL[v.kind]]
    .some((x) => x?.toLowerCase().includes(s)));
  const coming = shown.filter((v) => v.status === "scheduled").sort((a, b) => a.visit_date.localeCompare(b.visit_date));
  const past = shown.filter((v) => v.status !== "scheduled");
  const years = [...new Set(past.map((v) => v.visit_date.slice(0, 4)))];

  if (V.length === 0) {
    return <Empty>No visits yet. Tap “+ Add a visit” to log one — a past visit, or one coming up.</Empty>;
  }
  const card = (v: VisitRow) => {
    const open = openId === v.id;
    const vb = billsByVisit.get(v.id) ?? [];
    const rec = v.record_id ? recordById.get(v.record_id) : undefined;
    const late = v.status === "scheduled" && v.visit_date < today;
    return (
      <li key={v.id} className={`rounded-2xl border p-3 transition ${open ? "border-accent bg-accent/5" : "border-card-border bg-card"}`}>
        <button className="w-full text-left" onClick={() => setOpenId(open ? null : v.id)} aria-expanded={open}>
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <p className="text-sm font-medium text-foreground break-words">{visitTitle(v)}</p>
              <p className="text-xs text-muted break-words">
                {fmtDate(v.visit_date)}{v.visit_time ? ` at ${fmtTime(v.visit_time)}` : ""} · {VISIT_KIND_LABEL[v.kind]}{v.reason ? ` · ${v.reason}` : ""}
              </p>
            </div>
            <div className="flex flex-wrap justify-end gap-1 shrink-0">
              {whoPill(v.person)}
              {v.status !== "done" && <Pill cls={v.status === "canceled" ? "bg-surface-2 text-muted" : late ? "bg-warn/15 text-warn" : "bg-[#3b6ea5]/15 text-[#3b6ea5]"}>{late ? "Did it happen?" : VISIT_STATUS_LABEL[v.status]}</Pill>}
            </div>
          </div>
          {v.follow_up_date && v.status !== "canceled" && (
            <p className={`text-xs mt-1 ${v.follow_up_date < today ? "text-warn" : "text-muted"}`}>Follow up by {fmtDate(v.follow_up_date)}</p>
          )}
        </button>
        {open && (
          <div className="mt-3 space-y-3 text-sm">
            {v.place && <p className="text-muted"><span className="font-medium text-foreground">Where:</span> {v.place}</p>}
            {v.notes && <div><p className="text-xs font-semibold uppercase tracking-wide text-muted">What they said</p><p className="text-foreground whitespace-pre-wrap mt-0.5">{v.notes}</p></div>}
            {v.next_steps && <div><p className="text-xs font-semibold uppercase tracking-wide text-muted">What to do next</p><p className="text-foreground whitespace-pre-wrap mt-0.5">{v.next_steps}</p></div>}
            {rec && <p><span className="text-muted">Record: </span><Link href={recordHref(rec.id)} className="text-accent hover:underline">{rec.title}</Link></p>}
            {vb.length > 0 && (
              <div>
                <p className="text-xs font-semibold uppercase tracking-wide text-muted">Bills for this visit</p>
                <ul className="mt-1 space-y-1">
                  {vb.map((b) => (
                    <li key={b.id} className="flex justify-between gap-2">
                      <button className="text-accent hover:underline text-left" onClick={() => setSheet({ kind: "bill", row: b })}>{b.biller}</button>
                      <span className="text-muted">{b.status === "paid" ? "Paid" : `${fmtMoney(billLeft(b))} left`}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            <div className="flex flex-wrap gap-2">
              {late && (
                <button className={primaryBtn} disabled={pending} onClick={() => setSheet({ kind: "visit", row: { ...v, status: "done" } })}>It happened — add notes</button>
              )}
              <button className={ghostBtn} disabled={pending} onClick={() => setSheet({ kind: "visit", row: v })}>Edit</button>
              <button className={ghostBtn} disabled={pending}
                onClick={() => setSheet({ kind: "bill", row: null, preset: { visit_id: v.id, person: v.person, service_date: v.visit_date, provider_id: v.provider_id, biller: v.place ?? "" } })}>
                + Add a bill for this visit
              </button>
              <button className={dangerBtn} disabled={pending} onClick={() => run(() => deleteVisit(v.id), "Delete this visit? Its bills stay, just no longer linked to it.")}>Delete</button>
            </div>
          </div>
        )}
      </li>
    );
  };

  return (
    <div>
      <input className={`${inputCls} mb-4 max-w-sm`} placeholder="Search visits…" value={q} onChange={(e) => setQ(e.target.value)} />
      {shown.length === 0 && <Empty>Nothing matches.</Empty>}
      {coming.length > 0 && (
        <>
          <SectionLabel>Coming up ({coming.length})</SectionLabel>
          <ul className="space-y-2">{coming.map(card)}</ul>
        </>
      )}
      {years.map((y) => {
        const list = past.filter((v) => v.visit_date.startsWith(y));
        return (
          <div key={y}>
            <SectionLabel>{y} ({list.length})</SectionLabel>
            <ul className="space-y-2">{list.map(card)}</ul>
          </div>
        );
      })}
    </div>
  );
}

// ── Bills ────────────────────────────────────────────────────────────────

function BillsTab({ B, today, pending, leftToPay, visitsById, spendById, recordById, doctorName, visitTitle, whoPill, setSheet, run }: {
  B: BillRow[]; today: string; pending: boolean; leftToPay: number; visitsById: Map<string, VisitRow>;
  spendById: Map<string, SpendRow>; recordById: Map<string, RecordRef>;
  doctorName: (id: string | null) => string | null; visitTitle: (v: VisitRow) => string; whoPill: WhoPill; setSheet: SetSheet; run: Run;
}) {
  const [showAllPaid, setShowAllPaid] = useState(false);
  const year = today.slice(0, 4);
  const open = B.filter((b) => b.status !== "paid")
    .sort((a, b) => (a.due_date ?? "9999").localeCompare(b.due_date ?? "9999") || b.created_at.localeCompare(a.created_at));
  const paid = B.filter((b) => b.status === "paid")
    .sort((a, b) => (b.paid_date ?? b.created_at).localeCompare(a.paid_date ?? a.created_at));
  const waiting = open.filter((b) => b.status === "insurance").length;
  const paidThisYear = B.filter((b) => (b.paid_date ?? "").startsWith(year)).reduce((s, b) => s + (b.paid ?? 0), 0);

  if (B.length === 0) {
    return <Empty>No bills yet. Tap “+ Add a bill” to keep track of what was charged, what insurance paid, and what you still owe.</Empty>;
  }
  const card = (b: BillRow) => {
    const left = billLeft(b);
    const owed = billOwed(b);
    const v = b.visit_id ? visitsById.get(b.visit_id) : undefined;
    const pay = b.transaction_id ? spendById.get(b.transaction_id) : undefined;
    const rec = b.record_id ? recordById.get(b.record_id) : undefined;
    const dueIn = b.due_date ? daysBetween(today, b.due_date) : null;
    const doc = doctorName(b.provider_id);
    return (
      <li key={b.id} className="rounded-2xl border border-card-border bg-card p-3">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <p className="text-sm font-medium text-foreground break-words">{b.biller}</p>
            <p className="text-xs text-muted break-words">
              {[b.service_date ? `Care on ${fmtDate(b.service_date)}` : "", v ? visitTitle(v) : doc ?? "", b.bill_number ? `#${b.bill_number}` : ""].filter(Boolean).join(" · ") || "No date of care"}
            </p>
          </div>
          <div className="flex flex-wrap justify-end gap-1 shrink-0">
            {whoPill(b.person)}
            <Pill cls={BILL_PILL[b.status]}>{BILL_STATUS_LABEL[b.status]}</Pill>
          </div>
        </div>
        <dl className="grid grid-cols-3 sm:grid-cols-5 gap-2 mt-3 text-xs">
          <div><dt className="text-muted">Charged</dt><dd className="text-foreground font-medium">{b.billed === null ? "—" : fmtMoney(b.billed)}</dd></div>
          <div><dt className="text-muted">Insurance</dt><dd className="text-foreground font-medium">{b.insurance_paid === null ? "—" : fmtMoney(b.insurance_paid)}</dd></div>
          <div><dt className="text-muted">You owe</dt><dd className="text-foreground font-medium">{fmtMoney(owed)}</dd></div>
          <div><dt className="text-muted">Paid</dt><dd className="text-foreground font-medium">{fmtMoney(b.paid ?? 0)}</dd></div>
          <div><dt className="text-muted">Left</dt><dd className={`font-bold ${left > 0 ? "text-neg" : "text-pos"}`}>{fmtMoney(left)}</dd></div>
        </dl>
        {b.status !== "paid" && b.due_date && dueIn !== null && (
          <p className={`text-xs mt-2 ${dueIn < 0 ? "text-neg font-medium" : dueIn <= 14 ? "text-warn" : "text-muted"}`}>
            Due {fmtDate(b.due_date)} ({dueIn < 0 ? `${-dueIn} day${dueIn === -1 ? "" : "s"} late` : relDay(b.due_date, today)})
          </p>
        )}
        {b.status === "paid" && b.paid_date && <p className="text-xs text-muted mt-2">Paid {fmtDate(b.paid_date)}</p>}
        {pay ? (
          <p className="text-xs text-muted mt-1">Bank payment: {fmtDate(pay.date)} · {pay.payee ?? "(no name)"} · {fmtMoney(Math.abs(pay.amount))}{pay.account ? ` · ${pay.account}` : ""}</p>
        ) : b.transaction_id ? (
          <p className="text-xs text-muted mt-1">Linked to a bank payment (its category is no longer Health & Medical).</p>
        ) : null}
        {rec && <p className="text-xs mt-1"><span className="text-muted">The bill: </span><Link href={recordHref(rec.id)} className="text-accent hover:underline">{rec.title}</Link></p>}
        {b.notes && <p className="text-xs text-foreground whitespace-pre-wrap mt-1">{b.notes}</p>}
        <div className="flex flex-wrap gap-2 mt-3">
          {b.status !== "paid" && (
            <button className={primaryBtn} disabled={pending} onClick={() => run(() => markBillPaid(b.id), `Mark ${b.biller} as paid${left > 0 ? ` (${fmtMoney(left)} more)` : ""}?`)}>Mark paid</button>
          )}
          <button className={ghostBtn} disabled={pending} onClick={() => setSheet({ kind: "bill", row: b })}>Edit</button>
          <button className={dangerBtn} disabled={pending} onClick={() => run(() => deleteBill(b.id), "Delete this bill? This can't be undone.")}>Delete</button>
        </div>
      </li>
    );
  };

  return (
    <div>
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 mb-5">
        <Tile color={leftToPay > 0 ? SOFT_AMBER : SOFT_BLUE} label="Left to pay" value={fmtMoney(leftToPay)} sub={`${open.length} open bill${open.length === 1 ? "" : "s"}`} />
        <Tile color={SOFT_BLUE} label="Waiting on insurance" value={String(waiting)} sub={waiting ? "check back with them" : "none"} />
        <Tile color={SOFT_GREEN} label={`Paid in ${year}`} value={fmtMoney(paidThisYear)} sub="bills marked paid this year" />
      </div>
      {open.length > 0 && (
        <>
          <SectionLabel>Still open ({open.length})</SectionLabel>
          <ul className="space-y-2">{open.map(card)}</ul>
        </>
      )}
      {paid.length > 0 && (
        <>
          <SectionLabel>Paid ({paid.length})</SectionLabel>
          <ul className="space-y-2">{(showAllPaid ? paid : paid.slice(0, 10)).map(card)}</ul>
          {paid.length > 10 && !showAllPaid && (
            <button className="text-xs text-accent hover:underline mt-2" onClick={() => setShowAllPaid(true)}>Show all {paid.length} paid bills</button>
          )}
        </>
      )}
    </div>
  );
}

// ── Doctors ──────────────────────────────────────────────────────────────

function DoctorsTab({ D, visits, today, pending, whoPill, setSheet, run }: {
  D: ProviderRow[]; visits: VisitRow[]; today: string; pending: boolean; whoPill: WhoPill; setSheet: SetSheet; run: Run;
}) {
  if (D.length === 0) {
    return <Empty>No doctors yet. Tap “+ Add a doctor” to keep their phone number, office and patient website in one place.</Empty>;
  }
  const active = D.filter((p) => p.active);
  const former = D.filter((p) => !p.active);
  const card = (p: ProviderRow) => {
    const theirs = visits.filter((v) => v.provider_id === p.id && v.status !== "canceled");
    const last = theirs.filter((v) => v.visit_date <= today && v.status === "done").sort((a, b) => b.visit_date.localeCompare(a.visit_date))[0];
    const next = theirs.filter((v) => v.status === "scheduled" && v.visit_date >= today).sort((a, b) => a.visit_date.localeCompare(b.visit_date))[0];
    return (
      <li key={p.id} className="rounded-2xl border border-card-border bg-card p-3">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <p className="text-sm font-medium text-foreground break-words">{p.name}</p>
            <p className="text-xs text-muted break-words">{[p.specialty, p.practice].filter(Boolean).join(" · ") || "—"}</p>
          </div>
          {whoPill(p.person)}
        </div>
        <div className="text-sm mt-2 space-y-0.5">
          {p.phone && <p><a href={`tel:${p.phone.replace(/[^\d+]/g, "")}`} className="text-accent hover:underline">{p.phone}</a></p>}
          {p.email && <p><a href={`mailto:${p.email}`} className="text-accent hover:underline break-all">{p.email}</a></p>}
          {p.address && <p className="text-muted break-words">{p.address}</p>}
        </div>
        <p className="text-xs text-muted mt-2">
          {theirs.length === 0 ? "No visits logged" : `${theirs.length} visit${theirs.length === 1 ? "" : "s"}`}
          {last ? ` · last ${fmtDate(last.visit_date)}` : ""}{next ? ` · next ${fmtDate(next.visit_date)}` : ""}
        </p>
        {p.notes && <p className="text-xs text-foreground whitespace-pre-wrap mt-1">{p.notes}</p>}
        <div className="flex flex-wrap gap-2 mt-3">
          {p.portal_url && (
            <a href={p.portal_url} target="_blank" rel="noopener noreferrer" className={primaryBtn}>Open patient website ↗</a>
          )}
          <button className={ghostBtn} disabled={pending}
            onClick={() => setSheet({ kind: "visit", row: null, preset: { provider_id: p.id, place: p.practice, ...(p.person.trim() ? { person: p.person } : {}) } })}>
            + Log a visit
          </button>
          <button className={ghostBtn} disabled={pending} onClick={() => setSheet({ kind: "doctor", row: p })}>Edit</button>
          <button className={dangerBtn} disabled={pending} onClick={() => run(() => deleteProvider(p.id), `Delete ${p.name}? Their visits, bills and medicines stay, just without a doctor picked.`)}>Delete</button>
        </div>
      </li>
    );
  };
  return (
    <div>
      {active.length > 0 && <ul className="grid md:grid-cols-2 gap-3">{active.map(card)}</ul>}
      {former.length > 0 && (
        <>
          <SectionLabel>No longer seeing ({former.length})</SectionLabel>
          <ul className="grid md:grid-cols-2 gap-3 opacity-80">{former.map(card)}</ul>
        </>
      )}
    </div>
  );
}

// ── Medicines ────────────────────────────────────────────────────────────

function MedicinesTab({ M, today, pending, doctorName, whoPill, setSheet, run }: {
  M: MedicationRow[]; today: string; pending: boolean; doctorName: (id: string | null) => string | null; whoPill: WhoPill; setSheet: SetSheet; run: Run;
}) {
  const [showStopped, setShowStopped] = useState(false);
  if (M.length === 0) {
    return <Empty>No medicines yet. Tap “+ Add a medicine” to keep the dose, how often, what it&apos;s for and when to refill.</Empty>;
  }
  const taking = M.filter((m) => !m.stopped || m.stopped > today).sort((a, b) => a.name.localeCompare(b.name));
  const stopped = M.filter((m) => m.stopped && m.stopped <= today).sort((a, b) => (b.stopped ?? "").localeCompare(a.stopped ?? ""));
  const card = (m: MedicationRow, isTaking: boolean) => {
    const doc = doctorName(m.provider_id);
    const refillIn = m.refill_date ? daysBetween(today, m.refill_date) : null;
    return (
      <li key={m.id} className="rounded-2xl border border-card-border bg-card p-3">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <p className="text-sm font-medium text-foreground break-words">{m.name}{m.dose ? <span className="font-normal text-muted"> · {m.dose}</span> : null}</p>
            {m.how_often && <p className="text-xs text-muted">{m.how_often}</p>}
          </div>
          {whoPill(m.person)}
        </div>
        <div className="text-xs mt-2 space-y-0.5">
          {m.reason && <p><span className="text-muted">For: </span><span className="text-foreground">{m.reason}</span></p>}
          {doc && <p><span className="text-muted">Prescribed by: </span><span className="text-foreground">{doc}</span></p>}
          {m.pharmacy && <p><span className="text-muted">Pharmacy: </span><span className="text-foreground">{m.pharmacy}</span></p>}
          {m.started && <p className="text-muted">Started {fmtDate(m.started)}{!isTaking && m.stopped ? ` · stopped ${fmtDate(m.stopped)}` : ""}</p>}
          {!m.started && !isTaking && m.stopped && <p className="text-muted">Stopped {fmtDate(m.stopped)}</p>}
          {isTaking && m.refill_date && refillIn !== null && (
            <p className={refillIn < 0 ? "text-neg font-medium" : refillIn <= 7 ? "text-warn font-medium" : "text-muted"}>
              Refill {refillIn < 0 ? "was due" : "due"} {fmtDate(m.refill_date)} ({relDay(m.refill_date, today)})
            </p>
          )}
          {m.notes && <p className="text-foreground whitespace-pre-wrap">{m.notes}</p>}
        </div>
        <div className="flex flex-wrap gap-2 mt-3">
          {isTaking && (
            <button className={ghostBtn} disabled={pending} onClick={() => run(() => stopMedication(m.id, today), `Mark ${m.name} as stopped today?`)}>Stopped taking it</button>
          )}
          <button className={ghostBtn} disabled={pending} onClick={() => setSheet({ kind: "medicine", row: m })}>Edit</button>
          <button className={dangerBtn} disabled={pending} onClick={() => run(() => deleteMedication(m.id), `Delete ${m.name}? This can't be undone.`)}>Delete</button>
        </div>
      </li>
    );
  };
  return (
    <div>
      {taking.length > 0 ? (
        <>
          <SectionLabel>Taking now ({taking.length})</SectionLabel>
          <ul className="grid md:grid-cols-2 gap-3">{taking.map((m) => card(m, true))}</ul>
        </>
      ) : (
        <Empty>Nothing being taken right now.</Empty>
      )}
      {stopped.length > 0 && (
        <>
          <SectionLabel>Stopped ({stopped.length})</SectionLabel>
          {showStopped ? (
            <ul className="grid md:grid-cols-2 gap-3 opacity-80">{stopped.map((m) => card(m, false))}</ul>
          ) : (
            <button className="text-xs text-accent hover:underline" onClick={() => setShowStopped(true)}>Show {stopped.length} stopped medicine{stopped.length === 1 ? "" : "s"}</button>
          )}
        </>
      )}
    </div>
  );
}

// ── Spending (from the bank) ─────────────────────────────────────────────

function SpendingTab({ spend, today, filtered }: { spend: SpendRow[] | null; today: string; filtered: boolean }) {
  const thisYear = today.slice(0, 4);
  const years = useMemo(() => [...new Set((spend ?? []).map((s) => s.date.slice(0, 4)))].sort().reverse(), [spend]);
  const [year, setYear] = useState(years.includes(thisYear) ? thisYear : years[0] ?? thisYear);
  const [showAll, setShowAll] = useState(false);
  if (!spend) return <Empty>Couldn&apos;t load your health spending from the bank right now. Try again in a minute.</Empty>;
  if (spend.length === 0) {
    return <Empty>No bank or card lines in Health &amp; Medical categories yet. When you categorize a doctor, pharmacy or dentist charge as Health &amp; Medical, it shows up here.</Empty>;
  }

  const rows = year === "all" ? spend : spend.filter((s) => s.date.startsWith(year));
  const spendRows = rows.filter((s) => !isHsaCategory(s.category));
  const spent = -spendRows.reduce((a, s) => a + s.amount, 0);
  const hsa = -rows.filter((s) => isHsaCategory(s.category)).reduce((a, s) => a + s.amount, 0);
  const prevYear = year === "all" ? null : String(Number(year) - 1);
  const prevSpent = prevYear ? -spend.filter((s) => s.date.startsWith(prevYear) && !isHsaCategory(s.category)).reduce((a, s) => a + s.amount, 0) : null;
  const byType = new Map<string, { total: number; count: number }>();
  for (const s of spendRows) {
    const k = categoryLeaf(s.category);
    const cur = byType.get(k) ?? { total: 0, count: 0 };
    byType.set(k, { total: cur.total - s.amount, count: cur.count + 1 });
  }
  const types = [...byType.entries()].sort((a, b) => b[1].total - a[1].total);
  const maxType = Math.max(1, ...types.map(([, v]) => Math.abs(v.total)));
  const label = year === "all" ? "all years" : year;
  const list = showAll ? rows : rows.slice(0, 50);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-2">
        <label className="text-sm text-muted" htmlFor="health-year">Year</label>
        <select id="health-year" className={`${inputCls} w-auto`} value={year} onChange={(e) => { setYear(e.target.value); setShowAll(false); }}>
          {years.map((y) => <option key={y} value={y}>{y}</option>)}
          <option value="all">All years</option>
        </select>
        {filtered && <span className="text-xs text-muted">Bank lines don&apos;t say who the care was for, so this shows everyone.</span>}
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <Tile color={SOFT_BLUE} label={`Spent on health in ${label}`} value={fmtMoney(spent)} sub={`${spendRows.length} bank and card line${spendRows.length === 1 ? "" : "s"}`} />
        {prevSpent !== null && (
          <Tile color={spent > prevSpent ? SOFT_AMBER : SOFT_GREEN} label={`Compared with ${prevYear}`}
            value={`${spent >= prevSpent ? "+" : "−"}${fmtMoney(Math.abs(spent - prevSpent))}`} sub={`${fmtMoney(prevSpent)} in ${prevYear}`} />
        )}
        {hsa !== 0 && <Tile color={SOFT_GREEN} label="Put into your HSA" value={fmtMoney(hsa)} sub="saved for health, not counted as spent" />}
      </div>

      <Card title={`By type — ${label}`}>
        {types.length === 0 ? (
          <p className="text-sm text-muted">Nothing spent on health in {label}.</p>
        ) : (
          <ul className="space-y-2.5">
            {types.map(([name, v]) => (
              <li key={name}>
                <div className="flex items-baseline justify-between gap-3 text-sm">
                  <span className="text-foreground">{name} <span className="text-xs text-muted">({v.count})</span></span>
                  <span className={`font-medium tabular-nums ${v.total < 0 ? "text-pos" : "text-foreground"}`}>{v.total < 0 ? `+${fmtMoney(-v.total)} back` : fmtMoney(v.total)}</span>
                </div>
                <div className="h-1.5 rounded-full bg-surface-2 mt-1 overflow-hidden">
                  <div className="h-full rounded-full bg-accent" style={{ width: `${Math.max(2, (Math.abs(v.total) / maxType) * 100)}%` }} />
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card title={`Every line — ${label}`}>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-xs text-muted border-b border-card-border">
                <th className="py-1.5 pr-3 font-medium">Date</th>
                <th className="py-1.5 pr-3 font-medium">Paid to</th>
                <th className="py-1.5 pr-3 font-medium">Type</th>
                <th className="py-1.5 pr-3 font-medium hidden sm:table-cell">Account</th>
                <th className="py-1.5 font-medium text-right">Amount</th>
              </tr>
            </thead>
            <tbody>
              {list.map((s) => (
                <tr key={s.id} className="border-b border-card-border/60 last:border-0">
                  <td className="py-1.5 pr-3 whitespace-nowrap text-muted">{fmtDate(s.date)}</td>
                  <td className="py-1.5 pr-3 text-foreground break-words">{s.payee ?? "(no name)"}</td>
                  <td className="py-1.5 pr-3 text-muted">{categoryLeaf(s.category)}</td>
                  <td className="py-1.5 pr-3 text-muted hidden sm:table-cell">{s.account ?? ""}</td>
                  <td className={`py-1.5 text-right tabular-nums whitespace-nowrap ${s.amount > 0 ? "text-pos" : "text-foreground"}`}>
                    {s.amount > 0 ? `+${fmtMoney(s.amount)}` : fmtMoney(-s.amount)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {rows.length > list.length && (
          <button className="text-xs text-accent hover:underline mt-2" onClick={() => setShowAll(true)}>Show all {rows.length} lines</button>
        )}
        <p className="text-[11px] text-muted mt-3">
          From your personal bank and card lines in Health &amp; Medical categories. Money back (refunds) shows in green and lowers the total. Money put into an HSA is shown on its own, not as spending.
        </p>
      </Card>
    </div>
  );
}
