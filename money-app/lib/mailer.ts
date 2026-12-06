// Outbound email, over Gmail's SMTP.
//
// Gmail rather than a transactional provider (Resend/SendGrid) on purpose: mail
// that arrives FROM Chris's own address is what a recipient expects, replies
// come back to his inbox, and there is no domain to verify. The cost is Gmail's
// sending limits (~500/day), which is irrelevant for a monthly statement.
//
// GMAIL_APP_PASSWORD must be a Google App Password, not the account password —
// Google has refused plain-password SMTP since 2022. Generate one at
// https://myaccount.google.com/apppasswords (requires 2-Step Verification on).

import nodemailer from "nodemailer";

export type MailResult =
  | { ok: true; messageId: string; accepted: string[] }
  | { ok: false; error: string };

/** True when both halves of the Gmail credential are present. */
export function mailerConfigured(): boolean {
  return Boolean(process.env.GMAIL_USER && process.env.GMAIL_APP_PASSWORD);
}

/**
 * Send one HTML email.
 *
 * Never throws: a mail failure inside a cron would otherwise show up as an
 * opaque 500 with the real reason buried in the platform logs. The caller gets
 * the SMTP error text back and can surface it.
 */
export async function sendMail(opts: {
  to: string | string[];
  subject: string;
  html: string;
  /** Plain-text fallback for clients that won't render HTML. */
  text?: string;
  replyTo?: string;
}): Promise<MailResult> {
  const user = process.env.GMAIL_USER;
  const pass = process.env.GMAIL_APP_PASSWORD;
  if (!user || !pass) {
    return { ok: false, error: "GMAIL_USER / GMAIL_APP_PASSWORD are not set" };
  }

  // An app password is displayed with spaces ("abcd efgh ijkl mnop"). Pasting it
  // that way is the single most likely setup mistake, and Gmail answers it with
  // a bare "Username and Password not accepted" — so strip them here.
  const cleanPass = pass.replace(/\s+/g, "");

  const to = Array.isArray(opts.to) ? opts.to : [opts.to];
  const recipients = to.map((t) => t.trim()).filter(Boolean);
  if (recipients.length === 0) return { ok: false, error: "no recipients" };

  try {
    const transport = nodemailer.createTransport({
      host: "smtp.gmail.com",
      port: 465,
      secure: true,
      auth: { user, pass: cleanPass },
    });

    const info = await transport.sendMail({
      from: process.env.MAIL_FROM || user,
      to: recipients,
      subject: opts.subject,
      html: opts.html,
      text: opts.text,
      replyTo: opts.replyTo,
    });

    return {
      ok: true,
      messageId: info.messageId,
      accepted: (info.accepted ?? []).map(String),
    };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}
