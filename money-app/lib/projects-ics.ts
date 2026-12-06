// iCalendar feed of open to-dos and project deadlines, for Apple Calendar's
// "Add Subscribed Calendar". All-day events, or a 30-minute slot when a time is
// set; read-only by nature of the format.
import { PT, wallToEpoch } from "./ics-read";
import { TIMED_TASK_MINUTES, type ProjectRow, type TaskRow } from "./projects";

const CRLF = "\r\n";

function esc(s: string): string {
  return s.replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n");
}

// RFC 5545: lines over 75 octets must be folded.
function fold(line: string): string {
  const bytes = Buffer.from(line, "utf8");
  if (bytes.length <= 75) return line;
  const parts: string[] = [];
  let i = 0;
  let limit = 75;
  while (i < bytes.length) {
    let end = Math.min(i + limit, bytes.length);
    // don't cut a multi-byte character in half
    while (end < bytes.length && (bytes[end] & 0xc0) === 0x80) end--;
    parts.push(bytes.subarray(i, end).toString("utf8"));
    i = end;
    limit = 74; // continuation lines start with a space
  }
  return parts.join(CRLF + " ");
}

const compact = (d: string) => d.replace(/-/g, "");
function nextDay(d: string): string {
  const [y, m, day] = d.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, day + 1));
  return `${dt.getUTCFullYear()}${String(dt.getUTCMonth() + 1).padStart(2, "0")}${String(dt.getUTCDate()).padStart(2, "0")}`;
}
/** A Pacific day + "HH:MM" as an absolute UTC iCal time, "YYYYMMDDTHHMMSSZ". */
function utcAt(date: string, time: string, plusMin = 0): string {
  const ms = wallToEpoch(Date.parse(`${date}T${time}:00Z`) + plusMin * 60000, PT);
  return stamp(new Date(ms).toISOString());
}
function stamp(iso: string): string {
  return new Date(iso).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
}

export function buildIcs(projects: ProjectRow[], tasks: TaskRow[], nowIso: string): string {
  const projName = new Map(projects.map((p) => [p.id, p.name]));
  const lines: string[] = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//MoneyApp//Projects and To-Dos//EN",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    "X-WR-CALNAME:Money App – Projects & To-Dos",
    "REFRESH-INTERVAL;VALUE=DURATION:PT1H",
    "X-PUBLISHED-TTL:PT1H",
  ];
  const dtstamp = stamp(nowIso);

  const event = (uid: string, date: string, time: string | null, summary: string, desc: string | null) => {
    lines.push(
      "BEGIN:VEVENT",
      `UID:${uid}@moneyapp`,
      `DTSTAMP:${dtstamp}`,
      ...(time
        ? [`DTSTART:${utcAt(date, time)}`, `DTEND:${utcAt(date, time, TIMED_TASK_MINUTES)}`]
        : [`DTSTART;VALUE=DATE:${compact(date)}`, `DTEND;VALUE=DATE:${nextDay(date)}`]),
      `SUMMARY:${esc(summary)}`,
    );
    if (desc) lines.push(`DESCRIPTION:${esc(desc)}`);
    lines.push("TRANSP:TRANSPARENT", "END:VEVENT");
  };

  for (const p of projects) {
    if (p.due_date && p.status !== "done") event(`project-${p.id}`, p.due_date, p.due_time ?? null, `Project due: ${p.name}`, p.notes);
  }
  for (const t of tasks) {
    if (t.done || !t.due_date) continue;
    const proj = t.project_id ? projName.get(t.project_id) : null;
    const desc = [proj ? `Project: ${proj}` : null, t.notes].filter(Boolean).join("\n") || null;
    event(`task-${t.id}`, t.due_date, t.due_time ?? null, t.title, desc);
  }
  lines.push("END:VCALENDAR");
  return lines.map(fold).join(CRLF) + CRLF;
}
