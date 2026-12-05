"use client";

// Remembers the way Jamie came, so a page reached from another one can offer a
// quick way back (Chris, 2026-12-05: "When I clicked from the financial
// overview to the credit report, there's no back link to quickly go back").
// The app often runs full-screen from the home screen, with no browser Back.
//
// A small stack of the pages walked through, kept in sessionStorage so a
// reload keeps it and a new tab starts clean. The tabs in the bottom bar (and
// Home) are where a walk starts: landing on one clears the stack, so a tab
// never shows a back button, and a page opened from a tab goes back to it.
//
// Going back to the page on top of the stack takes it off. When that happened
// through the browser's own history (Back, a swipe, router.back), history and
// the stack still agree and the next Back can use history too, which keeps
// the scroll position; when it happened through a link, the button navigates
// to the page instead.

import { useEffect, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { pageByKey, type PageKey } from "@/lib/pages";

const KEY = "jm-nav";
const EVENT = "jm-nav-change";
// Never offered as "back": signing in isn't a page to return to.
const SKIP = ["/login", "/logout"];

type NavState = {
  /** The page the stack was last updated for. */
  cur: string | null;
  /** Pages walked through before `cur`, oldest first. */
  stack: string[];
  /** True when the browser's previous history entry is the stack's top. */
  viaHistory: boolean;
};

function read(): NavState {
  try {
    const v = JSON.parse(sessionStorage.getItem(KEY) ?? "null") as NavState | null;
    if (v && Array.isArray(v.stack)) return v;
  } catch {
    // Private mode or a mangled value: start over.
  }
  return { cur: null, stack: [], viaHistory: true };
}

function write(s: NavState) {
  try {
    sessionStorage.setItem(KEY, JSON.stringify(s));
  } catch {
    // Storage full or off: the button just won't show.
  }
  window.dispatchEvent(new Event(EVENT));
}

// Set by the browser's popstate, which fires before Next swaps the page.
let popped = false;

export default function NavTracker({ tabs }: { tabs: PageKey[] }) {
  const pathname = usePathname();
  // Home and the tab pages, as one string so the effect below can depend on it.
  const rootKey = ["/", ...tabs.map((k) => pageByKey(k)?.href ?? "")].join("|");

  useEffect(() => {
    const onPop = () => {
      popped = true;
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  useEffect(() => {
    if (!pathname) return;
    const wasPop = popped;
    popped = false;
    const s = read();
    if (s.cur === pathname) return; // a reload, or nothing moved
    if (s.cur === null || rootKey.split("|").includes(pathname) || SKIP.some((p) => pathname.startsWith(p))) {
      write({ cur: pathname, stack: [], viaHistory: true });
      return;
    }
    if (s.stack.at(-1) === pathname) {
      write({ cur: pathname, stack: s.stack.slice(0, -1), viaHistory: wasPop });
      return;
    }
    const from = SKIP.some((p) => s.cur!.startsWith(p)) ? [] : [s.cur];
    write({ cur: pathname, stack: [...s.stack, ...from].slice(-30), viaHistory: true });
  }, [pathname, rootKey]);

  return null;
}

/**
 * Where this page's back button goes, or null when there's nowhere to go back
 * to (opened directly, or a tab). `back()` uses the browser's history when it
 * agrees with the stack, so the page below comes back where it was scrolled.
 */
export function useBackTarget(): { href: string; back: () => void } | null {
  const pathname = usePathname();
  const router = useRouter();
  const [state, setState] = useState<NavState | null>(null);

  useEffect(() => {
    const sync = () => setState(read());
    sync();
    window.addEventListener(EVENT, sync);
    return () => window.removeEventListener(EVENT, sync);
  }, []);

  if (!state || state.cur !== pathname) return null;
  const href = state.stack.at(-1);
  if (!href) return null;
  return {
    href,
    back: () => (state.viaHistory ? router.back() : router.push(href)),
  };
}
