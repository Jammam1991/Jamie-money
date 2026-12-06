import { createClient } from "@/lib/supabase/server";
import { syncTasksWithGoogle } from "@/lib/google-calendar";

export const dynamic = "force-dynamic";

// POST /api/google/sync — push due dates to Google, pull back dates changed there.
export async function POST() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return Response.json({ error: "Unauthorized" }, { status: 401 });
  try {
    return Response.json(await syncTasksWithGoogle(user.id));
  } catch (e) {
    return Response.json({ error: e instanceof Error ? e.message : "Sync failed" }, { status: 502 });
  }
}
