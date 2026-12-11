import { cache } from "react";
import { ASSETS_KEY, DEFAULT_ASSETS, parseAssets, type Assets } from "./assets";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import {
  bills as sampleBills,
  debts as sampleDebts,
  divorce as sampleDivorce,
  owesChris as sampleOwesChris,
  sampleCashLog,
  samplePayments,
  weeklyIncome as sampleIncome,
  type Bill,
  type BillDocument,
  type BillPayment,
  type CashEntry,
  type CashKind,
  type Debt,
  type Divorce,
  type OwesCharge,
} from "./data";
import { isDebtType, type DebtType, type ReportSnapshot } from "./creditReport";
import { parsePlacements, type Placements } from "./navLayout";
import { DEFAULT_HOME_BUYING, type HomeBuyingInputs } from "./homeBuying";
import { DEFAULT_CAR_INFO, type CarInfo, type CarHistoryEntry } from "./carInfo";
import { STARTER_PROJECTS, parseProjects, type Project } from "./projects";
import { billMonthRange } from "./billMonth";
import { parseTodos, type Todo } from "./todos";
import { parseHomePlan, EMPTY_PROFILE, type HomePlan } from "./homePlan";

// Returns a Supabase client only if the keys are configured (in Vercel).
// Until then, everything gracefully falls back to the sample content so the
// live site keeps working.
//
// We accept whichever standard names Supabase's Vercel integration provides.
// For the server key we prefer the new-style secret key (`sb_secret_…`, added
// automatically by the integration) and fall back to a classic service-role
// key. Both have full database access; anon/publishable keys are never used
// here because row-level security would block writes.
// Built once and reused. Every reader below calls this, so a page that asks for
// nine things was building nine clients — and each one sets up its own auth and
// realtime machinery that none of this uses. There's nothing per-visitor in it
// (no session is kept, the key is the same server key every time), so one is
// correct as well as cheaper.
let cachedClient: SupabaseClient | null = null;

export function client(): SupabaseClient | null {
  if (cachedClient) return cachedClient;
  const url =
    process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL;
  const key =
    process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return null;
  cachedClient = createClient(url, key, { auth: { persistSession: false } });
  return cachedClient;
}

// Which Supabase project the app is actually writing to, e.g.
// "abcdefg.supabase.co". Just the host — no keys, nothing secret. Setup SQL run
// in a different project looks exactly like SQL that never ran, and this is the
// one thing that tells those two apart.
export function databaseHost(): string | null {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL;
  if (!url) return null;
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

export async function getDebts(): Promise<Debt[]> {
  const c = client();
  if (!c) return sampleDebts;
  const { data, error } = await c.from("debts").select("*").order("sort");
  if (error || !data || data.length === 0) return sampleDebts;
  return data.map((row) => ({
    id: String(row.id),
    name: row.name,
    balance: Number(row.balance),
    monthly: Number(row.monthly),
    paidPct: Number(row.paid_pct),
    apr: Number(row.apr ?? 0),
    minPayment: Number(row.min_payment ?? row.monthly ?? 0),
    debtType: row.debt_type ? String(row.debt_type) : undefined,
    scope: row.scope ? String(row.scope) : undefined,
    moneyappId: row.moneyapp_debt_id ? String(row.moneyapp_debt_id) : undefined,
  }));
}

// One charge that helped build the debt, for the year -> month -> transaction
// drill-down on the Debt page.
export interface DebtTransaction {
  id: string;
  txDate: string; // YYYY-MM-DD
  description: string;
  amount: number;
  source?: string; // which card or loan it landed on
}

export async function getDebtTransactions(): Promise<DebtTransaction[]> {
  const c = client();
  if (!c) return [];
  const { data, error } = await c
    .from("debt_transactions")
    .select("*")
    .order("tx_date", { ascending: false });
  if (error || !data) return [];
  return data.map((row) => ({
    id: String(row.id),
    txDate: row.tx_date,
    description: row.description,
    amount: Number(row.amount),
    source: row.source ?? undefined,
  }));
}

// What Chris spent on Jamie that was never treated as a loan — gifts and the
// like. Same shape as a debt transaction, but deliberately a separate list: it
// is not debt and must never be added to a debt total.
export async function getJamieSpending(): Promise<DebtTransaction[]> {
  const c = client();
  if (!c) return [];
  const { data, error } = await c
    .from("jamie_spending")
    .select("*")
    .order("tx_date", { ascending: false });
  // The table arrives with jamie_spending.sql. Until that's run there's simply
  // nothing to show, which is not worth breaking the page over.
  if (error || !data) return [];
  return data.map((row) => ({
    id: String(row.id),
    txDate: row.tx_date,
    description: row.description,
    amount: Number(row.amount),
    source: row.source ?? undefined,
  }));
}

// The Home page's cash log, newest first. An empty list is a legitimate state
// (nothing logged yet) — only fall back to the sample when there's no database.
export async function getCashLog(): Promise<CashEntry[]> {
  const c = client();
  if (!c) return sampleCashLog;
  const { data, error } = await c
    .from("cash_log")
    .select("*")
    .order("created_at", { ascending: false });
  if (error || !data) return [];
  return data.map((row) => ({
    id: String(row.id),
    kind: row.kind as CashKind,
    amount: Number(row.amount),
    happenedOn: row.happened_on,
    note: row.note ?? undefined,
  }));
}

// Has Jamie linked at least one bank for the debts feed?
export async function hasPlaidItems(): Promise<boolean> {
  const c = client();
  if (!c) return false;
  const { count } = await c
    .from("plaid_items")
    .select("id", { count: "exact", head: true });
  return (count ?? 0) > 0;
}

// The banks Jamie has linked, for the "Link your bank" page. Never the
// access token: that stays on the server, in the table.
export type LinkedBank = { name: string | null; lastSynced: string | null };

export async function getLinkedBanks(): Promise<LinkedBank[]> {
  const c = client();
  if (!c) return [];
  const { data } = await c
    .from("plaid_items")
    .select("institution_name, last_synced_at, created_at")
    .order("created_at", { ascending: true });
  return (data ?? []).map((r) => ({
    name: (r.institution_name as string | null) ?? null,
    lastSynced: (r.last_synced_at as string | null) ?? null,
  }));
}

// Jamie's latest credit score, last pulled from Money App.
// ── What Jamie owes Chris out of the settlement ──────────────────────────────
// Chris sets what's owed, the rate and how long it runs for. The monthly
// payment isn't stored: it's worked out from those three, so the four numbers
// can never disagree with each other on screen.
//
// Every field is null until he sets it, which is what tells "cleared, go back to
// the estimate" apart from "set to zero" — opposite answers for money Jamie is
// told he owes.
//
// It lives in `settings` rather than a column of its own because it isn't a
// debt: there's no lender and nothing syncs it. That also means no setup SQL.
export const SETTLEMENT_TOTAL_KEY = "divorce_settlement_total";

export type SettlementTerms = {
  total: number | null; // what's owed
  apr: number | null; // yearly rate, percent
  months: number | null; // how long it runs for
};

export const NO_SETTLEMENT_TERMS: SettlementTerms = {
  total: null,
  apr: null,
  months: null,
};

function positive(v: unknown): number | null {
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

export async function getSettlementTerms(): Promise<SettlementTerms> {
  const c = client();
  if (!c) return NO_SETTLEMENT_TERMS;
  const { data, error } = await c
    .from("settings")
    .select("value")
    .eq("key", SETTLEMENT_TOTAL_KEY)
    .maybeSingle();
  if (error || !data?.value) return NO_SETTLEMENT_TERMS;

  // This key used to hold a bare total. Read that shape too, so the figure
  // Chris already saved survives rather than reverting to the estimate.
  const raw = String(data.value);
  try {
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === "object") {
      return {
        total: positive(parsed.total),
        apr: positive(parsed.apr),
        months: positive(parsed.months),
      };
    }
    return { total: positive(parsed), apr: null, months: null };
  } catch {
    return { total: positive(raw), apr: null, months: null };
  }
}

// ── Jamie's share of the gym investment ───────────────────────────────────────
// What percent of the combined business debt (the direct loans plus the
// personal money Chris put in) is Jamie's. Null means Chris hasn't set a
// figure, which the page reads as the 50/50 default rather than zero — same
// rule as the settlement, and for the same reason: this is money Jamie is
// being told he owes, so "unset" and "set to zero" can't look the same.
export const INVESTMENT_SPLIT_KEY = "gym_investment_split";

export type InvestmentSplitTerms = {
  splitPct: number | null; // Jamie's share, 0–100
};

export const NO_INVESTMENT_SPLIT_TERMS: InvestmentSplitTerms = { splitPct: null };

export async function getInvestmentSplitTerms(): Promise<InvestmentSplitTerms> {
  const c = client();
  if (!c) return NO_INVESTMENT_SPLIT_TERMS;
  const { data, error } = await c
    .from("settings")
    .select("value")
    .eq("key", INVESTMENT_SPLIT_KEY)
    .maybeSingle();
  if (error || !data?.value) return NO_INVESTMENT_SPLIT_TERMS;
  try {
    const parsed = JSON.parse(String(data.value));
    const pct = positive(parsed?.splitPct);
    return { splitPct: pct !== null && pct <= 100 ? pct : null };
  } catch {
    return NO_INVESTMENT_SPLIT_TERMS;
  }
}

export async function getMoneyAppFico(): Promise<{ score: number; date: string } | null> {
  const c = client();
  if (!c) return null;
  const { data, error } = await c
    .from("settings")
    .select("value")
    .eq("key", "moneyapp_fico")
    .maybeSingle();
  if (error || !data) return null;
  try {
    const parsed = JSON.parse(data.value);
    if (typeof parsed.score === "number" && typeof parsed.date === "string") {
      return { score: parsed.score, date: parsed.date };
    }
  } catch {
    // ignore malformed value
  }
  return null;
}

// Which pages Chris has parked as "Coming Soon" for Jamie. The link stays put;
// the page just shows a placeholder instead of its content. Kept as one JSON
// list in the existing key/value settings table (no new table to create), under
// the original `hidden_pages` key so earlier choices carry over.
//
// `cache` because the layout asks (to decide the Past Due tab) and then the
// page asks again through pageGate — two round trips to the database for the
// same short list on every single page view. Wrapped, the second one is free,
// and it still re-reads on the next request.
// ── Debts whose payments are deferred ────────────────────────────────────────
// Chris ticks these in Settings. A deferred debt is still owed and still shows
// its balance everywhere — it's only the monthly payment that isn't being made
// right now, so the Debt page can show what's actually going out each month
// next to what will go out once these start.
//
// Stored as one JSON list of debt ids under the `deferred_debts` setting.
export const getDeferredDebtIds = cache(async function getDeferredDebtIds(): Promise<
  string[]
> {
  const c = client();
  if (!c) return [];
  const { data, error } = await c
    .from("settings")
    .select("value")
    .eq("key", DEFERRED_DEBTS_KEY)
    .maybeSingle();
  if (error || !data?.value) return [];
  try {
    const parsed = JSON.parse(String(data.value));
    return Array.isArray(parsed) ? parsed.map(String) : [];
  } catch {
    return [];
  }
});

export const DEFERRED_DEBTS_KEY = "deferred_debts";

// ── What Jamie gets on each page ─────────────────────────────────────────────
// Two separate lists, both set on the Settings screen:
//
//   coming soon — the link stays put, the page says "Coming Soon" instead of
//                 loading anything real.
//   removed     — the link is gone from Jamie's bottom bar and menu, and the
//                 address bounces him home.
//
// A page is in one or the other, never both. Chris is never in either: he keeps
// every link and every real page, and checks Jamie's version with "View as
// Jamie".
//
// `hidden_pages` is the older key and holds the coming-soon list. Renaming it
// would lose what's already parked, so it keeps the name it was born with.
export const COMING_SOON_KEY = "hidden_pages";
export const REMOVED_PAGES_KEY = "removed_pages";
// Where Chris has moved pages: a JSON map of page key → the places it shows.
export const PAGE_SLOTS_KEY = "page_slots";

async function readJsonSetting(key: string): Promise<unknown> {
  const c = client();
  if (!c) return null;
  const { data, error } = await c
    .from("settings")
    .select("value")
    .eq("key", key)
    .maybeSingle();
  if (error || !data?.value) return null;
  try {
    return JSON.parse(String(data.value));
  } catch {
    return null;
  }
}

export const getComingSoonPages = cache(async function getComingSoonPages(): Promise<
  string[]
> {
  const parsed = await readJsonSetting(COMING_SOON_KEY);
  return Array.isArray(parsed) ? parsed.map(String) : [];
});

export const getRemovedPages = cache(async function getRemovedPages(): Promise<
  string[]
> {
  const parsed = await readJsonSetting(REMOVED_PAGES_KEY);
  return Array.isArray(parsed) ? parsed.map(String) : [];
});

export const getPageSlots = cache(async function getPageSlots(): Promise<Placements> {
  return parsePlacements(await readJsonSetting(PAGE_SLOTS_KEY));
});

export async function getBills(): Promise<Bill[]> {
  const c = client();
  if (!c) return sampleBills;
  const { data, error } = await c.from("bills").select("*").order("sort");
  if (error || !data || data.length === 0) return sampleBills;
  return data.map((row) => ({
    id: String(row.id),
    name: row.name,
    amount: Number(row.amount),
    dueDay: Number(row.due_day ?? 0),
    fico: Boolean(row.fico),
  }));
}

// Which bills are already covered for the month the Bills page is showing?
// Used for the big "Paid" checkmarks and the "left to pay" headline. That's
// next month, not this one — see billMonth.ts for why.
export async function getPaidBillIdsForBillMonth(): Promise<string[]> {
  const { start, end } = billMonthRange();
  const c = client();
  if (!c) {
    return Object.keys(samplePayments).filter((billId) =>
      samplePayments[billId].some((p) => p.paidDate >= start && p.paidDate < end)
    );
  }
  const { data, error } = await c
    .from("bill_payments")
    .select("bill_id")
    .gte("paid_date", start)
    .lt("paid_date", end);
  if (error || !data) return [];
  return [...new Set(data.map((row) => String(row.bill_id)))];
}

// Which bills have a payment dated inside [start, end) — the home screen's
// bills card uses this for the month we're in, where the Bills page itself
// plans next month (see billMonth.ts).
export async function getPaidBillIdsBetween(start: string, end: string): Promise<string[]> {
  const c = client();
  if (!c) return [];
  const { data, error } = await c
    .from("bill_payments")
    .select("bill_id")
    .gte("paid_date", start)
    .lt("paid_date", end);
  if (error || !data) return [];
  return [...new Set(data.map((row) => String(row.bill_id)))];
}

// Bills that were NOT paid last month (and existed back then). After the 1st,
// these roll over into the Bills page as "left over from last month" and get
// added to the amount still owed.
export async function getRolloverBillIds(): Promise<string[]> {
  const c = client();
  if (!c) return [];
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  const firstOf = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-01`;
  // Date() handles the January → December year wrap for us.
  const prevStart = firstOf(new Date(now.getFullYear(), now.getMonth() - 1, 1));
  const monthStart = firstOf(new Date(now.getFullYear(), now.getMonth(), 1));

  // Don't invent debt for months before payment tracking started: if the
  // earliest payment ever recorded is within the current month (or there are
  // none at all), last month wasn't being tracked yet — no rollover.
  const { data: earliest } = await c
    .from("bill_payments")
    .select("paid_date")
    .order("paid_date", { ascending: true })
    .limit(1)
    .maybeSingle();
  if (!earliest || earliest.paid_date >= monthStart) return [];

  const [{ data: pays }, { data: bills }] = await Promise.all([
    c
      .from("bill_payments")
      .select("bill_id")
      .gte("paid_date", prevStart)
      .lt("paid_date", monthStart),
    c.from("bills").select("id, created_at").lt("created_at", monthStart),
  ]);
  const paid = new Set((pays ?? []).map((p) => String(p.bill_id)));
  return (bills ?? [])
    .map((b) => String(b.id))
    .filter((id) => !paid.has(id));
}

// The manual payment log for one bill. Unlike getBills, an empty result here
// is a legitimate state (no payments logged yet) — only fall back to sample
// data when the app isn't connected to a database at all.
export async function getBillPayments(billId: string): Promise<BillPayment[]> {
  const c = client();
  if (!c) return samplePayments[billId] ?? [];
  const { data, error } = await c
    .from("bill_payments")
    .select("*")
    .eq("bill_id", billId)
    .order("paid_date", { ascending: false });
  if (error || !data) return [];
  return data.map((row) => ({
    id: String(row.id),
    billId: String(row.bill_id),
    amount: Number(row.amount),
    paidDate: row.paid_date,
    note: row.note ?? undefined,
  }));
}

// The lease/agreement documents attached to one bill, each with a short-lived
// signed download link generated on the fly (the bucket is private).
export async function getBillDocuments(billId: string): Promise<BillDocument[]> {
  const c = client();
  if (!c) return [];
  const { data, error } = await c
    .from("bill_documents")
    .select("*")
    .eq("bill_id", billId)
    .order("uploaded_at", { ascending: false });
  if (error || !data) return [];
  return Promise.all(
    data.map(async (row) => {
      const { data: signed } = await c.storage
        .from("bill-documents")
        .createSignedUrl(row.storage_path, 3600);
      return {
        id: String(row.id),
        billId: String(row.bill_id),
        fileName: row.file_name,
        uploadedAt: row.uploaded_at,
        url: signed?.signedUrl ?? null,
      };
    })
  );
}

// Jamie's weekly massage income, stored as a single named setting.
export async function getWeeklyIncome(): Promise<number> {
  const c = client();
  if (!c) return sampleIncome;
  const { data, error } = await c
    .from("settings")
    .select("value")
    .eq("key", "weekly_income")
    .maybeSingle();
  if (error || !data) return sampleIncome;
  const n = Number(data.value);
  return Number.isFinite(n) ? n : sampleIncome;
}

// ── The two incomes nothing else in the app knows ────────────────────────────
// The Big Picture adds up what the whole household brings in. Three of the four
// sources are already reachable — Jamie's pay from the gym dashboard, his
// massage work from `weekly_income`, the gym's revenue from Money App — but
// Chris's own pay and the rent the rental brings in live nowhere this app can
// read. So Chris types them, the way he already types the weekly figure.
//
// Kept as one JSON row in `settings` rather than a table, so there's no setup
// SQL. Null means "not set", which is what tells a missing figure apart from a
// real zero — the difference between "we don't know what comes in" and "nothing
// does".
export const HOUSEHOLD_INCOME_KEY = "household_income";

export type HouseholdIncome = {
  /** Chris's take-home per month. */
  chris: number | null;
  /** What the rental brings in per month, before its mortgage. */
  rental: number | null;
};

export const NO_HOUSEHOLD_INCOME: HouseholdIncome = { chris: null, rental: null };

export async function getHouseholdIncome(): Promise<HouseholdIncome> {
  const c = client();
  if (!c) return NO_HOUSEHOLD_INCOME;
  const { data, error } = await c
    .from("settings")
    .select("value")
    .eq("key", HOUSEHOLD_INCOME_KEY)
    .maybeSingle();
  if (error || !data?.value) return NO_HOUSEHOLD_INCOME;
  try {
    const parsed = JSON.parse(String(data.value));
    return { chris: positive(parsed?.chris), rental: positive(parsed?.rental) };
  } catch {
    return NO_HOUSEHOLD_INCOME;
  }
}

// ── Home Buying ──────────────────────────────────────────────────────────────
// The whole page is knobs, and Jamie should find them where he left them next
// time. One JSON row in `settings`, same as the household income above, so
// there's no table to create. Anything missing or malformed falls back to the
// default for that one knob rather than throwing the whole set away.
export const HOME_BUYING_KEY = "home_buying";

// Null means Jamie has never touched the page, which is different from him
// having saved something that happens to match the defaults — the page starts
// him off from his own weekly earnings rather than a made-up figure.
export async function getHomeBuying(): Promise<HomeBuyingInputs | null> {
  const c = client();
  if (!c) return null;
  const { data, error } = await c
    .from("settings")
    .select("value")
    .eq("key", HOME_BUYING_KEY)
    .maybeSingle();
  if (error || !data?.value) return null;
  try {
    const saved = JSON.parse(String(data.value)) as Partial<HomeBuyingInputs>;
    const num = (v: unknown, fallback: number) => {
      const n = Number(v);
      return Number.isFinite(n) && n >= 0 ? n : fallback;
    };
    return {
      yearlyMassage: num(saved.yearlyMassage, DEFAULT_HOME_BUYING.yearlyMassage),
      taxPct: num(saved.taxPct, DEFAULT_HOME_BUYING.taxPct),
      place: typeof saved.place === "string" ? saved.place : DEFAULT_HOME_BUYING.place,
      downPct: num(saved.downPct, DEFAULT_HOME_BUYING.downPct),
      ratePct: num(saved.ratePct, DEFAULT_HOME_BUYING.ratePct),
      years: num(saved.years, DEFAULT_HOME_BUYING.years),
      cardPayments: num(saved.cardPayments, DEFAULT_HOME_BUYING.cardPayments),
      carPayment: num(saved.carPayment, DEFAULT_HOME_BUYING.carPayment),
      otherPayments: num(saved.otherPayments, DEFAULT_HOME_BUYING.otherPayments),
      dtiPct: num(saved.dtiPct, DEFAULT_HOME_BUYING.dtiPct),
      // Null is a real answer here — it means "work the rate out from the place".
      propertyTaxPct: positive(saved.propertyTaxPct),
      insurancePct: num(saved.insurancePct, DEFAULT_HOME_BUYING.insurancePct),
      pmiPct: num(saved.pmiPct, DEFAULT_HOME_BUYING.pmiPct),
      hoaMonthly: num(saved.hoaMonthly, DEFAULT_HOME_BUYING.hoaMonthly),
    };
  } catch {
    return null;
  }
}

// ── Cars ─────────────────────────────────────────────────────────────────────
// Mileage, insurance, warranty and value overrides — none of it lives in the
// debts table, so it's one JSON row in `settings`, same as Home Buying above.
export const CAR_INFO_KEY = "car_info";

export async function getCarInfo(): Promise<CarInfo> {
  const c = client();
  if (!c) return DEFAULT_CAR_INFO;
  const { data, error } = await c
    .from("settings")
    .select("value")
    .eq("key", CAR_INFO_KEY)
    .maybeSingle();
  if (error || !data?.value) return DEFAULT_CAR_INFO;
  try {
    const saved = JSON.parse(String(data.value)) as Partial<CarInfo>;
    const num = (v: unknown, fallback: number) => {
      const n = Number(v);
      return Number.isFinite(n) && n >= 0 ? n : fallback;
    };
    const numOrNull = (v: unknown) => {
      const n = Number(v);
      return Number.isFinite(n) && n >= 0 ? n : null;
    };
    const str = (v: unknown) => (typeof v === "string" ? v : "");
    const dateOrNull = (v: unknown) => (typeof v === "string" && v.trim() ? v : null);
    return {
      purchasePrice: num(saved.purchasePrice, DEFAULT_CAR_INFO.purchasePrice),
      purchaseDate: dateOrNull(saved.purchaseDate),
      mileage: numOrNull(saved.mileage),
      mileageUpdatedAt: dateOrNull(saved.mileageUpdatedAt),
      insuranceProvider: str(saved.insuranceProvider),
      insuranceMonthly: num(saved.insuranceMonthly, 0),
      insurancePolicyNumber: str(saved.insurancePolicyNumber),
      estimatedValueOverride: numOrNull(saved.estimatedValueOverride),
      warrantyExpires: dateOrNull(saved.warrantyExpires),
      warrantyMileageLimit: numOrNull(saved.warrantyMileageLimit),
      warrantyCoverage: str(saved.warrantyCoverage),
      maintenanceToDate: num(saved.maintenanceToDate, 0),
    };
  } catch {
    return DEFAULT_CAR_INFO;
  }
}

export const CAR_HISTORY_KEY = "car_history";

export async function getCarHistory(): Promise<CarHistoryEntry[]> {
  const c = client();
  if (!c) return [];
  const { data, error } = await c
    .from("settings")
    .select("value")
    .eq("key", CAR_HISTORY_KEY)
    .maybeSingle();
  if (error || !data?.value) return [];
  try {
    const saved = JSON.parse(String(data.value));
    if (!Array.isArray(saved)) return [];
    const num = (v: unknown) => {
      const n = Number(v);
      return Number.isFinite(n) ? n : null;
    };
    const dateOrNull = (v: unknown) => (typeof v === "string" && v.trim() ? v : null);
    return saved.map((e, i) => ({
      id: typeof e?.id === "string" && e.id ? e.id : String(i),
      name: typeof e?.name === "string" ? e.name : "",
      purchaseDate: dateOrNull(e?.purchaseDate),
      soldDate: dateOrNull(e?.soldDate),
      purchasePrice: num(e?.purchasePrice),
      tradeInValue: num(e?.tradeInValue),
      negativeEquity: num(e?.negativeEquity),
      notes: typeof e?.notes === "string" ? e.notes : "",
    }));
  } catch {
    return [];
  }
}

// The Projects list — one JSON row, see projects.ts. No row yet means nothing's
// been saved, so the six starters show. Null means the row couldn't be read
// right now, which the page says rather than showing the starters as if they
// were his.
export const PROJECTS_KEY = "projects";

export async function getProjects(): Promise<Project[] | null> {
  const c = client();
  if (!c) return STARTER_PROJECTS;
  const { data, error } = await c
    .from("settings")
    .select("value")
    .eq("key", PROJECTS_KEY)
    .maybeSingle();
  if (error) return null;
  if (!data?.value) return STARTER_PROJECTS;
  try {
    return parseProjects(JSON.parse(String(data.value)));
  } catch {
    return null;
  }
}

// The home screen's to-do list — one JSON row, see todos.ts. Null means the row
// couldn't be read right now, so the card can say so instead of showing an
// empty list as if everything were done.
export const TODOS_KEY = "todos";

export async function getTodos(): Promise<Todo[] | null> {
  const c = client();
  if (!c) return [];
  const { data, error } = await c
    .from("settings")
    .select("value")
    .eq("key", TODOS_KEY)
    .maybeSingle();
  if (error) return null;
  if (!data?.value) return [];
  try {
    return parseTodos(JSON.parse(String(data.value)));
  } catch {
    return null;
  }
}

// Jamie's situation and Claude's read on it — see homePlan.ts.
export const HOME_PLAN_KEY = "home_plan";

export async function getHomePlan(): Promise<HomePlan> {
  const empty: HomePlan = { profile: EMPTY_PROFILE, analysis: null, analyzedAt: null };
  const c = client();
  if (!c) return empty;
  const { data, error } = await c
    .from("settings")
    .select("value")
    .eq("key", HOME_PLAN_KEY)
    .maybeSingle();
  if (error || !data?.value) return empty;
  try {
    return parseHomePlan(JSON.parse(String(data.value)));
  } catch {
    return empty;
  }
}

// Jamie's calendar feed link — see calendar.ts. Server-side only: it's a
// private address, so pages get "connected or not", never the link itself.
export const CALENDAR_LINK_KEY = "calendar_ics_link";

export async function getCalendarLink(): Promise<string | null> {
  const c = client();
  if (!c) return null;
  const { data, error } = await c
    .from("settings")
    .select("value")
    .eq("key", CALENDAR_LINK_KEY)
    .maybeSingle();
  if (error || !data?.value) return null;
  return String(data.value).trim() || null;
}

export async function getDivorce(): Promise<Divorce> {
  const c = client();
  if (!c) return sampleDivorce;
  const { data, error } = await c
    .from("divorce_details")
    .select("*")
    .limit(1)
    .maybeSingle();
  if (error || !data) return sampleDivorce;
  return {
    support: {
      amount: Number(data.support_amount),
      nextDate: data.support_next_date ?? "",
      paidThisMonth: Boolean(data.support_paid_this_month),
    },
    split: Array.isArray(data.split) ? data.split : [],
    benefits: Array.isArray(data.benefits) ? data.benefits : [],
    keyDates: Array.isArray(data.key_dates) ? data.key_dates : [],
    documentsCount: Number(data.documents_count),
  };
}

// ── Jamie's PIN ───────────────────────────────────────────────────────────────
// Kept as two rows in the existing key/value `settings` table, so there's no
// setup SQL and no environment variable: Chris sets Jamie's PIN from the
// Settings screen on his phone and it's live straight away.
//
// `jamie_pin` holds the HMAC of the PIN, never the digits — see pinHash() in
// auth.ts. `jamie_pin_lock` is the brute-force guard: four digits is only
// 10,000 guesses, so after PIN_TRIES wrong ones in a row the PIN stops working
// for PIN_LOCK_MINUTES. Chris's own password is unaffected, so a locked-out
// Jamie never locks Chris out of fixing it.
export const JAMIE_PIN_KEY = "jamie_pin";
export const PIN_LOCK_KEY = "jamie_pin_lock";
export const PIN_TRIES = 5;
export const PIN_LOCK_MINUTES = 15;

export async function getJamiePinHash(): Promise<string | null> {
  const c = client();
  if (!c) return null;
  const { data, error } = await c
    .from("settings")
    .select("value")
    .eq("key", JAMIE_PIN_KEY)
    .maybeSingle();
  if (error || !data?.value) return null;
  const value = String(data.value).trim();
  return value || null;
}

export async function saveJamiePinHash(hash: string): Promise<string | null> {
  const c = client();
  if (!c) return "The database isn't connected.";
  const { error } = await c
    .from("settings")
    .upsert({ key: JAMIE_PIN_KEY, value: hash }, { onConflict: "key" });
  return error ? error.message : null;
}

/** `until` is a millisecond timestamp; 0 means "not locked". */
export type PinLock = { fails: number; until: number };

const NO_PIN_LOCK: PinLock = { fails: 0, until: 0 };

export async function getPinLock(): Promise<PinLock> {
  const c = client();
  if (!c) return NO_PIN_LOCK;
  const { data, error } = await c
    .from("settings")
    .select("value")
    .eq("key", PIN_LOCK_KEY)
    .maybeSingle();
  if (error || !data?.value) return NO_PIN_LOCK;
  try {
    const parsed = JSON.parse(String(data.value));
    const fails = Number(parsed?.fails);
    const until = Number(parsed?.until);
    return {
      fails: Number.isFinite(fails) && fails > 0 ? fails : 0,
      until: Number.isFinite(until) && until > 0 ? until : 0,
    };
  } catch {
    return NO_PIN_LOCK;
  }
}

export async function savePinLock(lock: PinLock): Promise<void> {
  const c = client();
  if (!c) return;
  await c
    .from("settings")
    .upsert({ key: PIN_LOCK_KEY, value: JSON.stringify(lock) }, { onConflict: "key" });
}

// ── Jamie's login log ─────────────────────────────────────────────────────────
// Record one row each time Jamie logs in, and read back the count + recent times
// for the admin-only Activity screen.
export async function recordLogin(): Promise<void> {
  const c = client();
  if (!c) return;
  await c.from("logins").insert({ at: new Date().toISOString() });
}

export type LoginLog = { count: number; recent: string[] };

export async function getLogins(): Promise<LoginLog> {
  const c = client();
  if (!c) return { count: 0, recent: [] };
  const { count } = await c
    .from("logins")
    .select("*", { count: "exact", head: true });
  const { data } = await c
    .from("logins")
    .select("at")
    .order("at", { ascending: false })
    .limit(15);
  return { count: count ?? 0, recent: (data ?? []).map((r) => String(r.at)) };
}

export async function getOwesCharges(): Promise<OwesCharge[]> {
  const c = client();
  if (!c) return sampleOwesChris;
  const { data, error } = await c
    .from("owes_charges")
    .select("*")
    .order("date", { ascending: false });
  if (error || !data || data.length === 0) return sampleOwesChris;
  return data.map((row) => ({
    id: String(row.id),
    description: row.description,
    amount: Number(row.amount),
    date: row.date,
    paid: Boolean(row.paid),
  }));
}

// ── Job vs Business ──────────────────────────────────────────────────────────
export interface JobVsBusiness {
  id: string;
  businessMonthlyIncome: number;
  jobSalaryAnnual: number;
  benefitsValue: number;
  businessHoursPerWeek: number;
  jobHoursPerWeek: number;
}

export async function getJobVsBusiness(): Promise<JobVsBusiness | null> {
  const c = client();
  if (!c) return null;
  const { data, error } = await c
    .from("job_vs_business")
    .select("*")
    .limit(1)
    .maybeSingle();
  if (error || !data) return null;
  return {
    id: String(data.id),
    businessMonthlyIncome: Number(data.business_monthly_income),
    jobSalaryAnnual: Number(data.job_salary_annual),
    benefitsValue: Number(data.benefits_value),
    businessHoursPerWeek: Number(data.business_hours_per_week),
    jobHoursPerWeek: Number(data.job_hours_per_week),
  };
}

export interface ProCon {
  id: string;
  type: "business_pro" | "business_con" | "job_pro" | "job_con";
  text: string;
  sort: number;
}

export async function getProsCons(): Promise<ProCon[]> {
  const c = client();
  if (!c) return [];
  const { data, error } = await c
    .from("business_pros_cons")
    .select("*")
    .order("sort");
  if (error || !data) return [];
  return data.map((row) => ({
    id: String(row.id),
    type: row.type as ProCon["type"],
    text: row.text,
    sort: Number(row.sort),
  }));
}

export interface JobPosting {
  id: string;
  companyName: string;
  roleTitle: string;
  salary: string | null;
  link: string | null;
  status: "Interested" | "Applied" | "Interview" | "Offer" | "Rejected";
  notes: string | null;
  createdAt: string;
}

export async function getJobPostings(): Promise<JobPosting[]> {
  const c = client();
  if (!c) return [];
  const { data, error } = await c
    .from("job_postings")
    .select("*")
    .order("created_at", { ascending: false });
  if (error || !data) return [];
  return data.map((row) => ({
    id: String(row.id),
    companyName: row.company_name,
    roleTitle: row.role_title,
    salary: row.salary,
    link: row.link,
    status: row.status as JobPosting["status"],
    notes: row.notes,
    createdAt: row.created_at,
  }));
}

export interface DecisionEntry {
  id: string;
  entryDate: string;
  notes: string;
  createdAt: string;
}

export async function getDecisionJournal(): Promise<DecisionEntry[]> {
  const c = client();
  if (!c) return [];
  const { data, error } = await c
    .from("decision_journal")
    .select("*")
    .order("entry_date", { ascending: false });
  if (error || !data) return [];
  return data.map((row) => ({
    id: String(row.id),
    entryDate: row.entry_date,
    notes: row.notes,
    createdAt: row.created_at,
  }));
}

// ── Credit history, mirrored from Money App ──────────────────────────────────
// Money App owns the credit-report parsing and the score log. These tables are
// a read-only copy refreshed by syncMoneyAppDebts — nothing here is edited in
// this app.

export interface NegativeFactor {
  name: string;
  kind?: string;
  status?: string;
  balance?: number;
  pastDue?: number;
}

export interface FicoScoreEntry {
  score: number;
  scoredOn: string;
  note: string | null;
  negatives?: NegativeFactor[] | null;
}

// The credit-score history, oldest first so the chart reads left to right.
export async function getFicoHistory(): Promise<FicoScoreEntry[]> {
  const c = client();
  if (!c) return [];

  // Fetch both fico history and credit reports
  const [ficoRes, reportsRes] = await Promise.all([
    c
      .from("moneyapp_fico_history")
      .select("*")
      .order("scored_on", { ascending: true }),
    c
      .from("moneyapp_credit_reports")
      .select("report_date, negatives")
      .order("report_date", { ascending: true }),
  ]);

  if (ficoRes.error || !ficoRes.data) return [];

  // Build a map of report_date -> negatives for quick lookup
  const negativesByDate = new Map<string, NegativeFactor[]>();
  if (!reportsRes.error && reportsRes.data) {
    for (const report of reportsRes.data) {
      if (report.negatives && Array.isArray(report.negatives)) {
        negativesByDate.set(report.report_date, report.negatives as NegativeFactor[]);
      }
    }
  }

  return ficoRes.data.map((row) => ({
    score: Number(row.score),
    scoredOn: row.scored_on,
    note: row.note ?? null,
    negatives: negativesByDate.get(row.scored_on) ?? null,
  }));
}

// A credit account with the extra details the Credit Report page shows —
// account type, when it opened, which day it reports, and any note. All of it
// comes from Money App; a debt entered by hand here simply has none of it.
export interface CreditAccount extends Debt {
  // How the payment history and the report snapshots find this account.
  moneyappDebtId: string | null;
  type: DebtType;
  openedDate: string | null;
  creditReportDay: number | null;
  notes: string | null;
}

export async function getCreditAccounts(): Promise<CreditAccount[]> {
  const c = client();
  if (!c) return [];
  const { data, error } = await c.from("debts").select("*").order("sort");
  if (error || !data) return [];
  return data.map((row) => ({
    id: String(row.id),
    name: row.name,
    balance: Number(row.balance),
    monthly: Number(row.monthly),
    paidPct: Number(row.paid_pct),
    apr: Number(row.apr ?? 0),
    minPayment: Number(row.min_payment ?? row.monthly ?? 0),
    moneyappDebtId: row.moneyapp_debt_id ? String(row.moneyapp_debt_id) : null,
    type: isDebtType(row.debt_type) ? row.debt_type : "other",
    openedDate: row.opened_date ?? null,
    creditReportDay: row.credit_report_day != null ? Number(row.credit_report_day) : null,
    notes: row.notes ?? null,
  }));
}

// Every report Money App has parsed, newest first.
export async function getCreditReports(): Promise<ReportSnapshot[]> {
  const c = client();
  if (!c) return [];
  const { data, error } = await c
    .from("moneyapp_credit_reports")
    .select("*")
    .order("report_date", { ascending: false });
  if (error || !data) return [];
  return data.map((row) => ({
    date: row.report_date,
    score: row.score != null ? Number(row.score) : null,
    reasons: (row.reasons as ReportSnapshot["reasons"]) ?? null,
    negatives: (row.negatives as ReportSnapshot["negatives"]) ?? [],
    summary: (row.summary as ReportSnapshot["summary"]) ?? null,
    inquiries: (row.inquiries as ReportSnapshot["inquiries"]) ?? [],
    reportAccounts: (row.accounts as ReportSnapshot["reportAccounts"]) ?? [],
  }));
}

// The raw per-account balance rows, for the payment-history squares on each
// account. getCreditSnapshots() groups the same rows by report date instead.
export interface DebtSnapshotRow {
  moneyappDebtId: string;
  date: string;
  balance: number;
  missedPayment: boolean;
  note: string | null;
}

export async function getDebtSnapshotRows(): Promise<DebtSnapshotRow[]> {
  const c = client();
  if (!c) return [];
  const { data, error } = await c
    .from("moneyapp_debt_snapshots")
    .select("*")
    .order("snapshot_date", { ascending: false });
  if (error || !data) return [];
  return data.map((row) => ({
    moneyappDebtId: String(row.moneyapp_debt_id),
    date: row.snapshot_date,
    balance: Number(row.balance),
    missedPayment: Boolean(row.missed_payment),
    note: row.note ?? null,
  }));
}

// What Jamie owns, as typed in on Financial Picture (see assets.ts).
export async function getAssets(): Promise<Assets> {
  const c = client();
  if (!c) return DEFAULT_ASSETS;
  const { data } = await c.from("settings").select("value").eq("key", ASSETS_KEY).maybeSingle();
  if (!data?.value) return DEFAULT_ASSETS;
  try {
    return parseAssets(JSON.parse(String(data.value)));
  } catch {
    return DEFAULT_ASSETS;
  }
}
