// Renders the monthly statement as an email.
//
// Written TO Jamie, in plain words, so Chris can forward it as-is without
// editing the body — the "check this first" framing lives in the subject line,
// which Gmail lets you change while forwarding.
//
// Email HTML is not web HTML: no <style> blocks (Gmail strips them), no flexbox
// or grid, no CSS variables, no background-image. Tables and inline styles
// only. Colours are stated explicitly on every cell because Gmail's dark mode
// inverts backgrounds but not always the text sitting on them.
//
// The colour here is doing a job, not decorating: each period is a tinted card
// so the two halves of the email can't be confused for each other, the total
// band is red or green so the direction of the month is readable before any
// number is, and the spend bars give a shape to "what the gym money went on"
// that a column of figures doesn't.

import type { JamieStatement, PeriodFigures } from "@/lib/jamie-statement";

const INK = "#16202b";
const MUTED = "#6b7785";
const LINE = "#e2e8ee";
const OWED = "#c0392b";
const BACK = "#1a7a45";

/** Header band. */
const BRAND = "#1f4e79";
const BRAND_SUB = "#c3dcef";

/** Last month reads blue, the year reads amber, the running loan total reads
 *  rose — three tints so a glance lands in the right block. */
const CARD_MONTH = { bg: "#eef5fb", border: "#bfd9ec", label: "#1a5580" };
const CARD_YEAR = { bg: "#fdf5e9", border: "#eddcbe", label: "#8a5c12" };
const CARD_LOAN = { bg: "#fdeef0", border: "#f1ccd2", label: "#942f3d" };

/** Spend bars. Distinct rather than a ramp, since the buckets aren't ordered. */
const BUCKET_COLORS = [
  "#2f6f9f",
  "#c98a2b",
  "#3f8f6b",
  "#a6553d",
  "#7a63a6",
  "#2c8a86",
  "#b0577f",
  "#6b7785",
];

/** "$1,234" — whole dollars. Cents on a statement like this are noise. */
function money(n: number): string {
  const sign = n < 0 ? "-" : "";
  return `${sign}$${Math.round(Math.abs(n)).toLocaleString("en-US")}`;
}

/** "Aug 19" — built from the string, never a parsed Date, so a plain date can't
 *  slip a day backwards across the timezone line. */
function shortDate(iso: string): string {
  const [, m, d] = iso.split("-").map(Number);
  const names = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  return `${names[m - 1] ?? m} ${d}`;
}

function esc(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

/** The one-line summary for a period, worded for whichever way the month went. */
function extraSentence(f: PeriodFigures, periodWord: string): string {
  if (f.extraAboveEarned === null) {
    return `We could not work out your pay for ${periodWord}, so this shows everything you took, not just the extra.`;
  }
  if (f.extraAboveEarned > 0) {
    return `You took ${money(f.extraAboveEarned)} more out of the gym than your pay for ${periodWord}.`;
  }
  if (f.extraAboveEarned < 0) {
    return `You took ${money(Math.abs(f.extraAboveEarned))} LESS out of the gym than your pay for ${periodWord} — that goes in your favour.`;
  }
  return `You took exactly your pay out of the gym for ${periodWord}, nothing extra.`;
}

function row(
  label: string,
  value: string,
  opts: { color?: string; note?: string; rule?: string } = {},
): string {
  const color = opts.color ?? INK;
  const rule = opts.rule ?? LINE;
  const note = opts.note
    ? `<div style="font-size:12px;line-height:16px;color:${MUTED};margin-top:2px;">${esc(opts.note)}</div>`
    : "";
  return `<tr>
    <td style="padding:9px 0;border-bottom:1px solid ${rule};font-size:15px;line-height:20px;color:${INK};">${esc(label)}${note}</td>
    <td style="padding:9px 0;border-bottom:1px solid ${rule};font-size:15px;line-height:20px;color:${color};font-weight:600;text-align:right;white-space:nowrap;">${esc(value)}</td>
  </tr>`;
}

function periodBlock(
  title: string,
  sub: string,
  f: PeriodFigures,
  periodWord: string,
  skin: { bg: string; border: string; label: string },
): string {
  const total = f.totalBorrowed;
  const headline = total === null ? money(f.tookFromGym + f.privateLoans) : money(total);
  const owing = !(total !== null && total < 0);
  const headlineColor = owing ? OWED : BACK;

  const earnedRows =
    f.earned === null
      ? ""
      : row("Your pay for the work you did", `- ${money(f.earned)}`, {
          note: "Classes, PT, hours in the gym, salary top-up",
          color: BACK,
          rule: skin.border,
        }) +
        row("Extra you took on top", money(f.extraAboveEarned ?? 0), {
          color: (f.extraAboveEarned ?? 0) < 0 ? BACK : OWED,
          rule: skin.border,
        });

  return `
  <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="width:100%;border-collapse:separate;background:${skin.bg};border:1px solid ${skin.border};border-radius:12px;margin:0 0 20px 0;">
    <tr><td style="padding:18px 18px 16px 18px;">
      <div style="font-size:12px;line-height:16px;color:${skin.label};text-transform:uppercase;letter-spacing:0.08em;font-weight:700;">${esc(title)}</div>
      <div style="font-size:13px;line-height:18px;color:${MUTED};margin-top:3px;">${esc(sub)}</div>
      <div style="font-size:36px;line-height:44px;color:${headlineColor};font-weight:700;margin:8px 0 4px 0;">${esc(headline)}</div>
      <div style="font-size:14px;line-height:20px;color:${MUTED};margin-bottom:12px;">${esc(extraSentence(f, periodWord))}</div>
      <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="width:100%;border-collapse:collapse;">
        ${row("Money you took out of the gym", money(f.tookFromGym), { rule: skin.border })}
        ${earnedRows}
        ${row("Money Chris lent you personally", money(f.privateLoans), {
          color: f.privateLoans < 0 ? BACK : OWED,
          note: f.privateLoans < 0 ? "You paid back more than you took" : "Cards and bills of yours that Chris paid",
          rule: skin.border,
        })}
      </table>
      <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="width:100%;border-collapse:collapse;background:${headlineColor};border-radius:8px;margin-top:12px;">
        <tr>
          <td style="padding:11px 14px;font-size:15px;line-height:20px;color:#ffffff;font-weight:700;">Total borrowed</td>
          <td style="padding:11px 14px;font-size:17px;line-height:20px;color:#ffffff;font-weight:700;text-align:right;white-space:nowrap;">${esc(headline)}</td>
        </tr>
      </table>
    </td></tr>
  </table>`;
}

/** A colour-coded bar per bucket, scaled against the biggest one. Refunds go
 *  negative, so the width comes off the absolute value and the colour carries
 *  the direction instead. */
function bucketTable(f: PeriodFigures): string {
  if (f.buckets.length === 0) return "";
  const max = Math.max(...f.buckets.map((b) => Math.abs(b.amount)), 1);
  const rows = f.buckets
    .map((b, i) => {
      const color = b.amount < 0 ? BACK : BUCKET_COLORS[i % BUCKET_COLORS.length];
      const pct = Math.max(2, Math.round((Math.abs(b.amount) / max) * 100));
      return `<tr>
      <td style="padding:9px 0 3px 0;font-size:14px;line-height:18px;color:${INK};">${esc(b.label)}</td>
      <td style="padding:9px 0 3px 0;font-size:14px;line-height:18px;color:${color};font-weight:700;text-align:right;white-space:nowrap;">${esc(money(b.amount))}</td>
    </tr>
    <tr><td colspan="2" style="padding:0 0 6px 0;">
      <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="width:100%;border-collapse:collapse;">
        <tr>
          <td width="${pct}%" style="background:${color};height:7px;line-height:7px;font-size:0;border-radius:4px;">&nbsp;</td>
          <td style="background:#eaeff4;height:7px;line-height:7px;font-size:0;">&nbsp;</td>
        </tr>
      </table>
    </td></tr>`;
    })
    .join("");
  return `
  <div style="margin:0 0 24px 0;">
    <div style="font-size:12px;line-height:16px;color:${BRAND};text-transform:uppercase;letter-spacing:0.08em;font-weight:700;margin-bottom:4px;">What the gym money went on</div>
    <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="width:100%;border-collapse:collapse;">${rows}</table>
  </div>`;
}

function loanTable(s: JamieStatement): string {
  if (s.loanRows.length === 0) return "";
  const rows = s.loanRows
    .slice(0, 40)
    .map((r, i) => {
      const bg = i % 2 === 0 ? "#f6f9fc" : "#ffffff";
      const amountColor = r.amount < 0 ? BACK : INK;
      return `<tr>
      <td style="padding:8px 8px 8px 10px;background:${bg};font-size:13px;line-height:18px;color:${MUTED};white-space:nowrap;vertical-align:top;">${esc(shortDate(r.date))}</td>
      <td style="padding:8px 8px 8px 0;background:${bg};font-size:13px;line-height:18px;color:${INK};vertical-align:top;">${esc(r.payee ?? "—")}</td>
      <td style="padding:8px 10px 8px 0;background:${bg};font-size:13px;line-height:18px;color:${amountColor};font-weight:600;text-align:right;white-space:nowrap;vertical-align:top;">${esc(money(r.amount))}</td>
    </tr>`;
    })
    .join("");
  const more =
    s.loanRows.length > 40
      ? `<div style="font-size:12px;line-height:16px;color:${MUTED};margin-top:8px;">…and ${s.loanRows.length - 40} more. Ask Chris for the full list.</div>`
      : "";
  return `
  <div style="margin:0 0 24px 0;">
    <div style="font-size:12px;line-height:16px;color:${CARD_LOAN.label};text-transform:uppercase;letter-spacing:0.08em;font-weight:700;margin-bottom:8px;">Everything Chris paid for you in ${esc(s.monthLabel)}</div>
    <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="width:100%;border-collapse:collapse;border:1px solid ${LINE};border-radius:10px;">${rows}</table>
    ${more}
  </div>`;
}

/**
 * The running personal-loan total, broken into lent / paid back / still owed.
 *
 * It used to print the net figure alone, which read far too low to anyone who
 * remembers writing the cheques — $63.5k of "still owed" was hiding $89k lent
 * against $25.8k repaid. Showing one number invited the question every time;
 * showing the three answers it up front, and gives him credit for what he has
 * actually paid back instead of burying it in a subtraction.
 */
function loanBalanceCard(s: JamieStatement): string {
  const owed = s.privateLoanBalanceAllTime;
  const line = (label: string, value: string, color: string) => `<tr>
      <td style="padding:7px 0;border-bottom:1px solid ${CARD_LOAN.border};font-size:14px;line-height:19px;color:${INK};">${esc(label)}</td>
      <td style="padding:7px 0;border-bottom:1px solid ${CARD_LOAN.border};font-size:14px;line-height:19px;color:${color};font-weight:600;text-align:right;white-space:nowrap;">${esc(value)}</td>
    </tr>`;
  return `
  <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="width:100%;border-collapse:separate;background:${CARD_LOAN.bg};border:1px solid ${CARD_LOAN.border};border-radius:12px;margin:0 0 24px 0;">
    <tr><td style="padding:16px 18px;">
      <div style="font-size:12px;line-height:16px;color:${CARD_LOAN.label};text-transform:uppercase;letter-spacing:0.08em;font-weight:700;">Personal loans from Chris</div>
      <div style="font-size:13px;line-height:19px;color:${MUTED};margin:4px 0 10px 0;">Money Chris has lent you himself over the years. This is separate from the gym.</div>
      <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="width:100%;border-collapse:collapse;">
        ${line("Lent to you", money(s.privateLoanLentAllTime), OWED)}
        ${line("You have paid back", `- ${money(s.privateLoanRepaidAllTime)}`, BACK)}
      </table>
      <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="width:100%;border-collapse:collapse;background:${owed < 0 ? BACK : OWED};border-radius:8px;margin-top:12px;">
        <tr>
          <td style="padding:11px 14px;font-size:15px;line-height:20px;color:#ffffff;font-weight:700;">Still owed</td>
          <td style="padding:11px 14px;font-size:20px;line-height:24px;color:#ffffff;font-weight:700;text-align:right;white-space:nowrap;">${esc(money(owed))}</td>
        </tr>
      </table>
    </td></tr>
  </table>`;
}

export function statementSubject(s: JamieStatement): string {
  const t = s.yearToDate.totalBorrowed;
  const ytd = t === null ? money(s.yearToDate.tookFromGym + s.yearToDate.privateLoans) : money(t);
  return `Jamie — ${s.monthLabel} statement (${ytd} so far in ${s.yearLabel})`;
}

export function statementHtml(s: JamieStatement): string {
  const warning = s.earnedUnavailable
    ? `<div style="background:#fff6e5;border:1px solid #f0d9a8;border-left:4px solid #d9a13b;border-radius:8px;padding:12px 14px;margin:0 0 20px 0;font-size:13px;line-height:19px;color:#6b4e10;">
         Heads up: we could not reach the gym system for your pay figures this time, so the numbers below show everything you took out rather than just the extra on top of your pay.
       </div>`
    : "";

  return `<div style="margin:0;padding:0;background:#eef1f5;">
  <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="width:100%;background:#eef1f5;">
    <tr><td align="center" style="padding:22px 12px;">
      <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="580" style="width:580px;max-width:100%;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif;background:#ffffff;border-radius:14px;border:1px solid #dde4ec;">

        <tr><td style="background:${BRAND};border-radius:13px 13px 0 0;padding:22px 22px 20px 22px;">
          <div style="font-size:22px;line-height:28px;font-weight:700;color:#ffffff;">Your ${esc(s.monthLabel)} statement</div>
          <div style="font-size:14px;line-height:20px;color:${BRAND_SUB};margin-top:4px;">Money you borrowed last month, and how that adds up for ${esc(s.yearLabel)}.</div>
        </td></tr>

        <tr><td style="padding:22px;">

          ${warning}

          ${periodBlock("Last month", esc(s.monthLabel), s.forMonth, "that month", CARD_MONTH)}
          ${periodBlock(`${esc(s.yearLabel)} so far`, `January through ${esc(s.monthLabel)}`, s.yearToDate, "the year so far", CARD_YEAR)}

          ${loanBalanceCard(s)}

          ${bucketTable(s.forMonth)}
          ${loanTable(s)}

          <div style="border-top:1px solid ${LINE};padding-top:16px;font-size:12px;line-height:18px;color:${MUTED};">
            These figures come straight out of the books, covering ${esc(s.monthStart)} to ${esc(s.monthEnd)}. A minus number means money came back the other way. If a line looks wrong, tell Chris which one and he will pull the receipt for it.
          </div>

        </td></tr>
      </table>
    </td></tr>
  </table>
</div>`;
}

export function statementText(s: JamieStatement): string {
  const L: string[] = [];
  const f = s.forMonth;
  const y = s.yearToDate;
  L.push(`Your ${s.monthLabel} statement`);
  L.push("");
  L.push(`LAST MONTH (${s.monthLabel})`);
  L.push(`  Money you took out of the gym: ${money(f.tookFromGym)}`);
  if (f.earned !== null) {
    L.push(`  Your pay for the work you did: -${money(f.earned)}`);
    L.push(`  Extra you took on top:          ${money(f.extraAboveEarned ?? 0)}`);
  }
  L.push(`  Money Chris lent you:          ${money(f.privateLoans)}`);
  L.push(`  TOTAL BORROWED:                ${money(f.totalBorrowed ?? f.tookFromGym + f.privateLoans)}`);
  L.push("");
  L.push(`${s.yearLabel} SO FAR (January through ${s.monthLabel})`);
  L.push(`  Money you took out of the gym: ${money(y.tookFromGym)}`);
  if (y.earned !== null) {
    L.push(`  Your pay for the work you did: -${money(y.earned)}`);
    L.push(`  Extra you took on top:          ${money(y.extraAboveEarned ?? 0)}`);
  }
  L.push(`  Money Chris lent you:          ${money(y.privateLoans)}`);
  L.push(`  TOTAL BORROWED:                ${money(y.totalBorrowed ?? y.tookFromGym + y.privateLoans)}`);
  L.push("");
  L.push("PERSONAL LOANS FROM CHRIS");
  L.push(`  Lent to you:        ${money(s.privateLoanLentAllTime)}`);
  L.push(`  You have paid back: -${money(s.privateLoanRepaidAllTime)}`);
  L.push(`  STILL OWED:         ${money(s.privateLoanBalanceAllTime)}`);
  L.push("");
  L.push(`Covers ${s.monthStart} to ${s.monthEnd}. A minus number means money came back the other way.`);
  return L.join("\n");
}
