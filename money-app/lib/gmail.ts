// Gmail for the Email page. Uses the same Google sign-in as the calendar
// (google_accounts); connecting from /email adds the gmail.modify permission
// to it. The only changes made to the mailbox are the inbox's own buttons and
// swipes (modifyThread): archive, trash, spam, flag (Gmail's star),
// read/unread; the replies and forwards you write and press Send on
// (sendMail); and a Gmail filter when you press Block (blockSender).
// Nothing is ever deleted for good.
//
// More than one Gmail account (2026-11-12): the main sign-in (google_accounts,
// shared with the calendar) is account "main"; extra Gmail-only sign-ins live
// in mail_accounts and go by their row id. Every call here names its account.
//
// Outlook too (2026-11-25): a mail_accounts row with provider "outlook" is a
// Microsoft 365 / Outlook mailbox. listThreads, getThreadSummary, getThread and
// modifyThread hand those to lib/outlook, so the rest of the Email page doesn't care which.
import { randomBytes } from "node:crypto";
import { GoogleApiError, getAccount, googleApiAs } from "@/lib/google-calendar";
import { createServiceClient } from "@/lib/supabase/server";
import { blockOutlookSender, forgetOutlookAccount, getOutlookThread, getOutlookThreadSummary, listOutlookThreads, modifyOutlookThread, outlookSentPeople, sendOutlookMail, unblockOutlookSender } from "@/lib/outlook";
import { escapeHtml, mergeContacts, readAddress, splitAddresses, typedHtml, type ComposeMode, type MailContact } from "@/lib/mail-compose";
export { gmailWebUrl } from "@/lib/gmail-url";

export type MailProvider = "gmail" | "outlook";
/** One mail account the inbox reads. id "main" = the main Google sign-in. */
export type MailAccount = { id: string; email: string | null; main: boolean; key: string; refresh_token: string; provider: MailProvider };
/** What the browser may know about an account (never the sign-in itself). */
export type MailAccountInfo = { id: string; email: string; main: boolean; provider: MailProvider };
export const accountInfo = (a: MailAccount): MailAccountInfo => ({ id: a.id, email: a.email ?? (a.provider === "outlook" ? "Outlook" : "Gmail"), main: a.main, provider: a.provider });

/** Your mail accounts: the main sign-in first, then extras (Gmail or Outlook) oldest first. */
export async function listMailAccounts(userId: string): Promise<MailAccount[]> {
  const [main, extra] = await Promise.all([
    getAccount(userId).catch(() => null),
    // Missing until supabase/mail_accounts.sql has been run: then there are no extras.
    // "*" so a database without the provider column yet still lists its Gmail extras.
    createServiceClient().from("mail_accounts").select("*").eq("user_id", userId).order("created_at")
      .then((r) => (r.error ? [] : (r.data ?? []) as { id: string; email: string; refresh_token: string; provider?: string | null }[])),
  ]);
  const out: MailAccount[] = [];
  if (main) out.push({ id: "main", email: main.email, main: true, key: userId, refresh_token: main.refresh_token, provider: "gmail" });
  for (const a of extra) {
    out.push({ id: a.id, email: a.email, main: false, key: `mail:${a.id}`, refresh_token: a.refresh_token, provider: a.provider === "outlook" ? "outlook" : "gmail" });
  }
  return out;
}

export async function getMailAccount(userId: string, id: string | null | undefined): Promise<MailAccount | null> {
  const want = id || "main";
  // A to-do's Gmail link names its account by address (…/mail/u/<address>/…), so that finds it too.
  const byEmail = want.includes("@") ? want.toLowerCase() : null;
  return (await listMailAccounts(userId)).find((a) => a.id === want || (!!byEmail && a.email?.toLowerCase() === byEmail)) ?? null;
}

/** Take an extra account out of the app (the main one goes with the calendar's Disconnect). */
export async function removeMailAccount(userId: string, id: string): Promise<void> {
  const db = createServiceClient();
  const { data } = await db.from("mail_accounts").select("*").eq("id", id).eq("user_id", userId).maybeSingle();
  if (!data) return;
  if (data.provider === "outlook") forgetOutlookAccount(`mail:${id}`);
  else fetch(`https://oauth2.googleapis.com/revoke?token=${data.refresh_token}`, { method: "POST" }).catch(() => {});
  const { error } = await db.from("mail_accounts").delete().eq("id", id).eq("user_id", userId);
  if (error) throw new Error(error.message);
}

const GM = "https://gmail.googleapis.com/gmail/v1/users/me";
/** Conversations a page shows when the caller doesn't say (the inbox passes its own: 20 / 50 / 100). */
const PAGE_SIZE = 20;
/** Conversations read from Gmail at once per account. Each is its own call;
 *  Google allows each account about 25 a second, so 100 at once would be refused. */
const AT_ONCE = 10;

/** The saved Google sign-in doesn't include Gmail yet: connect again from /email. */
export class GmailNeedsAccess extends Error {}
/** The Gmail API is switched off in the Google Cloud project the app signs in with. */
export class GmailApiOff extends Error {}
/** Google's "slow down" that waiting a few seconds didn't get past: this
 *  account used up what Google allows it in a minute (6,000 units since
 *  2026-05-01; reading one conversation's row costs 40, opening one 120).
 *  It clears by itself within a minute. Not a sign-in problem: before
 *  2026-12-04 it fell into GmailNeedsAccess and said "Reconnect", which
 *  never helps. The message names the account. */
export class GmailBusy extends Error {}

/** Google's "slow down" (too many calls this second, or this minute's
 *  allowance used up: "Quota exceeded for quota metric 'Total Query Cost'"). */
const isRateLimit = (e: GoogleApiError) =>
  e.status === 429 || (e.status === 403 && /rateLimitExceeded|userRateLimitExceeded|quotaExceeded|RESOURCE_EXHAUSTED|quota exceeded/i.test(`${e.reason ?? ""} ${e.message}`));
/** This minute's allowance is used up (not just "too fast this second"):
 *  asking again a few seconds later can't work, it only piles on more
 *  refused calls. So it's said straight away (2026-12-04). */
const isMinuteQuota = (e: GoogleApiError) => /per minute|Total Query Cost|quotaExceeded/i.test(`${e.reason ?? ""} ${e.message}`);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** When Google last said an account was out of this minute's allowance (per
 *  server copy). Background reading (the Sent-mail address book) waits it out
 *  instead of taking what's left from the email you're trying to open. */
const busySince = new Map<string, number>();
const BUSY_FOR = 60 * 1000;
const isBusyNow = (acct: MailAccount) => Date.now() - (busySince.get(acct.key) ?? 0) < BUSY_FOR;

async function gm<T>(acct: MailAccount, path: string, init?: RequestInit, tries = 0): Promise<T> {
  try {
    return await googleApiAs<T>(acct, path.startsWith("https://") ? path : `${GM}${path}`, init);
  } catch (e) {
    if (e instanceof GoogleApiError) {
      // Asked too fast this second: wait a moment and ask again (up to 3 times, about 4s in all).
      if (isRateLimit(e) && !isMinuteQuota(e) && tries < 3) {
        await sleep(500 * 2 ** tries + Math.random() * 300);
        return gm<T>(acct, path, init, tries + 1);
      }
      if (isRateLimit(e)) {
        busySince.set(acct.key, Date.now());
        throw new GmailBusy(`Google says ${acct.email ?? "this Gmail account"} has asked for too much mail in the last minute. Wait a minute, then try again.`);
      }
      if (e.reason === "notConnected") throw new GmailNeedsAccess("Google isn't connected yet.");
      if (e.reason === "accessNotConfigured" || e.reason === "SERVICE_DISABLED" || /has not been used in project|is disabled/i.test(e.message)) {
        throw new GmailApiOff("The Gmail API is turned off in the app's Google Cloud project.");
      }
      // Keep Google's own words: they say which case it is if this ever needs a look.
      if (e.status === 403 || /insufficient/i.test(e.message)) throw new GmailNeedsAccess(`Google said: ${e.message}`);
    }
    throw e;
  }
}

type Header = { name: string; value: string };
type Part = { mimeType?: string; filename?: string; headers?: Header[]; body?: { data?: string; size?: number; attachmentId?: string }; parts?: Part[] };
type RawMessage = { id: string; threadId: string; labelIds?: string[]; snippet?: string; internalDate?: string; payload?: Part };
type RawThread = { id: string; snippet?: string; historyId?: string; messages?: RawMessage[] };

const header = (m: RawMessage, name: string) =>
  m.payload?.headers?.find((h) => h.name.toLowerCase() === name.toLowerCase())?.value ?? "";

/** Gmail's snippets come HTML-escaped ("don&#39;t"). */
function unescapeHtml(s: string): string {
  return s
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&");
}

/** `"Jane Doe" <jane@x.com>` → name and address. A bare address names itself. */
export function parseAddress(raw: string): { name: string; email: string } {
  const m = raw.match(/^\s*"?([^"<]*?)"?\s*<([^>]+)>\s*$/);
  if (m) return { name: m[1].trim() || m[2].trim(), email: m[2].trim().toLowerCase() };
  const e = raw.trim();
  return { name: e, email: e.toLowerCase() };
}

export type MailSummary = {
  id: string;
  /** Which of your accounts it's in (MailAccount id). */
  account: string;
  subject: string;
  /** Who sent the newest message. */
  from: string;
  fromEmail: string;
  snippet: string;
  /** Newest message, epoch ms. */
  date: number;
  unread: boolean;
  /** Flagged — Gmail's star, on any message in it. */
  starred: boolean;
  /** Messages in the conversation. */
  count: number;
  /** In the inbox (not archived). Missing on rows made in the browser. */
  inInbox?: boolean;
  /** Outlook only: the newest message on the web (Gmail's link is built from the id). */
  webUrl?: string;
};

/** Run fn over items, `limit` at a time, keeping their order. */
async function inTurns<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  const worker = async () => { while (next < items.length) { const i = next++; out[i] = await fn(items[i]); } };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

type ThreadList = { threads?: { id: string; historyId?: string }[]; nextPageToken?: string };

// ── Rows already read ──────────────────────────────────────────────────────
// Reading one conversation's row costs 40 of the 6,000 units Google allows an
// account a minute (since 2026-05-01). The inbox read every row on every load:
// 50 a page, its unread group and returned reminders came to about 5,000, so
// opening an email or reloading in the same minute went over and failed
// (cmassenz@gmail.com, 2026-12-04). Gmail's list gives each conversation a
// historyId that changes whenever anything in it does (new mail, read, flag,
// label), so a row whose historyId hasn't moved is reused instead of read
// again. Kept per server copy: a fresh one reads each row once.
type Row = MailSummary & { inInbox: boolean };
const rows = new Map<string, { history: string | null; at: number; row: Row | null }>();
const ROWS_KEPT = 5000;
/** A row with no historyId to check (a returned reminder) is trusted this long after it was last checked. */
const ROW_FRESH = 2 * 60 * 1000;
const rowKey = (acct: MailAccount, id: string) => `${acct.key}:${id}`;
function keepRow(key: string, history: string | null, row: Row | null) {
  rows.delete(key);
  if (rows.size >= ROWS_KEPT) rows.delete(rows.keys().next().value!);
  rows.set(key, { history, at: Date.now(), row });
}
/** This app just changed it: read it again next time, whatever its historyId. */
const forgetRow = (acct: MailAccount, id: string) => { rows.delete(rowKey(acct, id)); };

/** One page of conversations: the inbox, a folder (labelIds; [] = all mail),
 *  or a Gmail search across all mail (q).
 *  withUnread: also the newest unread ones in the same place (up to `size`),
 *  for the inbox's "Unread" group on top, as Gmail's "Unread first" does.
 *  A conversation in both lists is read from Gmail once. */
export async function listThreads(acct: MailAccount, opts: { q?: string; pageToken?: string; size?: number; labelIds?: string[]; withUnread?: boolean } = {}): Promise<{ threads: MailSummary[]; unread: MailSummary[]; nextPageToken: string | null; partial?: boolean }> {
  if (acct.provider === "outlook") return listOutlookThreads(acct, opts);
  const size = Math.min(Math.max(Math.round(opts.size ?? PAGE_SIZE), 1), 100);
  const params = (extra: string[]) => {
    const p = new URLSearchParams({ maxResults: String(size) });
    if (opts.q?.trim()) p.set("q", opts.q.trim());
    else for (const l of [...(opts.labelIds ?? ["INBOX"]), ...extra]) p.append("labelIds", l);
    return p;
  };
  const main = params([]);
  if (opts.pageToken) main.set("pageToken", opts.pageToken);
  const [list, unreadList] = await Promise.all([
    gm<ThreadList>(acct, `/threads?${main}`),
    // Several labelIds = threads with all of them.
    opts.withUnread ? gm<ThreadList>(acct, `/threads?${params(["UNREAD"])}`).catch(() => ({}) as ThreadList) : Promise.resolve({} as ThreadList),
  ]);
  const mainIds = (list.threads ?? []).map((t) => t.id);
  const unreadIds = (unreadList.threads ?? []).map((t) => t.id);
  const ids = [...new Set([...unreadIds, ...mainIds])];
  const history = new Map([...(list.threads ?? []), ...(unreadList.threads ?? [])].map((t) => [t.id, t.historyId ?? null]));
  // One that still can't be read after the retries is left out rather than failing the page.
  // Once Google says this minute's allowance is gone, the rest would only be refused too: stop asking.
  let busy = false;
  const got = await inTurns(ids, AT_ONCE, (id) => (busy ? Promise.resolve(null)
    : getThreadSummary(acct, id, history.get(id)).catch((e) => { if (e instanceof GmailBusy) busy = true; return null; })));
  const byId = new Map(ids.map((id, i) => [id, got[i]]));
  const pick = (list: string[]) => list.map((id) => byId.get(id)).filter((t): t is MailSummary & { inInbox: boolean } => !!t);
  return {
    threads: pick(mainIds),
    // Gmail's own "unread" can lag a just-opened email by a moment: trust the conversation itself.
    unread: pick(unreadIds).filter((t) => t.unread),
    nextPageToken: list.nextPageToken ?? null,
    // Google ran out of this minute's allowance part way: the rest of the page
    // was left out. Said, so a short page (or none) doesn't read as all the mail.
    partial: busy,
  };
}

/** One of your own Gmail labels (Gmail's "folders"). Nested ones are named "Parent/Child". */
export type MailLabel = { id: string; name: string; color: string | null };
/** A label and the account it's in (the browser gets these). */
export type MailLabelInfo = MailLabel & { account: string };

type RawLabel = { id: string; name: string; type?: string; color?: { backgroundColor?: string } };
const toLabel = (l: RawLabel): MailLabel => ({ id: l.id, name: l.name, color: l.color?.backgroundColor ?? null });

/** Your own labels, A to Z (Gmail's built-in ones — Inbox, Sent, categories — left out). */
export async function listLabels(acct: MailAccount): Promise<MailLabel[]> {
  if (acct.provider === "outlook") return []; // Outlook folders aren't offered yet: Gmail labels only
  const r = await gm<{ labels?: RawLabel[] }>(acct, "/labels");
  return (r.labels ?? []).filter((l) => l.type === "user" && l.name).map(toLabel)
    .sort((a, b) => a.name.localeCompare(b.name, "en", { sensitivity: "base", numeric: true }));
}

/** A new label (shown in Gmail's side list). If one has that name already, that one. */
export async function createLabel(acct: MailAccount, name: string): Promise<MailLabel> {
  if (acct.provider === "outlook") throw new Error(FOLDERS_GMAIL_ONLY);
  try {
    return toLabel(await gm<RawLabel>(acct, "/labels", { method: "POST", body: JSON.stringify({ name, labelListVisibility: "labelShow", messageListVisibility: "show" }) }));
  } catch (e) {
    if (e instanceof GoogleApiError && e.status === 409) {
      const same = (await listLabels(acct)).find((l) => l.name.toLowerCase() === name.toLowerCase());
      if (same) return same;
    }
    throw e;
  }
}

/** Refused before anything changed (the name's taken, or the folder's gone). */
export class FolderRenameRefused extends Error {}

/** Renames a folder and everything inside it: "Old" → "New" also turns
 *  "Old/Child" into "New/Child", the way Gmail's own rename does. Works when
 *  "Old" is only a parent in name too (just its sub-folders are labels).
 *  Checks every new name is free first, so a clash changes nothing.
 *  Returns how many labels were renamed. */
export async function renameLabelPath(acct: MailAccount, from: string, to: string): Promise<number> {
  if (acct.provider === "outlook") throw new Error(FOLDERS_GMAIL_ONLY);
  const all = await listLabels(acct);
  const under = (name: string) => name === from || name.startsWith(`${from}/`);
  const moving = all.filter((l) => under(l.name)).sort((a, b) => a.name.split("/").length - b.name.split("/").length);
  if (!moving.length) throw new FolderRenameRefused(`"${from.split("/").join(" › ")}" isn't in Gmail any more. Reload the page.`);
  const movingIds = new Set(moving.map((l) => l.id));
  const taken = new Map(all.filter((l) => !movingIds.has(l.id)).map((l) => [l.name.toLowerCase(), l.name] as const));
  for (const l of moving) {
    const clash = taken.get(`${to}${l.name.slice(from.length)}`.toLowerCase());
    if (clash) throw new FolderRenameRefused(`There's already a folder called "${clash.split("/").join(" › ")}". Pick another name.`);
  }
  // Parents first, so Gmail always shows the new name with its sub-folders under it.
  let n = 0;
  for (const l of moving) {
    const next = `${to}${l.name.slice(from.length)}`;
    if (next === l.name) continue;
    await gm<RawLabel>(acct, `/labels/${encodeURIComponent(l.id)}`, { method: "PATCH", body: JSON.stringify({ name: next }) });
    n++;
  }
  return n;
}

/** Folders are Gmail labels; an Outlook mailbox says so instead of failing oddly. */
export const FOLDERS_GMAIL_ONLY = "Folders work for Gmail accounts for now. Move this one in Outlook.";

/** Label ids the inbox may add or take off: your labels, and Inbox itself (a "move"). */
export const isMovableLabel = (id: unknown): id is string => typeof id === "string" && (id === "INBOX" || /^Label_[A-Za-z0-9_-]{1,64}$/.test(id));

/** Put a conversation in a folder / take it out of one (every message in it). */
export async function relabelThread(acct: MailAccount, id: string, add: string[], remove: string[]): Promise<void> {
  if (acct.provider === "outlook") throw new Error(FOLDERS_GMAIL_ONLY);
  if (!/^[0-9a-f]+$/i.test(id)) throw new Error("That email couldn't be found.");
  if (![...add, ...remove].every(isMovableLabel)) throw new Error("That folder couldn't be found.");
  if (!add.length && !remove.length) return;
  try {
    await gm(acct, `/threads/${id}/modify`, { method: "POST", body: JSON.stringify({ addLabelIds: add, removeLabelIds: remove }) });
  } finally {
    forgetRow(acct, id);
  }
}

/** One conversation's row (who, subject, when…), and whether it's in the inbox
 *  right now. null if Gmail has nothing for it. The inbox list uses it, and so
 *  do reminders that came back. history: the historyId Gmail's list gave it;
 *  the row read before is reused while that hasn't changed (see `rows`). */
export async function getThreadSummary(acct: MailAccount, id: string, history?: string | null): Promise<Row | null> {
  if (acct.provider === "outlook") return getOutlookThreadSummary(acct, id);
  if (!/^[0-9a-f]+$/i.test(id)) return null;
  const key = rowKey(acct, id);
  const hit = rows.get(key);
  if (hit && (history ? hit.history === history : Date.now() - hit.at < ROW_FRESH)) {
    if (history) hit.at = Date.now();
    return hit.row;
  }
  const meta = "format=metadata&metadataHeaders=From&metadataHeaders=Subject&metadataHeaders=Date";
  const t = await gm<RawThread>(acct, `/threads/${id}?${meta}`);
  const row = threadRow(acct, id, t);
  keepRow(key, t?.historyId ?? history ?? null, row);
  return row;
}

function threadRow(acct: MailAccount, id: string, t: RawThread | null): Row | null {
  const msgs = t?.messages ?? [];
  if (!msgs.length) return null;
  const last = msgs[msgs.length - 1];
  const from = parseAddress(header(last, "From"));
  return {
    id,
    account: acct.id,
    subject: header(msgs[0], "Subject") || "(no subject)",
    from: from.name,
    fromEmail: from.email,
    snippet: unescapeHtml(last.snippet ?? t?.snippet ?? ""),
    date: Number(last.internalDate) || Date.parse(header(last, "Date")) || 0,
    unread: msgs.some((m) => m.labelIds?.includes("UNREAD")),
    starred: msgs.some((m) => m.labelIds?.includes("STARRED")),
    count: msgs.length,
    inInbox: msgs.some((m) => m.labelIds?.includes("INBOX")),
  };
}

export type MailMessage = {
  id: string;
  from: string;
  fromEmail: string;
  to: string;
  cc: string;
  /** Where the sender asked replies to go, when it isn't their From address. */
  replyTo?: string;
  date: number;
  subject: string;
  snippet: string;
  /** The HTML body when there is one (shown in a sandboxed frame), else null. */
  html: string | null;
  text: string | null;
  attachments: { filename: string; size: number }[];
  /** A draft you saved and haven't sent yet. */
  draft?: boolean;
};

export type MailThread = {
  id: string; subject: string; messages: MailMessage[];
  unread: boolean; starred: boolean; inInbox: boolean; inTrash: boolean;
  provider: MailProvider;
  /** Outlook only: the newest message on the web. */
  webUrl?: string;
};

const decode = (data: string) => Buffer.from(data, "base64url").toString("utf8");

/** Walk a message's parts for its bodies and attachment names. */
function bodies(p: Part | undefined, out: { html: string | null; text: string | null; attachments: { filename: string; size: number }[] }) {
  if (!p) return out;
  if (p.filename && (p.body?.attachmentId || p.body?.size)) {
    out.attachments.push({ filename: p.filename, size: p.body?.size ?? 0 });
  } else if (p.body?.data) {
    if (p.mimeType === "text/html" && out.html === null) out.html = decode(p.body.data);
    else if (p.mimeType === "text/plain" && out.text === null) out.text = decode(p.body.data);
  }
  for (const c of p.parts ?? []) bodies(c, out);
  return out;
}

/** A whole conversation, every message with its body. */
export async function getThread(acct: MailAccount, id: string): Promise<MailThread> {
  if (acct.provider === "outlook") return getOutlookThread(acct, id);
  if (!/^[0-9a-f]+$/i.test(id)) throw new Error("That email couldn't be found.");
  const t = await gm<RawThread>(acct, `/threads/${id}?format=full`);
  const messages = (t.messages ?? []).map((m): MailMessage => {
    const from = parseAddress(header(m, "From"));
    const b = bodies(m.payload, { html: null, text: null, attachments: [] });
    return {
      id: m.id,
      from: from.name,
      fromEmail: from.email,
      to: header(m, "To"),
      cc: header(m, "Cc"),
      replyTo: header(m, "Reply-To") || undefined,
      date: Number(m.internalDate) || Date.parse(header(m, "Date")) || 0,
      subject: header(m, "Subject"),
      snippet: unescapeHtml(m.snippet ?? ""),
      ...b,
      draft: !!m.labelIds?.includes("DRAFT"),
    };
  });
  const has = (label: string) => (t.messages ?? []).some((m) => m.labelIds?.includes(label));
  return {
    id: t.id, subject: messages[0]?.subject || "(no subject)", messages,
    unread: has("UNREAD"), starred: has("STARRED"), inInbox: has("INBOX"), inTrash: has("TRASH"),
    provider: "gmail",
  };
}

/** What the inbox's buttons and swipes can do to a conversation. */
export const MAIL_ACTIONS = ["archive", "unarchive", "trash", "untrash", "read", "unread", "flag", "unflag", "spam", "unspam"] as const;
export type MailAction = (typeof MAIL_ACTIONS)[number];

const LABELS: Partial<Record<MailAction, { addLabelIds?: string[]; removeLabelIds?: string[] }>> = {
  archive: { removeLabelIds: ["INBOX"] },
  unarchive: { addLabelIds: ["INBOX"] },
  read: { removeLabelIds: ["UNREAD"] },
  unread: { addLabelIds: ["UNREAD"] },
  flag: { addLabelIds: ["STARRED"] },
  unflag: { removeLabelIds: ["STARRED"] },
  // Report spam: Gmail learns from it, as with its own button.
  spam: { addLabelIds: ["SPAM"], removeLabelIds: ["INBOX"] },
  unspam: { addLabelIds: ["INBOX"], removeLabelIds: ["SPAM"] },
};

/** Archive, trash (Gmail's Delete — it empties itself after 30 days), spam,
 *  flag or mark a whole conversation. Undo is the opposite action. */
export async function modifyThread(acct: MailAccount, id: string, action: MailAction): Promise<void> {
  if (acct.provider === "outlook") return modifyOutlookThread(acct, id, action);
  if (!/^[0-9a-f]+$/i.test(id)) throw new Error("That email couldn't be found.");
  const body = action === "trash" || action === "untrash" ? null : LABELS[action];
  if (body === undefined) throw new Error("Unknown action.");
  try {
    if (!body) await gm(acct, `/threads/${id}/${action}`, { method: "POST" });
    else await gm(acct, `/threads/${id}/modify`, { method: "POST", body: JSON.stringify(body) });
  } finally {
    // After the change, so a list read while it was on its way can't keep the old row.
    forgetRow(acct, id);
  }
}

// ── Writing: Reply, Reply all, Forward ─────────────────────────────────────

/** What the email page's reply box sends. Addresses are checked before this. */
export type MailDraft = {
  mode: ComposeMode;
  threadId: string;
  /** The message it answers or forwards; the newest if left out or not in the conversation. */
  messageId?: string | null;
  to: string[]; cc: string[]; bcc: string[];
  subject: string;
  /** What you typed (plain text). */
  text: string;
  /** Reply: put the earlier email under yours, as Gmail does. Forward always includes it. */
  quote: boolean;
};

/** Gmail takes one email up to 25 MB; a forward's attachments must fit under that. */
const MAX_FORWARD_BYTES = 20 * 1024 * 1024;
const PT = "America/Los_Angeles";
const CRLF = "\r\n";

/** "Mon, Nov 23, 2026, 7:41 AM", the way the quoted line says when. */
const quoteWhen = (ms: number) =>
  new Date(ms).toLocaleString("en-US", { timeZone: PT, weekday: "short", month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" });

/** An HTML email without its <html>/<head>/<body> wrapping, to sit inside a quote. */
function bodyInner(html: string): string {
  const m = html.match(/<body[^>]*>([\s\S]*)<\/body>/i);
  return (m ? m[1] : html).replace(/<!doctype[^>]*>/gi, "").replace(/<head[\s\S]*?<\/head>/gi, "").replace(/<\/?(html|body)[^>]*>/gi, "");
}
/** Rough plain text of an HTML email, for the plain-text half of a reply. */
function htmlText(html: string): string {
  return unescapeHtml(bodyInner(html)
    .replace(/<(style|script)[\s\S]*?<\/\1>/gi, "")
    .replace(/<br\s*\/?>/gi, "\n").replace(/<\/(p|div|tr|li|h\d)>/gi, "\n")
    .replace(/<[^>]+>/g, ""))
    .replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
}

/** A header value with anything outside plain ASCII written the way email
 *  allows (RFC 2047), in short pieces. Line breaks are taken out first, so
 *  nothing typed can add a header of its own. */
function headerText(s: string): string {
  const v = s.replace(/[\r\n]+/g, " ").trim();
  if (/^[\x20-\x7e]*$/.test(v)) return v;
  const words: string[] = [];
  let chunk = "";
  for (const ch of v) {
    if (Buffer.byteLength(chunk + ch) > 45) { words.push(chunk); chunk = ""; }
    chunk += ch;
  }
  if (chunk) words.push(chunk);
  return words.map((w) => `=?UTF-8?B?${Buffer.from(w, "utf8").toString("base64")}?=`).join(`${CRLF} `);
}
/** One person for a To / Cc / Bcc line. */
function headerAddress(raw: string): string {
  const { name, email } = readAddress(raw);
  const n = name.replace(/[\r\n]+/g, " ").trim();
  if (!n || n.toLowerCase() === email) return email;
  return /^[\x20-\x7e]*$/.test(n) ? `"${n.replace(/["\\]/g, "\\$&")}" <${email}>` : `${headerText(n)} <${email}>`;
}
const base64Lines = (buf: Buffer) => buf.toString("base64").replace(/.{76}(?=.)/g, `$&${CRLF}`);
const boundary = () => `=_mail_${randomBytes(12).toString("hex")}`;

type OutFile = { filename: string; mimeType: string; data: Buffer; contentId: string | null; inline: boolean };

/** The email itself (RFC 822): headers, the typed text as plain text and HTML, and any files. */
function buildMime(h: { from: string | null; to: string[]; cc: string[]; bcc: string[]; subject: string; inReplyTo: string; references: string },
  text: string, html: string, files: OutFile[]): string {
  const lines: string[] = [];
  if (h.from) lines.push(`From: ${h.from}`);
  // A draft can be saved before you've said who it goes to.
  if (h.to.length) lines.push(`To: ${h.to.map(headerAddress).join(", ")}`);
  if (h.cc.length) lines.push(`Cc: ${h.cc.map(headerAddress).join(", ")}`);
  // Gmail takes this line off before it goes out; the people on it still get it.
  if (h.bcc.length) lines.push(`Bcc: ${h.bcc.map(headerAddress).join(", ")}`);
  lines.push(`Subject: ${headerText(h.subject)}`);
  if (h.inReplyTo) lines.push(`In-Reply-To: ${h.inReplyTo}`);
  if (h.references) lines.push(`References: ${h.references}`);
  lines.push("MIME-Version: 1.0");

  const alt = boundary();
  const altPart = [
    `Content-Type: multipart/alternative; boundary="${alt}"`, "",
    `--${alt}`, "Content-Type: text/plain; charset=UTF-8", "Content-Transfer-Encoding: base64", "", base64Lines(Buffer.from(text, "utf8")),
    `--${alt}`, "Content-Type: text/html; charset=UTF-8", "Content-Transfer-Encoding: base64", "", base64Lines(Buffer.from(html, "utf8")),
    `--${alt}--`,
  ];
  if (!files.length) return [...lines, ...altPart, ""].join(CRLF);

  const mixed = boundary();
  const out = [...lines, `Content-Type: multipart/mixed; boundary="${mixed}"`, "", `--${mixed}`, ...altPart];
  for (const f of files) {
    const name = headerText(f.filename).replace(/"/g, "'");
    const type = /^[\w.+-]+\/[\w.+-]+$/.test(f.mimeType) ? f.mimeType : "application/octet-stream";
    out.push(`--${mixed}`, `Content-Type: ${type}; name="${name}"`, `Content-Disposition: ${f.inline ? "inline" : "attachment"}; filename="${name}"`);
    if (f.contentId) out.push(`Content-ID: ${f.contentId}`);
    out.push("Content-Transfer-Encoding: base64", "", base64Lines(f.data));
  }
  out.push(`--${mixed}--`, "");
  return out.join(CRLF);
}

/** The forwarded email's files (pictures inside it too, so they still show). */
async function forwardFiles(acct: MailAccount, m: RawMessage): Promise<OutFile[]> {
  const parts: Part[] = [];
  const walk = (p: Part | undefined) => { if (!p) return; if (p.filename && (p.body?.attachmentId || p.body?.data)) parts.push(p); (p.parts ?? []).forEach(walk); };
  walk(m.payload);
  const total = parts.reduce((n, p) => n + (p.body?.size ?? 0), 0);
  if (total > MAX_FORWARD_BYTES) throw new Error(`Its attachments are too big to forward from here (${Math.round(total / 1048576)} MB). Use "Open in Gmail" to forward it.`);
  const out: OutFile[] = [];
  for (const p of parts) {
    const data = p.body?.data ?? (await gm<{ data?: string }>(acct, `/messages/${m.id}/attachments/${encodeURIComponent(p.body!.attachmentId!)}`)).data;
    if (!data) continue;
    const ph = (name: string) => p.headers?.find((x) => x.name.toLowerCase() === name)?.value ?? "";
    const cid = ph("content-id").replace(/[\r\n]+/g, "").trim();
    out.push({
      filename: p.filename || "attachment", mimeType: p.mimeType || "application/octet-stream",
      data: Buffer.from(data, "base64url"),
      contentId: /^<[^<>\s]{1,250}>$/.test(cid) ? cid : null,
      inline: /^inline/i.test(ph("content-disposition")) && /^<[^<>\s]{1,250}>$/.test(cid),
    });
  }
  return out;
}

/** Your name and address as Gmail sends them ("Chris Massenzio <…>"), or null to let Gmail fill it in. */
async function sendAsFrom(acct: MailAccount): Promise<string | null> {
  const r = await gm<{ sendAs?: { sendAsEmail: string; displayName?: string; isDefault?: boolean; isPrimary?: boolean }[] }>(acct, "/settings/sendAs").catch(() => null);
  const list = r?.sendAs ?? [];
  const me = list.find((s) => acct.email && s.sendAsEmail.toLowerCase() === acct.email.toLowerCase()) ?? list.find((s) => s.isDefault) ?? list.find((s) => s.isPrimary);
  if (!me) return null;
  return headerAddress(me.displayName ? `${me.displayName} <${me.sendAsEmail}>` : me.sendAsEmail);
}

/** Send a reply or forward from this account. It goes in the same conversation
 *  (Gmail's threadId plus the In-Reply-To / References lines other mail
 *  programs use), and shows in Sent like any email you write in Gmail. */
export async function sendMail(acct: MailAccount, d: MailDraft): Promise<void> {
  if (acct.provider === "outlook") return sendOutlookMail(acct, d);
  await postOutgoing(acct, "send", await buildOutgoing(acct, d));
}

/** Keep a reply or forward in this account's Drafts, in the same conversation,
 *  to finish later in Gmail. Nothing is sent. */
export async function saveDraft(acct: MailAccount, d: MailDraft): Promise<void> {
  if (acct.provider === "outlook") return sendOutlookMail(acct, d, { keep: true });
  await postOutgoing(acct, "draft", await buildOutgoing(acct, d));
}

/** The reply or forward itself (RFC 822, with the earlier email quoted or
 *  forwarded) and the conversation it joins. */
async function buildOutgoing(acct: MailAccount, d: MailDraft): Promise<{ raw: string; threadId: string }> {
  if (!/^[0-9a-f]+$/i.test(d.threadId)) throw new Error("That email couldn't be found.");
  const [t, from] = await Promise.all([gm<RawThread>(acct, `/threads/${d.threadId}?format=full`), sendAsFrom(acct)]);
  const msgs = (t.messages ?? []).filter((m) => !m.labelIds?.includes("DRAFT"));
  const m = msgs.find((x) => x.id === d.messageId) ?? msgs[msgs.length - 1];
  if (!m) throw new Error("That email couldn't be found.");

  const sender = parseAddress(header(m, "From"));
  const who = sender.name && sender.name.toLowerCase() !== sender.email ? `${sender.name} <${sender.email}>` : sender.email;
  const when = quoteWhen(Number(m.internalDate) || Date.parse(header(m, "Date")) || Date.now());
  const orig = bodies(m.payload, { html: null, text: null, attachments: [] });
  const origText = orig.text ?? (orig.html ? htmlText(orig.html) : unescapeHtml(m.snippet ?? ""));
  const origHtml = orig.html ? bodyInner(orig.html) : typedHtml(origText);
  const mine = d.text.replace(/\r\n?/g, "\n");

  let text = mine;
  let html = typedHtml(mine);
  if (d.mode === "forward") {
    const head = [`From: ${who}`, `Date: ${when}`, `Subject: ${header(m, "Subject")}`, `To: ${header(m, "To")}`, ...(header(m, "Cc") ? [`Cc: ${header(m, "Cc")}`] : [])];
    text = `${mine}\n\n---------- Forwarded message ---------\n${head.join("\n")}\n\n${origText}`;
    html = `${html}<br><div class="gmail_quote"><div dir="ltr" class="gmail_attr">---------- Forwarded message ---------<br>${head.map(escapeHtml).join("<br>")}<br></div><br>${origHtml}</div>`;
  } else if (d.quote) {
    text = `${mine}\n\nOn ${when}, ${who} wrote:\n${origText.split("\n").map((l) => `> ${l}`).join("\n")}`;
    html = `${html}<br><div class="gmail_quote"><div dir="ltr" class="gmail_attr">On ${escapeHtml(when)}, ${escapeHtml(who)} wrote:<br></div>`
      + `<blockquote class="gmail_quote" style="margin:0px 0px 0px 0.8ex;border-left:1px solid rgb(204,204,204);padding-left:1ex">${origHtml}</blockquote></div>`;
  }

  const msgId = header(m, "Message-ID").replace(/[\r\n]+/g, " ").trim();
  const refs = header(m, "References").replace(/[\r\n]+/g, " ").trim();
  const files = d.mode === "forward" ? await forwardFiles(acct, m) : [];
  const raw = buildMime({
    from, to: d.to, cc: d.cc, bcc: d.bcc, subject: d.subject,
    inReplyTo: msgId, references: [refs, msgId].filter(Boolean).join(" ").slice(-4000),
  }, text, html, files);
  return { raw, threadId: t.id };
}

/** Hand the email to Gmail: send it, or keep it as a draft. */
async function postOutgoing(acct: MailAccount, what: "send" | "draft", o: { raw: string; threadId: string }): Promise<void> {
  // Sending takes the message itself; a draft wraps it ({ message: … }).
  const wrap = (m: { raw?: string; threadId: string }) => (what === "send" ? m : { message: m });
  if (Buffer.byteLength(o.raw) < 4 * 1024 * 1024) {
    await gm(acct, what === "send" ? "/messages/send" : "/drafts", {
      method: "POST", body: JSON.stringify(wrap({ raw: Buffer.from(o.raw, "utf8").toString("base64url"), threadId: o.threadId })),
    });
    return;
  }
  // A big one (a forward with files): Google's upload address takes up to 35 MB.
  const b = boundary();
  const body = [`--${b}`, "Content-Type: application/json; charset=UTF-8", "", JSON.stringify(wrap({ threadId: o.threadId })), `--${b}`, "Content-Type: message/rfc822", "", o.raw, `--${b}--`, ""].join(CRLF);
  await gm(acct, `https://gmail.googleapis.com/upload/gmail/v1/users/me/${what === "send" ? "messages/send" : "drafts"}?uploadType=multipart`, {
    method: "POST", body, headers: { "content-type": `multipart/related; boundary=${b}` }, signal: AbortSignal.timeout(60000),
  });
}

// ── Block ──────────────────────────────────────────────────────────────────

/** Block: a Gmail filter that sends this sender's new mail straight to Trash
 *  (Gmail's own Block isn't open to apps). Returns the filter's id, for Undo.
 *  Already blocked: that filter's id. Needs the gmail.settings.basic permission. */
export async function blockSender(acct: MailAccount, email: string): Promise<string> {
  if (acct.provider === "outlook") return blockOutlookSender(acct, email);
  const want = email.toLowerCase();
  try {
    const f = await gm<{ id: string }>(acct, "/settings/filters", {
      method: "POST", body: JSON.stringify({ criteria: { from: want }, action: { addLabelIds: ["TRASH"], removeLabelIds: ["INBOX"] } }),
    });
    return f.id;
  } catch (e) {
    if (e instanceof GoogleApiError && e.status === 400 && /exist/i.test(e.message)) {
      const r = await gm<{ filter?: { id: string; criteria?: { from?: string } }[] }>(acct, "/settings/filters");
      const same = (r.filter ?? []).find((f) => f.criteria?.from?.toLowerCase() === want);
      if (same) return same.id;
    }
    throw e;
  }
}

/** Undo a Block: take its filter away. */
export async function unblockSender(acct: MailAccount, blockId: string): Promise<void> {
  if (acct.provider === "outlook") return unblockOutlookSender(acct, blockId);
  await gm(acct, `/settings/filters/${encodeURIComponent(blockId)}`, { method: "DELETE" });
}

// ── Address suggestions ────────────────────────────────────────────────────

/** Sent emails read for the Gmail address book. Each costs 20 of the 6,000
 *  units Google allows an account a minute: 150 took about half of it, a
 *  moment after an email opened, and the next email then wouldn't open
 *  ("asked for too much mail", 2026-12-04). 40 still finds who you email most. */
const SENT_READ = 40;

/** The people in this account's newest sent emails (To and Cc), with how
 *  often each was emailed: what the To / Cc / Bcc boxes suggest when its
 *  Google contacts can't be read (lib/mail-contacts). Each email is its own
 *  call, so it stops after about 8 seconds with what it has. */
export async function sentPeople(acct: MailAccount, n?: number): Promise<MailContact[]> {
  // Outlook has no such limit: it keeps reading 150.
  if (acct.provider === "outlook") return outlookSentPeople(acct, n ?? 150);
  // It runs by itself a moment after an email opens: never while Google says
  // this account is out of this minute's allowance.
  if (isBusyNow(acct)) throw new GmailBusy(`${acct.email ?? "This Gmail account"} is out of Google's allowance for this minute.`);
  const list = await gm<{ messages?: { id: string }[] }>(acct, `/messages?labelIds=SENT&maxResults=${n ?? SENT_READ}`);
  const stopAt = Date.now() + 8000;
  const sent = await inTurns(list.messages ?? [], AT_ONCE, (m) => (Date.now() > stopAt ? Promise.resolve(null)
    : gm<RawMessage>(acct, `/messages/${m.id}?format=metadata&metadataHeaders=To&metadataHeaders=Cc`).catch(() => null)));
  const people: MailContact[] = [];
  for (const m of sent) {
    if (!m) continue;
    for (const raw of splitAddresses(`${header(m, "To")}, ${header(m, "Cc")}`)) {
      const a = readAddress(raw);
      people.push({ name: a.name, email: a.email, count: 1, saved: false });
    }
  }
  const me = acct.email?.toLowerCase();
  return mergeContacts(people).filter((c) => c.email !== me);
}
