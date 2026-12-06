// Suggest the next (or previous) statement's start/end dates from a known
// statement window. The rules live in lib/statement-dates.ts so Personal and
// Business chain statements the same way.

import {
  nextStatementWindow,
  prevStatementWindow,
  statementEndForStart,
} from "@/lib/statement-dates";

// The natural end date for a statement that starts on `startISO`: the day
// before the same date next month (May 1 → May 31, May 5 → June 4). Used when
// the user edits the start date.
export function oneMonthAfter(startISO: string): string {
  return statementEndForStart(startISO);
}

export function nextStatementDates(
  lastStartDate: string | null,
  lastEndDate: string | null,
): { start: string; end: string } | null {
  return nextStatementWindow(lastStartDate, lastEndDate);
}

// Same idea going backward — used when filling a history gap from the newest
// completed period toward older ones, so the suggested window is the one
// immediately BEFORE lastStartDate instead of after lastEndDate.
export function prevStatementDates(
  lastStartDate: string | null,
  lastEndDate: string | null,
): { start: string; end: string } | null {
  return prevStatementWindow(lastStartDate, lastEndDate);
}
