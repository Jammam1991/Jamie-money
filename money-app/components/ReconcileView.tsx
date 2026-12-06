"use client";

import { useState, useRef, useEffect, Fragment } from "react";
import JSZip from "jszip";
import { todayLocalISO } from "@/lib/date-utils";

export type StripeDetail = { name: string; amount: number; netAmount?: number; nextChargeDate: string; invoiceIds?: string[]; email?: string; customerId?: string };

type PPMember = { name: string; amount: number | null; date: string | null; userId?: string; paymentMethod?: string; invoiceId?: string; item?: string; email?: string; paymentStatus?: string };

type ClearedEntry = { reason: string; note: string };

// A persistent PushPress-member ⇄ Stripe-payer link (e.g. a parent's Stripe
// name/email paying for a child's PushPress membership). Loaded from
// /api/reconcile/payer-links so it auto-matches every month instead of
// re-flagging as "no Stripe match" each time.
type PayerLink = { id: string; ppName: string; payerKey: string; note?: string };

type StripeEntry = StripeDetail & { entryType: "posted" | "projected" };

// ─── Name normalisation ───────────────────────────────────────────────
function norm(s: string) {
  return s.toLowerCase().trim().replace(/\s+/g, " ").replace(/[.,'\-]/g, "");
}

// Strip +tag suffix so "user+1@domain.com" matches "user@domain.com"
function normEmail(email?: string): string | undefined {
  if (!email) return undefined;
  const at = email.indexOf("@");
  if (at < 0) return email.toLowerCase().trim();
  const local  = email.slice(0, at).split("+")[0] ?? "";
  const domain = email.slice(at + 1);
  return `${local}@${domain}`.toLowerCase().trim();
}

// ─── Profile deep-links (Stripe / PushPress) ──────────────────────────
// Every reconcile row links straight to the member's profile so you can jump
// in and check their billing without hunting for them.
const PUSHPRESS_BASE = "https://boxingrx.pushpress.com";

// Stripe: direct customer page when we have the id (cus_…), otherwise a
// dashboard search by email (most precise) or name as a fallback.
function stripeProfileUrl(m: { customerId?: string; email?: string; name: string }): string {
  if (m.customerId) return `https://dashboard.stripe.com/customers/${m.customerId}`;
  const q = m.email || m.name;
  return `https://dashboard.stripe.com/search?query=${encodeURIComponent(q)}`;
}

// PushPress: direct member page when the CSV included a member id, else null.
function pushpressProfileUrl(m: { userId?: string }): string | null {
  return m.userId ? `${PUSHPRESS_BASE}/user/${m.userId}` : null;
}

// Renders a member name as a link to their profile. Stripe-sourced rows prefer
// the Stripe profile; PushPress-sourced rows prefer PushPress (falling back to a
// Stripe search by name so the row is always clickable).
function NameLink({
  name, href, className,
}: { name: string; href: string; className: string }) {
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" className={`${className} hover:underline`}>
      {name}
    </a>
  );
}

// ─── Generic CSV row parser ───────────────────────────────────────────
function parseRows(text: string): string[][] {
  const out: string[][] = [];
  let row: string[] = [];
  let cur = "";
  let inQ = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (inQ) {
      if (c === '"' && text[i + 1] === '"') { cur += '"'; i++; }
      else if (c === '"') inQ = false;
      else cur += c;
    } else {
      if (c === '"') inQ = true;
      else if (c === ",") { row.push(cur.trim()); cur = ""; }
      else if (c === "\n" || c === "\r") {
        if (cur || row.length) { row.push(cur.trim()); out.push(row); row = []; cur = ""; }
        if (c === "\r" && text[i + 1] === "\n") i++;
      } else cur += c;
    }
  }
  if (cur || row.length) { row.push(cur.trim()); out.push(row); }
  return out;
}

// ─── PushPress CSV parser ─────────────────────────────────────────────
function parsePPCsv(text: string): { members: PPMember[]; detectedColumns: string } {
  const allRows = parseRows(text).filter(r => r.some(v => v));
  if (allRows.length < 2) return { members: [], detectedColumns: "" };

  const headers = allRows[0]!.map(h => h.replace(/^"|"$/g, "").toLowerCase().trim());
  const find = (...patterns: string[]) =>
    headers.findIndex(h => patterns.some(p => h.includes(p)));

  const iFirstName     = find("first name", "first");
  const iLastName      = find("last name", "last");
  const iName          = find("name", "customer", "member", "client");
  const iAmount        = find("amount", "price", "total", "charge");
  const iDate          = find("next charge", "billing date", "due date", "date", "charge date");
  const iEmail         = find("email");
  const iUserId        = find("member id", "user id", "userid", "memberid", "pp id", "pushpress id", "id");
  const iPaymentMethod = find("payment method", "payment type", "method");
  const iInvoice       = find("invoice");
  const iItem          = find("item", "description", "plan", "product");
  const iStatus        = find("payment status", "payment_status");

  const hasFirstLast = iFirstName >= 0 && iLastName >= 0;
  const nameKey = hasFirstLast ? "first+last" : headers[iName] ?? headers[0] ?? "col 0";
  const detectedColumns = [
    `name → ${nameKey}`,
    iAmount        >= 0 ? `amount → ${headers[iAmount]}`               : null,
    iDate          >= 0 ? `date → ${headers[iDate]}`                   : null,
    iPaymentMethod >= 0 ? `payment method → ${headers[iPaymentMethod]}` : null,
  ].filter(Boolean).join(", ");

  const members: PPMember[] = allRows.slice(1).map(row => {
    const g = (i: number) => (i >= 0 ? (row[i] ?? "").replace(/^"|"$/g, "").trim() : "");

    let name: string;
    if (hasFirstLast) {
      name = `${g(iFirstName)} ${g(iLastName)}`.trim();
    } else {
      name = g(iName >= 0 ? iName : 0);
    }

    const amtRaw       = iAmount >= 0 ? g(iAmount).replace(/[$,\s]/g, "") : "";
    const amount        = amtRaw ? parseFloat(amtRaw) || null : null;
    const date          = iDate          >= 0 ? g(iDate)          || null      : null;
    const userId        = iUserId        >= 0 ? g(iUserId)        || undefined : undefined;
    const paymentMethod = iPaymentMethod >= 0 ? g(iPaymentMethod) || undefined : undefined;
    const invoiceId     = iInvoice >= 0 ? g(iInvoice) || undefined : undefined;
    const item          = iItem    >= 0 ? g(iItem)    || undefined : undefined;
    const email         = iEmail   >= 0 ? g(iEmail).toLowerCase().trim() || undefined : undefined;
    const paymentStatus = iStatus  >= 0 ? g(iStatus)  || undefined : undefined;

    return { name, amount, date, userId, paymentMethod, invoiceId, item, email, paymentStatus };
  }).filter(m => m.name);

  return { members, detectedColumns };
}

// ─── Reason options ───────────────────────────────────────────────────
const STRIPE_ONLY_REASONS = [
  "Membership paused — not in PP upcoming",
  "Cancelled / ex-member — stale Stripe projection",
  "Payment alert / card issue — excluded from PP list",
  "Already paid (no longer in PP upcoming)",
  "Paid by other method",
  "Name differs between systems",
  "Other",
];
const PP_ONLY_REASONS = [
  "Pre-paid last month — no new charge this month",
  "On hold",
  "Payment alert / card declined",
  "Paused / frozen",
  "Cancelled",
  "Name differs between systems",
  "Other",
];

// ─── Inline clear panel ───────────────────────────────────────────────
function ClearPanel({
  reasons, onClear, onCancel,
}: { reasons: string[]; onClear: (r: string, n: string) => void; onCancel: () => void }) {
  const [reason, setReason] = useState(reasons[0]!);
  const [note, setNote] = useState("");
  return (
    <div className="mt-2 p-3 bg-surface rounded-lg border border-border space-y-2">
      <select
        value={reason} onChange={e => setReason(e.target.value)}
        className="w-full text-xs border border-border rounded px-2 py-1.5 bg-card focus:outline-none focus:ring-2 focus:ring-indigo-300"
      >
        {reasons.map(r => <option key={r}>{r}</option>)}
      </select>
      <input
        type="text" placeholder="Optional note…" value={note}
        onChange={e => setNote(e.target.value)}
        className="w-full text-xs border border-border rounded px-2 py-1.5 focus:outline-none focus:ring-2 focus:ring-indigo-300"
      />
      <div className="flex gap-2">
        <button
          onClick={() => onClear(reason, note)}
          className="px-3 py-1 text-xs font-semibold bg-inverted text-white rounded-md hover:bg-inverted transition-colors"
        >
          Mark &amp; Clear
        </button>
        <button
          onClick={onCancel}
          className="px-3 py-1 text-xs font-medium text-muted hover:text-foreground transition-colors"
        >
          Cancel
        </button>
      </div>
    </div>
  );
}

// ─── Inline "link to Stripe payer" panel ───────────────────────────────
// For parent/child or shared-payer billing: tells the reconciler this
// PushPress member's charges actually show up under a different name/email
// in Stripe, so it stops flagging them every month.
function LinkPanel({
  onLink, onCancel,
}: { onLink: (payerKey: string, note: string) => void; onCancel: () => void }) {
  const [payerKey, setPayerKey] = useState("");
  const [note, setNote] = useState("");
  return (
    <div className="mt-2 p-3 bg-surface rounded-lg border border-border space-y-2">
      <input
        type="text" placeholder="Stripe payer's name or email (e.g. the parent who pays)" value={payerKey}
        onChange={e => setPayerKey(e.target.value)}
        className="w-full text-xs border border-border rounded px-2 py-1.5 focus:outline-none focus:ring-2 focus:ring-indigo-300"
      />
      <input
        type="text" placeholder="Optional note…" value={note}
        onChange={e => setNote(e.target.value)}
        className="w-full text-xs border border-border rounded px-2 py-1.5 focus:outline-none focus:ring-2 focus:ring-indigo-300"
      />
      <div className="flex gap-2">
        <button
          onClick={() => payerKey.trim() && onLink(payerKey.trim(), note)}
          disabled={!payerKey.trim()}
          className="px-3 py-1 text-xs font-semibold bg-inverted text-white rounded-md hover:bg-inverted transition-colors disabled:opacity-50"
        >
          Save Link
        </button>
        <button
          onClick={onCancel}
          className="px-3 py-1 text-xs font-medium text-muted hover:text-foreground transition-colors"
        >
          Cancel
        </button>
      </div>
    </div>
  );
}

// ─── Formatting helpers ───────────────────────────────────────────────
function fmt(n: number) {
  return n.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });
}
function fmtMaybe(n: number | null) {
  return n !== null ? fmt(n) : "—";
}

// Shows gross amount with net underneath when they differ meaningfully (>$0.50)
function StripeAmount({ amount, netAmount }: { amount: number; netAmount?: number }) {
  const showNet = netAmount !== undefined && Math.abs(amount - netAmount) > 0.50;
  return (
    <div className="shrink-0 text-right">
      <div className="text-sm font-medium tabular-nums text-foreground">{fmt(amount)}</div>
      {showNet && (
        <div className="text-[10px] tabular-nums text-faint">{fmt(netAmount!)} net</div>
      )}
    </div>
  );
}

// ─── Plan category grouping ───────────────────────────────────────
const CATEGORY_ORDER = [
  "Personal Training",
  "Unlimited",
  "Group Classes",
  "Kids",
  "Punch Card",
  "Drop-In",
  "Trial / Special",
  "Other",
] as const;
type PlanCategory = typeof CATEGORY_ORDER[number];

function getPlanCategory(item?: string): PlanCategory {
  if (!item) return "Other";
  // Hybrid plans (PT + group combo) → Group Classes per gym policy
  if (/\bhybrid\b/i.test(item))                              return "Group Classes";
  // Pure PT only: "Personal Training 60/30", "Foundations Plan", "8x30min PT/Month"
  if (/personal.?training|foundation|\d+x\d+min\s+pt/i.test(item)) return "Personal Training";
  if (/\bunlimited\b/i.test(item))                            return "Unlimited";
  if (/\bkids\b|\bjunior\b/i.test(item))                     return "Kids";
  if (/drop.?in/i.test(item))                                 return "Drop-In";
  if (/punch.?card/i.test(item))                              return "Punch Card";
  if (/trial|special.month|intro/i.test(item))               return "Trial / Special";
  if (/rounder|group.class|pike13/i.test(item))              return "Group Classes";
  return "Other";
}

// ─── Income-line grouping (revenue type, matches the budget lines) ─────
// Buckets a PushPress "Item" string into the same income lines the projected
// budget uses, so the CSV totals can sit next to the budget's Upcoming figures.
// This is REVENUE type (recurring vs one-time vs guest vs product), NOT program
// type — distinct from getPlanCategory above. Heuristic + gym-specific; tune the
// regexes as PushPress plan names change. New-vs-existing recurring can't be told
// from the CSV (no billing history), so both land in "Recurring".
const INCOME_LINE_ORDER = ["Recurring", "One-Time", "Guest Passes", "Products"] as const;
type IncomeLine = typeof INCOME_LINE_ORDER[number];

function getIncomeLine(item: string | undefined, amount: number | null): IncomeLine {
  const s = (item ?? "").toLowerCase();
  // Guest passes / drop-ins / class packs first (also the budget's Class Pass Sales)
  if (/\b(drop.?ins?|day\s*pass(?:es)?|guest\s*pass(?:es)?|walk.?ins?|class\s*pass(?:es)?|punch.?cards?|\d+.?class\s*packs?)\b/.test(s)) return "Guest Passes";
  // Physical product / retail (plural-tolerant — "Gloves", "Wraps")
  if (/\b(shirts?|t-?shirts?|gloves?|hand\s*wraps?|wraps?|hoodies?|sweatshirts?|apparel|merch|water\s*bottles?|bottles?|gear|shorts|bags?|retail)\b/.test(s)) return "Products";
  // One-time fees / events / trials / intros
  if (/\b(workshop|seminar|event|single\s*class|one.?time|paid.?in.?full|\bpif\b|lump.?sum|upfront|initiation|registration|assessment|sign.?up\s*fee|late\s*fee|hold\s*fee|trial|intro|special.?month)\b/.test(s)) return "One-Time";
  // Recurring memberships — the gym's plans (rounder / hybrid / pike13 / unlimited / kids …)
  if (/\b(membership|monthly|annual|weekly|recurring|renewal|subscription|dues|unlimited|plan|retainer|commitment|term|rounder|\bround\b|hybrid|group\s*class|pike13|pik13|kids|junior|foundation|personal.?training|\d+\s*x\s*\/?\s*mo|classes?\s*\/\s*month)\b/.test(s)) return "Recurring";
  // Fallback: a small standalone charge reads like a pass; otherwise the dominant type here is a membership.
  if (amount != null && amount > 0 && amount <= 40) return "Guest Passes";
  return "Recurring";
}

// ─── Main component ───────────────────────────────────────────────────
export type FailingMember = {
  name: string;
  attempts: number;
  amount: number;
  lastFailed: string;
  nextChargeDate: string | null;
};

// Every member with a Stripe charge in the recent look-back window, plus their
// latest charge's status + next-charge date — used to explain WHY a non-failing
// "PP only" member isn't projected (stale Stripe schedule vs no recent charge).
export type RecentMember = {
  name: string;
  latestDate: string;
  latestStatus: string;
  nextChargeDate: string | null;
};

export function ReconcileView({
  postedMembers,
  projectedMembers,
  dropInMembers = [],
  monthKey,
  pausedMemberNames = [],
  failingMembers = [],
  recentMembers = [],
  budgetUpcoming,
}: {
  postedMembers: StripeDetail[];
  projectedMembers: StripeDetail[];
  dropInMembers?: StripeDetail[];
  monthKey: string;
  pausedMemberNames?: string[];
  failingMembers?: FailingMember[];
  recentMembers?: RecentMember[];
  // Projected "Upcoming" (still-coming) dollars per income line, from the budget —
  // what the PushPress CSV card totals are compared against.
  budgetUpcoming?: { recurring: number; oneTime: number; guestPass: number; products: number };
}) {
  const fileRef = useRef<HTMLInputElement>(null);

  const [ppMembers, setPPMembers]         = useState<PPMember[]>([]);
  const [csvLoaded, setCsvLoaded]         = useState(false);
  const [csvError, setCsvError]           = useState<string | null>(null);
  const [detectedCols, setDetectedCols]   = useState("");
  const [clearingKey, setClearingKey]     = useState<string | null>(null);
  const [linkingKey, setLinkingKey]       = useState<string | null>(null);
  const [payerLinks, setPayerLinks]       = useState<PayerLink[]>([]);
  const [showLinks, setShowLinks]         = useState(false);
  const [showMatchedAll, setShowMatchedAll] = useState(false);
  const [expandedCats, setExpandedCats]   = useState<Set<string>>(new Set());
  const [showCleared, setShowCleared]     = useState(false);
  // Which income line in the PushPress-vs-budget comparison is expanded to its members.
  const [openIncomeLine, setOpenIncomeLine] = useState<IncomeLine | null>(null);
  // Separate from openIncomeLine (the PushPress column's own expand state) so
  // the two sides can be open independently — comparing both member lists at
  // once is the whole point of clicking either number.
  const [openBudgetLine, setOpenBudgetLine] = useState<IncomeLine | null>(null);

  const [cleared, setCleared] = useState<Record<string, ClearedEntry>>(() => {
    if (typeof window === "undefined") return {};
    try { return JSON.parse(localStorage.getItem(`reconcile_cleared_${monthKey}`) ?? "{}"); }
    catch { return {}; }
  });

  // Which cash payments have been collected (checked off). Persisted per month.
  const [cashCollected, setCashCollected] = useState<Record<string, boolean>>(() => {
    if (typeof window === "undefined") return {};
    try { return JSON.parse(localStorage.getItem(`reconcile_cash_collected_${monthKey}`) ?? "{}"); }
    catch { return {}; }
  });

  // Persistent parent/child payer links — business-wide, fetched once (not per month).
  useEffect(() => {
    fetch("/api/reconcile/payer-links")
      .then(r => r.json())
      .then((data: { links?: PayerLink[] }) => setPayerLinks(data.links ?? []))
      .catch(() => { /* non-fatal — just falls back to name/email/invoice matching */ });
  }, []);

  // When the month changes, try to restore saved CSV for that month.
  // If none saved, start fresh so stale data doesn't bleed across months.
  useEffect(() => {
    if (typeof window === "undefined") return;
    setCsvError(null);
    setClearingKey(null);
    try {
      const savedCsv = localStorage.getItem(`reconcile_csv_${monthKey}`);
      if (savedCsv) {
        const { members, cols } = JSON.parse(savedCsv) as { members: PPMember[]; cols: string };
        setPPMembers(members ?? []);
        setDetectedCols(cols ?? "");
        setCsvLoaded((members?.length ?? 0) > 0);
      } else {
        setPPMembers([]);
        setDetectedCols("");
        setCsvLoaded(false);
      }
    } catch {
      setPPMembers([]);
      setDetectedCols("");
      setCsvLoaded(false);
    }
    try { setCleared(JSON.parse(localStorage.getItem(`reconcile_cleared_${monthKey}`) ?? "{}")); }
    catch { setCleared({}); }
    try { setCashCollected(JSON.parse(localStorage.getItem(`reconcile_cash_collected_${monthKey}`) ?? "{}")); }
    catch { setCashCollected({}); }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [monthKey]);

  // All Stripe members combined. Drop-in / guest-pass charges are included so
  // already-paid drop-ins in the PP export reconcile against their real Stripe
  // charge instead of falsely landing in "On PP — not in Stripe".
  const allStripe: StripeEntry[] = [
    ...postedMembers.map(m    => ({ ...m, entryType: "posted"    as const })),
    ...dropInMembers.map(m    => ({ ...m, entryType: "posted"    as const })),
    ...projectedMembers.map(m => ({ ...m, entryType: "projected" as const })),
  ];

  // Cash, Comped, etc. are never processed through Stripe — exclude from comparison
  const isNonStripePM = (pm?: string) => {
    if (!pm) return false;
    const l = pm.toLowerCase();
    return l.includes("cash") || l.includes("comp");
  };
  const stripeEligible = ppMembers.filter(m => !isNonStripePM(m.paymentMethod));
  const nonStripeMembers = ppMembers.filter(m => isNonStripePM(m.paymentMethod));

  // ─── PushPress upcoming, bucketed by income line (card rows only) ──────
  // Sum the card-eligible PushPress rows into the same income lines the budget
  // uses, and keep the member list per line so a line can expand to show who's
  // behind it. Compared 1:1 against the budget's projected "Upcoming" figures.
  const ppLineMembers: Record<IncomeLine, PPMember[]> = { Recurring: [], "One-Time": [], "Guest Passes": [], Products: [] };
  for (const m of stripeEligible) {
    ppLineMembers[getIncomeLine(m.item, m.amount)].push(m);
  }
  const ppLineTotal = (line: IncomeLine) => ppLineMembers[line].reduce((s, m) => s + (m.amount ?? 0), 0);
  const budgetUpcomingOf = (line: IncomeLine): number => {
    if (!budgetUpcoming) return 0;
    return line === "Recurring" ? budgetUpcoming.recurring
      : line === "One-Time" ? budgetUpcoming.oneTime
      : line === "Guest Passes" ? budgetUpcoming.guestPass
      : budgetUpcoming.products;
  };
  // Who's behind the budget's own "Upcoming" figure — only known for
  // Recurring, since `projectedMembers` is the Stripe MRR model's per-member
  // detail for that one line (see reconcileProjected in BusinessBudgetGrouped).
  // The other three income lines' projections are plain totals with no
  // member list behind them yet, so their budget cell stays unclickable.
  const budgetMembersOf = (line: IncomeLine): StripeDetail[] =>
    line === "Recurring" ? projectedMembers : [];

  // Cash vs comped: only cash represents money to physically collect.
  const isCompedPM = (pm?: string) => !!pm && pm.toLowerCase().includes("comp");
  const cashKey = (m: PPMember) => m.invoiceId || `${norm(m.name)}|${m.date ?? ""}|${m.amount ?? ""}`;
  const cashMembers   = nonStripeMembers.filter(m => !isCompedPM(m.paymentMethod));
  const cashTotal     = cashMembers.reduce((s, m) => s + (m.amount ?? 0), 0);
  const cashCollectedTotal = cashMembers.reduce((s, m) => s + (cashCollected[cashKey(m)] ? (m.amount ?? 0) : 0), 0);
  const cashCollectedCount = cashMembers.filter(m => cashCollected[cashKey(m)]).length;
  const cashOutstanding = cashTotal - cashCollectedTotal;

  // Comparison — three tiers:
  //   1. norm(name)              "sara torello hart" exact
  //   2. norm sans spaces        "saratorellohart"  — compound last-name splits
  //   3. invoice ID              inv_c90… — parent/child billing (mom pays, kid is member)
  const ns = (s: string) => norm(s).replace(/\s/g, "");

  const ppKeys        = new Set(stripeEligible.map(m => norm(m.name)));
  const ppKeysNS      = new Set(stripeEligible.map(m => ns(m.name)));
  const stripeKeys    = new Set(allStripe.map(m => norm(m.name)));
  const stripeKeysNS  = new Set(allStripe.map(m => ns(m.name)));

  // Invoice ID sets for cross-system parent/child linking
  const stripeInvoiceSet = new Set(allStripe.flatMap(m => m.invoiceIds ?? []));
  const ppInvoiceSet     = new Set(stripeEligible.filter(m => m.invoiceId).map(m => m.invoiceId!));

  // Email sets — strips +tag so "user+1@domain" matches "user@domain"
  const stripeEmailSet = new Set(allStripe.map(m => normEmail(m.email)).filter(Boolean) as string[]);
  const ppEmailSet     = new Set(stripeEligible.map(m => normEmail(m.email)).filter(Boolean) as string[]);

  // Manual parent/child links (e.g. mom's Stripe card pays for a kid's PP
  // membership) — a 4th matching tier for whichever name/email tiers above miss.
  const linksByPPName = new Map<string, PayerLink>();
  for (const l of payerLinks) {
    linksByPPName.set(norm(l.ppName), l);
    linksByPPName.set(ns(l.ppName), l);
  }
  const linksByPayerKey = new Map<string, PayerLink>();
  for (const l of payerLinks) {
    const key = l.payerKey.includes("@") ? normEmail(l.payerKey)! : norm(l.payerKey);
    linksByPayerKey.set(key, l);
    if (!l.payerKey.includes("@")) linksByPayerKey.set(ns(l.payerKey), l);
  }
  const payerKeyMatchesStripe = (payerKey: string) =>
    payerKey.includes("@")
      ? stripeEmailSet.has(normEmail(payerKey)!)
      : stripeKeys.has(norm(payerKey)) || stripeKeysNS.has(ns(payerKey));

  const inPP = (m: StripeEntry) => {
    if (
      ppKeys.has(norm(m.name)) ||
      ppKeysNS.has(ns(m.name)) ||
      (m.invoiceIds ?? []).some(id => ppInvoiceSet.has(id)) ||
      !!(normEmail(m.email) && ppEmailSet.has(normEmail(m.email)!))
    ) return true;
    const link = linksByPayerKey.get(normEmail(m.email) ?? "") ?? linksByPayerKey.get(norm(m.name)) ?? linksByPayerKey.get(ns(m.name));
    return !!link && (ppKeys.has(norm(link.ppName)) || ppKeysNS.has(ns(link.ppName)));
  };

  const inStripe = (m: PPMember) => {
    if (
      stripeKeys.has(norm(m.name)) ||
      stripeKeysNS.has(ns(m.name)) ||
      (m.invoiceId !== undefined && stripeInvoiceSet.has(m.invoiceId)) ||
      !!(normEmail(m.email) && stripeEmailSet.has(normEmail(m.email)!))
    ) return true;
    const link = linksByPPName.get(norm(m.name)) ?? linksByPPName.get(ns(m.name));
    return !!link && payerKeyMatchesStripe(link.payerKey);
  };

  const onlyInStripe = allStripe.filter(m => !inPP(m));
  const onlyInPP     = stripeEligible.filter(m => !inStripe(m));
  const matched      = allStripe.filter(m => inPP(m));

  // Paused/alert member names from gym dashboard (auto-explains why they're not in PP upcoming)
  const pausedNormSet = new Set(pausedMemberNames.map(n => norm(n)));
  const isPausedInGym = (name: string) => pausedNormSet.has(norm(name)) || pausedNormSet.has(ns(name));

  // Members whose Stripe charge FAILED this month (card declined / alert).
  // Failed charges never reach the Stripe projection (succeeded-only), so this
  // explains why an on-alert member shows as "PP only — not in Stripe".
  const failingByName = new Map<string, FailingMember>();
  for (const f of failingMembers) {
    failingByName.set(norm(f.name), f);
    failingByName.set(ns(f.name), f);
  }
  const failingInfo = (name: string): FailingMember | undefined =>
    failingByName.get(norm(name)) ?? failingByName.get(ns(name));

  // Recent Stripe charge status per member → explains non-failing "PP only" rows.
  const recentByName = new Map<string, RecentMember>();
  for (const r of recentMembers) {
    recentByName.set(norm(r.name), r);
    recentByName.set(ns(r.name), r);
  }
  const recentInfo = (name: string): RecentMember | undefined =>
    recentByName.get(norm(name)) ?? recentByName.get(ns(name));

  const todayStr = todayLocalISO();
  // Why is this PP-upcoming member NOT in Stripe's projection? (skips failing —
  // that's badged separately). Returns a short label + hover explanation.
  function stripeReason(name: string): { label: string; title: string } | null {
    const r = recentInfo(name);
    if (!r) {
      return {
        label: "No recent Stripe charge",
        title: "No Stripe charge in the last ~40 days. Usually means the member is paused/returning, brand-new (first charge hasn't run), pays another way, or their Stripe name differs from PushPress.",
      };
    }
    const nxt = r.nextChargeDate;
    if (r.latestStatus === "succeeded" && (!nxt || nxt < todayStr)) {
      return {
        label: `Stripe date passed${nxt ? ` · ${nxt}` : ""}`,
        title: `Last Stripe charge ${r.latestDate} succeeded, but the next-charge date Stripe has on file (${nxt ?? "none"}) has already passed. PushPress moved their schedule forward; Stripe wasn't told, so they aren't projected yet.`,
      };
    }
    return null;
  }

  // A PP row already marked Paid in the export (vs. an Upcoming/expected one).
  const isPaidPP = (m: PPMember) => (m.paymentStatus ?? "").toLowerCase().includes("paid");

  const activeStripeOnly  = onlyInStripe.filter(m => !cleared[norm(m.name)]);
  const activePPOnlyAll   = onlyInPP.filter(m     => !cleared[norm(m.name)]);
  // Keep this list to its purpose: charges PP is still WAITING to collect that
  // Stripe doesn't have. Already-paid rows with no Stripe match aren't "upcoming"
  // — they're a separate discrepancy (PP says paid, Stripe never saw it), shown
  // in their own flagged section below instead of cluttering the upcoming list.
  const activePPOnly      = activePPOnlyAll.filter(m => !isPaidPP(m));
  const activePaidMissing = activePPOnlyAll.filter(m =>  isPaidPP(m));

  // Split Stripe-only into "truly unresolved" vs "auto-explained: paused/alert"
  const stripeOnlyPaused    = activeStripeOnly.filter(m => isPausedInGym(m.name));
  const stripeOnlyUnresolved = activeStripeOnly.filter(m => !isPausedInGym(m.name));
  const clearedStripeOnly = onlyInStripe.filter(m => !!cleared[norm(m.name)]);
  const clearedPPOnly     = onlyInPP.filter(m     => !!cleared[norm(m.name)]);
  const clearedAll        = [...clearedStripeOnly, ...clearedPPOnly];

  // PP-side view of matched entries — one row per invoice, used for grouping
  const matchedPP = stripeEligible.filter(m => inStripe(m));

  // Group matched PP entries by plan category
  const grouped = new Map<PlanCategory, PPMember[]>(CATEGORY_ORDER.map(c => [c, []]));
  for (const m of matchedPP) grouped.get(getPlanCategory(m.item))!.push(m);

  // Double charges: same member name appearing 2+ times in matched PP entries
  const ppMatchedNameCount = new Map<string, number>();
  for (const m of matchedPP) ppMatchedNameCount.set(norm(m.name), (ppMatchedNameCount.get(norm(m.name)) ?? 0) + 1);
  // All entries beyond the first occurrence for a given name
  const seenForDouble = new Map<string, number>();
  const doubleCharges: PPMember[] = [];
  for (const m of matchedPP) {
    const k = norm(m.name);
    if ((ppMatchedNameCount.get(k) ?? 0) > 1) {
      seenForDouble.set(k, (seenForDouble.get(k) ?? 0) + 1);
      if ((seenForDouble.get(k) ?? 0) > 1) doubleCharges.push(m);
    }
  }

  function markCleared(key: string, reason: string, note: string) {
    const next = { ...cleared, [key]: { reason, note } };
    setCleared(next);
    localStorage.setItem(`reconcile_cleared_${monthKey}`, JSON.stringify(next));
    setClearingKey(null);
  }

  function unmark(key: string) {
    const next = { ...cleared };
    delete next[key];
    setCleared(next);
    localStorage.setItem(`reconcile_cleared_${monthKey}`, JSON.stringify(next));
  }

  async function createPayerLink(ppName: string, payerKey: string, note: string) {
    const res = await fetch("/api/reconcile/payer-links", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ppName, payerKey, note: note || undefined }),
    });
    const data = await res.json();
    if (data.link) setPayerLinks(prev => [...prev, data.link]);
    setLinkingKey(null);
  }

  async function deletePayerLink(id: string) {
    setPayerLinks(prev => prev.filter(l => l.id !== id));
    await fetch(`/api/reconcile/payer-links?id=${encodeURIComponent(id)}`, { method: "DELETE" }).catch(() => {});
  }

  function toggleCashCollected(key: string) {
    const next = { ...cashCollected, [key]: !cashCollected[key] };
    if (!next[key]) delete next[key];
    setCashCollected(next);
    localStorage.setItem(`reconcile_cash_collected_${monthKey}`, JSON.stringify(next));
  }

  function processCsvText(text: string) {
    try {
      const { members, detectedColumns } = parsePPCsv(text);
      if (!members.length) {
        setCsvError("No members found. Make sure the file has a Name column.");
        return;
      }
      setPPMembers(members);
      setDetectedCols(detectedColumns);
      setCsvLoaded(true);
      try { localStorage.setItem(`reconcile_csv_${monthKey}`, JSON.stringify({ members, cols: detectedColumns })); } catch { /* storage full */ }
    } catch {
      setCsvError("Could not read the CSV file.");
    }
  }

  // PushPress "dashboard" exports are a zip bundling the real payment list
  // alongside a handful of one-line summary CSVs (just a total $ figure, no
  // Name column). Pick whichever CSV has the most data rows — that's the
  // actual payment list, the summaries are always tiny by comparison.
  async function handleZipFile(file: File) {
    try {
      const zip = await JSZip.loadAsync(await file.arrayBuffer());
      const entries = Object.values(zip.files).filter(f => !f.dir && /\.csv$/i.test(f.name));
      if (!entries.length) {
        setCsvError("No CSV files found inside the zip.");
        return;
      }
      let best: { text: string; rows: number } | null = null;
      for (const entry of entries) {
        const text = await entry.async("string");
        const rows = parseRows(text).filter(r => r.some(v => v)).length;
        if (!best || rows > best.rows) best = { text, rows };
      }
      if (best) processCsvText(best.text);
    } catch {
      setCsvError("Could not read the zip file.");
    }
  }

  function handleFile(file: File) {
    setCsvError(null);
    const isZip = /\.zip$/i.test(file.name) || file.type === "application/zip" || file.type === "application/x-zip-compressed";
    if (isZip) { handleZipFile(file); return; }
    const reader = new FileReader();
    reader.onload = e => processCsvText(e.target?.result as string);
    reader.onerror = () => setCsvError("Could not read the CSV file.");
    reader.readAsText(file);
  }

  const noStripeData = allStripe.length === 0;

  return (
    <div className="space-y-4">
      {/* Header row */}
      <div className="flex items-center justify-between gap-4 flex-wrap">
        <div>
          <p className="text-sm font-semibold text-foreground">Membership Reconciliation</p>
          <p className="text-xs text-faint mt-0.5">
            Compare Stripe charges against PushPress upcoming payment list
          </p>
        </div>
        <div className="flex items-center gap-2">
          {csvLoaded && (() => {
            const dates = ppMembers.map(m => m.date).filter(Boolean) as string[];
            const minDate = dates.length ? dates.reduce((a, b) => a < b ? a : b) : null;
            const maxDate = dates.length ? dates.reduce((a, b) => a > b ? a : b) : null;
            const csvMonth = minDate ? new Date(minDate + "T12:00:00").toLocaleString("en-US", { month: "long", year: "numeric" }) : null;
            const expectedMonth = new Date(monthKey + "-02").toLocaleString("en-US", { month: "long", year: "numeric" });
            const mismatch = csvMonth && csvMonth !== expectedMonth;
            return (
              <span className={`text-[10px] px-2 py-0.5 rounded-full font-medium ${mismatch ? "bg-neg/10 text-neg" : "bg-surface text-muted"}`}>
                {mismatch ? `⚠ CSV is ${csvMonth}` : `CSV: ${minDate} – ${maxDate}`}
              </span>
            );
          })()}
          {csvLoaded && (
            <button
              onClick={() => { setPPMembers([]); setCsvLoaded(false); setCsvError(null); setDetectedCols(""); localStorage.removeItem(`reconcile_csv_${monthKey}`); }}
              className="text-xs text-faint hover:text-neg transition-colors"
            >
              × Clear CSV
            </button>
          )}
          <button
            onClick={() => fileRef.current?.click()}
            className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-indigo-600 text-white rounded-lg hover:bg-indigo-700 transition-colors shadow-sm"
          >
            <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-8l-4-4m0 0L8 8m4-4v12" />
            </svg>
            Import {new Date(monthKey + "-02").toLocaleString("en-US", { month: "long" })} PP CSV
          </button>
          <input
            ref={fileRef} type="file" accept=".csv,text/csv,.zip,application/zip,application/x-zip-compressed" className="hidden"
            onChange={e => { const f = e.target.files?.[0]; if (f) handleFile(f); e.target.value = ""; }}
          />
        </div>
      </div>

      {csvError && (
        <div className="px-4 py-3 bg-neg/10 border border-neg/30 rounded-xl text-xs text-neg">
          {csvError}
        </div>
      )}

      {/* Wrong-month banner — shown prominently when CSV doesn't match budget month */}
      {csvLoaded && (() => {
        const dates = ppMembers.map(m => m.date).filter(Boolean) as string[];
        const minDate = dates.length ? dates.reduce((a, b) => a < b ? a : b) : null;
        const csvMonth = minDate ? new Date(minDate + "T12:00:00").toLocaleString("en-US", { month: "long", year: "numeric" }) : null;
        const expectedMonth = new Date(monthKey + "-02").toLocaleString("en-US", { month: "long", year: "numeric" });
        if (!csvMonth || csvMonth === expectedMonth) return null;
        return (
          <div className="flex items-center gap-3 px-4 py-3 bg-warn/10 border border-warn/30 rounded-xl">
            <svg className="w-5 h-5 text-warn shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M12 9v3.75m-9.303 3.376c-.866 1.5.217 3.374 1.948 3.374h14.71c1.73 0 2.813-1.874 1.948-3.374L13.949 3.378c-.866-1.5-3.032-1.5-3.898 0L2.697 16.126zM12 15.75h.007v.008H12v-.008z" />
            </svg>
            <div className="flex-1">
              <p className="text-sm font-semibold text-warn">Wrong month CSV loaded</p>
              <p className="text-xs text-warn mt-0.5">
                You uploaded the <strong>{csvMonth}</strong> list but you're viewing <strong>{expectedMonth}</strong>. The PP Only list will show wrong dates.
              </p>
            </div>
            <button
              onClick={() => { setPPMembers([]); setCsvLoaded(false); setCsvError(null); setDetectedCols(""); localStorage.removeItem(`reconcile_csv_${monthKey}`); }}
              className="shrink-0 px-3 py-1.5 text-xs font-semibold bg-amber-600 text-white rounded-lg hover:bg-amber-700 transition-colors"
            >
              Clear &amp; Re-import
            </button>
          </div>
        );
      })()}

      {noStripeData && (
        <div className="px-4 py-3 bg-warn/10 border border-warn/30 rounded-xl text-xs text-warn">
          No Stripe member data loaded yet — the page fetches it in the background. Wait a moment and switch back to Reconcile.
        </div>
      )}

      {/* Stats bar — only when CSV loaded */}
      {csvLoaded && (() => {
        const matchedTotal        = matched.reduce((s, m) => s + m.amount, 0);
        const stripeOnlyTotal     = activeStripeOnly.reduce((s, m) => s + m.amount, 0);
        const ppOnlyTotal         = activePPOnly.reduce((s, m) => s + (m.amount ?? 0), 0);
        const grandTotal          = matchedTotal + stripeOnlyTotal + ppOnlyTotal;
        const grandCount          = matched.length + activeStripeOnly.length + activePPOnly.length;
        const doubleChargesTotal  = doubleCharges.reduce((s, m) => s + (m.amount ?? 0), 0);
        const adjustedTotal       = grandTotal - doubleChargesTotal;
        // Net to bank: what actually lands after Stripe fees. Use each charge's
        // real/estimated net where known; PP-only rows aren't in Stripe yet (no
        // known fee — may even be cash), so fall back to their gross.
        const netOf               = (m: { amount?: number; netAmount?: number }) =>
          m.netAmount !== undefined ? m.netAmount : (m.amount ?? 0);
        const grandNet            = matched.reduce((s, m) => s + netOf(m), 0)
                                  + activeStripeOnly.reduce((s, m) => s + netOf(m), 0)
                                  + activePPOnly.reduce((s, m) => s + (m.amount ?? 0), 0);
        const totalRevenue        = grandTotal + cashTotal;   // everything in, incl. cash
        const stripeFees          = grandTotal - grandNet;    // what Stripe kept
        // One clean line each. Amount on the left, plain-words label on the right.
        const Row = ({ amt, label, tone = "text-foreground" }: { amt: number; label: React.ReactNode; tone?: string }) => (
          <div className="flex items-baseline gap-3">
            <span className={`text-lg font-bold tabular-nums w-28 text-right ${tone}`}>{fmt(amt)}</span>
            <span className="text-xs text-faint leading-tight">{label}</span>
          </div>
        );
        return (
          <div className="space-y-2">
            {/* Grand total */}
            <div className="bg-inverted rounded-xl px-4 py-3">
              <div className="flex items-center justify-between mb-2">
                <p className="text-[10px] font-semibold uppercase tracking-wide text-faint">Total this month</p>
                <p className="text-sm font-medium tabular-nums text-faint">{grandCount} members</p>
              </div>
              <div className="space-y-1">
                <Row amt={totalRevenue} tone="text-white" label={<>Total Revenue <span className="text-faint/70">(incl. cash)</span></>} />
                <Row amt={grandTotal} label="Total Charged (Stripe)" />
                <Row amt={grandNet} tone="text-pos" label="Total Net Charged (deposited)" />
                <Row amt={stripeFees} tone="text-neg" label="Total Stripe Fees" />
              </div>
              {doubleChargesTotal > 0 && (
                <div className="space-y-1 mt-2 pt-2 border-t border-border/50">
                  <Row amt={doubleChargesTotal} tone="text-warn" label="Double Charges (28-day billing)" />
                  <Row amt={adjustedTotal} tone="text-white" label={<>Actual Monthly Recurring <span className="text-faint/70">· gross, before Stripe fees</span></>} />
                </div>
              )}
            </div>
            {/* Breakdown */}
            <div className="grid grid-cols-3 gap-2">
              <div className="bg-card rounded-xl border border-border px-3 py-2 text-center">
                <p className="text-lg font-bold tabular-nums text-foreground">{matched.length}</p>
                <p className="text-xs font-semibold tabular-nums text-muted">{fmt(matchedTotal)}</p>
                <p className="text-[10px] font-semibold uppercase tracking-wide text-pos mt-0.5">Matched ✓</p>
              </div>
              <div className="bg-card rounded-xl border border-neg/30 px-3 py-2 text-center">
                <p className="text-lg font-bold tabular-nums text-neg">{stripeOnlyUnresolved.length}</p>
                {stripeOnlyPaused.length > 0 && (
                  <p className="text-[10px] tabular-nums text-faint">+{stripeOnlyPaused.length} paused</p>
                )}
                <p className="text-xs font-semibold tabular-nums text-neg">{fmt(stripeOnlyTotal)}</p>
                <p className="text-[10px] font-semibold uppercase tracking-wide text-neg mt-0.5">In Stripe only</p>
              </div>
              <div className="bg-card rounded-xl border border-warn/30 px-3 py-2 text-center">
                <p className="text-lg font-bold tabular-nums text-warn">{activePPOnly.length}</p>
                <p className="text-xs font-semibold tabular-nums text-warn">{fmt(ppOnlyTotal)}</p>
                <p className="text-[10px] font-semibold uppercase tracking-wide text-warn mt-0.5">In PP only</p>
              </div>
            </div>
          </div>
        );
      })()}

      {/* PushPress upcoming (from CSV) vs projected-budget Upcoming, per income line.
          Card rows only, so it lines up with the Stripe-based projection. Click either
          number to see the members behind that side of the line. */}
      {csvLoaded && budgetUpcoming && (() => {
        const rows = INCOME_LINE_ORDER
          .map((line) => ({
            line,
            pp: ppLineTotal(line),
            budget: budgetUpcomingOf(line),
            members: ppLineMembers[line],
            budgetMembers: budgetMembersOf(line),
          }))
          .filter((r) => r.members.length > 0 || r.budget > 0.5);
        if (rows.length === 0) return null;
        const tot = rows.reduce((a, r) => ({ pp: a.pp + r.pp, budget: a.budget + r.budget }), { pp: 0, budget: 0 });
        const cell = "px-3 py-2 text-right tabular-nums whitespace-nowrap";
        // A gap worth a second look: more than $1 AND more than 2% of the larger side.
        const isOff = (pp: number, budget: number) => {
          const d = Math.abs(pp - budget);
          return d > 1 && d > 0.02 * Math.max(pp, budget, 1);
        };
        const deltaTone = (pp: number, budget: number) => (isOff(pp, budget) ? "text-warn" : "text-faint");
        return (
          <div className="bg-card rounded-2xl border border-border shadow-sm overflow-hidden">
            <div className="px-4 py-3 bg-surface border-b border-border">
              <p className="text-sm font-semibold text-foreground">PushPress upcoming vs projected budget</p>
              <p className="text-xs text-faint mt-0.5">
                Card rows from your uploaded CSV, bucketed into the budget&rsquo;s income lines and compared to each
                line&rsquo;s projected <span className="text-accent font-medium">Upcoming</span>. A highlighted Δ means the
                two disagree — worth a look. Tap a PushPress number to see the members behind it. Cash &amp; comped are excluded here.
              </p>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-border text-[10px] font-semibold uppercase tracking-wide text-faint">
                    <th className="px-3 py-2 text-left">Income line</th>
                    <th className="px-3 py-2 text-right">PushPress (card)</th>
                    <th className="px-3 py-2 text-right">Budget upcoming</th>
                    <th className="px-3 py-2 text-right">Δ</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {rows.map((r) => {
                    const delta = r.pp - r.budget;
                    const open = openIncomeLine === r.line;
                    const budgetOpen = openBudgetLine === r.line;
                    return (
                      <Fragment key={r.line}>
                        <tr className="hover:bg-surface/60 transition-colors">
                          <td className="px-3 py-2 text-foreground">{r.line}</td>
                          <td className={`${cell} text-accent`}>
                            {r.members.length > 0 ? (
                              <button type="button"
                                onClick={() => setOpenIncomeLine(open ? null : r.line)}
                                className="tabular-nums underline decoration-dotted underline-offset-2 hover:opacity-80 focus:outline-none">
                                {fmt(r.pp)}<span className="text-faint font-normal">{open ? " ▾" : ` › ${r.members.length}`}</span>
                              </button>
                            ) : fmt(r.pp)}
                          </td>
                          <td className={`${cell} text-muted`}>
                            {r.budgetMembers.length > 0 ? (
                              <button type="button"
                                onClick={() => setOpenBudgetLine(budgetOpen ? null : r.line)}
                                className="tabular-nums underline decoration-dotted underline-offset-2 hover:opacity-80 focus:outline-none">
                                {fmt(r.budget)}<span className="text-faint font-normal">{budgetOpen ? " ▾" : ` › ${r.budgetMembers.length}`}</span>
                              </button>
                            ) : fmt(r.budget)}
                          </td>
                          <td className={`${cell} ${deltaTone(r.pp, r.budget)}`}>{delta === 0 ? "—" : `${delta > 0 ? "+" : ""}${fmt(delta)}`}</td>
                        </tr>
                        {open && (
                          <tr className="bg-surface/30">
                            <td colSpan={4} className="px-3 pb-3 pt-0">
                              <div className="rounded-lg border border-border bg-surface/50 overflow-hidden">
                                <div className="px-3 py-1.5 border-b border-border">
                                  <p className="text-[11px] font-semibold text-accent">{r.members.length} member{r.members.length !== 1 ? "s" : ""} · {r.line} · PushPress upcoming (card)</p>
                                </div>
                                <div className="max-h-64 overflow-y-auto divide-y divide-border">
                                  {[...r.members].sort((a, b) => (b.amount ?? 0) - (a.amount ?? 0)).map((m, i) => (
                                    <div key={i} className="flex items-center justify-between gap-3 px-3 py-1.5">
                                      <div className="flex flex-col min-w-0 flex-1">
                                        <NameLink name={m.name} href={pushpressProfileUrl(m) ?? stripeProfileUrl(m)} className="text-xs text-muted truncate" />
                                        {m.item && <span className="text-[10px] text-faint truncate">{m.item}</span>}
                                      </div>
                                      {m.date && <span className="text-[10px] text-faint shrink-0 tabular-nums">{m.date}</span>}
                                      <span className="text-xs font-medium text-accent shrink-0 tabular-nums">{fmtMaybe(m.amount)}</span>
                                    </div>
                                  ))}
                                </div>
                              </div>
                            </td>
                          </tr>
                        )}
                        {budgetOpen && (
                          <tr className="bg-surface/30">
                            <td colSpan={4} className="px-3 pb-3 pt-0">
                              <div className="rounded-lg border border-border bg-surface/50 overflow-hidden">
                                <div className="px-3 py-1.5 border-b border-border">
                                  <p className="text-[11px] font-semibold text-accent">{r.budgetMembers.length} member{r.budgetMembers.length !== 1 ? "s" : ""} · {r.line} · Budget upcoming (projected)</p>
                                </div>
                                <div className="max-h-64 overflow-y-auto divide-y divide-border">
                                  {[...r.budgetMembers].sort((a, b) => (b.amount ?? 0) - (a.amount ?? 0)).map((m, i) => (
                                    <div key={i} className="flex items-center justify-between gap-3 px-3 py-1.5">
                                      <div className="flex flex-col min-w-0 flex-1">
                                        <NameLink name={m.name} href={stripeProfileUrl(m)} className="text-xs text-muted truncate" />
                                      </div>
                                      {m.nextChargeDate && <span className="text-[10px] text-faint shrink-0 tabular-nums">{m.nextChargeDate}</span>}
                                      <span className="text-xs font-medium text-accent shrink-0 tabular-nums">{fmtMaybe(m.amount)}</span>
                                    </div>
                                  ))}
                                </div>
                              </div>
                            </td>
                          </tr>
                        )}
                      </Fragment>
                    );
                  })}
                </tbody>
                <tfoot>
                  <tr className="border-t-2 border-border bg-surface/60 font-semibold">
                    <td className="px-3 py-2 text-foreground">Total upcoming</td>
                    <td className={`${cell} text-accent`}>{fmt(tot.pp)}</td>
                    <td className={`${cell} text-muted`}>{fmt(tot.budget)}</td>
                    <td className={`${cell} ${deltaTone(tot.pp, tot.budget)}`}>{tot.pp - tot.budget === 0 ? "—" : `${tot.pp - tot.budget > 0 ? "+" : ""}${fmt(tot.pp - tot.budget)}`}</td>
                  </tr>
                </tfoot>
              </table>
            </div>
          </div>
        );
      })()}

      {/* Pre-import: show Stripe members only */}
      {!csvLoaded && !noStripeData && (
        <div className="bg-card rounded-2xl border border-border shadow-sm overflow-hidden">
          <div className="px-4 py-3 bg-surface border-b border-border flex items-center justify-between">
            <p className="text-xs font-semibold text-muted">
              Stripe members this month
              <span className="ml-2 font-normal text-faint">({allStripe.length} total)</span>
            </p>
            <p className="text-xs text-faint">Import PP CSV to compare →</p>
          </div>
          <div className="divide-y divide-border">
            {allStripe.map((m, i) => (
              <div key={i} className="flex items-center gap-3 px-4 py-2">
                <span className={`shrink-0 text-[10px] font-bold uppercase tracking-wide px-1.5 py-0.5 rounded ${
                  m.entryType === "posted"
                    ? "bg-pos/10 text-pos"
                    : "bg-violet-50 text-violet-700"
                }`}>
                  {m.entryType === "posted" ? "Paid" : "Coming"}
                </span>
                <NameLink name={m.name} href={stripeProfileUrl(m)} className="text-sm text-foreground flex-1 truncate" />
                <span className="text-xs tabular-nums text-muted shrink-0">{m.entryType === "posted" ? m.nextChargeDate : `due ${m.nextChargeDate}`}</span>
                <StripeAmount amount={m.amount} netAmount={m.netAmount} />
              </div>
            ))}
            {allStripe.length === 0 && (
              <div className="px-4 py-6 text-center text-xs text-faint">
                No Stripe data loaded yet.
              </div>
            )}
          </div>
        </div>
      )}

      {/* Post-import: comparison sections */}
      {csvLoaded && (
        <>
          {/* Section: In Stripe only */}
          <div className="bg-card rounded-2xl border border-neg/30 shadow-sm overflow-hidden">
            <div className="px-4 py-3 bg-neg/10 border-b border-neg/30">
              <p className="text-xs font-semibold text-neg">
                In Stripe — not on PP upcoming list
                <span className="ml-2 font-normal text-neg">({stripeOnlyUnresolved.length} unresolved{stripeOnlyPaused.length > 0 ? `, ${stripeOnlyPaused.length} paused/alert` : ""})</span>
              </p>
              <p className="text-[10px] text-neg mt-0.5">These charged or are upcoming in Stripe but missing from your PP export. PP excludes paused and alert members from upcoming lists.</p>
            </div>
            {activeStripeOnly.length === 0 ? (
              <div className="px-4 py-4 text-xs text-faint text-center">All resolved ✓</div>
            ) : (
              <div className="divide-y divide-border">
                {/* Truly unresolved entries */}
                {stripeOnlyUnresolved.map((m, i) => {
                  const key = norm(m.name);
                  return (
                    <div key={i} className="px-4 py-2.5">
                      <div className="flex items-center gap-3">
                        <span className={`shrink-0 text-[10px] font-bold uppercase tracking-wide px-1.5 py-0.5 rounded ${
                          m.entryType === "posted"
                            ? "bg-pos/10 text-pos"
                            : "bg-violet-50 text-violet-700"
                        }`}>
                          {m.entryType === "posted" ? "Paid" : "Coming"}
                        </span>
                        <NameLink name={m.name} href={stripeProfileUrl(m)} className="text-sm text-foreground flex-1 truncate" />
                        <span className="text-xs tabular-nums text-faint shrink-0">{m.nextChargeDate}</span>
                        <StripeAmount amount={m.amount} netAmount={m.netAmount} />
                        <button
                          onClick={() => setClearingKey(clearingKey === key ? null : key)}
                          className="shrink-0 px-2.5 py-1 text-[11px] font-semibold text-muted border border-border rounded-md hover:border-ring hover:text-foreground transition-colors"
                        >
                          Clear ▾
                        </button>
                      </div>
                      {clearingKey === key && (
                        <ClearPanel
                          reasons={STRIPE_ONLY_REASONS}
                          onClear={(r, n) => markCleared(key, r, n)}
                          onCancel={() => setClearingKey(null)}
                        />
                      )}
                    </div>
                  );
                })}

                {/* Auto-identified: paused or alert — PP excludes these from upcoming list */}
                {stripeOnlyPaused.length > 0 && (
                  <div className="border-t border-border bg-surface/60">
                    <div className="px-4 py-2 flex items-center gap-2">
                      <span className="text-[10px] font-semibold uppercase tracking-wide text-muted">Paused / Alert — auto-identified</span>
                      <span className="text-[10px] text-faint flex-1">PP excludes these from the upcoming list</span>
                    </div>
                    {stripeOnlyPaused.map((m, i) => {
                      const key = norm(m.name);
                      return (
                        <div key={i} className="px-4 py-2 border-t border-border">
                          <div className="flex items-center gap-3">
                            <span className="shrink-0 text-[10px] font-bold uppercase tracking-wide px-1.5 py-0.5 rounded bg-surface text-muted">Paused</span>
                            <NameLink name={m.name} href={stripeProfileUrl(m)} className="text-sm text-muted flex-1 truncate" />
                            <span className="text-xs tabular-nums text-faint shrink-0">{m.nextChargeDate}</span>
                            <StripeAmount amount={m.amount} netAmount={m.netAmount} />
                            <button
                              onClick={() => setClearingKey(clearingKey === key ? null : key)}
                              className="shrink-0 px-2.5 py-1 text-[11px] font-semibold text-faint border border-border rounded-md hover:border-ring hover:text-foreground transition-colors"
                            >
                              Clear ▾
                            </button>
                          </div>
                          {clearingKey === key && (
                            <ClearPanel
                              reasons={STRIPE_ONLY_REASONS}
                              onClear={(r, n) => markCleared(key, r, n)}
                              onCancel={() => setClearingKey(null)}
                            />
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Section: In PP only */}
          <div className="bg-card rounded-2xl border border-warn/30 shadow-sm overflow-hidden">
            <div className="px-4 py-3 bg-warn/10 border-b border-warn/30">
              <p className="text-xs font-semibold text-warn">
                On PP upcoming list — not in Stripe
                <span className="ml-2 font-normal text-warn">({activePPOnly.length} unresolved)</span>
              </p>
              <p className="text-[10px] text-warn mt-0.5">PP expects these, but they haven't posted or projected in Stripe. Check for holds, alerts, or pauses.</p>
            </div>
            {activePPOnly.length === 0 ? (
              <div className="px-4 py-4 text-xs text-faint text-center">All resolved ✓</div>
            ) : (
              <div className="divide-y divide-border">
                {activePPOnly.map((m, i) => {
                  const key = norm(m.name);
                  const failing = failingInfo(m.name);
                  return (
                    <div key={i} className="px-4 py-2.5">
                      <div className="flex items-center gap-3">
                        <span className="shrink-0 text-[10px] font-bold uppercase tracking-wide px-1.5 py-0.5 rounded bg-warn/10 text-warn">
                          PP only
                        </span>
                        <NameLink
                          name={m.name}
                          href={pushpressProfileUrl(m) ?? stripeProfileUrl(m)}
                          className="text-sm text-accent flex-1 truncate"
                        />
                        {failing ? (
                          <span className="relative group shrink-0">
                            <span className="text-[10px] font-bold uppercase tracking-wide px-1.5 py-0.5 rounded bg-neg/10 text-neg cursor-default">
                              ⚠ Alert · card failing{failing.attempts > 1 ? ` ×${failing.attempts}` : ""}
                            </span>
                            <span className="absolute bottom-full right-0 mb-1.5 w-64 rounded-lg bg-inverted px-2.5 py-1.5 text-[11px] leading-snug text-white shadow-lg opacity-0 group-hover:opacity-100 pointer-events-none transition-opacity duration-150 z-50 text-left">
                              {`Card declined — ${failing.attempts} failed attempt${failing.attempts === 1 ? "" : "s"} this month (last ${failing.lastFailed}). Failed charges don't reach Stripe's projection, so this member shows as "PP only".`}
                            </span>
                          </span>
                        ) : (() => {
                          const reason = stripeReason(m.name);
                          return reason ? (
                            <span className="relative group shrink-0">
                              <span className="text-[10px] font-semibold uppercase tracking-wide px-1.5 py-0.5 rounded bg-surface text-muted cursor-default">
                                {reason.label}
                              </span>
                              <span className="absolute bottom-full right-0 mb-1.5 w-64 rounded-lg bg-inverted px-2.5 py-1.5 text-[11px] leading-snug text-white shadow-lg opacity-0 group-hover:opacity-100 pointer-events-none transition-opacity duration-150 z-50 text-left">
                                {reason.title}
                              </span>
                            </span>
                          ) : null;
                        })()}
                        <span className="text-xs tabular-nums text-faint shrink-0">{m.date ?? "—"}</span>
                        <span className="text-sm font-medium tabular-nums text-foreground shrink-0">{fmtMaybe(m.amount)}</span>
                        <button
                          onClick={() => setClearingKey(clearingKey === key ? null : key)}
                          className="shrink-0 px-2.5 py-1 text-[11px] font-semibold text-muted border border-border rounded-md hover:border-ring hover:text-foreground transition-colors"
                        >
                          Clear ▾
                        </button>
                      </div>
                      {clearingKey === key && (
                        <ClearPanel
                          reasons={PP_ONLY_REASONS}
                          onClear={(r, n) => markCleared(key, r, n)}
                          onCancel={() => setClearingKey(null)}
                        />
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Section: Linked payers — permanent parent/child name links */}
          {payerLinks.length > 0 && (
            <div className="bg-card rounded-2xl border border-border shadow-sm overflow-hidden">
              <button
                onClick={() => setShowLinks(v => !v)}
                className="w-full px-4 py-3 bg-surface border-b border-border flex items-center justify-between text-left"
              >
                <p className="text-xs font-semibold text-muted">
                  Linked payers (parent/child)
                  <span className="ml-2 font-normal text-faint">({payerLinks.length})</span>
                </p>
                <svg className={`w-4 h-4 text-faint transition-transform ${showLinks ? "" : "-rotate-90"}`} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M19 9l-7 7-7-7" />
                </svg>
              </button>
              {showLinks && (
                <div className="divide-y divide-border">
                  {payerLinks.map(l => (
                    <div key={l.id} className="flex items-center gap-3 px-4 py-2">
                      <span className="text-sm text-foreground flex-1 truncate">{l.ppName} <span className="text-faint">→</span> {l.payerKey}</span>
                      {l.note && <span className="text-xs text-faint shrink-0 italic">{l.note}</span>}
                      <button
                        onClick={() => deletePayerLink(l.id)}
                        className="shrink-0 text-[11px] text-faint hover:text-neg transition-colors"
                        title="Remove link"
                      >
                        ↩ remove
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Section: Paid in PP but missing from Stripe — a real discrepancy */}
          {activePaidMissing.length > 0 && (
            <div className="bg-card rounded-2xl border border-neg/40 shadow-sm overflow-hidden">
              <div className="px-4 py-3 bg-neg/10 border-b border-neg/30">
                <p className="text-xs font-semibold text-neg">
                  ⚠ Paid in PushPress — but missing from Stripe
                  <span className="ml-2 font-normal text-neg">({activePaidMissing.length})</span>
                </p>
                <p className="text-[10px] text-neg mt-0.5">PP marked these paid, but no matching Stripe charge was found. Usually paid by another method, or the name differs between PP and Stripe — worth a quick check.</p>
              </div>
              <div className="divide-y divide-border">
                {activePaidMissing.map((m, i) => {
                  const key = norm(m.name);
                  return (
                    <div key={i} className="px-4 py-2.5">
                      <div className="flex items-center gap-3">
                        <span className="shrink-0 text-[10px] font-bold uppercase tracking-wide px-1.5 py-0.5 rounded bg-neg/10 text-neg">
                          Paid · no Stripe
                        </span>
                        <NameLink
                          name={m.name}
                          href={pushpressProfileUrl(m) ?? stripeProfileUrl(m)}
                          className="text-sm text-accent flex-1 truncate"
                        />
                        {m.paymentMethod && (
                          <span className="shrink-0 text-[10px] font-semibold uppercase tracking-wide px-1.5 py-0.5 rounded bg-surface text-muted">{m.paymentMethod}</span>
                        )}
                        <span className="text-xs tabular-nums text-faint shrink-0">{m.date ?? "—"}</span>
                        <span className="text-sm font-medium tabular-nums text-foreground shrink-0">{fmtMaybe(m.amount)}</span>
                        <button
                          onClick={() => { setLinkingKey(linkingKey === key ? null : key); setClearingKey(null); }}
                          className="shrink-0 px-2.5 py-1 text-[11px] font-semibold text-muted border border-border rounded-md hover:border-ring hover:text-foreground transition-colors"
                          title="If a parent/spouse's Stripe card pays for this member, link it here so it stops flagging"
                        >
                          Link ▾
                        </button>
                        <button
                          onClick={() => { setClearingKey(clearingKey === key ? null : key); setLinkingKey(null); }}
                          className="shrink-0 px-2.5 py-1 text-[11px] font-semibold text-muted border border-border rounded-md hover:border-ring hover:text-foreground transition-colors"
                        >
                          Clear ▾
                        </button>
                      </div>
                      {linkingKey === key && (
                        <LinkPanel
                          onLink={(payerKey, note) => createPayerLink(m.name, payerKey, note)}
                          onCancel={() => setLinkingKey(null)}
                        />
                      )}
                      {clearingKey === key && (
                        <ClearPanel
                          reasons={PP_ONLY_REASONS}
                          onClear={(r, n) => markCleared(key, r, n)}
                          onCancel={() => setClearingKey(null)}
                        />
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Section: Matched — grouped by plan category */}
          <div className="bg-card rounded-2xl border border-pos/30 shadow-sm overflow-hidden">
            <button
              onClick={() => setShowMatchedAll(v => !v)}
              className="w-full px-4 py-3 bg-pos/10 border-b border-pos/30 flex items-center justify-between text-left"
            >
              <div>
                <p className="text-xs font-semibold text-pos">
                  Matched ✓
                  <span className="ml-2 font-normal text-pos">
                    {matched.length} · {fmt(matched.reduce((s, m) => s + m.amount, 0))}
                  </span>
                </p>
              </div>
              <svg className={`w-4 h-4 text-pos transition-transform ${showMatchedAll ? "" : "-rotate-90"}`} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M19 9l-7 7-7-7" />
              </svg>
            </button>
            {showMatchedAll && (
              <div>
                {/* Category groups */}
                {CATEGORY_ORDER.filter(cat => (grouped.get(cat)?.length ?? 0) > 0).map(cat => {
                  const members = grouped.get(cat)!;
                  const catTotal = members.reduce((s, m) => s + (m.amount ?? 0), 0);
                  const expanded = expandedCats.has(cat);
                  return (
                    <div key={cat} className="border-b border-border">
                      <button
                        onClick={() => setExpandedCats(prev => {
                          const next = new Set(prev);
                          next.has(cat) ? next.delete(cat) : next.add(cat);
                          return next;
                        })}
                        className="w-full px-4 py-2 flex items-center gap-2 text-left hover:bg-surface transition-colors"
                      >
                        <svg className={`w-3 h-3 text-faint shrink-0 transition-transform ${expanded ? "" : "-rotate-90"}`} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                          <path strokeLinecap="round" strokeLinejoin="round" d="M19 9l-7 7-7-7" />
                        </svg>
                        <span className="text-xs font-semibold text-muted flex-1">{cat}</span>
                        <span className="text-[10px] text-faint tabular-nums">{members.length}</span>
                        <span className="text-xs font-semibold tabular-nums text-foreground ml-2">{fmt(catTotal)}</span>
                      </button>
                      {expanded && (
                        <div className="divide-y divide-border bg-surface/40">
                          {members.map((m, i) => (
                            <div key={i} className="flex items-center gap-2 px-8 py-1.5">
                              <NameLink name={m.name} href={pushpressProfileUrl(m) ?? stripeProfileUrl(m)} className="text-xs text-muted flex-1 truncate" />
                              <span className="text-[10px] text-faint shrink-0 truncate max-w-[160px]">{m.item?.split('[')[0].trim()}</span>
                              <span className="text-xs tabular-nums text-faint shrink-0">{m.date ?? "—"}</span>
                              <span className="text-xs font-medium tabular-nums text-muted shrink-0">{fmtMaybe(m.amount)}</span>
                              <svg className="w-3 h-3 text-pos shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}>
                                <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
                              </svg>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })}

                {/* Double charges — same member billed twice (28-day billing cycle) */}
                {doubleCharges.length > 0 && (
                  <div className="border-t-2 border-warn/30">
                    <div className="px-4 py-2.5 bg-warn/10 flex items-center gap-2">
                      <svg className="w-3.5 h-3.5 text-warn shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                        <path strokeLinecap="round" strokeLinejoin="round" d="M12 9v3.75m-9.303 3.376c-.866 1.5.217 3.374 1.948 3.374h14.71c1.73 0 2.813-1.874 1.948-3.374L13.949 3.378c-.866-1.5-3.032-1.5-3.898 0L2.697 16.126zM12 15.75h.007v.008H12v-.008z" />
                      </svg>
                      <span className="text-xs font-semibold text-warn flex-1">Double Charges — 28-day billing</span>
                      <span className="text-[10px] text-warn">{doubleCharges.length} extra</span>
                      <span className="text-xs font-semibold tabular-nums text-warn ml-2">
                        {fmt(doubleCharges.reduce((s, m) => s + (m.amount ?? 0), 0))}
                      </span>
                    </div>
                    <p className="px-4 pb-1 text-[10px] text-warn">These members hit their 28-day cycle twice this month. Subtract from recurring total for true MRR.</p>
                    <div className="divide-y divide-amber-50">
                      {doubleCharges.map((m, i) => (
                        <div key={i} className="flex items-center gap-2 px-4 py-1.5">
                          <NameLink name={m.name} href={pushpressProfileUrl(m) ?? stripeProfileUrl(m)} className="text-xs text-muted flex-1 truncate" />
                          <span className="text-[10px] text-faint shrink-0 truncate max-w-[160px]">{m.item?.split('[')[0].trim()}</span>
                          <span className="text-xs tabular-nums text-faint shrink-0">{m.date ?? "—"}</span>
                          <span className="text-xs font-medium tabular-nums text-warn shrink-0">{fmtMaybe(m.amount)}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Section: Cleared items */}
          {clearedAll.length > 0 && (
            <div className="bg-card rounded-2xl border border-border shadow-sm overflow-hidden">
              <button
                onClick={() => setShowCleared(v => !v)}
                className="w-full px-4 py-3 bg-surface border-b border-border flex items-center justify-between text-left"
              >
                <p className="text-xs font-semibold text-muted">
                  Cleared / explained
                  <span className="ml-2 font-normal text-faint">({clearedAll.length})</span>
                </p>
                <svg className={`w-4 h-4 text-faint transition-transform ${showCleared ? "" : "-rotate-90"}`} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M19 9l-7 7-7-7" />
                </svg>
              </button>
              {showCleared && (
                <div className="divide-y divide-border">
                  {clearedAll.map((m, i) => {
                    const key = "name" in m && typeof (m as StripeEntry).entryType !== "undefined"
                      ? norm((m as StripeEntry).name)
                      : norm((m as PPMember).name);
                    const entry = cleared[key]!;
                    const name  = (m as StripeEntry).name ?? (m as PPMember).name;
                    return (
                      <div key={i} className="flex items-center gap-3 px-4 py-2 opacity-60">
                        <span className="text-sm text-muted flex-1 truncate line-through">{name}</span>
                        <span className="text-xs text-faint shrink-0">{entry.reason}</span>
                        {entry.note && <span className="text-xs text-faint shrink-0 italic">{entry.note}</span>}
                        <button
                          onClick={() => unmark(key)}
                          className="shrink-0 text-[11px] text-faint hover:text-neg transition-colors"
                          title="Unmark"
                        >
                          ↩ undo
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* Section: Drop-ins — charged in Stripe, never on PP upcoming list */}
          {dropInMembers.length > 0 && (
            <div className="bg-card rounded-2xl border border-border shadow-sm overflow-hidden opacity-60">
              <div className="px-4 py-3 bg-surface border-b border-border">
                <p className="text-xs font-semibold text-muted">
                  Drop-ins — not tracked in PP upcoming
                  <span className="ml-2 font-normal text-faint">({dropInMembers.length})</span>
                </p>
                <p className="text-[10px] text-faint mt-0.5">Walk-up / guest-pass charges in Stripe. PP doesn't list these as upcoming payments — no action needed.</p>
              </div>
              <div className="divide-y divide-border">
                {dropInMembers.map((m, i) => (
                  <div key={i} className="flex items-center gap-3 px-4 py-2">
                    <span className="shrink-0 text-[10px] font-bold uppercase tracking-wide px-1.5 py-0.5 rounded bg-surface text-muted">
                      Drop-in
                    </span>
                    <NameLink name={m.name} href={stripeProfileUrl(m)} className="text-sm text-muted flex-1 truncate" />
                    <span className="text-xs tabular-nums text-faint shrink-0">{m.nextChargeDate}</span>
                    <StripeAmount amount={m.amount} netAmount={m.netAmount} />
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Section: Cash & Comped — not processed through Stripe */}
          {nonStripeMembers.length > 0 && (
            <div className="bg-card rounded-2xl border border-border shadow-sm overflow-hidden">
              <div className="px-4 py-3 bg-surface border-b border-border">
                <div className="flex items-center justify-between gap-3">
                  <p className="text-xs font-semibold text-muted">
                    Cash &amp; Comped — not via Stripe
                    <span className="ml-2 font-normal text-faint">({nonStripeMembers.length})</span>
                  </p>
                  {cashTotal > 0 && (
                    <p className="text-xs font-semibold tabular-nums shrink-0">
                      <span className={cashOutstanding > 0 ? "text-warn" : "text-pos"}>
                        {fmt(cashCollectedTotal)} / {fmt(cashTotal)} collected
                      </span>
                    </p>
                  )}
                </div>
                <p className="text-[10px] text-faint mt-0.5">
                  Paid by cash or comped — no Stripe charge expected.
                  {cashTotal > 0 && (
                    <> Check off cash as you collect it{cashOutstanding > 0 ? ` — ${fmt(cashOutstanding)} still outstanding (${cashMembers.length - cashCollectedCount} left).` : " — all collected ✓"}</>
                  )}
                </p>
              </div>
              <div className="divide-y divide-border">
                {nonStripeMembers.map((m, i) => {
                  const comped = isCompedPM(m.paymentMethod);
                  const ck = cashKey(m);
                  const collected = !comped && !!cashCollected[ck];
                  return (
                    <div key={i} className={`flex items-center gap-3 px-4 py-2 ${comped ? "opacity-60" : ""}`}>
                      {comped ? (
                        <span className="shrink-0 w-4" />
                      ) : (
                        <input
                          type="checkbox"
                          checked={collected}
                          onChange={() => toggleCashCollected(ck)}
                          title={collected ? "Collected — click to undo" : "Mark cash as collected"}
                          className="shrink-0 h-4 w-4 cursor-pointer accent-pos"
                        />
                      )}
                      <span className={`shrink-0 text-[10px] font-bold uppercase tracking-wide px-1.5 py-0.5 rounded ${comped ? "bg-surface text-muted" : collected ? "bg-pos/10 text-pos" : "bg-warn/10 text-warn"}`}>
                        {comped ? "Comped" : collected ? "Collected ✓" : "Cash · due"}
                      </span>
                      <NameLink
                        name={m.name}
                        href={pushpressProfileUrl(m) ?? stripeProfileUrl(m)}
                        className={`text-sm flex-1 truncate ${collected ? "text-muted line-through" : "text-accent"}`}
                      />
                      {m.item && <span className="hidden sm:block text-[10px] text-faint truncate max-w-[180px]">{m.item}</span>}
                      <span className="text-xs tabular-nums text-faint shrink-0">{m.date ?? "—"}</span>
                      <span className="text-sm tabular-nums text-foreground shrink-0">{fmtMaybe(m.amount)}</span>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {detectedCols && (
            <p className="text-[10px] text-faint text-right">
              CSV columns detected: {detectedCols}
            </p>
          )}
        </>
      )}
    </div>
  );
}