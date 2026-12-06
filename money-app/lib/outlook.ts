// Outlook / Microsoft 365 mail for the Email page, beside Gmail (2026-11-25).
// Signs in through the app registered in Microsoft Entra (env
// MICROSOFT_CLIENT_ID + MICROSOFT_CLIENT_SECRET, optional MICROSOFT_TENANT)
// and reads the mailbox through Microsoft Graph. Each address is a row in
// mail_accounts with provider "outlook". Same promise as Gmail: the only
// changes made to the mailbox are the inbox's own buttons and swipes —
// archive, delete (to Deleted Items), junk, flag, read/unread — the replies
// and forwards you press Send on, and an inbox rule when you press Block.
// Nothing is deleted for good.
//
// Outlook's conversation id isn't safe in a web address, so the app's id for
// a conversation is its Graph conversationId written in base64url.
//
// No runtime imports from lib/gmail: it imports this file, so only types here.
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { createServiceClient } from "@/lib/supabase/server";
import type { MailAccount, MailAction, MailDraft, MailMessage, MailSummary, MailThread } from "@/lib/gmail";
import { formatAddress, mergeContacts, readAddress, typedHtml, type MailContact } from "@/lib/mail-compose";

const GRAPH = "https://graph.microsoft.com/v1.0";
// Mail.Send: Reply / Forward. MailboxSettings.ReadWrite: Block (an inbox rule). Both added 2026-11-26.
const SCOPES = "openid email profile offline_access https://graph.microsoft.com/User.Read https://graph.microsoft.com/Mail.ReadWrite https://graph.microsoft.com/Mail.Send https://graph.microsoft.com/MailboxSettings.ReadWrite";
const PAGE_SIZE = 20;

export const outlookConfigured = () => !!(process.env.MICROSOFT_CLIENT_ID && process.env.MICROSOFT_CLIENT_SECRET);
const tenant = () => process.env.MICROSOFT_TENANT || "common";
const login = (path: string) => `https://login.microsoftonline.com/${encodeURIComponent(tenant())}/oauth2/v2.0/${path}`;
export const outlookRedirectUri = (origin: string) => `${origin}/api/microsoft/callback`;

/** Microsoft won't take the saved sign-in any more (expired, revoked, password
 *  changed). Only signing in again fixes it, so the page offers Reconnect. */
export class OutlookSignInExpired extends Error {}
/** Signed in, but Microsoft refused to let the app read or change the mail. */
export class OutlookNeedsAccess extends Error {}

// ── Sign-in ────────────────────────────────────────────────────────────────
// The state names who started it and is signed (like Google's), so the
// callback can trust it even in a browser that isn't signed in to the app
// (the iPhone app hands sign-ins to Safari).
const STATE_TTL = 15 * 60 * 1000;
const stateSig = (body: string) => createHmac("sha256", process.env.MICROSOFT_CLIENT_SECRET!).update(`outlook-state:${body}`).digest("base64url");

export function makeOutlookState(userId: string): string {
  const body = `${userId}.${Date.now() + STATE_TTL}.${randomBytes(8).toString("hex")}`;
  return `${body}.${stateSig(body)}`;
}

/** The user who started this Microsoft sign-in, or null if forged or stale. */
export function readOutlookState(state: string | null): string | null {
  if (!state) return null;
  const cut = state.lastIndexOf(".");
  if (cut < 0) return null;
  const body = state.slice(0, cut);
  const sig = Buffer.from(state.slice(cut + 1));
  const want = Buffer.from(stateSig(body));
  if (sig.length !== want.length || !timingSafeEqual(sig, want)) return null;
  const [userId, exp] = body.split(".");
  return userId && Number(exp) > Date.now() ? userId : null;
}

/** Microsoft's sign-in screen; it asks which account so another can be picked. */
export function outlookAuthUrl(origin: string, state: string): string {
  const q = new URLSearchParams({
    client_id: process.env.MICROSOFT_CLIENT_ID!, response_type: "code", redirect_uri: outlookRedirectUri(origin),
    response_mode: "query", scope: SCOPES, state, prompt: "select_account",
  });
  return `${login("authorize")}?${q}`;
}

type TokenAnswer = { access_token: string; expires_in: number; refresh_token?: string };

async function tokenCall(body: Record<string, string>): Promise<TokenAnswer> {
  const res = await fetch(login("token"), {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: process.env.MICROSOFT_CLIENT_ID!, client_secret: process.env.MICROSOFT_CLIENT_SECRET!, scope: SCOPES, ...body }),
    signal: AbortSignal.timeout(10000),
  });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (j.error === "invalid_grant" && body.grant_type === "refresh_token") {
      throw new OutlookSignInExpired("The Outlook sign-in ran out. Reconnect it to keep using it here.");
    }
    // Microsoft's words start with a code (AADSTS…) that says which case it is.
    throw new Error(String(j.error_description || j.error || `Microsoft answered ${res.status}`).split("\r\n")[0]);
  }
  return j as TokenAnswer;
}

const tokens = new Map<string, { token: string; exp: number }>();

/** A fresh Graph token for this account. Microsoft hands back a new long-lasting
 *  sign-in each time, and that one is saved so it never runs out while used. */
async function accessToken(acct: MailAccount): Promise<string> {
  const hit = tokens.get(acct.key);
  if (hit && hit.exp > Date.now() + 60_000) return hit.token;
  const t = await tokenCall({ grant_type: "refresh_token", refresh_token: acct.refresh_token });
  tokens.set(acct.key, { token: t.access_token, exp: Date.now() + t.expires_in * 1000 });
  if (t.refresh_token && t.refresh_token !== acct.refresh_token) {
    acct.refresh_token = t.refresh_token;
    await createServiceClient().from("mail_accounts").update({ refresh_token: t.refresh_token }).eq("id", acct.id);
  }
  return t.access_token;
}

/** Saves an Outlook account from the sign-in's one-time code. Signing in to the
 *  same address again just renews it. */
export async function connectOutlookAccount(userId: string, origin: string, code: string): Promise<{ email: string }> {
  const t = await tokenCall({ code, grant_type: "authorization_code", redirect_uri: outlookRedirectUri(origin) });
  if (!t.refresh_token) throw new Error("Microsoft didn't hand back a long-lasting sign-in. Try again.");
  const me = await fetch(`${GRAPH}/me?$select=mail,userPrincipalName`, { headers: { authorization: `Bearer ${t.access_token}` }, signal: AbortSignal.timeout(10000) })
    .then((r) => r.json() as Promise<{ mail?: string | null; userPrincipalName?: string }>).catch(() => null);
  const email = (me?.mail || me?.userPrincipalName || "").toLowerCase();
  if (!email) throw new Error("Microsoft didn't say which account that was. Try again.");
  const db = createServiceClient();
  const { data: same } = await db.from("mail_accounts").select("id,provider").eq("user_id", userId).eq("email", email).maybeSingle();
  if (same && (same as { provider?: string }).provider !== "outlook") throw new Error(`${email} is already in the inbox as a Gmail account.`);
  const { data, error } = await db.from("mail_accounts")
    .upsert({ user_id: userId, email, refresh_token: t.refresh_token, provider: "outlook" }, { onConflict: "user_id,email" }).select("id").single();
  if (error) throw new Error(/provider/.test(error.message) ? "Outlook accounts need a one-time database update first (supabase/mail_accounts.sql)." : error.message);
  tokens.delete(`mail:${data.id}`);
  return { email };
}

/** Microsoft has no "revoke" call for one sign-in, so removing just forgets it. */
export function forgetOutlookAccount(acctKey: string) {
  tokens.delete(acctKey);
}

// ── Graph ──────────────────────────────────────────────────────────────────
type GraphError = { error?: { code?: string; message?: string } };

async function gx<T>(acct: MailAccount, pathOrUrl: string, init: RequestInit = {}, retried = false): Promise<T> {
  const url = pathOrUrl.startsWith("https://") ? pathOrUrl : `${GRAPH}/me${pathOrUrl}`;
  const res = await fetch(url, {
    ...init,
    headers: {
      authorization: `Bearer ${await accessToken(acct)}`,
      "content-type": "application/json",
      prefer: 'outlook.body-content-type="html"',
      ...(init.headers ?? {}),
    },
    signal: AbortSignal.timeout(15000),
  });
  if (res.status === 204) return undefined as T;
  const j = (await res.json().catch(() => ({}))) as T & GraphError;
  if (res.ok) return j;
  if (!retried && res.status === 401) {
    tokens.delete(acct.key);
    return gx<T>(acct, pathOrUrl, init, true);
  }
  // Too many at once: Microsoft says how long to wait. Wait once if it's short.
  if (!retried && res.status === 429) {
    const wait = Math.min(5, Number(res.headers.get("retry-after")) || 1);
    await new Promise((r) => setTimeout(r, wait * 1000));
    return gx<T>(acct, pathOrUrl, init, true);
  }
  const msg = j.error?.message || `Outlook answered ${res.status}`;
  if (res.status === 401) throw new OutlookSignInExpired("The Outlook sign-in ran out. Reconnect it to keep using it here.");
  if (res.status === 403 || j.error?.code === "ErrorAccessDenied") throw new OutlookNeedsAccess(`Microsoft said: ${msg}`);
  throw new Error(`Outlook said: ${msg}`);
}

/** Graph's query options keep their literal "$" (values encoded as usual). */
const odata = (opts: Record<string, string>) => Object.entries(opts).map(([k, v]) => `$${k}=${encodeURIComponent(v)}`).join("&");

/** The app's id for a conversation ↔ Outlook's conversationId. */
const toAppId = (conversationId: string) => Buffer.from(conversationId, "utf8").toString("base64url");
function fromAppId(id: string): string {
  if (!/^[A-Za-z0-9_-]{6,512}$/.test(id)) throw new Error("That email couldn't be found.");
  return Buffer.from(id, "base64url").toString("utf8");
}
/** A $filter for every message in one conversation (quotes doubled, OData's way). */
const inConversation = (id: string) => `conversationId eq '${fromAppId(id).replace(/'/g, "''")}'`;

type Addr = { emailAddress?: { name?: string; address?: string } };
type RawMsg = {
  id: string; conversationId?: string; subject?: string | null; from?: Addr; toRecipients?: Addr[]; ccRecipients?: Addr[]; replyTo?: Addr[];
  receivedDateTime?: string; isRead?: boolean; flag?: { flagStatus?: string }; bodyPreview?: string;
  body?: { contentType?: string; content?: string }; parentFolderId?: string; webLink?: string;
  attachments?: { name?: string; size?: number; isInline?: boolean }[];
};

const who = (a: Addr | undefined) => {
  const email = (a?.emailAddress?.address ?? "").toLowerCase();
  return { name: a?.emailAddress?.name?.trim() || email || "(unknown)", email };
};
const addrList = (xs: Addr[] | undefined) =>
  (xs ?? []).map((a) => { const w = who(a); return formatAddress(w.name, w.email); }).join(", ");
const flagged = (m: RawMsg) => m.flag?.flagStatus === "flagged";
const when = (m: RawMsg) => Date.parse(m.receivedDateTime ?? "") || 0;

const LIST_FIELDS = "id,conversationId,subject,from,receivedDateTime,isRead,flag,bodyPreview,webLink";

type MsgPage = { value?: RawMsg[]; "@odata.nextLink"?: string };

/** A page's messages as conversation rows, newest first. Outlook lists
 *  messages, not conversations, so they're grouped here; a conversation's
 *  older messages on a later page show there too. */
function toRows(acct: MailAccount, msgs: RawMsg[], inInbox: boolean | undefined): MailSummary[] {
  const groups = new Map<string, RawMsg[]>();
  for (const m of [...msgs].sort((a, b) => when(b) - when(a))) {
    // Every Outlook message has one; skip anything odd rather than show a row that won't open.
    if (!m.conversationId) continue;
    const g = groups.get(m.conversationId);
    if (g) g.push(m); else groups.set(m.conversationId, [m]);
  }
  return [...groups.entries()].map(([conv, g]) => {
    const newest = g[0];
    const from = who(newest.from);
    return {
      id: toAppId(conv),
      account: acct.id,
      subject: g[g.length - 1].subject || newest.subject || "(no subject)",
      from: from.name,
      fromEmail: from.email,
      snippet: newest.bodyPreview ?? "",
      date: when(newest),
      unread: g.some((m) => m.isRead === false),
      starred: g.some(flagged),
      count: g.length,
      ...(inInbox === undefined ? {} : { inInbox }),
      webUrl: newest.webLink,
    };
  });
}

/** A page of the inbox, one of the Email page's own folders (labelIds, in
 *  Gmail's words: SENT, STARRED, [] = all mail), or a search across all mail.
 *  withUnread: also the newest unread ones in the inbox, for "Unread" on top.
 *  The page token is Microsoft's own next-page address. A Gmail label (a
 *  folder of your own) has no Outlook match, so it comes back empty. */
export async function listOutlookThreads(acct: MailAccount, opts: { q?: string; pageToken?: string; size?: number; labelIds?: string[]; withUnread?: boolean } = {}): Promise<{ threads: MailSummary[]; unread: MailSummary[]; nextPageToken: string | null }> {
  const top = String(Math.min(Math.max(Math.round(opts.size ?? PAGE_SIZE), 1), 100));
  const q = opts.q?.trim();
  const labels = opts.labelIds ?? ["INBOX"];
  const kind = q ? "search" : labels.length === 0 ? "all" : labels.length === 1 && ["INBOX", "SENT", "STARRED"].includes(labels[0]) ? labels[0] : null;
  if (!kind) return { threads: [], unread: [], nextPageToken: null };

  const url = (unreadOnly: boolean) => {
    if (kind === "search") return `/messages?${odata({ search: `"${q!.replace(/["\\]/g, " ")}"`, top, select: LIST_FIELDS })}`;
    // With a filter, Graph wants the sorted field filtered on first, or it calls the query too complex.
    const filters = ["receivedDateTime ge 1900-01-01T00:00:00Z"];
    if (unreadOnly) filters.push("isRead eq false");
    if (kind === "STARRED") filters.push("flag/flagStatus eq 'flagged'");
    const base = kind === "INBOX" ? "/mailFolders/inbox/messages" : kind === "SENT" ? "/mailFolders/sentitems/messages" : "/messages";
    return `${base}?${odata({ ...(filters.length > 1 ? { filter: filters.join(" and ") } : {}), top, select: LIST_FIELDS, orderby: "receivedDateTime desc" })}`;
  };
  // Only ever follow a next-page address on Microsoft Graph: the sign-in goes with it.
  const first = opts.pageToken && opts.pageToken.startsWith(`${GRAPH}/`) ? opts.pageToken : url(false);
  const [page, unreadPage] = await Promise.all([
    gx<MsgPage>(acct, first),
    opts.withUnread && kind === "INBOX" ? gx<MsgPage>(acct, url(true)).catch(() => ({}) as MsgPage) : Promise.resolve({} as MsgPage),
  ]);
  const inInbox = kind === "INBOX" ? true : undefined;
  return {
    threads: toRows(acct, page.value ?? [], inInbox),
    unread: toRows(acct, unreadPage.value ?? [], inInbox),
    nextPageToken: page["@odata.nextLink"] ?? null,
  };
}

// Outlook's own folders by their fixed names; their ids are looked up once.
type Folder = "inbox" | "archive" | "deleteditems" | "sentitems" | "drafts" | "junkemail";
const folders = new Map<string, string>();
async function folderId(acct: MailAccount, name: Folder): Promise<string | null> {
  const k = `${acct.key}:${name}`;
  if (folders.has(k)) return folders.get(k)!;
  const f = await gx<{ id?: string }>(acct, `/mailFolders/${name}?$select=id`).catch(() => null);
  if (f?.id) folders.set(k, f.id);
  return f?.id ?? null;
}

/** Every message in the conversation, oldest first. Graph won't sort a
 *  conversation filter itself ("too complex"), so it's sorted here. */
async function conversation(acct: MailAccount, id: string, select: string, expand?: string): Promise<RawMsg[]> {
  const q = odata({ filter: inConversation(id), select, top: "50", ...(expand ? { expand } : {}) });
  const r = await gx<{ value?: RawMsg[] }>(acct, `/messages?${q}`);
  return (r.value ?? []).sort((a, b) => when(a) - when(b));
}

/** A whole conversation, every message with its body. */
export async function getOutlookThread(acct: MailAccount, id: string): Promise<MailThread> {
  const fields = "id,subject,from,toRecipients,ccRecipients,replyTo,receivedDateTime,isRead,flag,bodyPreview,body,parentFolderId,webLink";
  const [raw, inbox, trash, drafts] = await Promise.all([
    // Attachment names ride along; if Microsoft won't add them, the email still opens.
    conversation(acct, id, fields, "attachments($select=name,size,isInline)").catch((e) => {
      if (e instanceof OutlookSignInExpired || e instanceof OutlookNeedsAccess) throw e;
      return conversation(acct, id, fields);
    }),
    folderId(acct, "inbox"),
    folderId(acct, "deleteditems"),
    folderId(acct, "drafts"),
  ]);
  if (!raw.length) throw new Error("That email couldn't be found. It may have been moved or deleted in Outlook.");
  const messages = raw.map((m): MailMessage => {
    const from = who(m.from);
    const html = m.body?.contentType?.toLowerCase() === "html" ? m.body.content ?? null : null;
    return {
      id: m.id,
      from: from.name,
      fromEmail: from.email,
      to: addrList(m.toRecipients),
      cc: addrList(m.ccRecipients),
      replyTo: addrList(m.replyTo) || undefined,
      date: when(m),
      subject: m.subject ?? "",
      snippet: m.bodyPreview ?? "",
      html,
      text: html === null ? m.body?.content ?? null : null,
      attachments: (m.attachments ?? []).filter((a) => !a.isInline).map((a) => ({ filename: a.name ?? "attachment", size: a.size ?? 0 })),
      draft: !!drafts && m.parentFolderId === drafts,
    };
  });
  const newest = raw[raw.length - 1];
  return {
    id, subject: messages[0]?.subject || "(no subject)", messages,
    unread: raw.some((m) => m.isRead === false),
    starred: raw.some(flagged),
    inInbox: !!inbox && raw.some((m) => m.parentFolderId === inbox),
    inTrash: !!trash && raw.some((m) => m.parentFolderId === trash),
    provider: "outlook",
    webUrl: newest.webLink,
  };
}

/** One conversation's row, and whether it's in the inbox right now ("Remind
 *  me" emails that came back use it). null if Outlook has nothing for it.
 *  Throws if the inbox can't be looked up, so a reminder isn't dropped for that. */
export async function getOutlookThreadSummary(acct: MailAccount, id: string): Promise<(MailSummary & { inInbox: boolean }) | null> {
  const [raw, inbox] = await Promise.all([
    conversation(acct, id, "id,subject,from,receivedDateTime,isRead,flag,bodyPreview,parentFolderId,webLink"),
    folderId(acct, "inbox"),
  ]);
  if (!raw.length) return null;
  if (!inbox) throw new Error("Outlook didn't say which folder is the inbox.");
  const newest = raw[raw.length - 1];
  const from = who(newest.from);
  return {
    id,
    account: acct.id,
    subject: raw[0].subject || newest.subject || "(no subject)",
    from: from.name,
    fromEmail: from.email,
    snippet: newest.bodyPreview ?? "",
    date: when(newest),
    unread: raw.some((m) => m.isRead === false),
    starred: raw.some(flagged),
    count: raw.length,
    webUrl: newest.webLink,
    inInbox: raw.some((m) => m.parentFolderId === inbox),
  };
}

/** The newest message's Outlook web link, for a to-do made from the email. */
export async function outlookWebLink(acct: MailAccount, id: string): Promise<string> {
  const raw = await conversation(acct, id, "id,receivedDateTime,webLink").catch(() => []);
  return raw[raw.length - 1]?.webLink ?? "https://outlook.office.com/mail/";
}

/** One at a time: Microsoft allows only a few calls at once per mailbox. */
async function each<T>(xs: T[], fn: (x: T) => Promise<unknown>) {
  for (const x of xs) await fn(x);
}
const move = (acct: MailAccount, m: RawMsg, to: string) =>
  gx(acct, `/messages/${encodeURIComponent(m.id)}/move`, { method: "POST", body: JSON.stringify({ destinationId: to }) });
const patch = (acct: MailAccount, m: RawMsg, body: object) =>
  gx(acct, `/messages/${encodeURIComponent(m.id)}`, { method: "PATCH", body: JSON.stringify(body) });

/** Archive (to the Archive folder), delete (to Deleted Items, which Outlook
 *  empties on its own schedule), junk, flag or mark a conversation. Undo is the
 *  opposite action. Sent mail and drafts in the conversation are left alone. */
export async function modifyOutlookThread(acct: MailAccount, id: string, action: MailAction): Promise<void> {
  const msgs = await conversation(acct, id, "id,receivedDateTime,isRead,flag,parentFolderId");
  if (!msgs.length) throw new Error("That email couldn't be found. It may have been moved or deleted in Outlook.");
  const newest = msgs[msgs.length - 1];
  const inFolder = async (name: Folder) => { const f = await folderId(acct, name); return f ? msgs.filter((m) => m.parentFolderId === f) : []; };

  switch (action) {
    case "archive": return each(await inFolder("inbox"), (m) => move(acct, m, "archive"));
    case "unarchive": return each(await inFolder("archive"), (m) => move(acct, m, "inbox"));
    case "trash": {
      const keep = new Set(await Promise.all((["sentitems", "drafts", "deleteditems"] as const).map((f) => folderId(acct, f))));
      return each(msgs.filter((m) => !keep.has(m.parentFolderId ?? "")), (m) => move(acct, m, "deleteditems"));
    }
    case "untrash": return each(await inFolder("deleteditems"), (m) => move(acct, m, "inbox"));
    case "read": return each(msgs.filter((m) => m.isRead === false), (m) => patch(acct, m, { isRead: true }));
    case "unread": return void (await patch(acct, newest, { isRead: false }));
    case "flag": return void (await patch(acct, newest, { flag: { flagStatus: "flagged" } }));
    case "unflag": return each(msgs.filter(flagged), (m) => patch(acct, m, { flag: { flagStatus: "notFlagged" } }));
    case "spam": return each(await inFolder("inbox"), (m) => move(acct, m, "junkemail"));
    case "unspam": return each(await inFolder("junkemail"), (m) => move(acct, m, "inbox"));
    default: throw new Error("Unknown action.");
  }
}

// ── Writing and blocking ───────────────────────────────────────────────────

const recipients = (list: string[]) => list.map((raw) => {
  const { name, email } = readAddress(raw);
  return { emailAddress: name ? { address: email, name } : { address: email } };
});

/** Reply, Reply all or Forward. Outlook makes the draft itself (with the
 *  earlier email quoted, and a forward's attachments), the typed text goes on
 *  top, then it's sent — or, with keep, left in Drafts to finish later. A
 *  draft that couldn't be filled in (or sent) is thrown away. */
export async function sendOutlookMail(acct: MailAccount, d: MailDraft, opts: { keep?: boolean } = {}): Promise<void> {
  const [msgs, drafts] = await Promise.all([conversation(acct, d.threadId, "id,receivedDateTime,parentFolderId"), folderId(acct, "drafts")]);
  const real = msgs.filter((m) => !drafts || m.parentFolderId !== drafts);
  const m = real.find((x) => x.id === d.messageId) ?? real[real.length - 1];
  if (!m) throw new Error("That email couldn't be found. It may have been moved or deleted in Outlook.");
  const verb = d.mode === "forward" ? "createForward" : d.mode === "replyAll" ? "createReplyAll" : "createReply";
  const draft = await gx<{ id: string; body?: { content?: string } }>(acct, `/messages/${encodeURIComponent(m.id)}/${verb}`, { method: "POST", body: "{}" });
  try {
    const mine = typedHtml(d.text);
    const quoted = draft.body?.content ?? "";
    const keep = d.mode === "forward" || d.quote;
    const content = !keep || !quoted ? mine : /<body[^>]*>/i.test(quoted) ? quoted.replace(/<body[^>]*>/i, (b) => `${b}${mine}<br>`) : `${mine}<br>${quoted}`;
    await gx(acct, `/messages/${encodeURIComponent(draft.id)}`, {
      method: "PATCH",
      body: JSON.stringify({
        subject: d.subject, toRecipients: recipients(d.to), ccRecipients: recipients(d.cc), bccRecipients: recipients(d.bcc),
        body: { contentType: "html", content },
      }),
    });
    if (!opts.keep) await gx(acct, `/messages/${encodeURIComponent(draft.id)}/send`, { method: "POST" });
  } catch (e) {
    await gx(acct, `/messages/${encodeURIComponent(draft.id)}`, { method: "DELETE" }).catch(() => null);
    throw e;
  }
}

/** Block: an inbox rule that sends this sender's new mail to Deleted Items.
 *  Returns the rule's id, for Undo. */
export async function blockOutlookSender(acct: MailAccount, email: string): Promise<string> {
  const r = await gx<{ id: string }>(acct, "/mailFolders/inbox/messageRules", {
    method: "POST",
    body: JSON.stringify({
      displayName: `Blocked in MoneyApp: ${email}`.slice(0, 250), sequence: 1, isEnabled: true,
      conditions: { fromAddresses: [{ emailAddress: { address: email } }] },
      actions: { delete: true, stopProcessingRules: true },
    }),
  });
  return r.id;
}

export async function unblockOutlookSender(acct: MailAccount, ruleId: string): Promise<void> {
  await gx(acct, `/mailFolders/inbox/messageRules/${encodeURIComponent(ruleId)}`, { method: "DELETE" });
}

/** The people in this mailbox's newest Sent mail (To and Cc), with how often
 *  each was emailed: what the To / Cc / Bcc boxes suggest for Outlook. */
export async function outlookSentPeople(acct: MailAccount, n = 150): Promise<MailContact[]> {
  const j = await gx<{ value?: RawMsg[] }>(acct, `/mailFolders/sentitems/messages?${odata({ select: "toRecipients,ccRecipients", top: String(n) })}`);
  const people: MailContact[] = [];
  for (const m of j.value ?? []) {
    for (const a of [...(m.toRecipients ?? []), ...(m.ccRecipients ?? [])]) {
      const w = who(a);
      if (w.email) people.push({ name: w.name === w.email ? "" : w.name, email: w.email, count: 1, saved: false });
    }
  }
  const me = acct.email?.toLowerCase();
  return mergeContacts(people).filter((c) => c.email !== me);
}
