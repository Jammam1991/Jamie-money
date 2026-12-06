/** Stands in for the money overview while it loads under the Today section. */
export function OverviewSkeleton() {
  return (
    <div className="flex flex-col gap-4 p-4 sm:p-6 animate-pulse" aria-hidden>
      <div className="h-px w-full" style={{ background: "var(--card-border)" }} />
      <div className="h-4 w-40 rounded" style={{ background: "var(--surface-2)" }} />
      <div className="h-7 w-48 rounded-lg" style={{ background: "var(--card-border)" }} />
      <div className="h-40 w-full rounded-[1.375rem]" style={{ background: "var(--surface-2)" }} />
      <div className="flex flex-col gap-2">
        {[1, 2, 3, 4].map((i) => (
          <div key={i} className="h-12 w-full rounded-lg" style={{ background: "var(--surface-2)" }} />
        ))}
      </div>
    </div>
  );
}
