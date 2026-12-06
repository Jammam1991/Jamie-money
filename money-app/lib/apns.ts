import crypto from "node:crypto";
import http2 from "node:http2";

// Apple push (APNs) for the iPhone app. Signs in with a .p8 key from the
// Apple developer account (Keys → Apple Push Notifications service):
//   APNS_KEY_ID       the key's 10-character id
//   APNS_PRIVATE_KEY  the whole .p8 file's text
//   APNS_TEAM_ID      optional, defaults to the gym team the app is signed with
//   APNS_BUNDLE_ID    optional, defaults to the app's bundle id

const TEAM_ID = process.env.APNS_TEAM_ID || "87LAWRCVA6";
const BUNDLE_ID = process.env.APNS_BUNDLE_ID || "com.cmassenz.moneyapp";
const HOST = { production: "api.push.apple.com", development: "api.sandbox.push.apple.com" } as const;

export type PushEnvironment = keyof typeof HOST;
export type PushDevice = { token: string; environment: PushEnvironment };
export type PushResult = { token: string; status: number; reason?: string };
/** badge: the number for the app icon (overdue to-dos); left out = unchanged. */
export type PushMessage = { title: string; body?: string; url?: string; threadId?: string; collapseId?: string; badge?: number };

export function apnsConfigured(): boolean {
  return !!(process.env.APNS_KEY_ID && process.env.APNS_PRIVATE_KEY);
}

/** The .p8 text, however it was pasted: real line breaks, "\n" escapes, or
 *  just the middle without the BEGIN/END lines. */
function privateKey(): string {
  const raw = (process.env.APNS_PRIVATE_KEY ?? "").replace(/\\n/g, "\n").trim();
  if (raw.includes("BEGIN")) return raw;
  return `-----BEGIN PRIVATE KEY-----\n${raw.replace(/\s+/g, "")}\n-----END PRIVATE KEY-----`;
}

const b64url = (b: Buffer | string) => Buffer.from(b).toString("base64url");

// Apple wants the same sign-in token reused for 20–60 minutes, not a new one
// per send, so a warm server keeps it for 45.
let cached: { jwt: string; iat: number } | null = null;
function providerToken(): string {
  const now = Math.floor(Date.now() / 1000);
  if (cached && now - cached.iat < 45 * 60) return cached.jwt;
  const head = b64url(JSON.stringify({ alg: "ES256", kid: process.env.APNS_KEY_ID }));
  const claims = b64url(JSON.stringify({ iss: TEAM_ID, iat: now }));
  const sig = crypto.sign("sha256", Buffer.from(`${head}.${claims}`), { key: privateKey(), dsaEncoding: "ieee-p1363" });
  cached = { jwt: `${head}.${claims}.${b64url(sig)}`, iat: now };
  return cached.jwt;
}

/** True when Apple says this phone's token is dead (app deleted, alerts reset). */
export const isDeadToken = (r: PushResult) =>
  r.status === 410 || r.reason === "BadDeviceToken" || r.reason === "Unregistered" || r.reason === "DeviceTokenNotForTopic";

/** Sends one alert (banner + sound) to each phone. Never throws: every phone
 *  gets a result, status 0 when the request itself failed. */
export async function sendPush(devices: PushDevice[], msg: PushMessage): Promise<PushResult[]> {
  if (!devices.length) return [];
  const jwt = providerToken();
  const payload = JSON.stringify({
    aps: {
      alert: msg.body ? { title: msg.title, body: msg.body } : { title: msg.title },
      sound: "default",
      ...(msg.badge !== undefined ? { badge: msg.badge } : {}),
      ...(msg.threadId ? { "thread-id": msg.threadId } : {}),
    },
    ...(msg.url ? { url: msg.url } : {}),
  });
  const results: PushResult[] = [];
  for (const env of Object.keys(HOST) as PushEnvironment[]) {
    const mine = devices.filter((d) => d.environment === env);
    if (!mine.length) continue;
    const client = http2.connect(`https://${HOST[env]}`);
    client.on("error", () => {}); // each request below reports its own failure
    try {
      results.push(...(await Promise.all(mine.map((d) => sendOne(client, d.token, jwt, payload, msg.collapseId)))));
    } finally {
      client.close();
    }
  }
  return results;
}

function sendOne(client: http2.ClientHttp2Session, token: string, jwt: string, payload: string, collapseId?: string): Promise<PushResult> {
  return new Promise((resolve) => {
    let status = 0;
    let body = "";
    const done = (r: PushResult) => { clearTimeout(timer); resolve(r); };
    const timer = setTimeout(() => { req.close(); done({ token, status: 0, reason: "Timeout" }); }, 10_000);
    const req = client.request({
      ":method": "POST",
      ":path": `/3/device/${token}`,
      authorization: `bearer ${jwt}`,
      "apns-topic": BUNDLE_ID,
      "apns-push-type": "alert",
      "apns-priority": "10",
      ...(collapseId ? { "apns-collapse-id": collapseId.slice(0, 64) } : {}),
    });
    req.setEncoding("utf8");
    req.on("response", (h) => { status = Number(h[":status"]) || 0; });
    req.on("data", (c: string) => { body += c; });
    req.on("end", () => {
      let reason: string | undefined;
      try { reason = body ? (JSON.parse(body) as { reason?: string }).reason : undefined; } catch {}
      done({ token, status, reason });
    });
    req.on("error", (e) => done({ token, status: 0, reason: e.message }));
    req.end(payload);
  });
}
