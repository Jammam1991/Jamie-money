/**
 * Car reminders → bell alert + iPhone to-do.
 *
 * Run daily by the money-alerts cron. A reminder (service, warranty end,
 * registration…) whose due date is within its own `remind_days` — or already
 * past — gets ONE bell alert per due date, and the first time that alert is
 * written it also becomes a to-do due today, so the task-push cron pops it up
 * on the iPhone like any to-do. Moving the due date (e.g. the next service)
 * alerts again for the new date. Settings → Notifications → "Car reminders"
 * (`vehicle_due`) turns it off.
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import { insertNotifications, type NewNotification } from "@/lib/notifications";
import { nowPacific } from "@/lib/date-utils";
import { dueText, reminderDue } from "@/lib/vehicles";

type Row = {
  id: string;
  user_id: string;
  vehicle_id: string;
  title: string;
  kind: string;
  due_date: string | null;
  due_miles: number | null;
  remind_days: number;
  done: boolean;
  notes: string | null;
  vehicles: { name: string } | { name: string }[] | null;
};

/** Before 8:55 the 9:00 banner catches it; later in the day, a few minutes from now. */
function dueNow(today: string): { due_date: string; due_time: string | null } {
  const p = nowPacific();
  const mins = p.getHours() * 60 + p.getMinutes();
  if (mins < 8 * 60 + 55) return { due_date: today, due_time: null };
  const at = Math.min(mins + 5, 23 * 60 + 59);
  return { due_date: today, due_time: `${String(Math.floor(at / 60)).padStart(2, "0")}:${String(at % 60).padStart(2, "0")}` };
}

export async function syncVehicleAlerts(supabase: SupabaseClient, today: string, opts: { dryRun?: boolean } = {}) {
  const { data, error } = await supabase
    .from("vehicle_reminders")
    .select("id, user_id, vehicle_id, title, kind, due_date, due_miles, remind_days, done, notes, vehicles(name)")
    .eq("done", false)
    .not("due_date", "is", null);
  // Before supabase/vehicle_details.sql is pasted the table doesn't exist — nothing to do.
  if (error) return { skipped: error.message };

  const byUser = new Map<string, { alert: NewNotification; row: Row }[]>();
  for (const r of (data ?? []) as Row[]) {
    const { level, days } = reminderDue(r, today);
    if (level !== "overdue" && level !== "soon") continue;
    const car = (Array.isArray(r.vehicles) ? r.vehicles[0]?.name : r.vehicles?.name) ?? "Car";
    const list = byUser.get(r.user_id) ?? [];
    list.push({
      row: r,
      alert: {
        scope: "personal",
        kind: "vehicle_due",
        severity: level === "overdue" ? "danger" : "warning",
        title: `${car}: ${r.title} — ${dueText(days)}`,
        body: [
          `Due ${r.due_date}${r.due_miles != null ? ` or at ${r.due_miles.toLocaleString()} miles` : ""}.`,
          r.notes,
        ].filter(Boolean).join(" "),
        link_url: `/personal/vehicles/${r.vehicle_id}?tab=reminders`,
        dedup_key: `vehicle:reminder:${r.id}:${r.due_date}`,
        meta: { reminder_id: r.id, vehicle_id: r.vehicle_id, due_date: r.due_date },
      },
    });
    byUser.set(r.user_id, list);
  }

  if (opts.dryRun) return { wouldAlert: [...byUser.values()].flat().map((x) => x.alert.title) };

  let alerts = 0;
  let todos = 0;
  for (const [uid, items] of byUser) {
    const { data: prefs } = await supabase.from("notification_preferences").select("kind, enabled").eq("user_id", uid);
    if ((prefs ?? []).some((p) => p.kind === "vehicle_due" && !p.enabled)) continue;
    // One at a time so only a brand-new alert makes a to-do (never twice for the same due date).
    for (const { alert, row } of items) {
      const { inserted } = await insertNotifications(supabase, uid, [alert]);
      if (inserted === 0) continue;
      alerts++;
      const { error: taskErr } = await supabase.from("project_tasks").insert({
        user_id: uid,
        title: alert.title,
        notes: `${alert.body ?? ""}\n\nTick this off once it's handled — and mark the reminder done on the car's Reminders tab.`,
        scope: "personal",
        important: row.kind === "warranty" || alert.severity === "danger",
        url: alert.link_url,
        ...dueNow(today),
      });
      if (!taskErr) todos++;
    }
  }
  return { alerts, todos };
}
