import { createClient } from "@/lib/supabase/server";
import { syncTokenFor } from "@/lib/projects-token";

export const dynamic = "force-dynamic";

// GET /api/widget/token → { token }
// The iPhone app asks this through the signed-in page (ios/MoneyApp/WidgetLink.swift)
// and hands the token to its home-screen widgets, which have no sign-in cookies
// of their own. It's the same private token as the Calendar link: making a new
// one on the Tasks page cuts the widgets off until the app is opened again.
export async function GET() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return Response.json({ error: "Unauthorized" }, { status: 401 });
  try {
    return Response.json({ token: await syncTokenFor(supabase, user.id) }, { headers: { "cache-control": "no-store" } });
  } catch (e) {
    return Response.json({ error: e instanceof Error ? e.message : "Couldn't make the token." }, { status: 500 });
  }
}
