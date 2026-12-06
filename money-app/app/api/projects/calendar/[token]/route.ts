import { createServiceClient } from "@/lib/supabase/server";
import { userIdForToken } from "@/lib/projects-token";
import { buildIcs } from "@/lib/projects-ics";
import type { ProjectRow, TaskRow } from "@/lib/projects";

export const dynamic = "force-dynamic";

// GET /api/projects/calendar/<token>.ics — the link Apple Calendar subscribes to.
// Signed out by design (Calendar can't log in); the private token is the key.
export async function GET(_req: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const userId = await userIdForToken(token.replace(/\.ics$/i, ""));
  if (!userId) return new Response("Not found", { status: 404 });

  const db = createServiceClient();
  const [{ data: projects }, { data: tasks }] = await Promise.all([
    db.from("projects").select("id,name,notes,scope,status,due_date,due_time,sort_order").eq("user_id", userId),
    db
      .from("project_tasks")
      .select("id,project_id,title,notes,scope,due_date,due_time,done,done_at,sort_order,updated_at")
      .eq("user_id", userId)
      .eq("done", false)
      .not("due_date", "is", null),
  ]);

  const ics = buildIcs((projects ?? []) as ProjectRow[], (tasks ?? []) as TaskRow[], new Date().toISOString());
  return new Response(ics, {
    headers: {
      "content-type": "text/calendar; charset=utf-8",
      "cache-control": "no-store",
    },
  });
}
