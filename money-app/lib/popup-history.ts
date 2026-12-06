// A history entry for the transaction popup that does NOT change the URL.
//
// Tapping a row on a transactions list opens a popup. It needs its own entry in
// the browser history so the Back button (and the iPhone app's swipe-back) close
// the popup instead of leaving the page. That entry used to be made by stamping
// ?txId=<id> (Business: ?bizTxId=) onto the URL with a raw history.pushState.
//
// The raw pushState is what threw the list to the top. Next.js copies the
// previous entry's page tree into the new entry, but the URL now has an extra
// search param, so the router thinks it is showing one URL while holding the
// page for another. The next time the page talks to the server — any server
// action that revalidates (adding a tag, a split, a rule, Save, a swipe on a
// row), or a refresh — the response comes back for "a different page", and
// Next scrolls that new page into view: the list snapped to the top. Closing
// the popup copied the mismatched tree forward again, so after one edit in the
// popup every later save or swipe on the list jumped too.
//
// Here the popup's entry keeps the URL exactly as it is and carries the
// transaction id in history.state, so the router never sees a URL it didn't
// render. Back pops the entry (the popup's popstate handler closes it); the
// popup's own Close/Save buttons pop it with history.back().
//
// Deep links that really do carry ?txId= / ?bizTxId= (links from other pages)
// still work; the popups close those with router.replace, which keeps the
// router's tree in step with the URL.

export type PopupKind = "personal" | "business";

const STATE_KEY = "moneyTxPopup";

type Marker = { kind: PopupKind; txId: string };

// The entry this page pushed for the popup that is open right now, if any.
let owned: { kind: PopupKind; txId: string; href: string } | null = null;
// Resolves once the history.back() of the last close has landed.
let settling: Promise<void> | null = null;

/** The transaction id a popup entry of this kind carries, or null. */
export function popupEntryTxId(state: unknown, kind: PopupKind): string | null {
  if (!state || typeof state !== "object") return null;
  const marker = (state as Record<string, unknown>)[STATE_KEY] as Partial<Marker> | undefined;
  if (!marker || marker.kind !== kind || typeof marker.txId !== "string") return null;
  return marker.txId;
}

/** Gives a just-opened popup its own history entry, URL unchanged. */
export function pushPopupEntry(kind: PopupKind, txId: string) {
  // No URL argument: Next's pushState wrapper copies its own router state into
  // this object and leaves the router alone (it only reacts to URL changes).
  window.history.pushState({ [STATE_KEY]: { kind, txId } satisfies Marker }, "");
  owned = { kind, txId, href: window.location.href };
}

/**
 * The popup was opened by landing on an existing popup entry (Back/Forward
 * onto it, or a reload while it was open) — treat that entry as this popup's.
 */
export function adoptPopupEntry(kind: PopupKind, txId: string) {
  owned = { kind, txId, href: window.location.href };
}

/** The popup's entry was already left (Back was pressed) or the page is going away. */
export function forgetPopupEntry(kind: PopupKind) {
  if (owned?.kind === kind) owned = null;
}

function ownsCurrentEntry(kind: PopupKind): boolean {
  if (!owned || owned.kind !== kind) return false;
  // Popup entries never change the URL, so a different URL means we're no
  // longer on it.
  if (window.location.href !== owned.href) return false;
  const marked = popupEntryTxId(window.history.state, kind);
  // A server round-trip while the popup is open lets Next rewrite the entry's
  // state, which drops the marker. Same URL and no Back since: still ours.
  return marked === null || marked === owned.txId;
}

/**
 * Closes the popup's history entry (Close / Save / Delete inside the popup).
 * Resolves once the browser has actually gone back, so a server action fired
 * afterwards isn't cut off by the router handling that Back.
 */
export function leavePopupEntry(kind: PopupKind): Promise<void> {
  if (!ownsCurrentEntry(kind)) {
    forgetPopupEntry(kind);
    return Promise.resolve();
  }
  owned = null;
  const landed = new Promise<void>((resolve) => {
    const done = () => {
      window.removeEventListener("popstate", done);
      clearTimeout(timer);
      resolve();
    };
    // Same-document Back lands within a frame or two; never wait on it forever.
    const timer = setTimeout(done, 600);
    window.addEventListener("popstate", done);
  });
  const tracked: Promise<void> = landed.then(() => {
    if (settling === tracked) settling = null;
  });
  settling = tracked;
  window.history.back();
  return landed;
}

/** Resolves when no popup close is still waiting on its history.back(). */
export function popupHistorySettled(): Promise<void> {
  return settling ?? Promise.resolve();
}
