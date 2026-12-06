// Reads an iCalendar (.ics) feed and lists the events that land on each day of
// a date range. Handles all-day and timed events, time zones, multi-day
// all-day events, and the common repeat rules (daily / weekly / monthly /
// yearly with interval, count, until, by-day, by-month-day, exceptions).
// Times are shown in Pacific, like the rest of the app.

export type FeedEvent = {
  id: string;
  title: string;
  date: string; // YYYY-MM-DD, Pacific
  allDay: boolean;
  time: string | null; // "5 PM", "9:30 AM"
  location: string | null;
};

export const PT = "America/Los_Angeles";
const DAY = 86400000;

type Prop = { name: string; params: Record<string, string>; value: string };
type Wall = number; // a wall-clock time stored as if it were UTC milliseconds

const fmtCache = new Map<string, Intl.DateTimeFormat>();
function fmtFor(tz: string): Intl.DateTimeFormat | null {
  let f = fmtCache.get(tz);
  if (f) return f;
  try {
    f = new Intl.DateTimeFormat("en-US", {
      timeZone: tz, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric",
      hour: "numeric", minute: "numeric", second: "numeric",
    });
  } catch {
    return null;
  }
  fmtCache.set(tz, f);
  return f;
}

export function epochToWall(ms: number, tz: string): Wall {
  const f = fmtFor(tz) ?? fmtFor(PT)!;
  const p: Record<string, number> = {};
  for (const part of f.formatToParts(new Date(ms))) if (part.type !== "literal") p[part.type] = +part.value;
  return Date.UTC(p.year, p.month - 1, p.day, p.hour % 24, p.minute, p.second);
}

export function wallToEpoch(wall: Wall, tz: string): number {
  const e1 = wall - (epochToWall(wall, tz) - wall);
  return wall - (epochToWall(e1, tz) - e1);
}

const iso = (wall: Wall) => new Date(wall).toISOString().slice(0, 10);

function timeLabel(wall: Wall): string {
  const d = new Date(wall);
  const h = d.getUTCHours();
  const m = d.getUTCMinutes();
  return `${h % 12 || 12}${m ? `:${String(m).padStart(2, "0")}` : ""} ${h < 12 ? "AM" : "PM"}`;
}

function unescapeText(s: string): string {
  return s.replace(/\\[nN]/g, " ").replace(/\\([,;\\])/g, "$1").trim();
}

function parseLine(line: string): Prop | null {
  let inQuote = false;
  let colon = -1;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (c === '"') inQuote = !inQuote;
    else if (c === ":" && !inQuote) { colon = i; break; }
  }
  if (colon < 1) return null;
  const [name, ...rest] = line.slice(0, colon).split(";");
  const params: Record<string, string> = {};
  for (const r of rest) {
    const eq = r.indexOf("=");
    if (eq > 0) params[r.slice(0, eq).toUpperCase()] = r.slice(eq + 1).replace(/"/g, "");
  }
  return { name: name.toUpperCase(), params, value: line.slice(colon + 1) };
}

type Dt = { wall: Wall; tz: string; allDay: boolean };

function parseDt(p: Prop): Dt | null {
  const m = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})(Z)?)?$/.exec(p.value.trim());
  if (!m) return null;
  const allDay = m[4] === undefined;
  const wall = Date.UTC(+m[1], +m[2] - 1, +m[3], +(m[4] ?? 0), +(m[5] ?? 0), +(m[6] ?? 0));
  if (allDay) return { wall, tz: PT, allDay };
  if (m[7]) return { wall: epochToWall(wall, PT), tz: PT, allDay };
  const tzid = p.params.TZID;
  return { wall, tz: tzid && fmtFor(tzid) ? tzid : PT, allDay };
}

type Raw = {
  uid: string; title: string; location: string | null; start: Dt; end: Dt | null;
  rrule: Record<string, string> | null; exdates: Set<Wall>; recurrenceId: Wall | null;
};

function parseEvents(text: string): Raw[] {
  const lines = text.replace(/\r?\n[ \t]/g, "").split(/\r?\n/);
  const out: Raw[] = [];
  let cur: Prop[] | null = null;
  for (const line of lines) {
    if (line === "BEGIN:VEVENT") { cur = []; continue; }
    if (line === "END:VEVENT") {
      if (cur) {
        const get = (n: string) => cur!.find((p) => p.name === n);
        const start = get("DTSTART") && parseDt(get("DTSTART")!);
        const cancelled = /CANCELLED/i.test(get("STATUS")?.value ?? "");
        if (start && !cancelled) {
          const rr = get("RRULE")?.value;
          const exdates = new Set<Wall>();
          for (const p of cur.filter((q) => q.name === "EXDATE")) {
            for (const v of p.value.split(",")) {
              const d = parseDt({ ...p, value: v });
              if (d) exdates.add(d.wall);
            }
          }
          const rid = get("RECURRENCE-ID") && parseDt(get("RECURRENCE-ID")!);
          out.push({
            uid: get("UID")?.value ?? `${out.length}`,
            title: unescapeText(get("SUMMARY")?.value ?? "") || "(no title)",
            location: unescapeText(get("LOCATION")?.value ?? "") || null,
            start,
            end: get("DTEND") ? parseDt(get("DTEND")!) : null,
            rrule: rr ? Object.fromEntries(rr.split(";").map((kv) => { const i = kv.indexOf("="); return [kv.slice(0, i).toUpperCase(), kv.slice(i + 1)]; })) : null,
            exdates,
            recurrenceId: rid ? rid.wall : null,
          });
        }
      }
      cur = null;
      continue;
    }
    if (cur) {
      const p = parseLine(line);
      if (p) cur.push(p);
    }
  }
  return out;
}

const WEEKDAYS = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"];

function daysIn(y: number, m: number): number {
  return new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
}

/** Every repeat of an event from its start up to `limit` (wall-clock ms). */
function expand(start: Wall, rule: Record<string, string>, limit: Wall): Wall[] {
  const freq = rule.FREQ;
  const interval = Math.max(1, parseInt(rule.INTERVAL ?? "1", 10) || 1);
  const count = rule.COUNT ? parseInt(rule.COUNT, 10) : Infinity;
  let until = Infinity;
  if (rule.UNTIL) {
    const u = parseDt({ name: "UNTIL", params: {}, value: rule.UNTIL });
    if (u) until = u.allDay ? u.wall + DAY - 1 : u.wall;
  }
  const end = Math.min(limit, until);
  const tod = start - Math.floor(start / DAY) * DAY;
  const startDay = start - tod;
  const sd = new Date(start);
  const byDay = (rule.BYDAY ?? "").split(",").filter(Boolean).map((s) => {
    const m = /^([+-]?\d+)?([A-Z]{2})$/.exec(s);
    return m ? { n: m[1] ? parseInt(m[1], 10) : 0, dow: WEEKDAYS.indexOf(m[2]) } : null;
  }).filter((x): x is { n: number; dow: number } => !!x && x.dow >= 0);
  const byMonthDay = (rule.BYMONTHDAY ?? "").split(",").filter(Boolean).map(Number);

  const out: Wall[] = [];
  const push = (w: Wall): boolean => {
    if (w < start) return true;
    if (w > end || out.length >= count) return false;
    out.push(w);
    return out.length < count;
  };

  for (let k = 0; k < 6000; k++) {
    let batch: Wall[] = [];
    if (freq === "DAILY") {
      batch = [startDay + k * interval * DAY + tod];
    } else if (freq === "WEEKLY") {
      const monday = startDay - ((sd.getUTCDay() + 6) % 7) * DAY;
      const base = monday + k * interval * 7 * DAY;
      const dows = byDay.length ? byDay.map((b) => b.dow) : [sd.getUTCDay()];
      batch = [...dows].sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7)).map((d) => base + ((d + 6) % 7) * DAY + tod);
    } else if (freq === "MONTHLY") {
      const first = new Date(Date.UTC(sd.getUTCFullYear(), sd.getUTCMonth() + k * interval, 1));
      const y = first.getUTCFullYear();
      const mo = first.getUTCMonth();
      const dim = daysIn(y, mo);
      const days: number[] = [];
      if (byMonthDay.length) {
        for (const d of byMonthDay) { const dd = d < 0 ? dim + 1 + d : d; if (dd >= 1 && dd <= dim) days.push(dd); }
      } else if (byDay.length) {
        for (const b of byDay) {
          const all: number[] = [];
          for (let d = 1; d <= dim; d++) if (new Date(Date.UTC(y, mo, d)).getUTCDay() === b.dow) all.push(d);
          if (!b.n) days.push(...all);
          else { const pick = b.n > 0 ? all[b.n - 1] : all[all.length + b.n]; if (pick) days.push(pick); }
        }
      } else if (sd.getUTCDate() <= dim) days.push(sd.getUTCDate());
      batch = days.sort((a, b) => a - b).map((d) => Date.UTC(y, mo, d) + tod);
    } else if (freq === "YEARLY") {
      const y = sd.getUTCFullYear() + k * interval;
      if (sd.getUTCDate() <= daysIn(y, sd.getUTCMonth())) batch = [Date.UTC(y, sd.getUTCMonth(), sd.getUTCDate()) + tod];
    } else {
      return [start];
    }
    for (const w of batch) if (!push(w)) return out;
    if (batch.length && batch[batch.length - 1] > end) break;
    if (!batch.length && k > 600) break;
  }
  return out;
}

/** Events landing on any day from `from` to `to` (inclusive, YYYY-MM-DD). */
export function eventsInRange(icsText: string, from: string, to: string): FeedEvent[] {
  const fromW = Date.parse(`${from}T00:00:00Z`);
  const toW = Date.parse(`${to}T00:00:00Z`) + DAY - 1;
  const raws = parseEvents(icsText);
  const overridden = new Set(raws.filter((r) => r.recurrenceId !== null).map((r) => `${r.uid}|${r.recurrenceId}`));
  const out: FeedEvent[] = [];

  for (const r of raws) {
    const allDay = r.start.allDay;
    const span = allDay
      ? Math.min(31, Math.max(1, r.end ? Math.round((r.end.wall - r.start.wall) / DAY) : 1))
      : 1;
    const occs = r.rrule && r.recurrenceId === null
      ? expand(r.start.wall, r.rrule, toW + DAY)
      : [r.start.wall];
    for (const occ of occs) {
      if (r.rrule && r.recurrenceId === null && (r.exdates.has(occ) || overridden.has(`${r.uid}|${occ}`))) continue;
      if (allDay) {
        for (let i = 0; i < span; i++) {
          const w = occ + i * DAY;
          if (w >= fromW && w <= toW) {
            out.push({ id: `${r.uid}|${w}`, title: r.title, date: iso(w), allDay: true, time: null, location: r.location });
          }
        }
      } else {
        const pw = epochToWall(wallToEpoch(occ, r.start.tz), PT);
        if (pw >= fromW && pw <= toW) {
          out.push({ id: `${r.uid}|${occ}`, title: r.title, date: iso(pw), allDay: false, time: timeLabel(pw), location: r.location });
        }
      }
    }
  }
  return out;
}
