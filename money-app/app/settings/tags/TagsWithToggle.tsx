"use client";

import { TagsList } from "./TagsList";
import type { Tag } from "@/app/personal/transactions/actions";

// Personal-only copy: no Business tags, so no Personal / Business switch.
export function TagsWithToggle({
  personalTags,
  personalCounts,
}: {
  personalTags: Tag[];
  personalCounts: Record<string, number>;
  businessTags?: Tag[];
  businessCounts?: Record<string, number>;
}) {
  return (
    <div className="space-y-6">
      <TagsList tags={personalTags} usageCounts={personalCounts} side="personal" />
    </div>
  );
}
