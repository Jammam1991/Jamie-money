// Reply / Reply all / Forward: who it goes to and what it's called. No server
// imports — the email page (browser) fills the boxes with these, and the
// server checks what comes back with the same rules.

/** Just enough of a message to work out who a reply goes to. */
export type ReplySource = { id: string; from: string; fromEmail: string; to: string; cc: string; replyTo?: string };
export type ComposeMode = "reply" | "replyAll" | "forward";

/** One address on its own: no spaces, one @, a dot in the part after it. */
export const isEmail = (s: string) => /^[^\s@<>()",;:\\[\]]+@[^\s@<>()",;:\\[\]]+\.[^\s@<>()",;:\\[\]]+$/.test(s);

/** "Jane <jane@x.com>, "Doe, Jo" <jo@y.com>; bob@z.com" → one entry per person.
 *  Commas inside quotes or <…> don't split; semicolons split too (Outlook's way).
 *  A name with a comma that nobody put in quotes (`Doe, Jo <jo@y.com>`, how
 *  work email often writes "Last, First") stays one person too: a piece with
 *  no address in it joins the `Name <address>` right after it. */
export function splitAddresses(s: string): string[] {
  const pieces: { text: string; sep: string }[] = [];
  let cur = "";
  let quoted = false;
  let angle = false;
  for (const ch of s ?? "") {
    if (ch === '"' && !angle) quoted = !quoted;
    else if (ch === "<" && !quoted) angle = true;
    else if (ch === ">" && !quoted) angle = false;
    if ((ch === "," || ch === ";") && !quoted && !angle) {
      if (cur.trim()) pieces.push({ text: cur.trim(), sep: ch });
      cur = "";
    } else cur += ch;
  }
  if (cur.trim()) pieces.push({ text: cur.trim(), sep: "" });
  // Just words (no @, quotes or <…>) then a comma: maybe the front of a name.
  const words = (p: { text: string; sep: string }) => p.sep === "," && /^[^@"<>]+$/.test(p.text);
  // `Brendan @ LA North <b@x.com>`: a name nobody quoted, then the address.
  const unquotedNamed = (t: string) => /^[^"<>]+<[^<>]+>$/.test(t);
  const out: string[] = [];
  for (let i = 0; i < pieces.length; i++) {
    let j = i;
    while (j < pieces.length - 1 && words(pieces[j])) j++;
    if (j > i && unquotedNamed(pieces[j].text)) {
      out.push(pieces.slice(i, j + 1).map((p) => p.text).join(", "));
      i = j;
    } else out.push(pieces[i].text);
  }
  return out;
}

/** A name and address for an address box: `Jane Doe <jane@x.com>`, with the
 *  name in quotes when it has a comma or other mark that would split it
 *  (`"Davitt, Brendan @ LA North" <brendan.davitt@cbre.com>`). Just the
 *  address when there's no name. */
export function formatAddress(name: string, email: string): string {
  const n = (name ?? "").replace(/["\\\r\n]+/g, " ").replace(/[<>]+/g, " ").replace(/\s+/g, " ").trim();
  if (!n || n.toLowerCase() === email.toLowerCase()) return email;
  return /[,;:@()[\].]/.test(n) ? `"${n}" <${email}>` : `${n} <${email}>`;
}

/** `"Jane Doe" <jane@x.com>` → name and address (address lower-cased). A bare address names itself. */
export function readAddress(raw: string): { name: string; email: string } {
  const m = raw.match(/^\s*"?([^"<]*?)"?\s*<([^>]+)>\s*$/);
  if (m) return { name: m[1].trim(), email: m[2].trim().toLowerCase() };
  const e = raw.trim().replace(/^<|>$/g, "");
  return { name: "", email: e.toLowerCase() };
}

/** The boxes' text back into people, keeping the first of any repeats. */
function people(list: string[], skip: Set<string>): string[] {
  const out: string[] = [];
  for (const raw of list) {
    const { email } = readAddress(raw);
    // Not a person: a mass mail's "undisclosed-recipients:;" went into Cc and
    // stopped Send until it was taken out by hand.
    if (!email || !isEmail(email) || skip.has(email)) continue;
    skip.add(email);
    out.push(raw.trim());
  }
  return out;
}

/** Who Reply / Reply all start with, as Gmail does it: answering your own
 *  message goes to the people you sent it to; otherwise to the sender (or the
 *  Reply-To they asked for). Reply all adds everyone else on it, never you. */
export function replyTo(m: ReplySource, mine: string[], all: boolean): { to: string[]; cc: string[] } {
  const me = new Set(mine.map((e) => e.toLowerCase()).filter(Boolean));
  const fromMe = me.has(m.fromEmail.toLowerCase());
  const seen = new Set(me);
  const toRaw = fromMe ? splitAddresses(m.to) : m.replyTo?.trim() ? splitAddresses(m.replyTo) : [formatAddress(m.from, m.fromEmail)];
  const to = people(toRaw, new Set(me));
  // Your own message to yourself: send it back to you rather than to no one.
  if (!to.length && fromMe) to.push(m.fromEmail);
  for (const t of to) seen.add(readAddress(t).email);
  if (!all) return { to, cc: [] };
  const cc = people(fromMe ? splitAddresses(m.cc) : [...splitAddresses(m.to), ...splitAddresses(m.cc)], seen);
  return { to, cc };
}

/** Whether Reply all would reach anyone Reply doesn't. */
export const hasOthers = (m: ReplySource, mine: string[]) => {
  const r = replyTo(m, mine, false);
  const a = replyTo(m, mine, true);
  return a.cc.length > 0 || a.to.length > r.to.length;
};

const RE = /^\s*((re|aw|sv|antw)\s*(\[\d+\])?\s*:\s*)+/i;
const FWD = /^\s*((fwd?|fw)\s*:\s*)+/i;
export const replySubject = (s: string) => `Re: ${(s || "").replace(RE, "").trim() || "(no subject)"}`;
export const forwardSubject = (s: string) => `Fwd: ${(s || "").replace(FWD, "").trim() || "(no subject)"}`;

export const escapeHtml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
/** What you typed, as the HTML half of the email. */
export const typedHtml = (text: string) => `<div dir="ltr">${escapeHtml(text.replace(/\r\n?/g, "\n")).replace(/\n/g, "<br>")}</div>`;

/** Limits checked in the browser and again on the server. */
export const MAX_RECIPIENTS = 50;
export const MAX_BODY = 100_000;

// ── Address suggestions (To / Cc / Bcc) ────────────────────────────────────

/** Someone the address boxes can suggest. count: how often you've emailed
 *  them (0 when Google didn't say); saved: in your Google contacts. */
export type MailContact = { name: string; email: string; count: number; saved: boolean };

/** One list from several (accounts, the email itself): one row per address,
 *  keeping a real name over none and a saved contact's name over the rest. */
export function mergeContacts(...lists: MailContact[][]): MailContact[] {
  const by = new Map<string, MailContact>();
  for (const list of lists) {
    for (const c of list) {
      const email = c.email.trim().toLowerCase();
      if (!isEmail(email)) continue;
      const name = c.name.replace(/[\r\n]+/g, " ").trim();
      const was = by.get(email);
      if (!was) { by.set(email, { name: name.toLowerCase() === email ? "" : name, email, count: c.count, saved: c.saved }); continue; }
      const better = !!name && name.toLowerCase() !== email && (!was.name || (c.saved && !was.saved));
      by.set(email, { name: better ? name : was.name, email, count: was.count + c.count, saved: was.saved || c.saved });
    }
  }
  return [...by.values()];
}

/** Up to `max` people for what's typed: names or addresses that start with it
 *  first, then a word inside that starts with it, then anywhere. Ties go to
 *  who you email most, then saved contacts. People already in the box are skipped. */
export function suggestContacts(list: MailContact[], typed: string, skip: Set<string>, max = 6): MailContact[] {
  const q = typed.trim().replace(/^["<]+/, "").toLowerCase();
  if (!q) return [];
  const scored: { c: MailContact; s: number }[] = [];
  for (const c of list) {
    if (skip.has(c.email)) continue;
    const name = c.name.toLowerCase();
    let s = 0;
    if (c.email.startsWith(q) || name.startsWith(q)) s = 3;
    else if (name.split(/[\s.,'()_-]+/).some((w) => w.startsWith(q)) || c.email.split("@")[0].split(/[._+-]+/).some((w) => w.startsWith(q))) s = 2;
    else if (name.includes(q) || c.email.includes(q)) s = 1;
    if (s) scored.push({ c, s });
  }
  scored.sort((a, b) => b.s - a.s || b.c.count - a.c.count || Number(b.c.saved) - Number(a.c.saved) || (a.c.name || a.c.email).localeCompare(b.c.name || b.c.email));
  return scored.slice(0, max).map((x) => x.c);
}

/** What goes in the box when a suggestion is picked: `"Jane Doe" <jane@x.com>`, or the bare address. */
export function contactAddress(c: Pick<MailContact, "name" | "email">): string {
  const name = c.name.replace(/["<>\\\r\n]+/g, " ").replace(/\s+/g, " ").trim();
  return name && name.toLowerCase() !== c.email ? `"${name}" <${c.email}>` : c.email;
}
