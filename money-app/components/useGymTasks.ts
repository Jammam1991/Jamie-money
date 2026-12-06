"use client";

import { useCallback, useEffect, useState } from "react";
import type { GymTask, GymTaskPatch } from "@/lib/gym-tasks";

/** Saves a change to one BoxingRX task; throws with the gym's message if it's refused. */
export type GymTaskEdit = (id: string, patch: GymTaskPatch) => Promise<void>;

// BoxingRX's open tasks from the gym dashboard. Only fetched where the side
// includes the business (Business, Global), so Personal and Jamie never wait on it.
export function useGymTasks(enabled: boolean) {
  const [tasks, setTasks] = useState<GymTask[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    fetch("/api/projects/gym-tasks", { cache: "no-store" })
      .then(async (r) => {
        const j = (await r.json().catch(() => ({}))) as { tasks?: GymTask[]; error?: string };
        if (!r.ok || !j.tasks) throw new Error(j.error || "Couldn't load BoxingRX tasks.");
        if (!cancelled) { setTasks(j.tasks); setError(null); }
      })
      .catch((e) => { if (!cancelled) setError(e instanceof Error ? e.message : "Couldn't load BoxingRX tasks."); });
    return () => { cancelled = true; };
  }, [enabled, tick]);

  // Show the change at once (a finished task leaves the list), save it in the
  // gym dashboard, then re-read the list either way so it matches the gym.
  const update: GymTaskEdit = useCallback(async (id, patch) => {
    setTasks((ts) => ts && (patch.completed
      ? ts.filter((t) => t.id !== id)
      : ts.map((t) => t.id !== id ? t : {
          ...t,
          ...(patch.title !== undefined ? { title: patch.title } : {}),
          ...(patch.body !== undefined ? { notes: patch.body } : {}),
          ...(patch.priority !== undefined ? { priority: patch.priority } : {}),
          ...(patch.due_date !== undefined ? { due_at: patch.due_date, due: localDay(patch.due_date) } : {}),
        })));
    try {
      const r = await fetch(`/api/projects/gym-tasks/${encodeURIComponent(id)}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(patch),
      });
      const j = (await r.json().catch(() => ({}))) as { error?: string };
      if (!r.ok) throw new Error(j.error || "Couldn't save that change.");
    } finally {
      setTick((n) => n + 1);
    }
  }, []);

  // loading = wanted, nothing back yet, no error yet
  return { show: enabled, tasks: enabled ? tasks : null, loading: enabled && tasks === null && !error, error: enabled ? error : null, update };
}

const localDay = (iso: string) => {
  const d = new Date(iso);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
