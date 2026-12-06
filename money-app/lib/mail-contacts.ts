// Who the To / Cc / Bcc boxes suggest as you type (2026-11-26).
//
// Gmail: your saved Google contacts plus "Other contacts" (everyone Gmail
// saved because you emailed them; it's what Gmail's own suggestions use),
// read with the People API. Read-only: nothing here changes a contact.
// Two things can stop that, and then the people in that account's Sent mail
// are used instead (lib/gmail sentPeople):
//   - the account was connected before the app asked for contacts → it
//     reconnects once ("reconnect");
//   - the People API is switched off in the app's Google Cloud project
//     ("apiOff"), which Chris turns on there.
// Outlook: the people in its Sent mail.
import { GoogleApiError, googleApiAs } from "@/lib/google-calendar";
import { sentPeople, type MailAccount } from "@/lib/gmail";
import { mergeContacts, type MailContact } from "@/lib/mail-compose";

const PEOPLE = "https://people.googleapis.com/v1";
/** Pages of 1,000 read at most per list (10,000 people). */
const MAX_PAGES = 10;

export type ContactsGap = "reconnect" | "apiOff";
export type AccountContacts = { contacts: MailContact[]; gap: ContactsGap | null };

type Person = { names?: { displayName?: string; metadata?: { primary?: boolean } }[]; emailAddresses?: { value?: string }[] };
type PeoplePage = { connections?: Person[]; otherContacts?: Person[]; nextPageToken?: string };

async function peoplePages(acct: MailAccount, path: string, field: "connections" | "otherContacts", saved: boolean): Promise<MailContact[]> {
  const out: MailContact[] = [];
  let token = "";
  for (let page = 0; page < MAX_PAGES; page++) {
    const j = await googleApiAs<PeoplePage>(acct, `${PEOPLE}${path}${token ? `&pageToken=${encodeURIComponent(token)}` : ""}`);
    for (const p of j[field] ?? []) {
      const name = (p.names?.find((n) => n.metadata?.primary) ?? p.names?.[0])?.displayName ?? "";
      for (const e of p.emailAddresses ?? []) if (e.value) out.push({ name, email: e.value, count: 0, saved });
    }
    if (!j.nextPageToken) break;
    token = j.nextPageToken;
  }
  return out;
}

/** Why Google refused: the API is off, or this sign-in lacks the permission. */
function gapOf(e: unknown): ContactsGap | null {
  if (!(e instanceof GoogleApiError)) return null;
  if (e.reason === "accessNotConfigured" || e.reason === "SERVICE_DISABLED" || /has not been used in project|is disabled/i.test(e.message)) return "apiOff";
  if (e.status === 403 || /insufficient|scope/i.test(e.message)) return "reconnect";
  return null;
}

/** short: the Sent-mail part couldn't be read this time (Google busy, or it
 *  failed), so the list is kept only a short while and read again soon. */
async function readContacts(acct: MailAccount): Promise<AccountContacts & { short: boolean }> {
  let short = false;
  const sent = () => sentPeople(acct).catch(() => { short = true; return [] as MailContact[]; });
  if (acct.provider === "outlook") { const contacts = await sent(); return { contacts, gap: null, short }; }
  const [saved, other] = await Promise.allSettled([
    peoplePages(acct, "/people/me/connections?personFields=names,emailAddresses&pageSize=1000", "connections", true),
    peoplePages(acct, "/otherContacts?readMask=names,emailAddresses&pageSize=1000", "otherContacts", false),
  ]);
  const lists: MailContact[][] = [];
  let gap: ContactsGap | null = null;
  for (const r of [saved, other]) {
    if (r.status === "fulfilled") lists.push(r.value);
    else gap ??= gapOf(r.reason);
  }
  // "Other contacts" is who you've emailed; without it, read that from Sent mail.
  if (other.status === "rejected") lists.push(await sent());
  const me = acct.email?.toLowerCase();
  return { contacts: mergeContacts(...lists).filter((c) => c.email !== me), gap, short };
}

// Each server copy remembers an account's list for a while, so opening
// Reply / Forward again doesn't read it all from Google again. A reconnect
// (new sign-in) or a turned-on People API shows up on the next read.
const cache = new Map<string, { until: number; from: string; got: AccountContacts }>();
const FRESH = 30 * 60 * 1000;
const RETRY_SOON = 2 * 60 * 1000;

export async function accountContacts(acct: MailAccount): Promise<AccountContacts> {
  const hit = cache.get(acct.key);
  if (hit && hit.from === acct.refresh_token && hit.until > Date.now()) return hit.got;
  const { short, ...got } = await readContacts(acct);
  // Nothing found, the API is off, or Sent mail couldn't be read: likely to change soon, so look again sooner.
  const keep = got.contacts.length && got.gap !== "apiOff" && !short ? FRESH : RETRY_SOON;
  cache.set(acct.key, { until: Date.now() + keep, from: acct.refresh_token, got });
  return got;
}
