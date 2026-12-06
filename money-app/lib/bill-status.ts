import { parseLocalDate } from "./date-utils";

/**
 * A bill only turns "Overdue" once it's this many days past its due date.
 *
 * Payments routinely post a day or two after the due date (autopay, weekends,
 * the bank's own lag), so flagging a bill red the morning after it was due is
 * mostly noise. Until it's this late it stays amber "Due".
 */
export const OVERDUE_AFTER_DAYS = 3;

/** Whole calendar days from `dueIso` to `todayIso` (negative if not due yet). */
export function daysPastDue(dueIso: string, todayIso: string): number {
  const ms = parseLocalDate(todayIso).getTime() - parseLocalDate(dueIso).getTime();
  return Math.round(ms / 86_400_000);
}

/**
 * Status of a bill that hasn't been paid, submitted or skipped.
 *
 * "due_today" covers the due day itself and the grace days after it, so a
 * bill that's one or two days late still counts as owed but isn't "Overdue".
 */
export function unpaidBillStatus(dueIso: string | null, todayIso: string): "overdue" | "due_today" | "upcoming" {
  if (!dueIso) return "upcoming";
  const late = daysPastDue(dueIso, todayIso);
  if (late >= OVERDUE_AFTER_DAYS) return "overdue";
  if (late >= 0) return "due_today";
  return "upcoming";
}

/** Pill text for a "due_today" row: "Due today" on the day, plain "Due" in the grace days after. */
export function dueTodayLabel(dueIso: string | null, todayIso: string): string {
  return dueIso && dueIso < todayIso ? "Due" : "Due today";
}

/**
 * The date a bill's Due / Overdue clock runs from.
 *
 * A bill can be snoozed for the month (`bill_payments.snoozed_until`) when it
 * isn't really late: an HOA draft that the association pulls whenever it gets
 * round to it, say. The real due date stays put (the row still reads "Due
 * Nov 1" and the ledger matcher still looks around it); only the warning moves
 * to the snooze date. A snooze earlier than the due date changes nothing.
 */
export function effectiveDueDate(dueIso: string | null, snoozedUntil: string | null | undefined): string | null {
  if (!dueIso) return snoozedUntil ?? null;
  return snoozedUntil && snoozedUntil > dueIso ? snoozedUntil : dueIso;
}

/** Snoozed and the snooze date hasn't arrived yet. */
export function isSnoozed(snoozedUntil: string | null | undefined, todayIso: string): boolean {
  return !!snoozedUntil && snoozedUntil > todayIso;
}
