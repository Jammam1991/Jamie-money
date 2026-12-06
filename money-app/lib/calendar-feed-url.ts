import { lookup } from "node:dns/promises";
import { isIP } from "node:net";

/** "webcal://x" → "https://x". Returns null for anything that isn't a web link. */
export function normalizeFeedUrl(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  let s = raw.trim().replace(/^webcals?:\/\//i, "https://");
  if (!/^https:\/\//i.test(s)) return null;
  try {
    const u = new URL(s);
    if (u.username || u.password) return null;
    s = u.toString();
  } catch {
    return null;
  }
  return s.length <= 2000 ? s : null;
}

function isPrivateIp(ip: string): boolean {
  if (isIP(ip) === 6) {
    const v = ip.toLowerCase();
    return v === "::1" || v === "::" || v.startsWith("fc") || v.startsWith("fd") || v.startsWith("fe80") || v.startsWith("::ffff:");
  }
  const [a, b] = ip.split(".").map(Number);
  return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127);
}

/** True when the link points at the open internet, not at this server's own network. */
async function isPublicHost(url: string): Promise<boolean> {
  const host = new URL(url).hostname.replace(/^\[|\]$/g, "");
  if (/^localhost$|\.local$|\.internal$/i.test(host)) return false;
  if (isIP(host)) return !isPrivateIp(host);
  try {
    const addrs = await lookup(host, { all: true });
    return addrs.length > 0 && addrs.every((a) => !isPrivateIp(a.address));
  } catch {
    return false;
  }
}

const cache = new Map<string, { at: number; text: string }>();
const TTL_MS = 10 * 60 * 1000;
const MAX_BYTES = 8 * 1024 * 1024;

/** Download a calendar link (cached 10 minutes), following a few redirects safely. */
export async function fetchFeedText(startUrl: string): Promise<string> {
  const hit = cache.get(startUrl);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.text;

  let url = startUrl;
  for (let hop = 0; hop < 4; hop++) {
    if (!(await isPublicHost(url))) throw new Error("That link isn't a public calendar link.");
    const res = await fetch(url, { redirect: "manual", signal: AbortSignal.timeout(10000), headers: { accept: "text/calendar, text/plain, */*" } });
    if (res.status >= 300 && res.status < 400) {
      const next = normalizeFeedUrl(new URL(res.headers.get("location") ?? "", url).toString());
      if (!next) throw new Error("The calendar link redirected somewhere unsafe.");
      url = next;
      continue;
    }
    if (!res.ok) throw new Error(`The calendar link answered ${res.status}. Check that it's the private iCal link.`);
    const text = await res.text();
    if (text.length > MAX_BYTES) throw new Error("That calendar is too large to read.");
    if (!text.includes("BEGIN:VCALENDAR")) throw new Error("That link didn't return a calendar. Use the iCal (.ics) link.");
    cache.set(startUrl, { at: Date.now(), text });
    return text;
  }
  throw new Error("The calendar link redirected too many times.");
}
