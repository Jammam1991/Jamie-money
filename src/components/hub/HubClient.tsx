"use client";

// The two client pieces of the card pages (Hub.tsx). Same way Money App's card
// Overview opens its panels.
//
// How a panel opens:
//  - Before hydration (an iPhone can take seconds), a card is a plain link to
//    `#hub-<id>` and the panel shows through CSS `:target`. No JS needed, so a
//    tap is never lost.
//  - Once hydrated, HubKeys takes over the tap: it adds the history entry with
//    `history.pushState` (which Next patches to carry its router state) and
//    marks the panel `data-open="true"`. A plain `#` link would add an entry
//    WITHOUT Next's state, and Next ignores Back into such an entry: after
//    leaving the page from inside a panel, Back changed the address but left the
//    other page on screen. pushState doesn't touch `:target`, hence the data
//    attribute.
//
// Which panel is open is always read from the address (#hub-<id>), so Back,
// forward and swipe-back simply re-sync it.

import { startTransition, useEffect, useState, type ReactNode } from "react";

const PREFIX = "#hub-";
const CHANGE = "hub-change";

function openFromHash(): string | null {
  const h = window.location.hash;
  return h.startsWith(PREFIX) ? h.slice(PREFIX.length) : null;
}

/** Marks the panel named in the address as open, and every other as closed. */
function sync() {
  const open = openFromHash();
  let any = false;
  document.querySelectorAll<HTMLElement>("[data-hub-panel]").forEach((el) => {
    const on = el.dataset.hubPanel === open;
    el.dataset.open = on ? "true" : "false";
    if (on) any = true;
  });
  // Stops the page behind from scrolling under a finger while a panel is up.
  document.documentElement.classList.toggle("hub-locked", any);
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
 * Mounts a panel's contents the first time the panel opens, then keeps them.
 * Until then the panel shows "Loading…" — the home screen has a dozen panels
 * and building every one on arrival would slow a phone down for nothing.
 */
export function HubSheetBody({ id, children }: { id: string; children: ReactNode }) {
  const [shown, setShown] = useState(false);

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

/**
 * Opens and closes the panels once the page is interactive.
 *
 * Closing goes Back when the open panel's entry is one this page pushed, so
 * history stays page → panel → (back to) page and a swipe back never re-opens a
 * panel just closed. A panel opened some other way (a pasted link, a tap before
 * hydration) is closed in place, without adding an entry.
 *
 * Escape closes the open panel too.
 */
export function HubKeys() {
  useEffect(() => {
    let pushedHere: string | null = null;

    const open = (id: string) => {
      const current = openFromHash();
      if (current === id) return sync();
      // From one panel straight into another (a link inside a panel): swap in
      // place, so closing the second goes back to the page, not the first.
      if (current) {
        const keep = window.history.state as Record<string, unknown> | null;
        // A panel shown by `:target` only moves on a real fragment change.
        if (document.querySelector("[data-hub-panel]:target")) window.location.replace(`${PREFIX}${id}`);
        // Keeps Next's router state on the entry (it rides in `keep`), and the
        // "this page pushed it" mark only if the entry already had one.
        window.history.replaceState({ ...(keep ?? {}), hubPanel: keep?.hubPanel ? id : undefined }, "", `${PREFIX}${id}`);
        if (pushedHere) pushedHere = id;
        return sync();
      }
      window.history.pushState({ hubPanel: id }, "", `${PREFIX}${id}`);
      pushedHere = id;
      sync();
    };

    const close = () => {
      const id = openFromHash();
      const state = window.history.state as { hubPanel?: string } | null;
      if (id && (state?.hubPanel === id || pushedHere === id)) {
        pushedHere = null;
        window.history.back(); // popstate re-syncs
        return;
      }
      const base = window.location.pathname + window.location.search;
      // A panel shown by `:target` only hides on a real fragment change.
      if (document.querySelector("[data-hub-panel]:target")) {
        window.location.replace("#_");
      }
      replaceUrl(base, state);
      sync();
    };

    const onClick = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = (e.target as Element | null)?.closest?.("a[data-hub-open], a[data-hub-close]") as HTMLAnchorElement | null;
      if (!a) return;
      e.preventDefault();
      if (a.dataset.hubOpen) open(a.dataset.hubOpen);
      else close();
    };

    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && openFromHash()) close();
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
      document.documentElement.classList.remove("hub-locked");
    };
  }, []);

  return null;
}
