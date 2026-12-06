"use client";

import { useEffect, useRef } from "react";

/**
 * Runs `fn` on mount and then every `intervalMs` — but ONLY while the tab is
 * actually visible.
 *
 * A plain setInterval keeps firing in a background tab forever. Money App is
 * typically left open in a pinned tab all day, so three separate 60s pollers
 * were making ~180 requests an hour around the clock whether or not anyone was
 * looking. Egress, not storage, is this project's binding Supabase limit (the
 * database is only ~22 MB), so that idle chatter was real money.
 *
 * Coming back to the tab fires `fn` immediately rather than waiting out the
 * remainder of an interval, so a stale tab refreshes the moment you return.
 */
export function useVisiblePoll(
  fn: () => void | Promise<void>,
  intervalMs: number,
  deps: readonly unknown[] = [],
) {
  // Hold the latest callback so a re-render doesn't restart the timer (which
  // would fire an extra request every time the parent re-renders).
  const saved = useRef(fn);
  useEffect(() => {
    saved.current = fn;
  });

  useEffect(() => {
    let timer: ReturnType<typeof setInterval> | null = null;
    const run = () => void saved.current();

    const start = () => {
      if (timer === null) timer = setInterval(run, intervalMs);
    };
    const stop = () => {
      if (timer !== null) {
        clearInterval(timer);
        timer = null;
      }
    };

    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") {
        run();
        start();
      } else {
        stop();
      }
    };

    run();
    if (document.visibilityState === "visible") start();
    document.addEventListener("visibilitychange", onVisibilityChange);

    return () => {
      stop();
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [intervalMs, ...deps]);
}
