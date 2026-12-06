"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { todayLocalISO } from "@/lib/date-utils";
import { saveCreditReminderHold } from "@/lib/credit-report-reminder";

// The buttons on the Credit Report page's "still needed" note
// (components/CreditReminderNote.tsx). Each returns { error } instead of
// throwing, so a failure shows on the note rather than doing nothing.

type Result = { error?: string };

async function save(hold: { snoozeUntil: string } | { doneMonth: string }): Promise<Result> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "You're signed out. Sign in and try again." };
  try {
    await saveCreditReminderHold(supabase, user.id, todayLocalISO(), hold);
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Couldn't save." };
  }
  revalidatePath("/personal/fico");
  revalidatePath("/global/fico");
  return {};
}

/** "Remind me later": hide it until `until` (it comes back that day). */
export async function snoozeCreditReminder(until: string): Promise<Result> {
  const today = todayLocalISO();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(until)) return { error: "Pick a day." };
  if (until <= today) return { error: "Pick a day after today." };
  return save({ snoozeUntil: until });
}

/** "Mark done": quiet for the rest of this month. */
export async function markCreditReminderDone(): Promise<Result> {
  return save({ doneMonth: todayLocalISO().slice(0, 7) });
}

/** Undo either one: the reminder is back now. */
export async function resumeCreditReminder(): Promise<Result> {
  return save({ snoozeUntil: todayLocalISO() });
}
