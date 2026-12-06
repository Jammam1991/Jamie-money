import { after } from "next/server";
import { createClient, createServiceClient } from "@/lib/supabase/server";
import { userIdForToken } from "@/lib/projects-token";
import { addFromSiri, type SiriAsk } from "@/lib/siri";
import { voiceAgent, type VoiceTurn } from "@/lib/voice-agent";
import { googleConfigured, syncTasksWithGoogle } from "@/lib/google-calendar";

export const dynamic = "force-dynamic";
export const maxDuration = 90;

// POST /api/siri   { kind: "task" | "event" | "auto" | "smart", text: "what was said" }
// "auto" (the app's hard-press Dictate screen) works out task vs event itself.
// "smart" (AI Dictate, lib/voice-agent.ts) can also find, change, finish or
// delete to-dos and events; it takes `history: [{ said, say }]` for follow-ups
// and answers `more: true` when it asked a question back.
// Reply: { ok, say, kind?, id?, more? } — `say` is the sentence Siri speaks back.
// Always 200 with ok:false for a problem Siri should read out, so a Shortcut
// doesn't stop on an error page; 401 only when the caller isn't signed in.
//
// Who's asking:
//   • the iPhone app's Siri actions send the web view's sign-in cookies
//     (ios/MoneyApp/SiriIntents.swift), like the background badge refresh;
//   • a hand-made Shortcut sends `Authorization: Bearer <token>` — the same
//     private token as the Calendar link (Tasks → Sync with Apple).
export async function POST(req: Request) {
  const bearer = /^Bearer\s+(.+)$/i.exec(req.headers.get("authorization") ?? "")?.[1]?.trim();
  let userId: string | null;
  let db;
  if (bearer) {
    userId = await userIdForToken(bearer);
    db = createServiceClient();
  } else {
    db = await createClient();
    userId = (await db.auth.getUser()).data.user?.id ?? null;
  }
  if (!userId) {
    return Response.json({ ok: false, say: "Open MoneyApp and sign in first, then ask again." }, { status: 401 });
  }

  // JSON normally; Shortcuts' "Request Body: Form" sends form fields instead.
  const raw = await req.text();
  let body: { kind?: unknown; text?: unknown; history?: unknown };
  try {
    const parsed: unknown = JSON.parse(raw);
    body = parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    body = Object.fromEntries(new URLSearchParams(raw));
  }
  const asked = String(body.kind ?? new URL(req.url).searchParams.get("kind") ?? "task").toLowerCase();
  const text = typeof body.text === "string" ? body.text : "";

  if (asked === "smart") {
    const history: VoiceTurn[] = (Array.isArray(body.history) ? body.history : [])
      .filter((h): h is VoiceTurn => !!h && typeof h === "object" && typeof (h as VoiceTurn).said === "string" && typeof (h as VoiceTurn).say === "string");
    const { changedTasks, ...reply } = await voiceAgent(db, userId, text, history);
    if (changedTasks && googleConfigured()) {
      const uid = userId;
      after(() => syncTasksWithGoogle(uid).then(() => {}, () => {}));
    }
    return Response.json(reply);
  }

  const kind: SiriAsk = asked.startsWith("event") ? "event" : asked === "auto" ? "auto" : "task";

  const result = await addFromSiri(db, userId, kind, text);
  // A new to-do also goes onto Google's "Money App" calendar, as one typed in the app does.
  if (result.ok && result.kind === "task" && googleConfigured()) {
    const uid = userId;
    after(() => syncTasksWithGoogle(uid).then(() => {}, () => {}));
  }
  return Response.json(result);
}
