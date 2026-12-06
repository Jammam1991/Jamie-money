// Server-side phase timing for one page render, surfaced by `?perf=1`.
//
// Why this exists: neither the production database nor Vercel's logs are
// reachable from a dev machine on this project (see AGENTS.md and
// project_production_url), so the only way to reason about a server page's cost
// has been to read its code and guess — which is how the wrong thing gets
// optimised. This puts the real per-phase numbers on the screen.
//
// The clock lives in here rather than in the page because `Date.now()` inside a
// component body is an impure call during render, which the react-hooks lint
// rule correctly rejects. Timing a render is a deliberate exception, and
// keeping it behind a helper makes that explicit instead of scattering
// eslint-disable comments through the page.

export type PerfMark = { label: string; ms: number };

export type PerfMarks = {
  /** Record that `label` completed, at now-minus-start. */
  mark: (label: string) => void;
  /** Mark when `p` settles, without changing what it resolves to. */
  timed: <T>(label: string, p: PromiseLike<T>) => Promise<T>;
  /** Marks in completion order. */
  list: () => PerfMark[];
  /** Total elapsed since the harness was created. */
  total: () => number;
  enabled: boolean;
};

export function createPerfMarks(enabled: boolean): PerfMarks {
  const started = Date.now();
  const marks: PerfMark[] = [];

  const mark = (label: string) => {
    if (enabled) marks.push({ label, ms: Date.now() - started });
  };

  // PromiseLike in, Promise out: Supabase query builders are thenable but are
  // not real Promises.
  const timed = <T,>(label: string, p: PromiseLike<T>): Promise<T> => {
    const wrapped = Promise.resolve(p);
    if (!enabled) return wrapped;
    return wrapped.then(
      (v) => {
        mark(label);
        return v;
      },
      (e) => {
        mark(`${label} ✗`);
        throw e;
      },
    );
  };

  return {
    mark,
    timed,
    list: () => [...marks].sort((a, b) => a.ms - b.ms),
    total: () => Date.now() - started,
    enabled,
  };
}
