"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";

/**
 * "‹ Back" to wherever sent you here, when that page passed `?back=<path>`
 * (the Today tab's bill pop-up does). Nothing shows when there's no `back`.
 * Only same-site paths are honoured — never a full web address.
 */
export function BackLink() {
  const back = useSearchParams().get("back");
  if (!back || !back.startsWith("/") || back.startsWith("//")) return null;
  return (
    <Link href={back} className="inline-flex items-center gap-1 text-sm font-semibold text-muted hover:text-foreground">
      <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
      </svg>
      Back
    </Link>
  );
}
