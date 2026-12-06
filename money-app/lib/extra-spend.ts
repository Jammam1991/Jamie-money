// "Normal" spending is what you spend in a regular month; "Extra" is everything
// that is not part of that rhythm. Used by the Cash Flow chart on all three
// overview pages so the rule is the same everywhere.
//
// A charge of EXTRA_MIN or more is Extra unless one of these says it is a
// regular bill:
//
// 1. Monthly: its category has had a charge of a similar size (at least 60%
//    of it) in 3 or more of the 6 months before it. So rent, the car payment
//    and the HOA stay Normal.
// 2. On a longer schedule: the same payee, in the same category, charged a
//    similar amount (60% to 167% of it) the last two rounds at an even
//    spacing of 2, 3, 4, 6 or 12 months, and charged nothing at all in that
//    category in the months between. So the quarterly Boston property tax
//    and twice-a-year or yearly bills stay Normal. Two rounds are needed so
//    one earlier purchase that happens to line up does not count. The one
//    exception: when the history the page loaded does not reach back to the
//    earlier round (a yearly bill on a page that loads 13 months), one round
//    is enough.
//
// A rental repair, new electronics or furniture fit neither, so they stay
// Extra. Rule 1 tests the category, not the payee: generic payees (Amazon,
// Venmo, Apple) would otherwise make every big purchase look "regular", and
// Zelle memos make a monthly rent payee look new every month; the payee is
// used there only when a row's category has no history. Rule 2 needs the
// payee and the category together: a busy category (Software, Transfers)
// lines up into a fake "every 3 months" by chance, and a busy payee (Amazon)
// never has the empty months between rounds.
//
// Insurance is always Normal: it is a monthly bill, even from a new insurer
// that has no 3-month history yet.

export type SpendRow = { category: string | null; payee: string | null; date: string; amount: number };

export const EXTRA_MIN = 150;
const SIMILAR_SHARE = 0.6;
const LOOKBACK_MONTHS = 6;
const MIN_SIMILAR_MONTHS = 3;
/** Every 2 months, every quarter, 3 times a year, twice a year, once a year. */
const SCHEDULE_GAPS = [2, 3, 4, 6, 12];
const ALWAYS_NORMAL_CATEGORY = /insurance/i;

const norm = (s: string | null | undefined) => (s ?? "").toLowerCase().replace(/[^a-z]+/g, " ").trim();
// "City Of Boston" and "Cityofboston" are the same payee.
const normPayee = (s: string | null | undefined) => norm(s).replace(/ /g, "");
/** "2026-11-04" -> a month number that goes up by 1 each month; NaN when there is no date. */
const monthNo = (date: string | null | undefined) => {
  const m = /^(\d{4})-(\d{2})/.exec(date ?? "");
  return m ? Number(m[1]) * 12 + Number(m[2]) - 1 : NaN;
};

type ByMonth = Map<number, number[]>;

/** Rule 2: one payee's charges in one category came at an even spacing before `ref`. */
function onSchedule(byMonth: ByMonth, ref: number, near: (x: number) => boolean, firstMonth: number) {
  const hit = (mo: number) => (byMonth.get(mo) ?? []).some(near);
  for (const gap of SCHEDULE_GAPS) {
    if (!hit(ref - gap)) continue;
    let quietBetween = true;
    for (let mo = Math.max(ref - 2 * gap + 1, firstMonth); mo < ref && quietBetween; mo++) {
      if (mo !== ref - gap && byMonth.has(mo)) quietBetween = false;
    }
    if (!quietBetween) continue;
    if (hit(ref - 2 * gap) || ref - 2 * gap < firstMonth) return true;
  }
  return false;
}

/** `history` = every outflow (positive amounts) you have on record; `today` is the month used when a row has no date. */
export function makeIsExtra(history: SpendRow[], today: Date) {
  // key -> month -> every charge that month. Keys: "c:<category>", "p:<payee>",
  // and "cp:<category>|<payee>" for one payee in one category (rule 2).
  const charges = new Map<string, ByMonth>();
  const add = (k: string, month: number, amt: number) => {
    let byMonth = charges.get(k);
    if (!byMonth) charges.set(k, (byMonth = new Map()));
    const list = byMonth.get(month);
    if (list) list.push(amt);
    else byMonth.set(month, [amt]);
  };

  // The earliest month the page loaded: rule 2 can't see a round before it.
  let firstMonth = Infinity;
  for (const r of history) {
    if (!(r.amount > 0)) continue;
    const month = monthNo(r.date);
    if (Number.isNaN(month)) continue;
    if (month < firstMonth) firstMonth = month;
    const c = norm(r.category);
    const p = normPayee(r.payee);
    if (c) add(`c:${c}`, month, r.amount);
    if (p) add(`p:${p}`, month, r.amount);
    if (p) add(`cp:${c}|${p}`, month, r.amount);
  }

  const todayMonth = today.getFullYear() * 12 + today.getMonth();

  return (row: { category: string | null; payee: string | null; amount: number; date?: string | null }): boolean => {
    const amt = row.amount;
    if (!(amt >= EXTRA_MIN)) return false;
    if (ALWAYS_NORMAL_CATEGORY.test(row.category ?? "")) return false;
    const c = norm(row.category);
    const p = normPayee(row.payee);
    const byMonth = (c ? charges.get(`c:${c}`) : undefined) ?? (p ? charges.get(`p:${p}`) : undefined);
    if (!byMonth) return true;
    const rowMonth = monthNo(row.date);
    const ref = Number.isNaN(rowMonth) ? todayMonth : rowMonth;

    // Rule 1: monthly.
    let similar = 0;
    for (let i = 1; i <= LOOKBACK_MONTHS; i++) {
      if ((byMonth.get(ref - i) ?? []).some((x) => x >= SIMILAR_SHARE * amt)) similar++;
    }
    if (similar >= MIN_SIMILAR_MONTHS) return false;

    // Rule 2: a longer schedule (quarterly, twice a year, yearly...).
    const samePayee = p ? charges.get(`cp:${c}|${p}`) : undefined;
    const near = (x: number) => x >= SIMILAR_SHARE * amt && x * SIMILAR_SHARE <= amt;
    return !(samePayee && onSchedule(samePayee, ref, near, firstMonth));
  };
}
