/**
 * The profile (person) cookie — kept in its own module with no `next/headers`
 * import so it can also be read from proxy.ts, which runs before a request is
 * handed to the page and cannot use the `cookies()` helper.
 */

export type Person = "chris" | "jamie" | "joint" | "lennon" | "combined" | "all";

export const PERSON_COOKIE = "personal_person";

/** Query param the profile tabs navigate with; applied to the cookie in proxy.ts. */
export const PERSON_PARAM = "person";

export function isPerson(v: string | null | undefined): v is Person {
  return v === "chris" || v === "jamie" || v === "joint" || v === "lennon" || v === "combined" || v === "all";
}
