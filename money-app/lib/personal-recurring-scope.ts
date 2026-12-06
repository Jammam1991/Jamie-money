/**
 * Which person's world a personal recurring item belongs to.
 *
 * `manual_recurring.payee_key` carries the scope as a prefix, and every read is
 * filtered by it: the Rental tab only sees `lc|…`, Joint only sees `joint|…`,
 * and Chris's tabs see everything that is none of `biz|`/`lc|`/`joint|`.
 *
 * So a WRITE that forgets the prefix is invisible to the tab it was made on.
 * That's exactly how "change every future one too" on the Rental tab did
 * nothing: the edit created an unscoped `venmo` row the Rental view filtered
 * out, so the auto-detected $3,600 kept projecting. Every action that can
 * CREATE a manual_recurring row from a personal page routes its key through
 * `scopedPayeeKey` (see also createPersonalOneOffEntry, which always did).
 */

export type PersonalScope = "personal" | "lc" | "joint";

const ALREADY_SCOPED = /^(?:lc|joint|biz)\|/;

/** The key a new row must be stored under to be visible on `person`'s tab. */
export function scopedPayeeKey(person: PersonalScope, payeeKey: string): string {
  if (ALREADY_SCOPED.test(payeeKey)) return payeeKey; // a manual row's own key
  const prefix = person === "lc" ? "lc|" : person === "joint" ? "joint|" : "";
  return `${prefix}${payeeKey}`;
}

/**
 * Keys to look for before creating anything: the one the caller handed us and
 * the scoped one. They differ for auto-detected items (bare payee), and older
 * rows may still sit under the unprefixed key.
 */
export function candidatePayeeKeys(person: PersonalScope, payeeKey: string): string[] {
  const scoped = scopedPayeeKey(person, payeeKey);
  return scoped === payeeKey ? [payeeKey] : [scoped, payeeKey];
}

/**
 * Of the rows that actually exist, the ONE an amount edit may update — or
 * undefined, meaning "create the scoped row instead".
 *
 * `candidatePayeeKeys` deliberately looks under both the scoped and unscoped
 * key, but only the scoped one is a legal write target on a scoped tab. An
 * unscoped row is filtered out of the Rental/Joint views entirely (the query is
 * `payee_key like 'lc|%'`), so adopting it does two wrong things at once: it
 * edits an item that belongs to Chris's personal tab, and it leaves the row the
 * user was actually looking at unchanged — which is how "change every future
 * one too" on the Rental tab silently did nothing while $3,600 kept projecting.
 *
 * Picking the first row the database happened to return had the same failure
 * whenever both keys existed, since `.in()` guarantees no ordering.
 */
export function existingKeyToUpdate(
  person: PersonalScope,
  payeeKey: string,
  existingKeys: string[],
): string | undefined {
  const scoped = scopedPayeeKey(person, payeeKey);
  if (existingKeys.includes(scoped)) return scoped;
  // Unscoped rows are adoptable only on the unscoped (personal) tab, where the
  // scoped key IS the bare key and the read filter shows it.
  return scoped === payeeKey ? existingKeys.find((k) => k === payeeKey) : undefined;
}
