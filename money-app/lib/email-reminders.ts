import "server-only";
import { createServiceClient } from "@/lib/supabase/server";
import { getMailAccount, getThreadSummary, modifyThread, type MailAccount, type MailSummary } from "@/lib/gmail";
import { GoogleApiError } from "@/lib/google-calendar";

// "Remind me" on an email (like Gmail's snooze): it's archived now, and comes
// back to the inbox when its time comes (supabase/email_reminders.sql). Gmail
// has no snooze that other apps can use, so the app does it: the cron
// (/api/cron/email-reminders, every 5 minutes) and every inbox load put due
// ones back. The inbox shows them under "Reminders" so they don't read as new.

/** An email snoozed until later (the inbox's "Snoozed" list). */
export type SnoozedMail = { account: string; threadId: string; subject: string; from: string; fromEmail: string; date: number; at: number };
/** An email that came back: its inbox row, and when it came back. */
export type ReminderMail = MailSummary & { remindedAt: number };

type Row = {
  id: string; user_id: string; account: string; thread_id: string;
  subject: string | null; sender: string | null; sender_email: string | null; mail_date: number | null;
  remind_at: string; returned_at: string | null;
};

const DAY = 24 * 60 * 60 * 1000;

type Db = ReturnType<typeof createServiceClient>;

/** Was that mail account really taken out of the app? null = couldn't tell
 *  (the database didn't answer). The account lookup the inbox uses turns a
 *  failed read into "no account", so on its own it can't tell a removed
 *  account from a short database hiccup — and a hiccup deleted the reminder,
 *  leaving the email archived for good. */
async function accountRemoved(db: Db, userId: string, account: string): Promise<boolean | null> {
  const r = account === "main"
    ? await db.from("google_accounts").select("user_id").eq("user_id", userId).maybeSingle()
    : await db.from("mail_accounts").select("id").eq("user_id", userId).eq("id", account).maybeSingle();
  if (r.error) return null;
  return !r.data;
}

/** The email itself is gone (deleted, or moved out of reach): bringing it
 *  back can never work. Anything else — a sign-in that ran out, Google busy —
 *  can clear up, so it's tried again. */
const emailGone = (e: unknown) =>
  (e instanceof GoogleApiError && e.status === 404) || /couldn't be found/i.test(e instanceof Error ? e.message : "");

/** Put every reminder whose time has come back in the inbox. One person's
 *  (their inbox is loading) or everyone's (the cron). Returns how many came
 *  back. Before the table exists, nothing happens. */
export async function returnDueReminders(userId?: string): Promise<number> {
  const db = createServiceClient();
  let q = db.from("email_reminders").select("id,user_id,account,thread_id,remind_at")
    .is("returned_at", null).lte("remind_at", new Date().toISOString()).order("remind_at").limit(100);
  if (userId) q = q.eq("user_id", userId);
  const { data, error } = await q;
  if (error || !data?.length) return 0;

  const accounts = new Map<string, Promise<MailAccount | null>>();
  const accountFor = (u: string, a: string) => {
    const k = `${u}:${a}`;
    if (!accounts.has(k)) accounts.set(k, getMailAccount(u, a).catch(() => null));
    return accounts.get(k)!;
  };
  let back = 0;
  for (const r of data as Pick<Row, "id" | "user_id" | "account" | "thread_id" | "remind_at">[]) {
    const acc = await accountFor(r.user_id, r.account);
    if (!acc) {
      // Only when the account was really taken out of the app is there nothing
      // to bring back. If the database just didn't answer, try next run.
      if (await accountRemoved(db, r.user_id, r.account)) await db.from("email_reminders").delete().eq("id", r.id);
      continue;
    }
    try {
      await modifyThread(acc, r.thread_id, "unarchive");
    } catch (e) {
      // The email is gone: after a day, stop trying. Anything else (most often
      // a sign-in that ran out) keeps the reminder: it stays in the Snoozed
      // list, past its time, and comes back once the sign-in is fixed.
      // Deleting it after a day left the email archived and forgotten.
      if (emailGone(e) && Date.now() - Date.parse(r.remind_at) > DAY) await db.from("email_reminders").delete().eq("id", r.id);
      continue;
    }
    await db.from("email_reminders").update({ returned_at: new Date().toISOString() }).eq("id", r.id).is("returned_at", null);
    back++;
  }
  return back;
}

/** For the inbox: reminders that came back (still in the inbox — one archived
 *  or deleted since, even in Gmail itself, drops off) and emails still snoozed. */
export async function loadReminders(userId: string, accounts: MailAccount[]): Promise<{ returned: ReminderMail[]; snoozed: SnoozedMail[] }> {
  const none = { returned: [], snoozed: [] };
  if (!accounts.length) return none;
  const db = createServiceClient();
  const { data, error } = await db.from("email_reminders")
    .select("id,user_id,account,thread_id,subject,sender,sender_email,mail_date,remind_at,returned_at")
    .eq("user_id", userId).in("account", accounts.map((a) => a.id)).order("remind_at");
  if (error || !data?.length) return none;
  const rows = data as Row[];

  const snoozed: SnoozedMail[] = rows.filter((r) => !r.returned_at).map((r) => ({
    account: r.account, threadId: r.thread_id, subject: r.subject || "(no subject)", from: r.sender || "", fromEmail: r.sender_email || "",
    date: Number(r.mail_date) || 0, at: Date.parse(r.remind_at),
  }));

  // Newest back first; a long-forgotten pile doesn't each cost a Gmail call.
  const came = rows.filter((r) => r.returned_at).sort((a, b) => Date.parse(b.returned_at!) - Date.parse(a.returned_at!)).slice(0, 25);
  const byId = new Map(accounts.map((a) => [a.id, a]));
  const returned = (await Promise.all(came.map(async (r): Promise<ReminderMail | null> => {
    const acc = byId.get(r.account);
    const t = acc ? await getThreadSummary(acc, r.thread_id).catch(() => undefined) : null;
    if (t === undefined) return null; // Gmail didn't answer: leave it for next time
    if (!t || !t.inInbox) {
      await db.from("email_reminders").delete().eq("id", r.id);
      return null;
    }
    return { ...t, remindedAt: Date.parse(r.remind_at) };
  }))).filter((t): t is ReminderMail => !!t);

  return { returned, snoozed };
}
