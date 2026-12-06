"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useVisiblePoll } from "./useVisiblePoll";

// The git SHA baked into THIS bundle at compile time (see next.config.ts). When
// /api/version (served by the latest deployment) reports a different SHA, a
// newer version is live and this loaded page is stale.
const OWN_SHA = process.env.GIT_SHA ?? "local";
const IS_DEV = OWN_SHA === "local";

const POLL_MS = 60_000;

type Change = { sha: string; message: string };

// Global "update available" banner. Polls /api/version to detect a new deploy
// without a reload; clicking it does a hard refresh onto the new build.
export function DeploymentUpdateNotice() {
  const [show, setShow] = useState(false);
  const [changes, setChanges] = useState<Change[]>([]);
  const [showChanges, setShowChanges] = useState(false);
  const popoverRef = useRef<HTMLDivElement>(null);

  // Polls only while the tab is in front, and re-checks the moment the user
  // returns — so a stale tab left open overnight surfaces the banner
  // immediately rather than having polled uselessly all night to do it.
  useVisiblePoll(
    useCallback(async () => {
      if (IS_DEV) return; // no deploys to detect while iterating locally
      try {
        const res = await fetch("/api/version", { cache: "no-store" });
        if (!res.ok) return;
        const data = (await res.json()) as { sha?: string; changes?: Change[] };
        if (data.sha && data.sha !== OWN_SHA) {
          setShow(true);
          setChanges(data.changes ?? []);
        }
      } catch {
        // network blip — try again on the next tick
      }
    }, []),
    POLL_MS,
  );

  // Close the "what's new" popover on an outside click.
  useEffect(() => {
    if (!showChanges) return;
    function onClick(e: MouseEvent) {
      if (popoverRef.current && !popoverRef.current.contains(e.target as Node)) {
        setShowChanges(false);
      }
    }
    document.addEventListener("mousedown", onClick);
    return () => document.removeEventListener("mousedown", onClick);
  }, [showChanges]);

  async function hardRefresh() {
    // Best-effort: drop any cached app shell so the reload pulls the new
    // build's assets rather than a stale cached chunk.
    try {
      if ("caches" in window) {
        const keys = await caches.keys();
        await Promise.all(keys.map((k) => caches.delete(k)));
      }
    } catch {
      // ignore — a plain reload still gets fresh (content-hashed) assets
    }
    window.location.reload();
  }

  if (!show) return null;

  // Only list what shipped after the version THIS tab is running — find our
  // own SHA in the baked-in log and show everything above it (git log is
  // newest-first). If our SHA isn't in the (30-entry) log, this tab has been
  // open long enough that more deploys went out than we kept, so just show
  // the most recent handful instead of nothing.
  const ownIndex = changes.findIndex((c) => c.sha === OWN_SHA);
  const whatsNew = ownIndex >= 0 ? changes.slice(0, ownIndex) : changes.slice(0, 10);

  return (
    // shrink-0: this renders as a sibling of the scroll container in AppShell,
    // not inside it, so it must hold its height instead of being squeezed.
    // Padding is tighter than a normal in-page card because it's now permanent
    // chrome sitting above every page — it shouldn't eat the fold on mobile.
    <div className="shrink-0 px-3 sm:px-6 py-2 sm:py-3">
      <div className="w-full flex items-center gap-2">
        <button
          type="button"
          onClick={hardRefresh}
          className="flex-1 min-w-0 flex items-center justify-between gap-3 rounded-xl border border-accent/40 bg-accent/10 px-4 py-2.5 text-left hover:bg-accent/15 transition-colors"
        >
          <div className="flex items-center gap-3 min-w-0">
            <span className="shrink-0 inline-flex items-center justify-center w-7 h-7 rounded-full bg-accent/20 text-accent">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <polyline points="23 4 23 10 17 10" />
                <path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10" />
              </svg>
            </span>
            <div className="min-w-0">
              <div className="text-sm font-bold text-foreground">
                New update available
              </div>
              <div className="hidden sm:block text-xs text-muted mt-0.5">
                Click to refresh and load the latest version.
              </div>
            </div>
          </div>
          <span className="shrink-0 rounded-lg bg-accent px-3 sm:px-4 py-1.5 sm:py-2 text-sm font-semibold text-white">
            Refresh now →
          </span>
        </button>

        {whatsNew.length > 0 && (
          <div className="relative shrink-0" ref={popoverRef}>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setShowChanges((v) => !v);
              }}
              aria-label="What's new in this update"
              aria-expanded={showChanges}
              className="w-9 h-9 flex items-center justify-center rounded-xl border border-accent/40 bg-accent/10 text-accent hover:bg-accent/15 transition-colors text-sm font-bold"
            >
              i
            </button>
            {showChanges && (
              // z-[65]: the banner is a sibling ABOVE <main>, so this popover
              // hangs down over the page. Page headers sticky at z-50 (budget,
              // both sides) tie with z-50 and win on DOM order — the popover
              // showed only as an 8px sliver in the gap. 65 clears those and
              // the mobile backdrop (z-55) while staying under modals (z-70+).
              <div className="absolute right-0 top-full mt-2 w-72 max-w-[calc(100vw-1.5rem)] rounded-xl border border-border bg-surface shadow-lg p-3 z-[65]">
                <div className="text-xs font-bold text-foreground mb-2">
                  What&apos;s new
                </div>
                <ul className="space-y-1.5">
                  {whatsNew.map((c) => (
                    <li key={c.sha} className="text-xs text-muted flex gap-1.5">
                      <span className="text-accent shrink-0">•</span>
                      <span>{c.message}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
