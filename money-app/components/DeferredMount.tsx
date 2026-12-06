"use client";

import { startTransition, useEffect, useRef, useState, type ReactNode } from "react";

/**
 * Renders `children` only once the wrapper scrolls within `rootMargin` of the
 * viewport, then keeps them mounted. Built for chart-heavy dashboards: instead
 * of hydrating a dozen recharts SVGs in one synchronous burst on load (which
 * blocks the main thread for seconds and makes the page feel frozen while you
 * try to scroll), each section mounts lazily as it nears the screen.
 *
 * While deferred we reserve `placeholderHeight` so the scrollbar doesn't jump
 * as sections fill in. A generous rootMargin means content mounts a screenful
 * ahead of the scroll, so there's no visible pop-in.
 */
export function DeferredMount({
  children,
  placeholderHeight = 200,
  rootMargin = "1600px",
}: {
  children: ReactNode;
  placeholderHeight?: number;
  rootMargin?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [shown, setShown] = useState(false);

  useEffect(() => {
    if (shown) return;
    const el = ref.current;
    // No element or no IntersectionObserver support → render immediately.
    if (!el || typeof IntersectionObserver === "undefined") {
      setShown(true);
      return;
    }
    // Use the nearest <main> as the observation root so that rootMargin
    // actually expands the scroll container's visible area (not the browser
    // viewport, which is clipped by <main>'s overflow boundary and makes the
    // margin ineffective). Without this, content mounts exactly as it enters
    // view instead of 1600px ahead, causing layout shifts mid-scroll that
    // exhaust scroll anchoring and snap the page toward the top.
    // startTransition defers the state update so chart hydration cannot block
    // scroll events — the page stays responsive even as recharts SVGs initialize.
    const root = el.closest("main") ?? null;
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          startTransition(() => setShown(true));
          io.disconnect();
        }
      },
      { root, rootMargin },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [shown, rootMargin]);

  if (shown) return <>{children}</>;

  return <div ref={ref} style={{ minHeight: placeholderHeight }} aria-hidden="true" />;
}
