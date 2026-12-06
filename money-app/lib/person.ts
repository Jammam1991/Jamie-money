import { cookies } from "next/headers";
import { type Person, PERSON_COOKIE, isPerson } from "./person-cookie";

// Re-exported so every existing `from "@/lib/person"` import keeps working.
// The definitions live in person-cookie.ts because proxy.ts needs them and
// cannot import a module that pulls in `next/headers`.
export { PERSON_COOKIE, PERSON_PARAM, isPerson } from "./person-cookie";
export type { Person } from "./person-cookie";

export const PERSON_LABELS: Record<Person, string> = {
  chris: "Personal",
  jamie: "Jamie",
  joint: "Chris & Jamie",
  lennon: "Rental",
  combined: "Personal",
  all: "Everything",
};

/**
 * The selected profile. Personal-only copy: there is one person, so this is
 * always "chris" — the internal name for the account holder, whose rows are
 * the ones with no owner set (every account a new Plaid link brings in). The
 * other profiles (Rental, Jamie, Joint, Everything) don't exist here.
 */
export async function getSelectedPerson(): Promise<Person> {
  // Still read so this stays a request-time (dynamic) call, as before.
  await cookies();
  return "chris";
}

/** The four real account owners — the aggregate tabs are unions of these. */
export const BASE_PERSONS = ["chris", "jamie", "joint", "lennon"] as const;

/**
 * Which account owners' rows a tab shows. Chris's tab also shows joint money,
 * Rental is standalone, etc. Mirrors the Personal transactions page.
 */
export function ownersForPerson(p: Person): string[] {
  if (p === "all") return ["chris", "lennon", "jamie", "joint"];
  if (p === "combined") return ["chris", "lennon", "joint"];
  if (p === "joint") return ["chris", "jamie", "joint"];
  if (p === "lennon") return ["lennon"];
  return [p, "joint"];
}

/**
 * Which profiles a Bill Pay section belongs to when it's created, renamed or
 * deleted from this tab — and, symmetrically, which sections this tab shows.
 * Keeping create/see/delete on one set means "what you see in this profile is
 * what you delete in this profile": deleting a section in Rental leaves
 * Chris's, Jamie's and Joint's copies alone.
 */
export function sectionPersonsFor(p: Person): string[] {
  if (p === "all") return [...BASE_PERSONS];
  if (p === "combined") return ["chris", "lennon", "joint"];
  return [p];
}
