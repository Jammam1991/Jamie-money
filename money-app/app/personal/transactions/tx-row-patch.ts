// Optimistic row updates from the transaction detail popup.
//
// Saving in the popup used to keep it open until the server had written the
// row AND re-rendered the whole list (a server action's response carries the
// fresh page). Now the popup closes at once and tells its list row what
// changed through this event; the row paints the new values immediately and
// the server render that follows simply confirms them. On a failed save the
// popup sends the old values back through the same event, so the row reverts.
//
// Pages whose rows don't listen (the Overview breakdown cards, /personal/cash)
// just ignore the event and update on the server render as before.

export const TX_ROW_PATCH_EVENT = "tx-row-patch";

export type TxRowPatch = {
  payee?: string | null;
  category?: string | null;
  notes?: string | null;
  status?: string | null;
  reviewed?: boolean;
  flagged?: boolean;
  isExcluded?: boolean;
  confidence?: "high" | "medium" | "low" | null;
  amount?: number;
  /** Plain "YYYY-MM-DD" — the row formats it for display. */
  date?: string;
};

export type TxRowPatchDetail = { txId: string; patch: TxRowPatch };

export function dispatchTxRowPatch(txId: string, patch: TxRowPatch) {
  if (typeof window === "undefined") return;
  window.dispatchEvent(
    new CustomEvent<TxRowPatchDetail>(TX_ROW_PATCH_EVENT, { detail: { txId, patch } }),
  );
}
