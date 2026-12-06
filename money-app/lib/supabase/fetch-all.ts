// PostgREST caps EVERY response at 1,000 rows, no matter what `.limit(N)` asks
// for. It does not error and it does not warn — the array just comes back
// short. Combined with `.order("date", { ascending: false })` the rows that get
// dropped are always the OLDEST ones, so the symptom reads as "my early-year
// transactions are missing" rather than as a bug.
//
// This bit the Personal dashboard on 08/15/2026: the main transaction query
// asked for `.limit(8000)`, received 1,000, and silently lost everything before
// 2026-04-17. "Current Year" income rendered $51,899 instead of $86,081, with
// January and February reading $0.
//
// Use `fetchAllRows` for any query that can legitimately match more than 1,000
// rows. Pass a factory, not a query: PostgREST builders are thenable and
// single-use, so each page needs a freshly built query.
//
// IMPORTANT: the factory must apply a DETERMINISTIC sort. Paging with `.range()`
// issues one independent query per page, and Postgres gives no stable ordering
// for rows that tie on the sort key — so ordering by `date` alone lets a row
// land on both sides of a page boundary (duplicated) or neither (dropped). Always
// break ties on a unique column, e.g.
// `.order("date", { ascending: false }).order("id", { ascending: false })`.

/** PostgREST's hard per-response row cap. */
export const POSTGREST_MAX_ROWS = 1000;

type PageResult<T> = { data: T[] | null; error: { message: string } | null };

/**
 * Read every row a query matches by paging through it in ≤1000-row requests.
 *
 * Returns the same `{ data, error }` shape as a Supabase query so it can be
 * dropped straight into an existing `Promise.all` destructure. On error the rows
 * gathered so far are returned alongside it — callers that treat a partial read
 * as fatal should check `error` before using `data`.
 *
 * The first page goes out ALONE, and only a full first page fans out to
 * `concurrency` pages at a time. Most queries this is used for are "could pass
 * 1,000 one day" reads that today return a few hundred rows, and fanning those
 * out 4-wide from the start sent three empty pages for every real one. On
 * 11/30/2026 opening the Personal overview fired 81 requests at once, 40 of
 * them empty; the database only takes ~10 at a time, so on the first open of
 * the day the whole burst queued for 3-4 seconds (the same burst a few seconds
 * later took ~0.4 s). The empty pages alone were half that queue.
 *
 * Past the first page, pages are requested `concurrency` at a time rather than
 * one after another: reading the 9,705-row transactions table measured
 * 3,323 ms sequentially vs 705 ms at 4-wide (4.7x). A caller that knows its
 * query always runs to several pages passes `expectMany` to skip the lone
 * first page and go wide straight away.
 */
export async function fetchAllRows<T>(
  buildPage: (from: number, to: number) => PromiseLike<PageResult<T>>,
  opts?: { pageSize?: number; maxRows?: number; concurrency?: number; expectMany?: boolean },
): Promise<{ data: T[]; error: { message: string } | null }> {
  const pageSize = Math.min(opts?.pageSize ?? POSTGREST_MAX_ROWS, POSTGREST_MAX_ROWS);
  const maxRows = opts?.maxRows ?? Number.POSITIVE_INFINITY;
  const concurrency = Math.max(1, opts?.concurrency ?? 4);
  const rows: T[] = [];

  let start = 0;
  if (!opts?.expectMany) {
    const want = Math.min(pageSize, maxRows);
    if (want <= 0) return { data: rows, error: null };
    const { data, error } = await buildPage(0, want - 1);
    if (error) return { data: rows, error };
    const page = data ?? [];
    rows.push(...page);
    if (page.length < want) return { data: rows, error: null };
    start = want;
  }

  for (let base = start; base < maxRows; ) {
    const batch: Array<{ from: number; want: number }> = [];
    for (let i = 0; i < concurrency; i++) {
      const from = base + i * pageSize;
      if (from >= maxRows) break;
      batch.push({ from, want: Math.min(pageSize, maxRows - from) });
    }
    if (batch.length === 0) break;

    const results = await Promise.all(batch.map((b) => buildPage(b.from, b.from + b.want - 1)));

    // Collect in page order so the caller's sort survives. Stop at the first
    // short page: the query is ordered and the ranges are disjoint, so every
    // later page in this batch is necessarily empty.
    let reachedEnd = false;
    for (let i = 0; i < results.length; i++) {
      const { data, error } = results[i]!;
      if (error) return { data: rows, error };
      const page = data ?? [];
      rows.push(...page);
      if (page.length < batch[i]!.want) {
        reachedEnd = true;
        break;
      }
    }
    if (reachedEnd) break;
    base += batch.length * pageSize;
  }

  return { data: rows, error: null };
}
