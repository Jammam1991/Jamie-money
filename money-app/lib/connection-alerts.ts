// ── Broken bank connections → email ────────────────────────────────────────
// A Plaid connection that needs the owner to sign in again fails silently: the
// sync writes `status = item_login_required` onto plaid_items and nothing else
// happens. Bank of America sat broken from Oct 15 to Nov 16 2026 that way —
// the November Beacon HELOC payment never imported, so the Overview showed its
// interest as "accrued" (unpaid) — and PenFed had been dead since July.
//
// This runs hourly (app/api/cron/connection-alerts) and emails when a
// connection breaks, then a reminder every REMIND_EVERY_DAYS while it stays
// broken, and goes quiet once it's fixed. One email covers every broken bank.
//
// State lives in the bell's `notifications` table (kind "connection_broken",
// one row per breakage, meta.item_id), so no schema change is needed and the
// breakage shows in the bell too:
//   meta.last_emailed_at  null until an email about it actually went out —
//                         a failed send retries on the next hourly run
//   meta.resolved_at      set (and the row dismissed) once the bank syncs
//                         again; the next breakage then starts a fresh row

import type { SupabaseClient } from "@supabase/supabase-js";
import { insertNotifications } from "@/lib/notifications";
import { mailerConfigured, sendMail } from "@/lib/mailer";

export const REMIND_EVERY_DAYS = 7;
/** A generic error has to persist this long before it's worth an email — a
 *  bank having a bad night fixes itself. Needs-sign-in errors alert at once. */
const TRANSIENT_GRACE_HOURS = 24;

/** Plaid errors only the owner can fix, by reconnecting. Anything else under
 *  status "error" (institution down, rate limit, a DB write failing) is given
 *  TRANSIENT_GRACE_HOURS to clear on its own first. */
const NEEDS_RECONNECT_CODES = new Set([
  "ITEM_LOGIN_REQUIRED",
  "PENDING_EXPIRATION",
  "PENDING_DISCONNECT",
  "ACCESS_NOT_GRANTED",
  "NO_ACCOUNTS",
  "NO_AUTH_ACCOUNTS",
  "INVALID_CREDENTIALS",
  "INVALID_MFA",
  "INVALID_SEND_METHOD",
  "INSUFFICIENT_CREDENTIALS",
  "ITEM_LOCKED",
  "ITEM_NOT_SUPPORTED",
  "MFA_NOT_SUPPORTED",
  "USER_SETUP_REQUIRED",
  "USER_INPUT_TIMEOUT",
  "PASSWORD_RESET_REQUIRED",
]);

export type ConnectionItem = {
  id: string;
  user_id: string;
  institution_name: string | null;
  status: string | null;
  error_code: string | null;
  error_message: string | null;
  last_synced_at: string | null;
};

export type ConnectionAlertRow = {
  id: string;
  user_id: string;
  created_at: string;
  dismissed_at: string | null;
  meta: { item_id?: string; last_emailed_at?: string | null; resolved_at?: string | null } & Record<string, unknown>;
};

export type ConnectionPlan = {
  /** Broken, no open alert row yet — insert one and email. */
  fresh: ConnectionItem[];
  /** Broken, open row whose last email is due again (or never went out). */
  remind: Array<{ item: ConnectionItem; row: ConnectionAlertRow }>;
  /** Broken, already emailed recently — listed in the email, no action. */
  quiet: Array<{ item: ConnectionItem; row: ConnectionAlertRow }>;
  /** Open row whose bank works again — mark resolved and clear the bell. */
  resolved: ConnectionAlertRow[];
};

const HOUR = 3600_000;

/** Whether this connection is broken badly enough to tell the owner. */
export function isBroken(item: ConnectionItem, now: Date): boolean {
  const status = item.status ?? "good";
  if (status === "good" || status === "removed") return false;
  if (status === "item_login_required" || status === "pending_expiration") return true;
  if (item.error_code && NEEDS_RECONNECT_CODES.has(item.error_code)) return true;
  // Generic error: only once the bank has gone a full grace period without a
  // successful sync.
  if (!item.last_synced_at) return true;
  return now.getTime() - Date.parse(item.last_synced_at) > TRANSIENT_GRACE_HOURS * HOUR;
}

/**
 * Decide what to do, without touching anything. `items` is every non-manual
 * Plaid connection; `openRows` is every connection_broken row (any state).
 */
export function planConnectionAlerts(
  items: ConnectionItem[],
  rows: ConnectionAlertRow[],
  now: Date,
): ConnectionPlan {
  // The newest row per connection is the one that counts; older rows are past
  // breakages that were already resolved.
  const latestByItem = new Map<string, ConnectionAlertRow>();
  for (const r of rows) {
    const id = r.meta?.item_id;
    if (!id) continue;
    const prev = latestByItem.get(id);
    if (!prev || r.created_at > prev.created_at) latestByItem.set(id, r);
  }
  const plan: ConnectionPlan = { fresh: [], remind: [], quiet: [], resolved: [] };
  const seen = new Set<string>();
  for (const item of items) {
    seen.add(item.id);
    const row = latestByItem.get(item.id);
    const open = row && !row.meta?.resolved_at ? row : null;
    if (isBroken(item, now)) {
      if (!open) {
        plan.fresh.push(item);
        continue;
      }
      const last = open.meta?.last_emailed_at;
      const due = !last || now.getTime() - Date.parse(last) >= REMIND_EVERY_DAYS * 24 * HOUR;
      (due ? plan.remind : plan.quiet).push({ item, row: open });
    } else if (open && (item.status ?? "good") !== "error") {
      // Back to good (or removed). A generic error inside its grace window
      // is neither broken nor fixed — leave the row open until it settles.
      plan.resolved.push(open);
    }
  }
  // A connection that was deleted outright has nothing left to reconnect.
  for (const [itemId, row] of latestByItem) {
    if (!seen.has(itemId) && !row.meta?.resolved_at) plan.resolved.push(row);
  }
  return plan;
}

// ── Email ───────────────────────────────────────────────────────────────────

const APP_URL = (process.env.NEXT_PUBLIC_APP_URL ?? "https://moneyapp-two.vercel.app").replace(/\/$/, "");
const RECONNECT_URL = `${APP_URL}/settings/accounts`;

export type EmailEntry = {
  institution: string;
  accounts: string[];
  reason: string;
  /** Last successful sync. */
  since: string | null;
  isNew: boolean;
};

/** Plain-English "why", from the Plaid error. */
export function reasonFor(item: ConnectionItem): string {
  const code = item.error_code ?? (item.status === "item_login_required" ? "ITEM_LOGIN_REQUIRED" : null);
  switch (code) {
    case "ITEM_LOGIN_REQUIRED":
    case "INVALID_CREDENTIALS":
    case "PASSWORD_RESET_REQUIRED":
      return "The bank wants you to sign in again (a password change or a security check).";
    case "PENDING_EXPIRATION":
    case "PENDING_DISCONNECT":
      return "The bank's permission is about to expire. Reconnect in the next few days to keep it syncing.";
    case "NO_ACCOUNTS":
    case "NO_AUTH_ACCOUNTS":
    case "ACCESS_NOT_GRANTED":
      return "The bank isn't sharing any accounts with the app anymore. Reconnect and tick the accounts to share.";
    case "ITEM_LOCKED":
      return "The bank locked the login after failed attempts. Unlock it on the bank's site, then reconnect.";
    case "INVALID_MFA":
    case "MFA_NOT_SUPPORTED":
    case "USER_INPUT_TIMEOUT":
      return "The bank's security code step didn't complete. Reconnect and finish the code prompt.";
    default:
      if (item.status === "pending_expiration") {
        return "The bank's permission is about to expire. Reconnect in the next few days to keep it syncing.";
      }
      return item.error_message?.trim() || "The bank stopped syncing.";
  }
}

function esc(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

/** "Oct 15" in Pacific, the zone the rest of the app's dates run on. */
function shortDate(iso: string): string {
  return new Intl.DateTimeFormat("en-US", { timeZone: "America/Los_Angeles", month: "short", day: "numeric" }).format(
    new Date(iso),
  );
}

function daysAgo(iso: string, now: Date): number {
  return Math.max(0, Math.floor((now.getTime() - Date.parse(iso)) / (24 * HOUR)));
}

export function connectionSubject(entries: EmailEntry[]): string {
  const fresh = entries.filter((e) => e.isNew);
  if (entries.length === 1) {
    return `${entries[0].isNew ? "Bank connection broken" : "Still broken"}: ${entries[0].institution}. Reconnect to keep syncing`;
  }
  if (fresh.length === 1) return `Bank connection broken: ${fresh[0].institution} (+${entries.length - 1} more need reconnecting)`;
  return `${entries.length} bank connections need reconnecting`;
}

export function connectionText(entries: EmailEntry[], now: Date): string {
  const lines = entries.map((e) => {
    const since = e.since ? ` Last synced ${shortDate(e.since)} (${daysAgo(e.since, now)} days ago).` : "";
    const accts = e.accounts.length ? ` Accounts: ${e.accounts.join(", ")}.` : "";
    return `• ${e.institution}${e.isNew ? " (NEW)" : ""}: ${e.reason}${since}${accts}`;
  });
  return [
    "These bank connections stopped syncing. Until you reconnect them, their transactions and balances won't update in the app.",
    "",
    ...lines,
    "",
    `Reconnect: ${RECONNECT_URL} (Settings → Accounts → Reconnect)`,
    "",
    `You'll get a reminder every ${REMIND_EVERY_DAYS} days while a connection stays broken.`,
  ].join("\n");
}

export function connectionHtml(entries: EmailEntry[], now: Date): string {
  const INK = "#16202b";
  const MUTED = "#6b7785";
  const LINE = "#e2e8ee";
  const BAND = "#8e2733";
  const rows = entries
    .map((e) => {
      const since = e.since
        ? `Last synced <b style="color:${INK};">${esc(shortDate(e.since))}</b> (${daysAgo(e.since, now)} days ago)`
        : "Never synced";
      const tag = e.isNew
        ? `<span style="display:inline-block;margin-left:8px;padding:1px 7px;border-radius:9px;background:#fbe3e6;color:${BAND};font-size:11px;font-weight:700;letter-spacing:.04em;">NEW</span>`
        : `<span style="display:inline-block;margin-left:8px;padding:1px 7px;border-radius:9px;background:#eef1f4;color:${MUTED};font-size:11px;font-weight:700;letter-spacing:.04em;">STILL BROKEN</span>`;
      const accts = e.accounts.length
        ? `<div style="margin-top:4px;color:${MUTED};font-size:13px;">${e.accounts.map(esc).join(" · ")}</div>`
        : "";
      return `<tr><td style="padding:14px 0;border-bottom:1px solid ${LINE};color:${INK};">
  <div style="font-size:16px;font-weight:600;color:${INK};">${esc(e.institution)}${tag}</div>
  <div style="margin-top:4px;font-size:14px;color:${INK};">${esc(e.reason)}</div>
  <div style="margin-top:4px;font-size:13px;color:${MUTED};">${since}</div>${accts}
</td></tr>`;
    })
    .join("\n");
  return `<!doctype html><html><body style="margin:0;padding:0;background:#f4f6f8;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f4f6f8;"><tr><td align="center" style="padding:24px 12px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border-radius:10px;overflow:hidden;font-family:-apple-system,Segoe UI,Helvetica,Arial,sans-serif;">
<tr><td style="background:${BAND};padding:18px 24px;color:#ffffff;">
  <div style="font-size:12px;letter-spacing:.12em;text-transform:uppercase;color:#f3c9ce;">Bank connection</div>
  <div style="font-size:20px;font-weight:700;color:#ffffff;margin-top:4px;">${entries.length === 1 ? "A bank stopped syncing" : `${entries.length} banks stopped syncing`}</div>
</td></tr>
<tr><td style="padding:18px 24px 4px;color:${INK};font-size:14px;line-height:1.5;">
  Until you reconnect, their transactions and balances won't update, so payments you made won't show and totals will be off.
</td></tr>
<tr><td style="padding:0 24px;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0">${rows}</table></td></tr>
<tr><td style="padding:20px 24px 8px;">
  <a href="${RECONNECT_URL}" style="display:inline-block;background:${INK};color:#ffffff;text-decoration:none;font-weight:600;font-size:15px;padding:11px 20px;border-radius:8px;">Reconnect in Settings → Accounts</a>
</td></tr>
<tr><td style="padding:8px 24px 22px;color:${MUTED};font-size:12px;line-height:1.5;">
  You'll get a reminder every ${REMIND_EVERY_DAYS} days while a connection stays broken, and nothing once it's fixed.
</td></tr>
</table></td></tr></table></body></html>`;
}

// ── Runner ──────────────────────────────────────────────────────────────────

export type ConnectionAlertResult = {
  broken: Array<{ institution: string; status: string | null; errorCode: string | null; isNew: boolean; emailDue: boolean }>;
  emailed: boolean;
  emailError?: string;
  resolved: number;
  html?: string;
  subject?: string;
};

/**
 * Read every connection, email about the ones that need it, and keep the bell
 * rows in step. `dryRun` reads only and returns the email it would send.
 */
export async function runConnectionAlerts(
  supabase: SupabaseClient,
  opts: { now?: Date; dryRun?: boolean; force?: boolean } = {},
): Promise<ConnectionAlertResult> {
  const now = opts.now ?? new Date();
  const nowIso = now.toISOString();

  const { data: itemData, error: itemErr } = await supabase
    .from("plaid_items")
    .select("id, user_id, institution_name, status, error_code, error_message, last_synced_at")
    .eq("is_manual", false);
  if (itemErr) throw new Error(`plaid_items: ${itemErr.message}`);
  const { data: rowData, error: rowErr } = await supabase
    .from("notifications")
    .select("id, user_id, created_at, dismissed_at, meta")
    .eq("kind", "connection_broken");
  if (rowErr) throw new Error(`notifications: ${rowErr.message}`);

  let items = (itemData ?? []) as ConnectionItem[];
  // Owners who switched this alert off in Settings → Notifications. The table
  // may not exist on every database; no table means nobody opted out.
  const { data: prefs } = await supabase
    .from("notification_preferences")
    .select("user_id, enabled")
    .eq("kind", "connection_broken");
  const optedOut = new Set((prefs ?? []).filter((p) => p.enabled === false).map((p) => p.user_id as string));
  if (optedOut.size) items = items.filter((i) => !optedOut.has(i.user_id));

  // Accounts per connection: the email names them, and a connection whose
  // accounts are all hidden or replaced by a newer link isn't worth a nag.
  const { data: accts } = await supabase
    .from("plaid_accounts")
    .select("item_id, name, custom_name, mask, is_hidden, superseded_by")
    .in("item_id", items.map((i) => i.id));
  const accountsByItem = new Map<string, string[]>();
  const anyAccountByItem = new Set<string>();
  for (const a of accts ?? []) {
    const itemId = String(a.item_id);
    anyAccountByItem.add(itemId);
    if (a.is_hidden || a.superseded_by) continue;
    const label = (a.custom_name as string | null) || (a.name as string) || "Account";
    const withMask = a.mask && !label.includes(String(a.mask)) ? `${label} ••${a.mask}` : label;
    accountsByItem.set(itemId, [...(accountsByItem.get(itemId) ?? []), withMask]);
  }
  items = items.filter((i) => !anyAccountByItem.has(i.id) || accountsByItem.has(i.id));

  const plan = planConnectionAlerts(items, (rowData ?? []) as ConnectionAlertRow[], now);

  const brokenAll = [
    ...plan.fresh.map((item) => ({ item, isNew: true, emailDue: true })),
    ...plan.remind.map(({ item }) => ({ item, isNew: false, emailDue: true })),
    ...plan.quiet.map(({ item }) => ({ item, isNew: false, emailDue: false })),
  ];

  // Due ones first, newest breakage first — the email leads with what changed.
  brokenAll.sort((a, b) => Number(b.emailDue) - Number(a.emailDue) || Number(b.isNew) - Number(a.isNew));
  const entries: EmailEntry[] = brokenAll.map(({ item, isNew }) => ({
    institution: item.institution_name || "A bank",
    accounts: accountsByItem.get(item.id) ?? [],
    reason: reasonFor(item),
    since: item.last_synced_at,
    isNew,
  }));

  const anyDue = opts.force ? brokenAll.length > 0 : brokenAll.some((b) => b.emailDue);
  const result: ConnectionAlertResult = {
    broken: brokenAll.map(({ item, isNew, emailDue }) => ({
      institution: item.institution_name || "?",
      status: item.status,
      errorCode: item.error_code,
      isNew,
      emailDue,
    })),
    emailed: false,
    resolved: plan.resolved.length,
  };
  if (entries.length) {
    result.subject = connectionSubject(entries);
    result.html = connectionHtml(entries, now);
  }
  if (opts.dryRun) return result;

  // Fixed banks: close the row and clear it from the bell.
  for (const row of plan.resolved) {
    await supabase
      .from("notifications")
      .update({ meta: { ...row.meta, resolved_at: nowIso }, dismissed_at: row.dismissed_at ?? nowIso })
      .eq("id", row.id);
  }

  if (!anyDue) return result;

  // Mail first, then record it — so a failed send is retried next hour rather
  // than marked done.
  const to = (process.env.CONNECTION_ALERT_TO || process.env.BILL_REMINDER_TO || process.env.GMAIL_USER || "").trim();
  if (!mailerConfigured() || !to) {
    result.emailError = "email is not set up (GMAIL_USER / GMAIL_APP_PASSWORD)";
  } else {
    const sent = await sendMail({
      to: to.split(",").map((s) => s.trim()).filter(Boolean),
      subject: result.subject!,
      html: result.html!,
      text: connectionText(entries, now),
    });
    if (sent.ok) result.emailed = true;
    else result.emailError = sent.error;
  }
  const emailedAt = result.emailed ? nowIso : null;

  // New breakages: one bell row each, keyed by the moment it was first seen so
  // a later breakage of the same bank gets its own row.
  const freshByUser = new Map<string, ConnectionItem[]>();
  for (const item of plan.fresh) freshByUser.set(item.user_id, [...(freshByUser.get(item.user_id) ?? []), item]);
  for (const [uid, list] of freshByUser) {
    await insertNotifications(
      supabase,
      uid,
      list.map((item) => ({
        scope: "personal" as const,
        kind: "connection_broken" as const,
        severity: "danger" as const,
        title: `${item.institution_name || "A bank"} stopped syncing`,
        body: `${reasonFor(item)} Reconnect it in Settings → Accounts.`,
        link_url: "/settings/accounts",
        dedup_key: `connection:broken:${item.id}:${nowIso}`,
        meta: { item_id: item.id, error_code: item.error_code, last_emailed_at: emailedAt, resolved_at: null },
      })),
    );
  }
  // Reminders: only move the clock when the email really went.
  if (emailedAt) {
    for (const { row } of plan.remind) {
      await supabase
        .from("notifications")
        .update({ meta: { ...row.meta, last_emailed_at: emailedAt } })
        .eq("id", row.id);
    }
  }
  return result;
}
