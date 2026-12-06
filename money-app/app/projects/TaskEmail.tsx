"use client";

// A to-do made from an email opens that email in a pop-up right over the
// to-do: the inbox's own pop-up. Closing it leaves you where you were, so
// there's no trip to the Email page and no Back that lands in the inbox.
import { gmailWebUrl } from "@/lib/gmail-url";

/** The Gmail conversation a to-do was made from (its link, set by the Email
 *  page), or null. account: the address in the link, "" for the main account.
 *  Two shapes: older to-dos have …/mail/u/<address>/#all/<id>; newer ones
 *  …/mail/?authuser=<address>#all/<id> (Gmail 404s the /u/<address>/ shape). */
export function gmailThreadOf(url: string | null | undefined): { id: string; account: string } | null {
  const m = url?.match(/^https:\/\/mail\.google\.com\/mail\/(?:u\/([^/]+)\/|\?authuser=([^#&]+))#all\/([0-9a-f]+)$/i);
  if (!m) return null;
  let account = "";
  try { account = decodeURIComponent(m[1] ?? m[2]); } catch { /* a broken address: the main account */ }
  // "u/0" (no address known) means the main account too.
  return { id: m[3], account: account.includes("@") ? account : "" };
}

/** A to-do's link as it should open: an email link in the shape Gmail accepts
 *  today (old to-dos saved one Gmail now answers with "Temporary Error (404)"). */
export function taskLinkHref(url: string | null | undefined): string | null {
  if (!url) return null;
  const mail = gmailThreadOf(url);
  return mail ? gmailWebUrl(mail.id, mail.account || null) : url;
}

/** A link back to an email: a Gmail conversation, or an Outlook message. */
export function isMailLink(url: string | null | undefined): boolean {
  return !!gmailThreadOf(url) || /^https:\/\/outlook\.(office365|office|live)\.com\//i.test(url ?? "");
}

/** A to-do made from an email starts its notes with "From <name> <address>"
 *  and then one line of the email's preview text (see the Email page's task
 *  sheet). Split that apart so it can show as a short "who sent it" line plus
 *  a tidy line or two, instead of the raw text. Anything after the preview
 *  line is your own notes (own), shown in a box of their own. head: the email
 *  part as saved, to put back in front of changed notes (withOwnNotes).
 *  null: notes of another shape. */
export function emailNoteOf(notes: string | null | undefined): { from: string; preview: string; own: string; head: string } | null {
  const m = notes?.match(/^From ([^\n]+?)(\s*<[^<>\n]*>)?[ \t]*(?:(\n)([\s\S]*))?$/);
  // the email page's shape has an <address> or a line break after the name —
  // so a note of your own like "From now on…" isn't taken for one
  if (!notes || !m || !m[1].trim() || (!m[2] && !m[3])) return null;
  const rest = m[4] ?? "";
  const cut = rest.indexOf("\n");
  const line = cut < 0 ? rest : rest.slice(0, cut);
  return {
    from: m[1].trim(),
    preview: tidyPreview(line),
    own: cut < 0 ? "" : rest.slice(cut + 1).trim(),
    head: (notes.slice(0, notes.length - rest.length) + line).trimEnd(),
  };
}

/** An email to-do's notes with your own notes changed: the email part kept
 *  as it was, a blank line, then yours (none: just the email part). */
export function withOwnNotes(head: string, own: string): string {
  const mine = own.trim();
  return mine ? `${head}\n\n${mine}` : head;
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
// Bits of a mailing's header and footer that say nothing about the email.
const BOILERPLATE = [
  /\b(?:view|read|open)(?: this| the)?(?: e-?mail| message| newsletter)? (?:in|on) (?:your|a|the)(?: web)? browser\b\.?/gi,
  /\bhaving trouble (?:viewing|reading) this(?: e-?mail| message)?\??/gi,
  /\b(?:secure log ?in|view online|unsubscribe)\b/gi,
];

/** Gmail's preview of a mailing is often its letterhead run together:
 *  "View in your browser JOHN SMITH ACME INCORPORATED SAVINGS PLAN Secure
 *  Login …". Keep the readable part: drop the boilerplate and any run of
 *  three or more shouty ALL-CAPS words (names, company and plan titles). */
function tidyPreview(raw: string): string {
  const char = (code: number) => (code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : " ");
  let s = raw
    // Gmail's preview keeps HTML codes like &#39; and &amp;
    .replace(/&(?:#(\d+)|#x([0-9a-f]+)|([a-z]+));/gi, (e, dec?: string, hex?: string, name?: string) =>
      dec ? char(Number(dec)) : hex ? char(parseInt(hex, 16)) : ENTITIES[name!.toLowerCase()] ?? e)
    .replace(/\s+/g, " ");
  for (const re of BOILERPLATE) s = s.replace(re, " ");
  const words = s.split(" ").filter(Boolean);
  const shouty = (w: string) => /[A-Z]/.test(w) && !/[a-z]/.test(w) && w.replace(/[^A-Z]/g, "").length >= 2;
  const kept: string[] = [];
  for (let i = 0; i < words.length; ) {
    let j = i;
    while (j < words.length && shouty(words[j])) j++;
    if (j - i >= 3) { i = j; continue; }
    if (j === i) j = i + 1;
    kept.push(...words.slice(i, j));
    i = j;
  }
  return kept.join(" ").replace(/^[\s\-–—|:·•,.]+/, "").trim();
}
