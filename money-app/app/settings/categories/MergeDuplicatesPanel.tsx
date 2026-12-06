"use client";

import { useCallback, useState } from "react";
import { useRouter } from "next/navigation";

type Move = { from: string; to: string; rows: number; why: string };
type Option = { category: string; rows: number; inCatalog: boolean };
type Decision = { leaf: string; options: Option[] };
type Plan = {
  distinctCategories?: number;
  moves?: Move[];
  rowsAffected?: number;
  needsDecision?: Decision[];
  // Present instead of a plan when the signed-in account can't see the data.
  mode?: string;
  signedInUserId?: string;
  fix?: string;
};
type ApplyResult = {
  ok?: boolean;
  error?: string;
  totalRows?: number;
  applied?: { from: string; to: string; rows: number }[];
  budgetsDropped?: { table: string; scope: string; category: string; monthly_amount: number | null }[];
  rulesUpdated?: { name: string; from: string; to: string }[];
  customCategoriesDeleted?: string[];
  backup?: { id: string; from: string; to: string }[];
};

const ENDPOINT = "/api/admin/merge-duplicate-categories";

// Duplicate spellings of the same category ("Health:Eyecare" next to
// "Health & Medical:Eye Care") split a category's totals in two, so every
// report reads low for both. This panel previews the merge and applies it.
//
// Two lists, deliberately separated: the automatic ones are spelling variants
// the app already declares a canonical name for, while "needs a decision" is
// same-leaf-different-parent — and those are frequently NOT duplicates at all
// (Pets:Insurance vs Bills & Utilities:Insurance are different things). Those
// default to "leave alone" and only move if you pick a winner.
export function MergeDuplicatesPanel() {
  const router = useRouter();
  const [plan, setPlan] = useState<Plan | null>(null);
  // Scanned on demand, not on mount: it pages through every categorized row,
  // which is wasted work on the many visits here that aren't about duplicates.
  const [loading, setLoading] = useState(false);
  const [applying, setApplying] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<ApplyResult | null>(null);
  // leaf -> winning category name. Absent means "leave this group alone".
  const [winners, setWinners] = useState<Record<string, string>>({});
  // Automatic merges vetoed by name. Some of them re-parent the category
  // ("Fitness:Gym" → "Personal Care:Gym"), which is a taste call.
  const [skipped, setSkipped] = useState<Set<string>>(new Set());

  const loadPlan = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(ENDPOINT, { cache: "no-store" });
      const json = (await res.json()) as Plan & { error?: string };
      if (json.error) setError(json.error);
      setPlan(json);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, []);

  const extras = Object.entries(winners).flatMap(([leaf, to]) => {
    const group = plan?.needsDecision?.find((d) => d.leaf === leaf);
    if (!group) return [];
    return group.options.filter((o) => o.category !== to).map((o) => ({ from: o.category, to }));
  });

  const autoMoves = plan?.moves ?? [];
  const activeMoves = autoMoves.filter((m) => !skipped.has(m.from));
  const extraRows = extras.reduce((s, e) => {
    const group = plan?.needsDecision?.find((d) => d.options.some((o) => o.category === e.from));
    return s + (group?.options.find((o) => o.category === e.from)?.rows ?? 0);
  }, 0);
  const totalRows = activeMoves.reduce((s, m) => s + m.rows, 0) + extraRows;

  const apply = async () => {
    setApplying(true);
    setError(null);
    try {
      const res = await fetch(ENDPOINT, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ extra: extras, skip: [...skipped] }),
      });
      const json = (await res.json()) as ApplyResult & { mode?: string; fix?: string };
      setResult(json);
      // 409 = the session went blind mid-flight and nothing was written.
      if (json.mode) setError(`${json.mode} ${json.fix ?? ""}`);
      else if (json.error) setError(json.error);
      else {
        setWinners({});
        await loadPlan();
        router.refresh();
      }
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setApplying(false);
    }
  };

  // A lookup miss, not a clean result — the session is on the wrong account.
  if (plan?.mode) {
    return (
      <div className="bg-card rounded-2xl border border-border shadow-sm p-5">
        <h2 className="text-sm font-semibold text-foreground">Duplicate categories</h2>
        <p className="text-sm text-neg mt-2">{plan.mode}</p>
        <p className="text-xs text-muted mt-1">
          {plan.fix} Signed in as <code className="text-faint">{plan.signedInUserId}</code>.
        </p>
      </div>
    );
  }

  const scanned = plan !== null;
  const nothingToDo =
    scanned && !loading && autoMoves.length === 0 && (plan?.needsDecision?.length ?? 0) === 0;

  return (
    <div className="bg-card rounded-2xl border border-border shadow-sm overflow-hidden">
      <div className="px-5 py-4 border-b border-border flex items-center justify-between gap-3 flex-wrap">
        <div>
          <h2 className="text-sm font-semibold text-foreground">Duplicate categories</h2>
          <p className="text-xs text-faint mt-0.5">
            {loading
              ? "Checking…"
              : !scanned
              ? "The same category spelled two ways splits its total in two. Check for any."
              : nothingToDo
              ? "No duplicate spellings found."
              : `${activeMoves.length} automatic merge${activeMoves.length === 1 ? "" : "s"} · ${totalRows} transaction${totalRows === 1 ? "" : "s"} affected · ${plan?.distinctCategories ?? 0} categories in use`}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={() => void loadPlan()}
            disabled={loading || applying}
            className="text-xs font-medium px-3 py-1.5 rounded-lg border border-border text-muted hover:bg-surface disabled:opacity-50"
          >
            {scanned ? "Refresh" : "Check for duplicates"}
          </button>
          {scanned && (
            <button
              onClick={() => void apply()}
              disabled={loading || applying || (activeMoves.length === 0 && extras.length === 0)}
              className="text-xs font-semibold px-4 py-1.5 rounded-lg bg-green-600 text-white hover:bg-green-700 disabled:opacity-50"
            >
              {applying ? "Merging…" : `Merge ${totalRows} transaction${totalRows === 1 ? "" : "s"}`}
            </button>
          )}
        </div>
      </div>

      {error && <p className="px-5 py-3 text-sm text-neg">{error}</p>}

      {autoMoves.length > 0 && (
        <div className="px-5 py-4 border-b border-border">
          <p className="text-xs uppercase tracking-wider text-faint mb-1">
            Automatic — same category, different spelling
          </p>
          <p className="text-xs text-muted mb-3">
            Uncheck any you&apos;d rather keep as-is. A few also move the category under a different
            parent, so they change where it lands in reports.
          </p>
          <ul className="space-y-1.5">
            {autoMoves.map((m) => {
              const on = !skipped.has(m.from);
              return (
                <li key={m.from}>
                  <label className="text-sm flex items-baseline gap-2 flex-wrap cursor-pointer">
                    <input
                      type="checkbox"
                      checked={on}
                      onChange={() =>
                        setSkipped((s) => {
                          const next = new Set(s);
                          if (on) next.add(m.from);
                          else next.delete(m.from);
                          return next;
                        })
                      }
                    />
                    <span className={on ? "text-muted line-through" : "text-muted"}>{m.from}</span>
                    <span className="text-faint">→</span>
                    <span className={on ? "font-medium text-foreground" : "text-faint"}>{m.to}</span>
                    <span className="text-xs text-faint">
                      {m.rows} txn{m.rows === 1 ? "" : "s"}
                      {m.from.split(":")[0] !== m.to.split(":")[0] ? " · new parent" : ""}
                    </span>
                  </label>
                </li>
              );
            })}
          </ul>
        </div>
      )}

      {(plan?.needsDecision?.length ?? 0) > 0 && (
        <div className="px-5 py-4">
          <p className="text-xs uppercase tracking-wider text-faint mb-1">Needs a decision</p>
          <p className="text-xs text-muted mb-3">
            Same ending, different parent. Some of these are genuinely different things — leave those
            alone. Pick a winner only where it really is one category spelled two ways.
          </p>
          <div className="space-y-4">
            {(plan?.needsDecision ?? []).map((d) => (
              <div key={d.leaf} className="rounded-xl border border-border p-3">
                <div className="flex flex-wrap gap-x-4 gap-y-2">
                  {d.options.map((o) => (
                    <label key={o.category} className="flex items-center gap-2 text-sm cursor-pointer">
                      <input
                        type="radio"
                        name={`leaf-${d.leaf}`}
                        checked={winners[d.leaf] === o.category}
                        onChange={() => setWinners((w) => ({ ...w, [d.leaf]: o.category }))}
                      />
                      <span className="text-foreground">{o.category}</span>
                      <span className="text-xs text-faint">
                        {o.rows} txn{o.rows === 1 ? "" : "s"}
                        {o.inCatalog ? " · standard name" : ""}
                      </span>
                    </label>
                  ))}
                  <label className="flex items-center gap-2 text-sm cursor-pointer">
                    <input
                      type="radio"
                      name={`leaf-${d.leaf}`}
                      checked={!winners[d.leaf]}
                      onChange={() =>
                        setWinners((w) => {
                          const next = { ...w };
                          delete next[d.leaf];
                          return next;
                        })
                      }
                    />
                    <span className="text-muted">Leave alone</span>
                  </label>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {result?.ok && (
        <div className="px-5 py-4 border-t border-border bg-surface">
          <p className="text-sm font-semibold text-foreground">
            Merged {result.totalRows ?? 0} transaction{result.totalRows === 1 ? "" : "s"}.
          </p>
          <p className="text-xs text-muted mt-1">
            Every touched row is back to un-reviewed so you can see what changed in the normal review
            queue.
          </p>
          {(result.budgetsDropped?.length ?? 0) > 0 && (
            <p className="text-xs text-neg mt-2">
              Two budget lines collapsed into one — check these amounts:{" "}
              {result.budgetsDropped!
                .map((b) => `${b.category} (${b.scope}${b.monthly_amount != null ? `, $${b.monthly_amount}` : ""})`)
                .join(", ")}
            </p>
          )}
          {(result.rulesUpdated?.length ?? 0) > 0 && (
            <p className="text-xs text-muted mt-1">
              Updated {result.rulesUpdated!.length} auto-categorize rule
              {result.rulesUpdated!.length === 1 ? "" : "s"} so the old name can&apos;t come back.
            </p>
          )}
        </div>
      )}
    </div>
  );
}
