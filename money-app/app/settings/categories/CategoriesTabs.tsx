"use client";

import { CategoriesList, type CategoryEntry } from "./CategoriesList";

// Personal-only copy: there is no Business chart of accounts, so this is just
// the personal list (it used to sit behind a Personal / Business switch).
export function CategoriesTabs({
  personalCategories,
  personalTotal,
  savedBucketOrder,
  incomeCategoryNames,
}: {
  personalCategories: CategoryEntry[];
  personalTotal: number;
  savedBucketOrder: string[];
  incomeCategoryNames: Set<string>;
}) {
  return (
    <div className="space-y-6">
      <div className="text-xs text-faint bg-surface border border-border rounded-lg px-4 py-2.5">
        {personalCategories.length} categor{personalCategories.length !== 1 ? "ies" : "y"} across{" "}
        {personalTotal} transactions
      </div>
      <CategoriesList categories={personalCategories} savedBucketOrder={savedBucketOrder} incomeCategoryNames={incomeCategoryNames} />
    </div>
  );
}
