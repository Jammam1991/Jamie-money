// Turning a *thrown* server action into something a person can act on.
//
// Every server action in this app returns `{ ok: false, message }` for the
// errors it expects. But an action can also throw before it ever returns: a
// 500, a dropped request, or — by far the most common here, because this app
// redeploys constantly — a deploy landing while a tab is still open. A redeploy
// invalidates the action IDs baked into the loaded page, so every button in
// that tab starts throwing "Failed to find Server Action ...".
//
// Unguarded, that throw rejects inside startTransition and nothing else runs:
// the optimistic state stays flipped, no row is hidden, no error is shown. The
// click reads as "I tapped it and nothing happened". Every call site should
// catch, revert its optimistic state, and show this message.
export function actionErrorMessage(e: unknown): string {
  const msg = e instanceof Error ? e.message : String(e ?? "");
  if (/failed to find server action|server action .* was not found|deployment/i.test(msg)) {
    return "This page was loaded before the last update — reload the page and try again. Nothing was saved.";
  }
  if (/fetch|network|load failed/i.test(msg)) {
    return "Couldn't reach the server — nothing was saved. Check your connection and try again.";
  }
  return msg ? `Couldn't save — nothing changed. ${msg}` : "Couldn't save — nothing changed.";
}

/** For an action that throws its own errors (lib/debt-actions does). In a live
 *  build Next swaps a thrown message for a generic "An error occurred in the
 *  Server Components render…" line, so a plain sentence stands in for that;
 *  the real reason is in the server log. `what` is the start of the sentence
 *  ("Couldn't save the payment"). */
export function thrownActionMessage(e: unknown, what = "Couldn't save"): string {
  const msg = e instanceof Error ? e.message : String(e ?? "");
  if (/failed to find server action|server action .* was not found|deployment|fetch|network|load failed/i.test(msg)) return actionErrorMessage(e);
  if (!msg || /Server Components render|digest/i.test(msg)) return `${what}. Nothing was changed — try again.`;
  return `${what}: ${msg}`;
}

// The row you are looking at can be deleted out from under an open page, and
// that is normal traffic rather than a fault. Plaid does it twice over, both in
// lib/plaid-sync.ts: when a pending charge posts it sends a `removed` event and
// the sync hard-deletes that row, re-inserting the posted version under a NEW
// id; and when a real Plaid row arrives for a line that was hand-imported from
// a statement, the "stmt:" placeholder is deleted the same way. Either way the
// next click carries an id the table no longer has.
//
// Unhandled, that surfaced two ways, both bad: server actions that look the row
// up first printed "bank feed item not found" — a developer sentence for an
// everyday event — while the ones that fire a blind UPDATE matched zero rows,
// reported success, and hid the row with a toast saying something had happened.
// Say what actually happened instead, and let the caller pull a fresh list so
// the dead row leaves on its own.
export const STALE_ROW_MESSAGE =
  "Your bank replaced this line — this copy no longer exists. Nothing was saved.";
