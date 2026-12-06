export type GymTask = {
  id: string;
  title: string;
  due: string | null;
  priority: string | null;
  category: string | null;
  project: string | null;
  notes: string | null;
  /** full due timestamp, so a date change keeps the time of day */
  due_at?: string | null;
  /** has a person attached in GHL — then it can't lose its due date */
  has_contact?: boolean;
  /** who the task is about (the gym's leads table). Most titles are "Fw" or
   *  "Follow up", so this is what tells the rows apart. Older gym builds
   *  don't send it. */
  contact_name?: string | null;
};

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };

/** GHL saves task notes as HTML (`<p style="margin: 0px">…</p>`). This turns
 *  them back into plain text: block ends and <br> become line breaks, tags go,
 *  entities are decoded. Plain notes pass through unchanged. */
export function notesText(raw: string | null | undefined): string {
  if (!raw) return "";
  if (!/[<&]/.test(raw)) return raw.trim();
  return raw
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|li|h[1-6])\s*>/gi, "\n")
    .replace(/<li[^>]*>/gi, "• ")
    .replace(/<[^>]*>/g, "")
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
      if (e[0] === "#") {
        const n = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
        return Number.isFinite(n) && n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : m;
      }
      return ENTITIES[e.toLowerCase()] ?? m;
    })
    .replace(/[ \t ]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** What MoneyApp may change on a BoxingRX task (the gym checks the same list). */
export type GymTaskPatch = { title?: string; body?: string; due_date?: string; completed?: boolean; priority?: string | null };
export const GYM_PRIORITIES = ["urgent", "high", "medium", "low"] as const;

export const GYM_TASKS_URL = "https://gym-dashboard-v2.vercel.app/tasks";
