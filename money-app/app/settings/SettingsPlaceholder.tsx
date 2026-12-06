type Props = {
  title: string;
  description: string;
  bullets?: string[];
};

export function SettingsPlaceholder({ title, description, bullets }: Props) {
  return (
    <div className="p-6 sm:p-8 max-w-7xl mx-auto">
      <div className="mb-6">
        <h2 className="text-2xl font-bold text-foreground">{title}</h2>
        <p className="text-sm text-muted mt-0.5">{description}</p>
      </div>

      <div className="rounded-2xl border border-dashed border-ring bg-card p-8">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-lg bg-accent/10 flex items-center justify-center shrink-0">
            <svg className="w-5 h-5 text-accent" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
                d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
            </svg>
          </div>
          <div className="min-w-0">
            <p className="font-semibold text-foreground">Coming soon</p>
            <p className="text-sm text-muted mt-1">
              This page is reserved. We&apos;ll wire it up next.
            </p>
            {bullets && bullets.length > 0 && (
              <ul className="mt-3 text-sm text-muted list-disc pl-5 space-y-1">
                {bullets.map((b) => (
                  <li key={b}>{b}</li>
                ))}
              </ul>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}