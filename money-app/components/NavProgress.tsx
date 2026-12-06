"use client";

// A single "the numbers on screen are stale" signal for the whole app.
//
// Every filter on the Overview pages (date range, person tab, All/Operational,
// year) changes a search param, which re-runs the page on the SERVER. Those
// pages are heavy, so there's a real gap between the click and the new numbers
// — and nothing on screen said so. The old values just sat there looking
// current, which is worse than a spinner: Chris compares periods by flipping
// the filter while parked mid-page, so a stale number is a number he might
// actually read and act on.
//
// `router.push` on its own gives no pending signal. Wrapping it in a React
// transition does: `isPending` stays true from the click until the new server
// render commits, which is exactly the window where the screen is lying.
//
// Filters call `navigate()` from `useNavProgress()` instead of `router.push`.
// It defaults to `scroll: false` — every filter in this app must leave the
// scroll position alone (Chris parks on a card and flips periods to compare
// the same figure), so the safe default is the one filters need.

import { createContext, useCallback, useContext, useMemo, useTransition } from "react";
import { useRouter } from "next/navigation";

type NavProgressValue = {
  /** True from a filter click until the new server render commits. */
  isNavigating: boolean;
  /** Push a URL under the shared progress bar. `scroll` defaults to false. */
  navigate: (url: string, opts?: { scroll?: boolean }) => void;
  /** Run any other transition (e.g. a server action) under the same bar. */
  run: (fn: () => void) => void;
};

const NavProgressContext = createContext<NavProgressValue | null>(null);

export function NavProgressProvider({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();

  const navigate = useCallback(
    (url: string, opts?: { scroll?: boolean }) => {
      startTransition(() => {
        router.push(url, { scroll: opts?.scroll ?? false });
      });
    },
    [router],
  );
  const run = useCallback((fn: () => void) => {
    startTransition(fn);
  }, []);

  const value = useMemo<NavProgressValue>(
    () => ({ isNavigating: isPending, navigate, run }),
    [isPending, navigate, run],
  );

  return <NavProgressContext.Provider value={value}>{children}</NavProgressContext.Provider>;
}

/**
 * Read the shared navigation state.
 *
 * Falls back to a component-local transition when used outside the provider,
 * so a control that renders outside AppShell (the bare /cpa pages, a portal)
 * still navigates correctly instead of throwing — it just drives its own
 * pending state rather than the global bar. Hooks are called unconditionally
 * either way.
 */
export function useNavProgress(): NavProgressValue {
  const ctx = useContext(NavProgressContext);
  const router = useRouter();
  const [isPending, startTransition] = useTransition();

  const fallback = useMemo<NavProgressValue>(
    () => ({
      isNavigating: isPending,
      navigate: (url: string, opts?: { scroll?: boolean }) => {
        startTransition(() => {
          router.push(url, { scroll: opts?.scroll ?? false });
        });
      },
      run: (fn: () => void) => startTransition(fn),
    }),
    [isPending, router],
  );

  return ctx ?? fallback;
}

/**
 * The bar itself: a thin indeterminate sweep pinned to the very top of the
 * viewport. Fixed rather than in-flow so it's visible no matter how far down
 * the page Chris is parked, and so it can't shift the layout underneath him.
 *
 * `aria-hidden` on the visual, with a polite live region carrying the actual
 * announcement — a screen reader should hear "Updating…" once, not track a
 * decorative animation.
 */
export function NavProgressBar() {
  const { isNavigating } = useNavProgress();

  return (
    <>
      <div
        aria-hidden="true"
        className={`fixed left-0 right-0 h-0.5 z-[10000] pointer-events-none transition-opacity duration-200 ${
          isNavigating ? "opacity-100" : "opacity-0"
        }`}
        // A 2px line at top:0 would be behind the status bar now.
        style={{ top: "env(safe-area-inset-top)" }}
      >
        {/* Reuses the app's existing indeterminate sweep (globals.css) — the
            same one the Budget page's loading bar uses. */}
        {isNavigating && (
          <div className="h-full w-full overflow-hidden bg-emerald-500/15">
            <div className="h-full w-1/3 rounded-full bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.7)] animate-progress-indeterminate" />
          </div>
        )}
      </div>
      <span className="sr-only" role="status" aria-live="polite">
        {isNavigating ? "Updating figures…" : ""}
      </span>
    </>
  );
}

/**
 * Inline "this control is what's loading" marker, for the filter that was
 * actually clicked. The top bar says the page is busy; this says which control
 * caused it, which matters when several filters sit in the same header.
 */
export function NavPendingDot({ className = "" }: { className?: string }) {
  const { isNavigating } = useNavProgress();
  if (!isNavigating) return null;
  return (
    <span
      aria-hidden="true"
      className={`inline-block w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse shrink-0 ${className}`}
    />
  );
}
