/** Returns a Date whose local-time methods reflect US Pacific time (handles DST automatically). */
export function nowPacific(): Date {
  const pacific = new Date().toLocaleString("en-US", { timeZone: "America/Los_Angeles" });
  return new Date(pacific);
}

/**
 * Parse a plain "YYYY-MM-DD" column value as a local-time Date.
 *
 * `new Date("2023-06-09")` is parsed as UTC midnight, so anywhere west of
 * Greenwich it renders as the day before — a ledger row dated Jun 9 shows as
 * "Jun 8". Building the Date from its parts keeps the calendar day the books
 * actually recorded. Accepts a timestamp too; only the date portion is used.
 */
export function parseLocalDate(iso: string): Date {
  const [y, m, d] = iso.slice(0, 10).split("-").map(Number);
  return new Date(y, (m ?? 1) - 1, d ?? 1);
}

/** Format a plain "YYYY-MM-DD" column value without shifting it a day. */
export function fmtLocalDate(iso: string, opts: Intl.DateTimeFormatOptions): string {
  return parseLocalDate(iso).toLocaleDateString("en-US", opts);
}

/**
 * Today's date as a plain "YYYY-MM-DD" string in US Pacific time.
 *
 * `new Date().toISOString().slice(0, 10)` is UTC, so from 5pm Pacific onward it
 * returns tomorrow's date — stamping records a day into the future.
 */
export function todayLocalISO(): string {
  const d = nowPacific();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

const PACIFIC_PARTS = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/Los_Angeles",
  hourCycle: "h23",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
});

function pacificParts(ms: number): { y: number; m: number; d: number; h: number; min: number; s: number } {
  const parts = PACIFIC_PARTS.formatToParts(new Date(ms));
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? 0);
  return { y: get("year"), m: get("month"), d: get("day"), h: get("hour") % 24, min: get("minute"), s: get("second") };
}

/**
 * The California calendar day ("YYYY-MM-DD") of a Unix time in seconds — a
 * Stripe `created`, for one. Reading it with getUTC* put a 6pm Pacific charge
 * on the next day (and a Sep 30 evening drop-in in October).
 */
export function pacificYmdFromUnix(sec: number): string {
  const { y, m, d } = pacificParts(sec * 1000);
  return `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

/**
 * Unix seconds of 00:00 California time on a calendar day (month is 1-12; 13
 * rolls into January). Month windows built with Date.UTC started and ended at
 * 4-5pm Pacific instead of midnight.
 */
export function pacificMidnightUnix(year: number, month1: number, day = 1): number {
  const guess = Date.UTC(year, month1 - 1, day);
  const p = pacificParts(guess);
  const asIfUtc = Date.UTC(p.y, p.m - 1, p.d, p.h, p.min, p.s);
  const offsetMs = asIfUtc - guess; // -7h or -8h
  return Math.floor((guess - offsetMs) / 1000);
}
