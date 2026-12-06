/**
 * Shared tuning for the cash-flow "Match ≈" picker (both sides).
 *
 * The picker narrows recent transactions to ones near the projected amount so
 * the list stays short. That default used to be ±20%, which quietly hid real
 * matches: a $250 expected transfer that actually went out at $350 is +40% and
 * never appeared as a candidate. ±50% covers ordinary over/under-payment while
 * still keeping a $100 row from being offered against a $1,000 projection.
 *
 * "Show every transaction" in the picker drops the amount filter entirely
 * (`?all=1`) and returns up to MATCH_ALL_LIMIT rows to scroll — the escape
 * hatch for anything the tolerance still misses.
 */
export const NEARBY_TOLERANCE = 0.5;

/** Rows returned when the amount filter is on. */
export const MATCH_NEAR_LIMIT = 15;

/** Rows returned for `?all=1`, scrolled in the picker. */
export const MATCH_ALL_LIMIT = 100;

/** "±50%" — the tolerance rendered in the picker's empty state. */
export const NEARBY_TOLERANCE_LABEL = `±${Math.round(NEARBY_TOLERANCE * 100)}%`;
