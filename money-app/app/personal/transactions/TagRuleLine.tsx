"use client";

// "Always tag <payee> as <tag>" — sits under the Tags chips in the
// transaction popup, the same way "Always file … as …" sits under Category.
// Saving makes a rule that adds these tags to every new transaction from this
// payee (lib/apply-tag-rules.ts, run after each Plaid sync), and tags the
// payee's past transactions that are missing them. Undo and Remove take back
// exactly what the save did.

import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useUndo } from "@/lib/undo-context";
import { getTagRuleStatus, saveQuickTagRule, undoQuickTagRule, type Tag, type TagLink } from "./actions";

function tagSetKey(tags: Tag[]): string {
  return tags.map((t) => t.id).sort().join(",");
}

export function TagRuleLine({
  transactionId,
  payee,
  tags,
}: {
  transactionId: string;
  payee: string;
  tags: Tag[];
}) {
  const router = useRouter();
  const { recordUndo } = useUndo();
  const [isPending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  // Tags an existing rule already adds to this transaction (loaded once).
  const [coveredIds, setCoveredIds] = useState<Set<string>>(new Set());
  // What THIS popup saved, so Remove/Undo can take back exactly that.
  const [saved, setSaved] = useState<{ key: string; ruleId: string | null; added: TagLink[] } | null>(null);

  useEffect(() => {
    let cancelled = false;
    getTagRuleStatus(transactionId)
      .then((res) => {
        if (!cancelled) setCoveredIds(new Set(res.coveredTagIds));
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [transactionId]);

  if (!tags.length || !payee) return null;

  const key = tagSetKey(tags);
  const savedHere = saved?.key === key;
  const coveredByRule = tags.every((t) => coveredIds.has(t.id));
  const isSaved = savedHere || coveredByRule;

  async function undo(ruleId: string | null, added: TagLink[]) {
    const res = await undoQuickTagRule(ruleId, added);
    if (res.error) {
      setError(res.error);
      return;
    }
    setSaved(null);
    // Another rule may still add some of these tags — ask again rather than guess.
    const status = await getTagRuleStatus(transactionId).catch(() => null);
    setCoveredIds(new Set(status?.coveredTagIds ?? []));
    startTransition(() => router.refresh());
  }

  function handleSave() {
    setError(null);
    const tagIds = tags.map((t) => t.id);
    startTransition(async () => {
      const res = await saveQuickTagRule(transactionId, tagIds);
      if (res.error && res.ruleId === undefined) {
        setError(res.error);
        return;
      }
      // "Rule saved, but past transactions weren't tagged" still saved a rule.
      if (res.error) setError(res.error);
      const ruleId = res.ruleId ?? null;
      const added = res.added ?? [];
      setSaved({ key, ruleId, added });
      setCoveredIds((prev) => new Set([...prev, ...tagIds]));
      recordUndo("Auto-tag rule saved", async () => {
        await undo(ruleId, added);
      });
      startTransition(() => router.refresh());
    });
  }

  function handleRemove() {
    if (!saved) return;
    setError(null);
    const { ruleId, added } = saved;
    startTransition(async () => {
      await undo(ruleId, added);
    });
  }

  const pastCount = savedHere ? new Set(saved.added.map((l) => l.transaction_id)).size : 0;

  return (
    <div className="mt-3 pt-3 border-t border-border/40">
      {error && <p className="text-xs text-neg mb-1.5">{error}</p>}
      <div className="flex items-center justify-between gap-3">
        <p className="text-[11px] text-faint leading-snug min-w-0">
          Always tag <span className="font-medium text-muted">{payee}</span> as{" "}
          <span className="font-medium text-muted">{tags.map((t) => t.name).join(", ")}</span>
          {pastCount > 0 && (
            <span className="block text-pos">
              Also tagged {pastCount} past transaction{pastCount === 1 ? "" : "s"}.
            </span>
          )}
        </p>
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            disabled={isPending || isSaved}
            onClick={handleSave}
            className={`px-2.5 py-1 rounded-full text-xs font-semibold transition-colors ${
              isSaved ? "bg-pos/15 text-pos cursor-default" : "text-muted hover:text-foreground hover:bg-card"
            }`}
          >
            {isSaved ? "✓ Rule saved" : isPending ? "Saving…" : "Save rule"}
          </button>
          {savedHere && (
            <button
              type="button"
              disabled={isPending}
              onClick={handleRemove}
              className="px-2 py-1 rounded-full text-xs font-medium text-neg hover:bg-neg/10 transition-colors disabled:opacity-50"
              aria-label="Remove tag rule"
            >
              Remove
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
