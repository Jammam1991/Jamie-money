import { createClient } from "@/lib/supabase/server";
import { loadCalendarEvents } from "@/lib/calendar-events";

export const dynamic = "force-dynamic";

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

// GET /api/projects/events?from=YYYY-MM-DD&to=YYYY-MM-DD — events from the
// signed-in user's subscribed calendars. One bad link never hides the others.
export async function GET(req: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return Response.json({ error: "Unauthorized" }, { status: 401 });

  const q = new URL(req.url).searchParams;
  const from = q.get("from") ?? "";
  const to = q.get("to") ?? "";
  if (!DATE_RE.test(from) || !DATE_RE.test(to) || to < from || Date.parse(to) - Date.parse(from) > 100 * 86400000) {
    return Response.json({ error: "Bad date range" }, { status: 400 });
  }

  return Response.json(await loadCalendarEvents(supabase, user.id, from, to));
}
