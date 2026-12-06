import { after } from "next/server";
import { revalidatePath } from "next/cache";
import { createClient, createServiceClient } from "@/lib/supabase/server";
import { userIdForToken } from "@/lib/projects-token";
import { isOwnerUser, isOwnerUserId } from "@/lib/owner-access";
import { todayLocalISO } from "@/lib/date-utils";
import { googleConfigured, syncTasksWithGoogle } from "@/lib/google-calendar";
import { finishWidgetGymTask, finishWidgetTask, loadWidgetData } from "@/lib/widget-data";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// The iPhone home-screen widgets (ios/MoneyWidgets).
//
// GET  /api/widget → { today, generatedAt, tasks, events, calendarProblems }
//      (lib/widget-data.ts): open to-dos due today or earlier, and the next
//      week of events.
// POST /api/widget { id, source: "moneyapp" | "boxingrx" } → { ok }
//      The widget's checkbox: finishes that to-do.
//
// A widget runs outside the app and has no sign-in cookies, so it sends
// `Authorization: Bearer <token>`: the same private token as the Calendar
// link, which the app hands it (/api/widget/token). A signed-in browser works
// too, for checking what the widget will show.
//
// BoxingRX tasks come from the gym dashboard by its machine key, not from the
// caller's rows, so only the owner sees or ticks them: a guest login can make
// its own token and session too.
async function who(req: Request) {
  const bearer = /^Bearer\s+(.+)$/i.exec(req.headers.get("authorization") ?? "")?.[1]?.trim();
  if (bearer) {
    const userId = await userIdForToken(bearer);
    return userId ? { db: createServiceClient(), userId, owner: await isOwnerUserId(userId) } : null;
  }
  const db = await createClient();
  const user = (await db.auth.getUser()).data.user;
  return user ? { db, userId: user.id, owner: await isOwnerUser(user) } : null;
}

export async function GET(req: Request) {
  const me = await who(req);
  if (!me) return Response.json({ error: "Unauthorized" }, { status: 401 });
  const data = await loadWidgetData(me.db, me.userId, todayLocalISO(), new Date(), { includeGym: me.owner });
  return Response.json(data, { headers: { "cache-control": "no-store" } });
}

export async function POST(req: Request) {
  const me = await who(req);
  if (!me) return Response.json({ ok: false, error: "Unauthorized" }, { status: 401 });
  const body = (await req.json().catch(() => null)) as { id?: unknown; source?: unknown } | null;
  const id = typeof body?.id === "string" ? body.id.trim() : "";
  if (!id || id.length > 200) return Response.json({ ok: false, error: "Which to-do?" }, { status: 400 });

  if (body?.source === "boxingrx") {
    if (!me.owner) return Response.json({ ok: false, error: "Only the owner's login can use this." }, { status: 403 });
    const res = await finishWidgetGymTask(id);
    return Response.json(res, { status: res.ok ? 200 : 502 });
  }

  const res = await finishWidgetTask(me.db, me.userId, id);
  if (!res.ok) return Response.json(res, { status: 400 });
  revalidatePath("/projects", "layout");
  // The to-do also comes off Google's "Money App" calendar, as when it's ticked in the app.
  if (googleConfigured()) {
    const uid = me.userId;
    after(() => syncTasksWithGoogle(uid).then(() => {}, () => {}));
  }
  return Response.json(res);
}
