// Shared cash-flow projection shapes.
//
// Business and Personal both render the SAME forecast UI (components/cashflow/*),
// so they must speak the same data language. Each side keeps its own engine —
// Business reads journal lines, Personal reads Plaid balances + transactions —
// but both hand back `CfAcctProjection[]` and a `CfActions` bundle.
//
// Keeping one set of types is what makes the bug-fix parity rule in AGENTS.md
// enforceable: a fix in the shared renderer lands on both sides at once.

import type { GymPayrollCoach } from "@/lib/business-budget-data";

export type CfTxItem = {
  label: string;
  amount: number;
  /** Exclusion key — the × button writes this to recurring_exclusions. */
  recurringKey?: string;
  /**
   * cashflow_instance_overrides.item_key for this occurrence. Defaults to
   * `recurringKey`; Personal sets it separately because its overrides have
   * always been stored under the bare manual_recurring.payee_key.
   */
  overrideKey?: string;
  /** Cross-account assignment key (cashflow_item_assignments.item_key). */
  payeeKey?: string;
  /**
   * Set when this side can't move the row yet, with the reason shown in place
   * of "Pay it from somewhere else". Personal finds auto-detected rows in each
   * account's own history, so a move saved for one changed nothing and said
   * nothing; it can move once the row has a saved amount.
   */
  moveBlockedHint?: string;
  /** Most recent real posting near this amount — amber "≈$X" hint. */
  latestActualAmount?: number;
  // ── Fields powering the inline amount/date editor (recurring items only) ──
  cadence?: string;
  /** Original computed occurrence date — the instance-override key. */
  occDate?: string;
  /** recurring_next_dates key for the "apply to all future" date. */
  nextDateKey?: string;
  /** Raw payee, for a manual_recurring upsert. */
  payeeRaw?: string;
  /** This occurrence's signed amount, manual_recurring convention. */
  editRaw?: number;
  /** A per-instance override is active on this occurrence. */
  hasOverride?: boolean;
  /** A one-off entry — no "all future" option. */
  oneOff?: boolean;
  /**
   * The `manual_recurring.payee_key` this row was built from — set only on
   * entries the user typed in themselves ("+ Add transaction", or the Recurring
   * page). Its presence is what makes a row deletable: an auto-detected row has
   * no stored row behind it, so "deleting" it would just re-detect from the same
   * bank history on the next render. Those get "Hide from Cash Flow" instead.
   */
  manualKey?: string;
  /**
   * The amount is derived, not stored (a Stripe payout roll-up, a coach-pay
   * batch), so only the DATE can be edited. Rules out the amount box, the
   * "match to a real transaction" rewrite and the "all future" scope.
   */
  dateOnly?: boolean;
  // ── Business-only breakdowns (Personal never sets these) ──
  /** Individual member charges batched into a Stripe payout. */
  members?: { name: string; amount: number; date: string }[];
  /** Coach pay breakdown from the gym dashboard (PushPress schedule). */
  coaches?: GymPayrollCoach[];
  // ── Past due ──
  /** A recently-expected occurrence that never posted to the bank. */
  pastDue?: boolean;
  /** The date it was supposed to clear (in the past). */
  expectedDate?: string;
  /**
   * Expected TODAY and not yet cleared. Same machinery as `pastDue` (it still
   * folds into the running balance), but it isn't late — it renders in its own
   * neutral "Due today" group instead of the amber "Past due" one.
   */
  dueToday?: boolean;
  /**
   * Marked by the user as money that has ALREADY left the account — the bank
   * feed just hasn't caught up. It's folded into `CfAcctProjection.balance`
   * instead of being subtracted ahead of it, so it must never be added to a
   * running balance a second time. See lib/cashflow-already-out.ts.
   */
  alreadyOut?: boolean;
  /**
   * Set together with `alreadyOut` when the bank balance has already moved by
   * this row's amount but the transaction list hasn't shown it yet. Unlike a
   * user's mark it is NOT folded into today's balance (the bank number already
   * holds it). See lib/cashflow-bank-cleared.ts.
   */
  bankCleared?: boolean;
};

export type CfDayEntry = { date: string; items: CfTxItem[]; endingBalance: number };

export type CfMonthGroup = {
  key: string;
  label: string;
  days: CfDayEntry[];
  goesNegative: boolean;
};

/**
 * `loc` is a revolving line of credit (Plaid type='loan', subtype='line of
 * credit'). It behaves exactly like a card everywhere in the renderer —
 * balance is the amount drawn, a charge is a positive item, availability is
 * limit − drawn — so every branch tests `!== "bank"` rather than
 * `=== "credit_card"`. It only carries its own value so a $36k LOC isn't
 * mislabelled "Card" in the picker. Term loans (mortgage, auto, personal)
 * never reach here: they have no running balance to forecast.
 */
export type CfAcctType = "bank" | "credit_card" | "loc";

/** Cards and LOCs share every display and sign convention; banks differ. */
export function cfIsCardLike(type: CfAcctType): boolean {
  return type !== "bank";
}

/** Badge text in the account picker and section headers. */
export function cfTypeLabel(type: CfAcctType): string {
  return type === "bank" ? "Bank" : type === "loc" ? "LOC" : "Card";
}

export type CfAcctProjection = {
  /** Stable per-account key. Business: account_path. Personal: plaid_accounts.id. */
  path: string;
  name: string;
  type: CfAcctType;
  /** Last 4, when the side knows it. Only used by the combined Global view. */
  mask?: string | null;
  /** Plaid subtype (checking / savings / credit card / …), Global grouping only. */
  subtype?: string | null;
  /**
   * Balance today. Cards and LOCs: amount owed / drawn (positive = owed).
   * Already net of any rows the user marked "already came out" — those have
   * left the bank but not yet the synced balance.
   */
  balance: number;
  creditLimit?: number;
  /** Plaid's available_balance for a card — beats credit_limit − balance when charges are pending. */
  availableBalance?: number;
  /** True when `availableBalance` was derived rather than reported by the bank. */
  balanceEstimated?: boolean;
  months: CfMonthGroup[];
  /** Recently-expected items that never posted — amber group above the forecast. */
  pastDue: CfDayEntry[];
  hasActivity: boolean;
  overallNegative: boolean;
  firstNegativeDate: string | undefined;
};

export type CfAcctOption = { path: string; label: string; type: CfAcctType };

/**
 * Every account eligible as a Transfer FROM/TO target — broader than
 * `CfAcctOption`, which is scoped to accounts the cash-flow forecast projects
 * (bank/card/LOC only, no term loans). `isCreditCard` powers the rule that a
 * card can never pay off another card.
 */
export type CfTransferAcctOption = { path: string; label: string; isCreditCard: boolean };

/**
 * A row behind the "↩ N hidden" button. `kind: "item"` is a single dismissed
 * projected line (the × on a forecast row) — without listing those there is no
 * way back once hidden, and the item silently stops showing in the forecast.
 * `sub` is the account it was hidden on.
 */
export type CfHiddenAccount = {
  exclusionKey: string;
  name: string;
  kind?: "account" | "item";
  sub?: string;
};

/** Server actions + per-side wiring the shared renderer needs. */
export type CfActions = {
  side: "business" | "personal";
  /** Where the "Add recurring items →" empty-state link points. */
  recurringHref: string;
  /** GET endpoint for "≈ match to actual" candidates (?amount=<signed>). */
  nearbyTxEndpoint: string;
  dismissEntry: (exclusionKey: string) => Promise<void>;
  restoreAccount: (exclusionKey: string) => Promise<void>;
  assignItem: (itemKey: string, accountPath: string) => Promise<void>;
  clearAssignment: (itemKey: string) => Promise<void>;
  /** Rewrite a recurring item's stored amount after matching a real transaction. */
  /**
   * `opts.manualKey` is the row's own saved key when it has one (Business
   * saves "AT&T" under a key built differently from payeeKey); `opts.cadence`
   * is the item's schedule, kept when a new saved row has to be made.
   */
  matchAmount: (
    payeeKey: string,
    amount: number,
    opts?: { manualKey?: string; cadence?: string },
  ) => Promise<void | { ok: boolean; message?: string }>;
  /**
   * "Change every future one too" — rewrite the recurring template's amount.
   * Goes through the bundle rather than being imported directly so each side
   * can pre-bind what it needs; Personal binds the person scope, without which
   * an edit on the Rental/Joint tab writes a key that tab can't read back.
   */
  setSeriesAmount: (
    payeeKey: string,
    amount: number,
    payeeRaw: string,
    cadence: string,
    manualKey?: string,
  ) => Promise<{ ok: boolean; message?: string }>;
  /**
   * Delete a hand-entered item outright. Only offered on rows carrying a
   * `manualKey` — see `CfTxItem.manualKey` for why auto-detected rows can only
   * be hidden.
   */
  deleteEntry?: (keys: CfDeleteKeys) => Promise<{ ok: boolean; message?: string }>;
};

/**
 * Everything keyed to one hand-entered item, so deleting it doesn't leave
 * orphans behind. Each is a separate table, and every one of them has bitten:
 * a stale `recurring_exclusions` row makes a re-added item of the same name
 * invisible, and a stale override rewrites the amount of whatever lands on that
 * date next. Both sides pass the same shape; each key list carries every form
 * the app has ever written, because the shapes differ per side and by age.
 */
export type CfDeleteKeys = {
  /** `manual_recurring.payee_key` — the row itself. */
  manualKey: string;
  /** `cashflow_item_assignments.item_key` — which account it was pinned to. */
  assignmentKey: string;
  /** `recurring_exclusions.recurring_key` — any "hide" marks made on it. */
  exclusionKeys: string[];
  /** `cashflow_instance_overrides.item_key` — per-occurrence amount/date edits. */
  overrideKeys: string[];
};

/**
 * One candidate returned by `nearbyTxEndpoint`. `amount` is always a magnitude
 * (the picker re-signs it to match the projection), so `outflow` carries the
 * real direction — only meaningful under `?all=1`, which is the one mode that
 * can return rows pointing the opposite way from the projection.
 */
export type CfCandidateTx = {
  id: string;
  date: string;
  name: string;
  amount: number;
  outflow?: boolean;
};
