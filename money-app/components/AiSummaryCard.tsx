"use client";

import { useState } from "react";

type SummaryData = {
  positives: string[];
  warnings: string[];
  actions: string[];
};

type Props = {
  type: "business" | "personal" | "global" | "debt";
  data: Record<string, unknown>;
};

export function AiSummaryCard({ type, data }: Props) {
  const [summary, setSummary] = useState<SummaryData | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [expanded, setExpanded] = useState(false);

  async function fetchSummary() {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/ai-summary", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ type, data }),
      });
      if (!res.ok) throw new Error("Failed to load summary");
      const json = await res.json();
      setSummary(json);
    } catch {
      setError("Could not load insights. Try refreshing.");
    } finally {
      setLoading(false);
    }
  }

  function toggleExpanded() {
    const next = !expanded;
    setExpanded(next);
    if (next && !summary && !loading) fetchSummary();
  }

  return (
    <div className="bg-card rounded-2xl border border-border shadow-sm overflow-hidden">
      <button
        type="button"
        onClick={toggleExpanded}
        aria-expanded={expanded}
        className={`w-full px-5 py-4 ${expanded ? "border-b border-border" : ""} flex items-center justify-between text-left hover:bg-surface transition-colors`}
      >
        <div className="flex items-center gap-2">
          <div className="w-6 h-6 rounded-lg bg-violet-100 flex items-center justify-center">
            <svg className="w-3.5 h-3.5 text-violet-700" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M9.813 15.904L9 18.75l-.813-2.846a4.5 4.5 0 00-3.09-3.09L2.25 12l2.846-.813a4.5 4.5 0 003.09-3.09L9 5.25l.813 2.846a4.5 4.5 0 003.09 3.09L15.75 12l-2.846.813a4.5 4.5 0 00-3.09 3.09z" />
            </svg>
          </div>
          <h2 className="text-sm font-semibold text-foreground">AI Insights</h2>
        </div>
        <div className="flex items-center gap-2">
          {expanded && (
            <span
              role="button"
              tabIndex={0}
              onClick={(e) => {
                e.stopPropagation();
                if (!loading) fetchSummary();
              }}
              onKeyDown={(e) => {
                if ((e.key === "Enter" || e.key === " ") && !loading) {
                  e.stopPropagation();
                  e.preventDefault();
                  fetchSummary();
                }
              }}
              className="text-xs text-faint hover:text-muted transition-colors disabled:opacity-40 cursor-pointer"
              title="Refresh insights"
            >
              <svg className={`w-4 h-4 ${loading ? "animate-spin" : ""}`} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M16.023 9.348h4.992v-.001M2.985 19.644v-4.992m0 0h4.992m-4.993 0l3.181 3.183a8.25 8.25 0 0013.803-3.7M4.031 9.865a8.25 8.25 0 0113.803-3.7l3.181 3.182m0-4.991v4.99" />
              </svg>
            </span>
          )}
          <svg
            className={`w-4 h-4 text-faint transition-transform ${expanded ? "rotate-180" : ""}`}
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth={2}
          >
            <path strokeLinecap="round" strokeLinejoin="round" d="M19.5 8.25l-7.5 7.5-7.5-7.5" />
          </svg>
        </div>
      </button>

      {expanded && (
      <div className="px-5 py-4">
        {loading && (
          <div className="space-y-2.5">
            {[100, 80, 90, 75, 85].map((w, i) => (
              <div key={i} className="flex items-center gap-2.5">
                <div className="w-3 h-3 rounded-full bg-surface shrink-0 animate-pulse" />
                <div className={`h-3 rounded-full bg-surface animate-pulse`} style={{ width: `${w}%` }} />
              </div>
            ))}
          </div>
        )}

        {error && !loading && (
          <p className="text-sm text-faint text-center py-2">{error}</p>
        )}

        {summary && !loading && (
          <div className="space-y-4">
            {summary.positives.length > 0 && (
              <div className="space-y-1.5">
                {summary.positives.map((b, i) => (
                  <div key={i} className="flex items-start gap-2.5">
                    <span className="mt-0.5 w-4 h-4 rounded-full bg-pos/10 flex items-center justify-center shrink-0">
                      <svg className="w-2.5 h-2.5 text-pos" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={3}>
                        <path strokeLinecap="round" strokeLinejoin="round" d="M4.5 12.75l6 6 9-13.5" />
                      </svg>
                    </span>
                    <p className="text-sm text-foreground leading-snug">{b}</p>
                  </div>
                ))}
              </div>
            )}

            {summary.warnings.length > 0 && (
              <div className="space-y-1.5">
                {summary.warnings.map((b, i) => (
                  <div key={i} className="flex items-start gap-2.5">
                    <span className="mt-0.5 w-4 h-4 rounded-full bg-warn/10 flex items-center justify-center shrink-0">
                      <svg className="w-2.5 h-2.5 text-warn" viewBox="0 0 24 24" fill="currentColor">
                        <path fillRule="evenodd" d="M9.401 3.003c1.155-2 4.043-2 5.197 0l7.355 12.748c1.154 2-.29 4.5-2.599 4.5H4.645c-2.309 0-3.752-2.5-2.598-4.5L9.4 3.003zM12 8.25a.75.75 0 01.75.75v3.75a.75.75 0 01-1.5 0V9a.75.75 0 01.75-.75zm0 8.25a.75.75 0 100-1.5.75.75 0 000 1.5z" clipRule="evenodd" />
                      </svg>
                    </span>
                    <p className="text-sm text-foreground leading-snug">{b}</p>
                  </div>
                ))}
              </div>
            )}

            {summary.actions.length > 0 && (
              <div className="pt-1 border-t border-border space-y-1.5">
                {summary.actions.map((b, i) => (
                  <div key={i} className="flex items-start gap-2.5">
                    <span className="mt-0.5 w-4 h-4 rounded-full bg-violet-50 flex items-center justify-center shrink-0">
                      <svg className="w-2.5 h-2.5 text-violet-700" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.5}>
                        <path strokeLinecap="round" strokeLinejoin="round" d="M13.5 4.5L21 12m0 0l-7.5 7.5M21 12H3" />
                      </svg>
                    </span>
                    <p className="text-sm text-muted leading-snug">{b}</p>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
      )}
    </div>
  );
}