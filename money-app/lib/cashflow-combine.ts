import type { CfAcctProjection, CfTxItem } from "@/components/cashflow/types";

// Merges several BANK accounts into one chronological ledger with a single
// starting balance and a single running total — "do I have enough money
// across these accounts to cover everything coming up".
//
// Deliberately bank-only. A card/LOC's `balance` is what's OWED, not cash on
// hand — summing that in with a checking balance would overstate or
// understate what's actually available, silently giving a wrong answer to
// the "do I have enough" question this view exists to answer. The per-account
// cards already show a card's own owed balance; this view is additive, not a
// replacement.

export type CfCombinedItem = CfTxItem & { sourceName: string };
export type CfCombinedDay = { date: string; items: CfCombinedItem[]; endingBalance: number };
export type CfCombinedMonth = { key: string; label: string; days: CfCombinedDay[]; goesNegative: boolean };

export type CfCombinedProjection = {
  name: string;
  balance: number;
  months: CfCombinedMonth[];
  hasActivity: boolean;
  overallNegative: boolean;
  firstNegativeDate: string | undefined;
  sourceNames: string[];
};

function monthLabel(key: string): string {
  const [y, m] = key.split("-").map(Number);
  return new Date(y, (m ?? 1) - 1, 1)
    .toLocaleDateString("en-US", { month: "long", year: "numeric" })
    .toUpperCase();
}

export function mergeBankAccounts(accts: CfAcctProjection[]): CfCombinedProjection {
  const balance = accts.reduce((sum, a) => sum + a.balance, 0);

  const flat: { date: string; item: CfCombinedItem }[] = [];
  for (const a of accts) {
    for (const day of a.pastDue) {
      for (const item of day.items) {
        flat.push({ date: item.expectedDate ?? day.date, item: { ...item, sourceName: a.name } });
      }
    }
    for (const month of a.months) {
      for (const day of month.days) {
        for (const item of day.items) {
          flat.push({ date: day.date, item: { ...item, sourceName: a.name } });
        }
      }
    }
  }
  flat.sort((x, y) => (x.date < y.date ? -1 : x.date > y.date ? 1 : 0));

  const byDate = new Map<string, CfCombinedItem[]>();
  for (const { date, item } of flat) {
    const arr = byDate.get(date) ?? [];
    arr.push(item);
    byDate.set(date, arr);
  }

  let running = balance;
  const days: CfCombinedDay[] = [];
  for (const date of [...byDate.keys()].sort()) {
    const items = byDate.get(date)!;
    for (const it of items) running += it.amount;
    days.push({ date, items, endingBalance: running });
  }

  const byMonth = new Map<string, CfCombinedDay[]>();
  for (const day of days) {
    const key = day.date.slice(0, 7);
    const arr = byMonth.get(key) ?? [];
    arr.push(day);
    byMonth.set(key, arr);
  }
  const months: CfCombinedMonth[] = [...byMonth.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([key, groupDays]) => ({
      key,
      label: monthLabel(key),
      days: groupDays,
      goesNegative: groupDays.some((d) => d.endingBalance < 0),
    }));

  const negativeDay = days.find((d) => d.endingBalance < 0);

  return {
    name: `${accts.length} accounts combined`,
    balance,
    months,
    hasActivity: days.length > 0,
    overallNegative: !!negativeDay,
    firstNegativeDate: negativeDay?.date,
    sourceNames: accts.map((a) => a.name),
  };
}
