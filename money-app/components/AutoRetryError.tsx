"use client";

import { useEffect, useRef, useState } from "react";

// Shared segment error-boundary UI with bounded automatic recovery.
//
// Most errors that reach this boundary are transient: a momentary
// Vercel↔Supabase blip, a statement timeout, or the device's own connection
// dropping for a moment (Safari reports that as "Load failed", Chrome as
// "Failed to fetch"). Those clear on a simple re-fetch, so instead of dumping
// the user straight to a scary "Something went wrong" screen we retry
// automatically first:
//
//   • Ordinary errors get a couple of quick retries.
//   • Network errors (the request never got an answer) wait for the
//     connection instead: they retry the moment the device reports it's back
//     online or the app comes back to the foreground, and otherwise on a
//     backoff of a few seconds up to ~20s — about a minute in all.
//
// Retries use Next's unstable_retry(), which RE-FETCHES the segment. Plain
// reset() only re-renders what was already loaded, so it can't recover from a
// failed load. If the error keeps recurring we stop and fall back to the manual
// "Try again" button — a persistent failure can never become a reload loop.
const MAX_AUTO_RETRIES = 2;
const RETRY_DELAY_MS = 450;
// Errors that fire within this window of each other are treated as the same
// burst and share one retry budget. A later, unrelated error (past the window)
// starts fresh with the full budget again.
const BURST_WINDOW_MS = 12_000;

// Network errors: one delay per automatic attempt (~52s in all).
const NETWORK_DELAYS_MS = [1_500, 3_000, 6_000, 10_000, 15_000, 20_000];
const NETWORK_WINDOW_MS = 60_000;

const NETWORK_ERROR_RX =
  /load failed|failed to fetch|networkerror|network request failed|fetch failed|network connection was lost|appears to be offline|err_internet_disconnected|err_network_changed/i;

function isNetworkError(error: Error): boolean {
  if (typeof navigator !== "undefined" && navigator.onLine === false) return true;
  return NETWORK_ERROR_RX.test(error?.message ?? "");
}

// Module-level so the counts survive the boundary UNMOUNTING and REMOUNTING,
// which is exactly what Next.js does each time a retry fails again.
let burst = { count: 0, at: 0 };
let netBurst = { count: 0, at: 0 };

type Plan = { kind: "none" } | { kind: "quick" } | { kind: "network"; delay: number };

export function AutoRetryError({
  error,
  reset,
  retry,
  scope,
  title,
}: {
  error: Error & { digest?: string };
  reset: () => void;
  /** Next's unstable_retry — re-fetches and re-renders. Falls back to reset. */
  retry?: () => void;
  scope?: string;
  /** Heading on the manual card. Defaults to "Something went wrong". */
  title?: string;
}) {
  const doRetry = retry ?? reset;

  // Decide once, when the boundary mounts, whether this error gets an automatic
  // retry — and record that decision in the shared budget in the same step. A
  // lazy state initializer runs exactly once per mount, which is the right
  // place for the (impure) clock read that render bodies must avoid.
  const [plan] = useState<Plan>(() => {
    const now = Date.now();
    if (isNetworkError(error)) {
      const prior = now - netBurst.at < NETWORK_WINDOW_MS ? netBurst.count : 0;
      if (prior >= NETWORK_DELAYS_MS.length) return { kind: "none" };
      netBurst = { count: prior + 1, at: now };
      return { kind: "network", delay: NETWORK_DELAYS_MS[prior] };
    }
    const prior = now - burst.at < BURST_WINDOW_MS ? burst.count : 0;
    if (prior >= MAX_AUTO_RETRIES) return { kind: "none" };
    burst = { count: prior + 1, at: now };
    return { kind: "quick" };
  });

  const fired = useRef(false);

  useEffect(() => {
    console.error(`[${scope ?? "app"} error]`, error);
  }, [error, scope]);

  useEffect(() => {
    if (plan.kind === "none") return;
    const fire = () => {
      if (fired.current) return;
      // While the device says it's offline, a retry is pointless — hold off
      // and let the "online" listener fire it as soon as the connection is back.
      if (plan.kind === "network" && navigator.onLine === false) return;
      fired.current = true;
      doRetry();
    };
    const t = setTimeout(fire, plan.kind === "quick" ? RETRY_DELAY_MS : plan.delay);
    if (plan.kind !== "network") return () => clearTimeout(t);

    const onVisible = () => {
      if (document.visibilityState === "visible") fire();
    };
    window.addEventListener("online", fire);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearTimeout(t);
      window.removeEventListener("online", fire);
      document.removeEventListener("visibilitychange", onVisible);
    };
    // Run once per boundary mount; deps intentionally empty.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (plan.kind !== "none") {
    return (
      <div className="p-6">
        <div className="rounded-xl border border-dashed border-border bg-card p-8 text-center space-y-3">
          <div className="mx-auto h-5 w-5 animate-spin rounded-full border-2 border-muted border-t-foreground" />
          <p className="text-xs text-muted">
            {plan.kind === "network" ? "Connection dropped — reconnecting…" : "Reloading…"}
          </p>
        </div>
      </div>
    );
  }

  const network = isNetworkError(error);
  return (
    <div className="p-6">
      <div className="rounded-xl border border-dashed border-destructive/40 bg-card p-8 text-center space-y-3">
        <p className="text-sm font-semibold text-foreground">
          {network ? "Can't reach the server" : (title ?? "Something went wrong")}
        </p>
        <p className="text-xs text-muted">
          {network
            ? "Check your Wi-Fi or cell signal, then try again. Your data is safe."
            : error.message || "An unexpected error occurred. Your data is safe."}
        </p>
        {error.digest && (
          // The digest is the only identifier production exposes for a server
          // error; showing it lets a screenshot be matched to the real error
          // in the Vercel logs (see instrumentation.ts).
          <p className="text-[10px] text-faint tabular-nums">Error code: {error.digest}</p>
        )}
        <button
          onClick={() => {
            // A manual tap starts a fresh automatic budget for the next failure.
            burst = { count: 0, at: 0 };
            netBurst = { count: 0, at: 0 };
            doRetry();
          }}
          className="mt-2 text-xs px-3 py-1.5 rounded-md bg-muted/50 text-foreground hover:bg-muted transition-colors"
        >
          Try again
        </button>
      </div>
    </div>
  );
}
