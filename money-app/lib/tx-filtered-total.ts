// Sum of EVERY transaction matching the current filters — not just the page.
//
// The transactions lists render at most 1,000 rows while the "N txns" badge is
// an exact server count, so a search matching 4,000 rows would show a count the
// visible rows can never add up to. This re-runs the same filtered query asking
// for the amount column alone and totals the full match set.
//
// PostgREST aggregate functions (`amount.sum()`) are disabled on this project —
// the request comes back "Use of aggregate functions is not allowed" — so the
// sum has to be assembled client-side from paged reads. fetchAllRows does the
// paging; past SUM_ROW_CAP we return null and render nothing rather than fire
// dozens of round-trips on every page render.

import { fetchAllRows } from "@/lib/supabase/fetch-all";

export const SUM_ROW_CAP = 10_000;

type PageResult = { data: unknown; error: { message: string } | null };

export async function sumFilteredRows(
  // The page factory fetchAllRows expects. Loosely typed on purpose: callers
  // build their query with a runtime-chosen select string, so supabase-js can't
  // infer a row type for it.
  buildPage: (from: number, to: number) => PromiseLike<PageResult>,
  totalRows: number,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  valueOf: (row: any) => number,
): Promise<number | null> {
  if (totalRows <= 0) return 0;
  if (totalRows > SUM_ROW_CAP) return null;

  const { data, error } = await fetchAllRows<unknown>(
    (from, to) => buildPage(from, to) as PromiseLike<{ data: unknown[] | null; error: { message: string } | null }>,
    { maxRows: totalRows },
  );
  // A partial read would render as a confidently wrong total — show nothing.
  if (error) return null;

  return data.reduce<number>((sum, row) => sum + (valueOf(row) || 0), 0);
}
