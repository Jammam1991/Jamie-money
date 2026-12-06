"use client";

import { useEffect, useRef, useState } from "react";

type SummaryData = { positives: string[]; warnings: string[]; actions: string[] };
type Props = { type: "business" | "personal" | "global" | "debt"; data: Record<string, unknown> };

export function AiInsightsButton({ type, data }: Props) {
  const [summary, setSummary] = useState<SummaryData | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  // Identifies the input context. When the parent re-renders with different
  // numbers (e.g. user toggled CM → LC on the personal page), this string
  // changes and the cached summary is dropped so the next fetch reflects
  // the new view instead of returning stale insights for the prior profile.
  const dataKey = JSON.stringify({ type, data });
  const lastFetchedKey = useRef<string | null>(null);

  async function fetchSummary() {
    setLoading(true);
    setError(null);
    const fetchedKey = dataKey;
    try {
      const res = await fetch("/api/ai-summary", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ type, data }),
      });
      if (!res.ok) throw new Error();
      const json = (await res.json()) as SummaryData;
      lastFetchedKey.current = fetchedKey;
      setSummary(json);
    } catch {
      setError("Could not load insights.");
    } finally {
      setLoading(false);
    }
  }

  function toggle() {
    const next = !open;
    setOpen(next);
    if (next && !loading && (!summary || lastFetchedKey.current !== dataKey)) {
      fetchSummary();
    }
  }

  // Refetch automatically if the user changes view while the popup is open.
  useEffect(() => {
    if (!open) return;
    if (loading) return;
    if (lastFetchedKey.current === dataKey) return;
    fetchSummary();
    // fetchSummary closes over latest props on every render; depending only
    // on dataKey/open keeps the effect from looping on every state update.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dataKey, open]);

  useEffect(() => {
    if (!open) return;
    function onClickOutside(e: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    }
    document.addEventListener("mousedown", onClickOutside);
    return () => document.removeEventListener("mousedown", onClickOutside);
  }, [open]);

  return (
    <div ref={containerRef} className="relative ml-auto">
      <button
        type="button"
        onClick={toggle}
        title="AI Insights"
        className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-sm font-medium shadow-sm transition-colors ${
          open
            ? "bg-violet-50 border-violet-200 text-violet-700"
            : "bg-card border-border text-muted hover:bg-surface"
        }`}
      >
        <svg
          className={`w-3.5 h-3.5 ${loading ? "animate-pulse text-violet-700" : open ? "text-violet-700" : "text-muted"}`}
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth={2}
        >
          <path strokeLinecap="round" strokeLinejoin="round" d="M9.813 15.904L9 18.75l-.813-2.846a4.5 4.5 0 00-3.09-3.09L2.25 12l2.846-.813a4.5 4.5 0 003.09-3.09L9 5.25l.813 2.846a4.5 4.5 0 003.09 3.09L15.75 12l-2.846.813a4.5 4.5 0 00-3.09 3.09z" />
        </svg>
        <span className="hidden sm:inline text-xs">Insights</span>
      </button>

      {open && (
        <div className="absolute right-0 top-full mt-2 w-80 max-w-[calc(100vw-2rem)] bg-card rounded-xl border border-border shadow-xl z-50 overflow-hidden">
          <div className="px-4 py-3 border-b border-border flex items-center justify-between">
            <div className="flex items-center gap-2">
              <div className="w-5 h-5 rounded-md bg-violet-100 flex items-center justify-center shrink-0">
                <svg className="w-3 h-3 text-violet-700" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M9.813 15.904L9 18.75l-.813-2.846a4.5 4.5 0 00-3.09-3.09L2.25 12l2.846-.813a4.5 4.5 0 003.09-3.09L9 5.25l.813 2.846a4.5 4.5 0 003.09 3.09L15.75 12l-2.846.813a4.5 4.5 0 00-3.09 3.09z" />
                </svg>
              </div>
              <span className="text-sm font-semibold text-foreground">AI Insights</span>
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => { if (!loading) fetchSummary(); }}
                title="Refresh"
                className="p-1 rounded text-faint hover:text-muted transition-colors"
              >
                <svg className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M16.023 9.348h4.992v-.001M2.985 19.644v-4.992m0 0h4.992m-4.993 0l3.181 3.183a8.25 8.25 0 0013.803-3.7M4.031 9.865a8.25 8.25 0 0113.803-3.7l3.181 3.182m0-4.991v4.99" />
                </svg>
              </button>
              <button
                type="button"
                onClick={() => setOpen(false)}
                title="Close"
                className="p-1 rounded text-faint hover:text-muted transition-colors"
              >
                <svg className="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
                </svg>
              </button>
            </div>
          </div>

          <div className="px-4 py-3 max-h-[60vh] overflow-y-auto">
            {loading && (
              <div className="space-y-2.5">
                {[100, 80, 90, 75, 85].map((w, i) => (
                  <div key={i} className="flex items-center gap-2.5">
                    <div className="w-3 h-3 rounded-full bg-surface shrink-0 animate-pulse" />
                    <div className="h-3 rounded-full bg-surface animate-pulse" style={{ width: `${w}%` }} />
                  </div>
                ))}
              </div>
            )}

            {error && !loading && (
              <p className="text-sm text-faint text-center py-2">{error}</p>
            )}

            {summary && !loading && (
              <div className="space-y-3.5">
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
                  <div className="pt-2 border-t border-border space-y-1.5">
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
        </div>
      )}
    </div>
  );
}