/**
 * Everything a shared-access user sees, for ONE owner and ONE tax year.
 *
 * Read-only by construction: this module only ever selects. It runs on the
 * service key because the guest's own session can't see the owner's rows —
 * which is exactly why `ownerId` must always come from `resolveCpaGuest()` and
 * never from anything the visitor can set (a query string, a form field, a
 * header). Every query below is pinned to that one id.
 *
 * Scope is the business tax picture and nothing else: Schedule C, profit by
 * month, the transactions flagged for review, and the notes and documents from
 * CPA Prep. No personal ledger, no bank balances, no account numbers.
 *
 * The owner narrows it further per guest via `CpaViewSettings`, which this
 * module applies by NOT LOADING what's hidden rather than by hiding it later.
 */

import {
  isYearAllowed,
  yearsForGuest,
  type CpaViewSettings,
} from "@/lib/cpa-access-shared";
import { fetchFedTaggedTxIds, fetchSellerOnlyTxIds } from "@/lib/pnl-lens-scales";
import { fetchAllRows } from "@/lib/supabase/fetch-all";
import { createServiceClient } from "@/lib/supabase/server";
import {
  emptyScheduleCRollup,
  loadScheduleCFor,
  yearOrMonthRange,
  type ScheduleCRollup,
} from "@/lib/tax-actuals-server";
import { TAX_CATEGORIES } from "@/lib/tax-categories";
import { TAX_DOCS_BUCKET, type TaxDocument, type TaxNote } from "@/lib/tax-center-types";

/** How long a document link stays good. Long enough to read, short enough to rot. */
const DOC_URL_TTL_SECONDS = 30 * 60;

export type CpaFlaggedTx = {
  id: string;
  date: string;
  name: string | null;
  memo: string | null;
  amount: number;
  isIncome: boolean;
};

/** One transaction the owner marked as a start-up mistake. */
export type CpaMistake = {
  id: string;
  date: string;
  name: string | null;
  memo: string | null;
  /** What the transaction was for in total. */
  amount: number;
  /** The part of it that was the mistake — the whole thing, or the marked
   *  slice — as its effect on profit: positive for a mistaken cost, negative
   *  for mistaken income. */
  mistakeAmount: number;
  /** True when the entire transaction was the mistake, not just part of it. */
  full: boolean;
  /** Which Schedule C line it's booked to — same wording as "Line by line" on
   *  the P&L, so the two screens never call the same account by two names.
   *  "Uncategorized" when the account behind it has no tax_category set. */
  category: string;
};

/** The profit picture with the mistakes taken back out, and what they were. */
export type CpaMistakeView = {
  /** Schedule C as if the mistakes had never happened. */
  rollup: ScheduleCRollup;
  /** The mistakes themselves, newest first. */
  mistakes: CpaMistake[];
  /** How much better net profit looks once they're removed. */
  profitDifference: number;
};

/**
 * The display cut a caller is asking for — the switches that re-slice the same
 * year without changing what the guest is allowed to see.
 *
 * An object rather than four more positional parameters: these are all
 * optional, three of them are booleans, and a mis-ordered argument list here
 * would silently answer a different question than the one asked.
 */
export type PortalCut = {
  /** Drop grants, depreciation and the "Taxes paid" tree. */
  operational?: boolean;
  /** Narrow to one calendar month (1-12). */
  month?: number;
  /** Start no earlier than this date ("YYYY-MM-DD"). Only ever moves the start
   *  LATER — see `yearOrMonthRange`. The BoxingRX era is the only caller: 2024
   *  in these books is ten months of Montier's pre-acquisition history followed
   *  by five weeks of Chris's, and a caller asking "how has the gym done" wants
   *  the second part only. */
  from?: string;
  /** Drop what's marked "Remove from P&L" — the Seller cut. */
  slim?: boolean;
  /** Drop FED-tagged transactions at the VIEWER's request. Ignored as a way to
   *  show them: the guest's own `hide_fed` tick-box is OR'd in by the caller,
   *  so this can only ever hide more. */
  hideFed?: boolean;
  /** Let `cutDetail.fed` report what the FED tag covers. Only ever set when
   *  the guest's tick-box already lets them see FED — see TaxLoadOptions. */
  fedDetail?: boolean;
};

export type CpaPortalData = {
  /** The year actually loaded — the one asked for, unless it wasn't allowed. */
  year: number;
  /** The exact dates every figure below covers. Usually the whole year, but a
   *  `month` or a `from` narrows it — and a caller summing several of these into
   *  one all-time total needs to be able to SAY what it added up, rather than
   *  assuming January-to-December and captioning a span it never fetched. */
  range: { start: string; end: string };
  /** Years this guest may open, newest first: business activity ∩ allowed_years. */
  years: number[];
  rollup: ScheduleCRollup;
  flagged: CpaFlaggedTx[];
  notes: TaxNote[];
  documents: Array<TaxDocument & { url: string | null }>;
  /** Latest business transaction date in the year — how current the books are. */
  throughDate: string | null;
  ownerEmail: string | null;
  /** Shareholder-loan movement. Null when the guest isn't shown this section —
   *  hidden means never fetched, so there is nothing in the RSC payload. */
  ownerFunding: OwnerFunding | null;
};

async function loadYears(ownerId: string, fallback: number): Promise<number[]> {
  const service = createServiceClient();
  const [{ data: first }, { data: last }] = await Promise.all([
    service
      .from("business_transactions")
      .select("date")
      .eq("user_id", ownerId)
      .order("date", { ascending: true })
      .limit(1),
    service
      .from("business_transactions")
      .select("date")
      .eq("user_id", ownerId)
      .order("date", { ascending: false })
      .limit(1),
  ]);

  const from = Number((first?.[0]?.date as string | undefined)?.slice(0, 4));
  const to = Number((last?.[0]?.date as string | undefined)?.slice(0, 4));
  if (!Number.isFinite(from) || !Number.isFinite(to)) return [fallback];

  const years: number[] = [];
  for (let y = to; y >= from; y--) years.push(y);
  return years;
}

async function loadFlagged(
  ownerId: string,
  year: number,
  hideFed: boolean,
  cut: PortalCut
): Promise<CpaFlaggedTx[]> {
  const service = createServiceClient();
  const { start, end } = yearOrMonthRange(year, cut.month, cut.from);

  const [fedTxIds, sellerOnlyTxIds, { data }] = await Promise.all([
    // Resolved before the rows are shaped: a FED-tagged transaction that is also
    // flagged for review would otherwise walk straight past the figures filter and
    // appear by name in this list — the one thing hiding FED is meant to prevent.
    hideFed ? fetchFedTaggedTxIds(service, ownerId) : Promise.resolve(null),
    // Seller-only rows are never named to a guest: the portal has no Seller lens
    // and its figures don't include them, so listing one by name would be the
    // only place in the product where a hidden transaction surfaced.
    fetchSellerOnlyTxIds(service, ownerId),
    service
      .from("business_transactions")
      .select("id, date, name, memo, amount, business_transaction_lines(classification)")
      .eq("user_id", ownerId)
      .eq("tax_flagged", true)
      .gte("date", start)
      .lte("date", end)
      .order("date", { ascending: false }),
  ]);

  return ((data ?? []) as Array<{
    id: string;
    date: string;
    name: string | null;
    memo: string | null;
    amount: number;
    business_transaction_lines: { classification: string }[] | null;
  }>)
    .filter((t) => !fedTxIds?.has(t.id) && !sellerOnlyTxIds.has(t.id))
    .map((t) => ({
      id: t.id,
      date: t.date,
      name: t.name,
      memo: t.memo,
      amount: Number(t.amount),
      isIncome: (t.business_transaction_lines ?? []).some(
        (l) => l.classification === "income" || l.classification === "other_income"
      ),
    }));
}

/** P&L-relevant classifications, so a transfer leg doesn't count as a mistake. */
const PL_CLASSES = new Set(["income", "expense", "cogs", "other_expense", "other_income"]);

/**
 * The transactions the owner marked as start-up mistakes, for one year.
 *
 * Mirrors `fetchMistakeScales`'s idea of what "marked" means — the whole
 * transaction (`mistake_full`) or a slice of it (`mistake_amount`) — so the list
 * shown to a guest and the figures behind "profit after removing mistakes" can
 * never disagree about which rows they're talking about.
 *
 * `exclusion` rows are skipped because they were never on the P&L to begin with,
 * and FED-tagged rows are skipped whenever the guest's figures already exclude
 * them: naming a transaction the owner chose to hide would undo that.
 */
async function loadMistakes(
  ownerId: string,
  year: number,
  hideFed: boolean,
  cut: PortalCut
): Promise<CpaMistake[]> {
  const service = createServiceClient();
  const { start, end } = yearOrMonthRange(year, cut.month, cut.from);

  type Row = {
    id: string;
    date: string;
    name: string | null;
    memo: string | null;
    amount: number | string | null;
    exclusion: boolean | null;
    mistake_full: boolean | null;
    mistake_amount: number | string | null;
    business_transaction_lines:
      | Array<{
          account_path: string | null;
          classification: string;
          debit: number | string | null;
          credit: number | string | null;
        }>
      | null;
  };

  const [fedTxIds, sellerOnlyTxIds, { data: accounts }, mistakeRows] = await Promise.all([
    hideFed ? fetchFedTaggedTxIds(service, ownerId) : Promise.resolve(null),
    // Same reason as `loadFlagged`: a seller-only row is out of the portal's
    // figures, so it must not appear by name in a list beside them either.
    fetchSellerOnlyTxIds(service, ownerId),
    // The same path → tax_category map the Schedule C roll-up builds, so a
    // mistake and the line it sits on are always called by the same name.
    service.from("business_accounts").select("path, tax_category").eq("user_id", ownerId),
    fetchAllRows((from, to) =>
      service
        .from("business_transactions")
        .select(
          "id, date, name, memo, amount, exclusion, mistake_full, mistake_amount, business_transaction_lines(account_path, classification, debit, credit)"
        )
        .eq("user_id", ownerId)
        .gte("date", start)
        .lte("date", end)
        .or("mistake_full.eq.true,mistake_amount.gt.0")
        .order("date", { ascending: false })
        .order("id", { ascending: true })
        .range(from, to)
    ),
  ]);

  if (mistakeRows.error) {
    throw new Error(`mistake list lookup failed: ${mistakeRows.error.message}`);
  }

  const taxCategoryByPath = new Map<string, string | null>(
    (accounts ?? []).map((a) => [a.path as string, (a.tax_category as string | null) ?? null])
  );
  const labelByCode = new Map(TAX_CATEGORIES.map((c) => [c.code, c.label]));
  const rows = mistakeRows.data as unknown as Row[];

  return rows
    .filter((t) => t.exclusion !== true && !fedTxIds?.has(t.id) && !sellerOnlyTxIds.has(t.id))
    .map((t) => {
      const plLines = (t.business_transaction_lines ?? []).filter((l) =>
        PL_CLASSES.has(l.classification)
      );
      // What taking the mistake out does to profit, signed. Removing any P&L
      // line moves profit by its debit minus credit: a mistaken cost raises it,
      // mistaken income lowers it — so the list sums to the profit difference.
      // Capped at the P&L lines rather than face value, so a charge that was
      // half transfer isn't counted twice over.
      const plTotal = plLines.reduce(
        (s, l) => s + Number(l.debit ?? 0) - Number(l.credit ?? 0),
        0
      );
      const marked = Number(t.mistake_amount ?? 0);
      const full = t.mistake_full === true;
      const partial = Math.sign(plTotal) * Math.min(Math.max(marked, 0), Math.abs(plTotal));

      // A transaction almost always books to one Schedule C line — the largest
      // P&L line stands in on the rare split one, rather than making up a
      // second category nobody asked for.
      const dominant = plLines.reduce<{ path: string | null; abs: number } | null>(
        (best, l) => {
          const abs = Math.abs(Number(l.debit ?? 0) - Number(l.credit ?? 0));
          return !best || abs > best.abs ? { path: l.account_path, abs } : best;
        },
        null
      );
      const code = dominant?.path ? taxCategoryByPath.get(dominant.path) : null;
      const category = (code && labelByCode.get(code)) || "Uncategorized";

      return {
        id: t.id,
        date: t.date,
        name: t.name,
        memo: t.memo,
        amount: Number(t.amount ?? 0),
        mistakeAmount: full ? plTotal : partial,
        full,
        category,
      };
    })
    // A mark that lands entirely on transfer lines costs the P&L nothing, so
    // listing it would only raise a question with no answer behind it.
    .filter((m) => m.mistakeAmount !== 0);
}

/**
 * "What would profit be if we hadn't made those mistakes?" — the roll-up with
 * the mistake dollars taken out, next to the list of what they were.
 *
 * Kept apart from `loadCpaPortalData` because it's a second, heavier pass over
 * the same year: only the callers that offer the button pay for it.
 */
export async function loadCpaMistakeView(
  ownerId: string,
  year: number,
  view: CpaViewSettings,
  actualNetProfit: number,
  cut: PortalCut = {}
): Promise<CpaMistakeView> {
  const service = createServiceClient();
  // The guest's tick-box is the floor; the viewer's own choice can only add to
  // it. Written as an OR in both places so no call path can widen it.
  const hideFed = view.hide_fed || !!cut.hideFed;
  const [rollup, mistakes] = await Promise.all([
    loadScheduleCFor(service, ownerId, year, {
      hideFed,
      fedDetail: cut.fedDetail,
      noMistakes: true,
      operational: cut.operational,
      month: cut.month,
      from: cut.from,
      slim: cut.slim,
    }),
    loadMistakes(ownerId, year, hideFed, cut),
  ]);
  return { rollup, mistakes, profitDifference: rollup.netProfit - actualNetProfit };
}

async function loadNotes(ownerId: string, year: number): Promise<TaxNote[]> {
  const service = createServiceClient();
  // Per-note, not per-side. `side` used to decide this, which was wrong in both
  // directions: a business note can be a private to-do, and a personal one can be
  // exactly the question the accountant needs answered. The owner marks each note
  // instead, and the migration backfilled every existing business note to shared
  // so nothing that was visible yesterday disappeared today.
  const { data } = await service
    .from("tax_notes")
    .select("*")
    .eq("user_id", ownerId)
    .eq("shared_with_cpa", true)
    // A null year is a standing item — it belongs on every year.
    .or(`tax_year.eq.${year},tax_year.is.null`)
    .order("sort_order")
    .order("created_at", { ascending: false });
  return (data ?? []) as TaxNote[];
}

async function loadDocuments(
  ownerId: string,
  year: number
): Promise<Array<TaxDocument & { url: string | null }>> {
  const service = createServiceClient();
  // Sharing is per file, not per side. `side = 'business'` used to stand in for
  // "the accountant may see this", which was wrong in both directions — it hid
  // a Stripe 1099-K filed under a personal section, and it exposed any business
  // file the moment it was uploaded. The owner now says so explicitly.
  const { data } = await service
    .from("tax_documents")
    .select("*")
    .eq("user_id", ownerId)
    .eq("shared_with_cpa", true)
    .or(`tax_year.eq.${year},tax_year.is.null`)
    .order("created_at", { ascending: false });

  const docs = (data ?? []) as TaxDocument[];
  // The bucket is private, so a raw path is useless — hand out short-lived
  // signed links instead, minted per page load.
  return Promise.all(
    docs.map(async (d) => {
      try {
        const { data: signed } = await service.storage
          .from(TAX_DOCS_BUCKET)
          .createSignedUrl(d.file_path, DOC_URL_TTL_SECONDS);
        return { ...d, url: signed?.signedUrl ?? null };
      } catch {
        return { ...d, url: null };
      }
    })
  );
}

async function loadThroughDate(ownerId: string, year: number, cut: PortalCut): Promise<string | null> {
  const service = createServiceClient();
  const { start, end } = yearOrMonthRange(year, cut.month, cut.from);
  const { data } = await service
    .from("business_transactions")
    .select("date")
    .eq("user_id", ownerId)
    .gte("date", start)
    .lte("date", end)
    .order("date", { ascending: false })
    .limit(1);
  return (data?.[0]?.date as string | undefined) ?? null;
}

/**
 * Owner funding for one tax year — the shareholder-loan movement a CPA asks for.
 *
 * Read straight off the `Due to Chris / Chris Advances` lines: a CREDIT is money
 * the owner put in (the business owes him more), a DEBIT is money it paid back.
 * That covers cash he wired AND business costs he paid on a personal card, since
 * both book the same liability — which is exactly why this is the trustworthy
 * number and the personal-side "loans to the gym" category is not.
 *
 * The opening balance is every line dated before the year, so the section can
 * show opening → movement → closing and the closing figure is the real running
 * balance rather than one year in isolation. No date filter is applied to the
 * opening query on purpose: the liability starts at the first entry in the books.
 */
export type OwnerFundingMonth = { month: string; putIn: number; paidBack: number };
export type OwnerFunding = {
  opening: number;
  putIn: number;
  paidBack: number;
  closing: number;
  months: OwnerFundingMonth[];
};

async function loadOwnerFunding(ownerId: string, year: number, cut: PortalCut): Promise<OwnerFunding> {
  const service = createServiceClient();
  const { start, end } = yearOrMonthRange(year, cut.month, cut.from);

  // One read for the whole liability, then split by date in memory. Two range
  // queries would need the same join twice for no gain — this table is small
  // (hundreds of lines, not millions).
  const { data } = await service
    .from("business_transaction_lines")
    .select("debit, credit, account_path, business_transactions!inner(date)")
    .eq("user_id", ownerId)
    .ilike("account_path", "%Due to Chris%");

  const rows = ((data ?? []) as Array<{
    debit: number | null;
    credit: number | null;
    // The embed arrives as an object for a to-one relation and an array for a
    // to-many; PostgREST decides, so accept both rather than guessing.
    business_transactions: { date: string } | { date: string }[] | null;
  }>).flatMap((l) => {
    const rel = l.business_transactions;
    const date = Array.isArray(rel) ? rel[0]?.date : rel?.date;
    if (!date) return [];
    return [{ date, putIn: Number(l.credit ?? 0), paidBack: Number(l.debit ?? 0) }];
  });

  let opening = 0;
  let putIn = 0;
  let paidBack = 0;
  const byMonth = new Map<string, OwnerFundingMonth>();

  for (const r of rows) {
    if (r.date < start) {
      opening += r.putIn - r.paidBack;
      continue;
    }
    if (r.date > end) continue;
    putIn += r.putIn;
    paidBack += r.paidBack;
    const key = r.date.slice(0, 7);
    const m = byMonth.get(key) ?? { month: key, putIn: 0, paidBack: 0 };
    m.putIn += r.putIn;
    m.paidBack += r.paidBack;
    byMonth.set(key, m);
  }

  return {
    opening,
    putIn,
    paidBack,
    closing: opening + putIn - paidBack,
    months: [...byMonth.values()].sort((a, b) => a.month.localeCompare(b.month)),
  };
}

async function loadOwnerEmail(ownerId: string): Promise<string | null> {
  try {
    const { data } = await createServiceClient().auth.admin.getUserById(ownerId);
    return data.user?.email ?? null;
  } catch {
    return null;
  }
}

export async function loadCpaPortalData(
  ownerId: string,
  requestedYear: number,
  view: CpaViewSettings,
  cut: PortalCut = {}
): Promise<CpaPortalData> {
  const service = createServiceClient();
  const hideFed = view.hide_fed || !!cut.hideFed;

  // The year is settled BEFORE anything is queried, and settled here rather than
  // in the pages, so `?year=` can't be typed past the guest's allowed list by any
  // caller — the page, the preview and the CSV route all come through this.
  const available = await loadYears(ownerId, requestedYear);
  const years = yearsForGuest(view, available);
  const year = isYearAllowed(view, requestedYear)
    ? requestedYear
    : (years[0] ?? view.allowed_years?.[0] ?? requestedYear);

  // A hidden section is NOT FETCHED. Loading it and then wrapping the markup in
  // `{show && …}` would still ship every row to the browser inside the RSC
  // payload, where View Source finds it — so "hidden" has to mean the rows never
  // left the database.
  const needsRollup = view.show_headline || view.show_schedule_c || view.show_monthly;

  const [rollup, flagged, notes, documents, throughDate, ownerEmail, ownerFunding] = await Promise.all([
    needsRollup
      ? loadScheduleCFor(service, ownerId, year, { ...cut, hideFed })
      : Promise.resolve(emptyScheduleCRollup(year, { ...cut, hideFed })),
    view.show_flagged ? loadFlagged(ownerId, year, hideFed, cut) : Promise.resolve([]),
    view.show_notes ? loadNotes(ownerId, year) : Promise.resolve([]),
    view.show_documents ? loadDocuments(ownerId, year) : Promise.resolve([]),
    loadThroughDate(ownerId, year, cut),
    loadOwnerEmail(ownerId),
    view.show_owner_funding ? loadOwnerFunding(ownerId, year, cut) : Promise.resolve(null),
  ]);

  return {
    year,
    // Reported from the same helper every query above ran through, so it states
    // what was actually read rather than what was asked for.
    range: yearOrMonthRange(year, cut.month, cut.from),
    years,
    rollup,
    flagged,
    notes,
    documents,
    throughDate,
    ownerEmail,
    ownerFunding,
  };
}
