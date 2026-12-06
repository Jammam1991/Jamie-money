// Shared loading skeleton shown the instant a route transition starts, so
// navigating between heavy server pages gives immediate feedback instead of
// freezing on the previous page while its DB queries run. Mirrors the look of
// the section-root loading.tsx files (Personal / Business / Global).
export function PageSkeleton() {
  return (
    <div className="flex flex-col gap-4 p-6 animate-pulse">
      <div className="h-9 w-48 rounded-xl" style={{ background: "var(--card-border)" }} />
      <div className="h-4 w-72 rounded" style={{ background: "var(--surface-2)" }} />
      <div className="flex gap-3 mt-2">
        {[1, 2, 3].map((i) => (
          <div key={i} className="h-28 flex-1 rounded-2xl" style={{ background: "var(--surface-2)" }} />
        ))}
      </div>
      <div className="flex flex-col gap-2 mt-2">
        {[1, 2, 3, 4, 5, 6, 7, 8].map((i) => (
          <div key={i} className="h-12 w-full rounded-xl" style={{ background: "var(--surface-2)" }} />
        ))}
      </div>
    </div>
  );
}
