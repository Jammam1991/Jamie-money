/**
 * Top-mode / global-sub cookies — kept in their own module with no
 * `next/headers` import so they can also be read and written from proxy.ts,
 * which runs before a request is handed to the page and cannot use the
 * `cookies()` helper. Mirrors the person-cookie.ts / person.ts split.
 */

export type TopMode = "personal" | "global";
export type GlobalSub = "all" | "chrisonly" | "chris" | "jamie" | "joint" | "business";

export const TOP_MODE_COOKIE = "personal_view";
export const GLOBAL_SUB_COOKIE = "personal_global_sub";

export function isTopMode(v: string | null | undefined): v is TopMode {
  return v === "personal" || v === "global";
}

export function isGlobalSub(v: string | null | undefined): v is GlobalSub {
  return ["all", "chrisonly", "chris", "jamie", "joint", "business"].includes(v as string);
}
