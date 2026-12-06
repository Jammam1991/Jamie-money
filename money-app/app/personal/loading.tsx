export default function PersonalLoading() {
  return (
    <div className="flex flex-col gap-4 p-6 animate-pulse">
      <div className="h-8 w-48 rounded-lg" style={{ background: "var(--card-border)" }} />
      <div className="h-4 w-72 rounded" style={{ background: "var(--surface-2)" }} />
      <div className="flex gap-3 mt-2">
        {[1, 2, 3].map((i) => (
          <div key={i} className="h-24 flex-1 rounded-xl" style={{ background: "var(--surface-2)" }} />
        ))}
      </div>
      <div className="flex flex-col gap-2 mt-2">
        {[1, 2, 3, 4, 5, 6].map((i) => (
          <div key={i} className="h-12 w-full rounded-lg" style={{ background: "var(--surface-2)" }} />
        ))}
      </div>
    </div>
  );
}
