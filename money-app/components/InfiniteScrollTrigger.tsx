"use client";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useRef, useTransition } from "react";

const DEFAULT_BATCH_SIZE = 75;

/**
 * Sentinel row that grows the `limit` query param as it scrolls into view,
 * driving server-rendered infinite scroll. `basePath` is the route to
 * re-request (defaults to the personal transactions page); `batchSize` must
 * match the page's own batch/page size so each pull-down loads one more batch.
 */
export function InfiniteScrollTrigger({
  hasMore,
  basePath = "/personal/transactions",
  batchSize = DEFAULT_BATCH_SIZE,
}: {
  hasMore: boolean;
  basePath?: string;
  batchSize?: number;
}) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const sentinelRef = useRef<HTMLDivElement>(null);
  const triggered = useRef(false);
  const [, startTransition] = useTransition();

  // Re-arm the guard only after a load actually completes (the URL's limit
  // changes), not on every render — otherwise an unrelated re-render could
  // re-fire the loader while the sentinel is still in view and skip a batch.
  useEffect(() => {
    triggered.current = false;
  }, [searchParams]);

  useEffect(() => {
    if (!hasMore || !sentinelRef.current) return;
    const el = sentinelRef.current;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry?.isIntersecting && !triggered.current) {
          triggered.current = true;
          const cur = Number(searchParams.get("limit") ?? batchSize);
          const params = new URLSearchParams(searchParams.toString());
          params.set("limit", String(cur + batchSize));
          // Wrap in a transition so React keeps the already-rendered list mounted
          // while the bigger batch loads, instead of swapping in the route-level
          // loading.tsx skeleton. This app scrolls inside <main> (not window), so
          // when that short skeleton replaces the tall list the scroll container
          // collapses and the browser clamps scrollTop to 0 — throwing the user
          // to the top mid-scroll. A transition avoids the fallback entirely, so
          // the scroll position is preserved. (scroll:false alone can't fix this;
          // it only guards window scroll, which isn't the one that moves here.)
          startTransition(() => {
            router.replace(`${basePath}?${params.toString()}`, { scroll: false });
          });
        }
      },
      { rootMargin: "300px" },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [hasMore, searchParams, router, basePath, batchSize]);

  return (
    <div ref={sentinelRef} className="py-3 text-center text-[11px] text-faint">
      {hasMore ? "Loading more…" : ""}
    </div>
  );
}
