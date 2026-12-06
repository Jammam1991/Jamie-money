"use client";

// The two client pieces of the card Overview (OverviewHub.tsx).
//
// How a panel opens:
//  - Before hydration (an iPhone can take seconds), a card is a plain link to
//    `#ov-<id>` and the panel shows through CSS `:target`. No JS needed, so the
//    tap is never lost.
//  - Once hydrated, OverviewHubKeys takes over the tap: it adds the history
//    entry with `history.pushState` (which Next patches to carry its router
//    state) and marks the panel `data-open="true"`. A plain `#` link would add
//    an entry WITHOUT Next's state, and Next ignores Back into such an entry:
//    after leaving the page from inside a panel, Back changed the address but
//    left the other page on screen. pushState doesn't touch `:target`, hence the
//    data attribute.
//
// Which panel is open is always read from the address (#ov-<id>), so Back,
// forward and swipe-back simply re-sync it.

import { startTransition, useEffect, useState, type ReactNode } from "react";

const PREFIX = "#ov-";
const CHANGE = "ov-change";

function openFromHash(): string | null {
  const h = window.location.hash;
  return h.startsWith(PREFIX) ? h.slice(PREFIX.length) : null;
}

/** Marks the panel named in the address as open, and every other as closed.
 *  Closed = no attribute, as the server sent it: a panel that streams in later
 *  (the Today tiles) may not be hydrated yet, and React warns about an
 *  attribute it didn't render. */
function sync() {
  const open = openFromHash();
  document.querySelectorAll<HTMLElement>("[data-ov-panel]").forEach((el) => {
    if (el.dataset.ovPanel === open) el.dataset.open = "true";
    else delete el.dataset.open;
  });
  window.dispatchEvent(new Event(CHANGE));
}

/** Change the address without a new history entry, keeping Next's router
 *  state on the entry and Next's idea of the URL up to date. */
function replaceUrl(url: string, keep: unknown) {
  // First put the saved state back (it carries Next's keys, so Next's patched
  // replaceState passes it straight through)…
  if (keep && typeof keep === "object") window.history.replaceState(keep, "", url);
  // …then a plain call, which Next fills from that state and also uses to
  // update usePathname/useSearchParams.
  window.history.replaceState({}, "", url);
}

/**
 * Mounts a panel's detailed sections the first time the panel opens, then
 * keeps them. The sections are chart-heavy; mounting all of them at page load
 * froze the page on a phone, which is why the old dashboard deferred them
 * (components/DeferredMount.tsx). Until then the panel shows "Loading…".
 */
export function OverviewSheetBody({ id, children }: { id: string; children: ReactNode }) {
  const [shown, setShown] = useState(false);

  // A panel that arrives after the page's first sync (the Today tiles stream
  // in) still opens when the address names it — e.g. Back from a project or
  // to-do opened inside it lands on #ov-<id> before the tiles are on screen.
  useEffect(() => {
    if (openFromHash() !== id) return;
    const el = document.querySelector<HTMLElement>(`[data-ov-panel="${CSS.escape(id)}"]`);
    if (el && el.dataset.open !== "true") sync();
  }, [id]);

  useEffect(() => {
    if (shown) return;
    const check = () => {
      if (openFromHash() === id) startTransition(() => setShown(true));
    };
    check();
    window.addEventListener("hashchange", check);
    window.addEventListener("popstate", check);
    window.addEventListener(CHANGE, check);
    return () => {
      window.removeEventListener("hashchange", check);
      window.removeEventListener("popstate", check);
      window.removeEventListener(CHANGE, check);
    };
  }, [id, shown]);

  if (shown) return <>{children}</>;
  return (
    <div className="flex items-center justify-center py-16 text-sm font-medium text-faint">
      <span className="animate-pulse">Loading…</span>
    </div>
  );
}

/** Which panel this page opened with pushState (so closing it goes Back). */
let pushedHere: string | null = null;

function openPanel(id: string) {
  if (openFromHash() === id) return sync();
  window.history.pushState({ ovPanel: id }, "", `${PREFIX}${id}`);
  pushedHere = id;
  sync();
}

function closePanel() {
  const id = openFromHash();
  const state = window.history.state as { ovPanel?: string } | null;
  if (id && (state?.ovPanel === id || pushedHere === id)) {
    pushedHere = null;
    window.history.back(); // popstate re-syncs
    return;
  }
  const base = window.location.pathname + window.location.search;
  // A panel shown by `:target` only hides on a real fragment change.
  if (document.querySelector("[data-ov-panel]:target")) {
    window.location.replace("#_");
  }
  replaceUrl(base, state);
  sync();
}

function attach(): () => void {
  const onClick = (e: MouseEvent) => {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    const a = (e.target as Element | null)?.closest?.("a[data-ov-open], a[data-ov-close]") as HTMLAnchorElement | null;
    if (!a) return;
    e.preventDefault();
    if (a.dataset.ovOpen) openPanel(a.dataset.ovOpen);
    else closePanel();
  };

  const onKey = (e: KeyboardEvent) => {
    if (e.key === "Escape" && openFromHash()) closePanel();
  };

  const onNav = () => {
    if (!openFromHash()) pushedHere = null;
    sync();
  };

  sync();
  document.addEventListener("click", onClick);
  document.addEventListener("keydown", onKey);
  window.addEventListener("popstate", onNav);
  window.addEventListener("hashchange", onNav);
  return () => {
    document.removeEventListener("click", onClick);
    document.removeEventListener("keydown", onKey);
    window.removeEventListener("popstate", onNav);
    window.removeEventListener("hashchange", onNav);
  };
}

/** How many OverviewHubKeys are on the page; the listeners go on once. */
let users = 0;
let detach: (() => void) | null = null;

/**
 * Opens and closes the panels once the page is interactive.
 *
 * Closing goes Back when the open panel's entry is one this page pushed, so
 * history stays page → panel → (back to) page and a swipe back never re-opens
 * a panel you just closed. A panel opened some other way (a pasted link, a tap
 * before hydration) is closed in place, without adding an entry.
 *
 * Escape closes the open panel too.
 *
 * Shared: the Today strip and the overview below it each render one, but the
 * listeners go on once (two would open a panel twice and close it twice). A
 * later one just re-syncs, for the panels that came with it.
 */
export function OverviewHubKeys() {
  useEffect(() => {
    users += 1;
    if (users === 1) detach = attach();
    else sync();
    return () => {
      users -= 1;
      if (users === 0) {
        detach?.();
        detach = null;
        pushedHere = null;
      }
    };
  }, []);

  return null;
}
