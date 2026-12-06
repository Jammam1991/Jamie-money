/**
 * Renders the monthly bill reminder as an email.
 *
 * Email HTML is not web HTML: no <style> blocks (Gmail strips them), no flexbox
 * or grid, no CSS variables. Tables and inline styles only, with the colour
 * restated on every cell because Gmail's dark mode inverts backgrounds without
 * always inverting the text on them.
 *
 * The colour carries the stage: the 5th is calm blue, the 20th amber, the last
 * call red. Three reminders that looked identical would train the eye to skip
 * all three, so the one that actually matters has to look different from across
 * the room.
 */

import type { BillReminderSummary, ReminderBill } from "@/lib/bill-reminder";
import { cleanBillName } from "@/lib/cashflow";

/** Which of the month's three reminders this is. */
export type ReminderStage = "first" | "final" | "last";

const INK = "#16202b";
const MUTED = "#6b7785";
const LINE = "#e2e8ee";
const DANGER = "#c0392b";
const GOOD = "#1a7a45";

const STAGE_STYLE: Record<ReminderStage, { band: string; sub: string; tag: string }> = {
  first: { band: "#1f4e79", sub: "#c3dcef", tag: "Monthly check-in" },
  final: { band: "#8a5c12", sub: "#f0dcb6", tag: "Final reminder" },
  last: { band: "#8e2733", sub: "#f3c9ce", tag: "Last call" },
};

const APP_URL = (process.env.NEXT_PUBLIC_APP_URL ?? "https://moneyapp-two.vercel.app").replace(/\/$/, "");

/** "$1,234" — whole dollars. Cents on a reminder are noise. */
function money(n: number): string {
  const sign = n < 0 ? "-" : "";
  return `${sign}$${Math.round(Math.abs(n)).toLocaleString("en-US")}`;
}

/** "Sep 19" — built from the string, never a parsed Date, so a plain date can't
 *  slip a day backwards across the timezone line. */
function shortDate(iso: string): string {
  const [, m, d] = iso.split("-").map(Number);
  const names = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  return `${names[m - 1] ?? m} ${d}`;
}

function esc(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function plural(n: number, one: string, many: string): string {
  return n === 1 ? one : many;
}

/** The one line that says how the month stands, worded for the stage. */
export function headline(s: BillReminderSummary, stage: ReminderStage): string {
  const open = s.unpaid.length + s.submitted.length;
  if (s.all.length === 0) return `There are no active bills set up for ${s.monthLabel}.`;
  if (open === 0) {
    return `Every bill for ${s.monthLabel} is marked done. Nothing to do.`;
  }
  const money_ = money(s.unpaidTotal + s.submittedTotal);
  if (stage === "first") {
    return `${open} ${plural(open, "bill", "bills")} still to handle this month — ${money_}.`;
  }
  if (stage === "final") {
    return `${open} ${plural(open, "bill", "bills")} still open with ten days to go — ${money_}.`;
  }
  return `The month is nearly over and ${open} ${plural(open, "bill is", "bills are")} still not marked done — ${money_}.`;
}

export function reminderSubject(s: BillReminderSummary, stage: ReminderStage): string {
  const open = s.unpaid.length + s.submitted.length;
  const month = s.monthLabel;
  if (open === 0) return `Bills: ${month} — all done`;
  if (stage === "first") return `Bills: ${month} — ${open} to handle, ${money(s.unpaidTotal + s.submittedTotal)}`;
  if (stage === "final") return `Bills: ${month} — final reminder, ${open} still open`;
  return `Bills: ${month} — ${open} still not marked done`;
}

/** One row of the open-bills table. */
function billRow(b: ReminderBill): string {
  const flags: string[] = [];
  if (b.overdue) flags.push(`<span style="color:${DANGER};font-weight:600;">past due</span>`);
  if (b.affectsCredit) flags.push(`<span style="color:${DANGER};">affects credit</span>`);
  if (b.status === "submitted") flags.push(`<span style="color:${MUTED};">sent, not cleared</span>`);
  if (b.autopay) flags.push(`<span style="color:${MUTED};">autopay</span>`);
  if (b.scope === "business") flags.push(`<span style="color:${MUTED};">business</span>`);
  const note = flags.length
    ? `<div style="font-size:12px;line-height:16px;margin-top:2px;">${flags.join(' <span style="color:#c8d0d8;">·</span> ')}</div>`
    : "";
  return `
    <tr>
      <td style="padding:9px 10px 9px 0;border-bottom:1px solid ${LINE};color:${b.overdue ? DANGER : MUTED};font-size:13px;white-space:nowrap;vertical-align:top;">${shortDate(b.dueDate)}</td>
      <td style="padding:9px 10px 9px 0;border-bottom:1px solid ${LINE};color:${INK};font-size:14px;vertical-align:top;">${esc(b.payee)}${note}</td>
      <td style="padding:9px 0;border-bottom:1px solid ${LINE};color:${INK};font-size:14px;text-align:right;white-space:nowrap;vertical-align:top;">${money(b.amount)}</td>
    </tr>`;
}

export function reminderHtml(s: BillReminderSummary, stage: ReminderStage): string {
  const style = STAGE_STYLE[stage];
  const open = [...s.unpaid, ...s.submitted].sort(
    (a, b) => a.dueDate.localeCompare(b.dueDate) || a.payee.localeCompare(b.payee),
  );

  const creditWarning =
    s.creditAtRisk.length > 0
      ? `
      <tr><td style="padding:0 24px 18px;">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#fdeef0;border:1px solid #f1ccd2;border-radius:8px;">
          <tr><td style="padding:12px 14px;color:#942f3d;font-size:14px;line-height:20px;">
            <strong>${s.creditAtRisk.length} of these ${plural(s.creditAtRisk.length, "bill shows", "bills show")} up on your credit report.</strong><br>
            ${esc(s.creditAtRisk.map((b) => cleanBillName(b.payee)).join(", "))}
          </td></tr>
        </table>
      </td></tr>`
      : "";

  const openTable =
    open.length > 0
      ? `
      <tr><td style="padding:0 24px 8px;">
        <div style="color:${MUTED};font-size:12px;letter-spacing:0.06em;text-transform:uppercase;padding-bottom:6px;">Still open</div>
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0">${open.map(billRow).join("")}
          <tr>
            <td colspan="2" style="padding:10px 10px 0 0;color:${INK};font-size:14px;font-weight:700;">Total still to go</td>
            <td style="padding:10px 0 0;color:${INK};font-size:16px;font-weight:700;text-align:right;">${money(s.unpaidTotal + s.submittedTotal)}</td>
          </tr>
        </table>
      </td></tr>`
      : `
      <tr><td style="padding:0 24px 18px;">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#eefaf2;border:1px solid #bfe6d0;border-radius:8px;">
          <tr><td style="padding:14px;color:${GOOD};font-size:15px;line-height:21px;">
            <strong>Nothing left to do.</strong> All ${s.all.length} ${plural(s.all.length, "bill is", "bills are")} marked done for ${esc(s.monthLabel)}.
          </td></tr>
        </table>
      </td></tr>`;

  const doneLine =
    s.done.length > 0
      ? `<tr><td style="padding:14px 24px 0;color:${MUTED};font-size:13px;line-height:19px;">
           Already done: ${s.done.length} of ${s.all.length} ${plural(s.all.length, "bill", "bills")}, ${money(s.doneTotal)}.${
             s.autoMatched > 0
               ? ` ${s.autoMatched} ${plural(s.autoMatched, "was", "were")} ticked off automatically from your bank feed.`
               : ""
           }
         </td></tr>`
      : "";

  return `<!doctype html>
<html><body style="margin:0;padding:0;background:#f4f6f8;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f4f6f8;padding:24px 12px;">
  <tr><td align="center">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;background:#ffffff;border-radius:12px;overflow:hidden;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif;">

      <tr><td style="background:${style.band};padding:20px 24px;">
        <div style="color:${style.sub};font-size:12px;letter-spacing:0.08em;text-transform:uppercase;">${style.tag}</div>
        <div style="color:#ffffff;font-size:22px;font-weight:700;line-height:28px;padding-top:2px;">Bills — ${esc(s.monthLabel)}</div>
      </td></tr>

      <tr><td style="padding:20px 24px 16px;color:${INK};font-size:16px;line-height:23px;">
        ${esc(headline(s, stage))}
      </td></tr>

      ${creditWarning}
      ${openTable}
      ${doneLine}

      <tr><td style="padding:22px 24px 26px;">
        <a href="${APP_URL}/bills" style="display:inline-block;background:${style.band};color:#ffffff;font-size:15px;font-weight:600;text-decoration:none;padding:12px 22px;border-radius:8px;">Open Bill Pay</a>
      </td></tr>

      <tr><td style="padding:0 24px 22px;border-top:1px solid ${LINE};">
        <div style="color:${MUTED};font-size:12px;line-height:18px;padding-top:14px;">
          Sent on the 5th and the 20th of every month, plus a last call near month end if anything is still open.
          Turn it off under Settings &rarr; Notifications &rarr; Bill review.
        </div>
      </td></tr>

    </table>
  </td></tr>
</table>
</body></html>`;
}

export function reminderText(s: BillReminderSummary, stage: ReminderStage): string {
  const open = [...s.unpaid, ...s.submitted].sort(
    (a, b) => a.dueDate.localeCompare(b.dueDate) || a.payee.localeCompare(b.payee),
  );
  const lines: string[] = [
    `BILLS — ${s.monthLabel.toUpperCase()} (${STAGE_STYLE[stage].tag})`,
    "",
    headline(s, stage),
    "",
  ];
  if (s.creditAtRisk.length > 0) {
    lines.push(
      `${s.creditAtRisk.length} of these show up on your credit report: ${s.creditAtRisk.map((b) => cleanBillName(b.payee)).join(", ")}`,
      "",
    );
  }
  if (open.length > 0) {
    lines.push("STILL OPEN");
    for (const b of open) {
      const flags = [
        b.overdue ? "PAST DUE" : "",
        b.affectsCredit ? "affects credit" : "",
        b.status === "submitted" ? "sent, not cleared" : "",
        b.autopay ? "autopay" : "",
        b.scope === "business" ? "business" : "",
      ].filter(Boolean);
      lines.push(
        `  ${shortDate(b.dueDate)}  ${b.payee} — ${money(b.amount)}${flags.length ? `  (${flags.join(", ")})` : ""}`,
      );
    }
    lines.push("", `  Total still to go: ${money(s.unpaidTotal + s.submittedTotal)}`, "");
  }
  if (s.done.length > 0) {
    lines.push(`Already done: ${s.done.length} of ${s.all.length}, ${money(s.doneTotal)}.`, "");
  }
  lines.push(`Open Bill Pay: ${APP_URL}/bills`);
  return lines.join("\n");
}

/** The in-app notification that lands in the bell alongside the email. */
export function reminderNotification(s: BillReminderSummary, stage: ReminderStage): {
  title: string;
  body: string;
  severity: "info" | "warning" | "danger";
} {
  const open = s.unpaid.length + s.submitted.length;
  if (open === 0) {
    return {
      title: `${s.monthLabel} bills — all done`,
      body: `Every bill is marked paid or skipped. Nothing to do.`,
      severity: "info",
    };
  }
  const amount = money(s.unpaidTotal + s.submittedTotal);
  const credit = s.creditAtRisk.length > 0 ? ` ${s.creditAtRisk.length} affect your credit report.` : "";
  if (stage === "first") {
    return {
      title: `Time to look at ${s.monthLabel} bills — ${open} open, ${amount}`,
      body: `Your monthly check-in.${credit}`,
      severity: "info",
    };
  }
  if (stage === "final") {
    return {
      title: `Final reminder: ${open} ${plural(open, "bill", "bills")} still open — ${amount}`,
      body: `Ten days left in ${s.monthLabel}.${credit}`,
      severity: "warning",
    };
  }
  return {
    title: `Last call: ${open} ${plural(open, "bill", "bills")} not marked done — ${amount}`,
    body: `${s.monthLabel} is nearly over.${credit}`,
    severity: "danger",
  };
}
