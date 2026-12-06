"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import type { DebtAccount } from "@/lib/debt";
import { RefinancePlanner } from "@/components/RefinancePlanner";
import { RefinanceAnalyzer } from "@/components/RefinanceAnalyzer";
import { PlanVersionPicker } from "@/components/PlanVersionPicker";
import { usePlanBookAutosave } from "@/lib/use-plan-book-autosave";
import {
  activePlanOf,
  blankPlan,
  cleanVersionLabel,
  nextVersionLabel,
  planOwnerOf,
  type PlanBook,
  type PlanOwner,
  type RefinancePlan,
} from "@/lib/refinance-plan";

function newVersionId(): string {
  return `v${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

/**
 * Holds the whole Refinance & Payoff page together so one owner selection
 * drives all of it. The planner owns the selection (it's part of the stored
 * plan); everything else on the page reads it from here, so picking
 * "Chris + Joint" never leaves the rate analyzer showing Jamie's cards.
 *
 * It also holds every saved version of the plan. Switching versions remounts
 * the planner on that version's plan, and the whole set saves as one write.
 */
export function RefinanceWorkspace({
  accounts,
  allAccounts,
  initialBook,
  onBookChange,
}: {
  accounts: DebtAccount[];
  /** Every household account, regardless of the Chris Only / Jamie Only
   *  sub-view — passed through so the payoff picker can reach all of it. */
  allAccounts: DebtAccount[];
  initialBook: PlanBook;
  /** Hears every edit, so the simple view opens on the latest plans. */
  onBookChange?: (book: PlanBook) => void;
}) {
  const [book, setBook] = useState<PlanBook>(initialBook);
  const [owners, setOwners] = useState<PlanOwner[]>(activePlanOf(initialBook).owners);
  // Saves a beat after the last change (and right away when the page goes
  // away or the app is backgrounded), so plans follow you between devices.
  const { saveState } = usePlanBookAutosave(book, initialBook);
  useEffect(() => {
    onBookChange?.(book);
  }, [book, onBookChange]);

  const onPlanChange = useCallback((plan: RefinancePlan) => {
    setBook((b) => ({
      ...b,
      versions: b.versions.map((v) => (v.id === b.activeId ? { ...v, plan } : v)),
    }));
  }, []);

  const switchTo = (id: string) => setBook((b) => ({ ...b, activeId: id }));

  const rename = (id: string, label: string) =>
    setBook((b) => ({
      ...b,
      versions: b.versions.map((v) =>
        v.id === id ? { ...v, label: cleanVersionLabel(label, v.label) } : v,
      ),
    }));

  const add = (mode: "blank" | "copy") =>
    setBook((b) => {
      const current = activePlanOf(b);
      const id = newVersionId();
      const currentLabel = b.versions.find((v) => v.id === b.activeId)?.label ?? "";
      const label =
        mode === "copy"
          ? cleanVersionLabel(`${currentLabel} (copy)`, nextVersionLabel(b.versions))
          : nextVersionLabel(b.versions);
      // A blank version keeps "whose debt" and the type skips, so the starting
      // numbers match what you were just looking at — only the plan is cleared.
      const plan: RefinancePlan =
        mode === "copy"
          ? structuredClone(current)
          : {
              ...blankPlan(),
              owners: current.owners,
              skipMortgages: current.skipMortgages,
              skipAutoLoans: current.skipAutoLoans,
              skipHeloc: current.skipHeloc,
            };
      return { activeId: id, versions: [...b.versions, { id, label, plan }] };
    });

  const remove = (id: string) =>
    setBook((b) => {
      if (b.versions.length <= 1) return b;
      const idx = b.versions.findIndex((v) => v.id === id);
      const versions = b.versions.filter((v) => v.id !== id);
      const activeId =
        b.activeId === id ? versions[Math.max(0, idx - 1)].id : b.activeId;
      return { activeId, versions };
    });

  const activePlan = activePlanOf(book);

  // The planner still gets every account — it needs them to offer a checkbox
  // per owner and to say what checking one would add.
  const inScope = useMemo(() => {
    const picked = new Set(owners);
    return accounts.filter((a) => picked.has(planOwnerOf(a.scope, a.secured_by)));
  }, [accounts, owners]);

  return (
    <>
      <PlanVersionPicker
        versions={book.versions}
        activeId={book.activeId}
        onSwitch={switchTo}
        onRename={rename}
        onAdd={add}
        onDelete={remove}
      />
      <RefinancePlanner
        // A fresh planner per version: its seed is that version's plan, and
        // view-only state (Instant payoff, open sections) starts clean.
        key={book.activeId}
        accounts={accounts}
        allAccounts={allAccounts}
        initialPlan={activePlan}
        onOwnersChange={setOwners}
        onPlanChange={onPlanChange}
        saveState={saveState}
      />
      {inScope.length > 0 && <RefinanceAnalyzer accounts={inScope} />}
    </>
  );
}
