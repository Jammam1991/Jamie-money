import { createHmac, timingSafeEqual } from "node:crypto";

// ── A pass to the story, and nothing else ────────────────────────────────────
// Jamie has no Money App account, but the settlement story is written about him
// and he should be able to read it. Rebuilding it inside his own app kept
// drifting — different preview lines, missing sections, a chapter understated
// by $2,500 — so he reads this one instead.
//
// The pass is deliberately small:
//   • it grants /divorce/story and its sub-pages, nothing else
//   • it is read-only by construction — those pages write nothing
//   • it expires, so a shared link stops working
//   • it proves nothing about who is holding it, because it doesn't need to
//
// It is NOT a session. It gives no access to accounts, transactions, settings,
// or any other part of Money App.
//
// This file is the pass itself — minting and checking — with no dependency on
// next/headers, because proxy.ts has to check it too and the proxy runs before
// any request scope exists. The cookie-jar side lives in lib/story-guest.ts.

const COOKIE = "story_guest";

// Long enough to read the page and come back to it; short enough that a link
// forwarded to someone else is dead by the time they open it.
const TTL_SECONDS = 60 * 60 * 12;

// A secret only this app holds. It signs and verifies the pass, so nothing
// about the pass depends on the caller knowing it.
//
// Deliberately NOT the API key jamie-money holds: this app stores its API keys
// hashed, so it cannot recompute a signature made with one. That was the first
// version's mistake and it sent every visitor to /login.
function secret(): string | null {
  return (
    process.env.STORY_PASS_SECRET ||
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    process.env.CRON_SECRET ||
    null
  );
}

function sign(expiry: number, key: string): string {
  return createHmac("sha256", key).update(`story:${expiry}`).digest("hex");
}

function equal(a: string, b: string): boolean {
  const ba = Buffer.from(a);
  const bb = Buffer.from(b);
  return ba.length === bb.length && timingSafeEqual(ba, bb);
}

/**
 * Mint a pass. Only this app can — it's the only holder of the signing secret —
 * so an app that wants one asks for it with its API key.
 */
export function mintStoryPass(ttlSeconds = TTL_SECONDS): string | null {
  const key = secret();
  if (!key) return null;
  const expiry = Math.floor(Date.now() / 1000) + ttlSeconds;
  return `${expiry}.${sign(expiry, key)}`;
}

/** Is this pass one we issued, and still in date? */
export function passIsValid(pass: string): boolean {
  const key = secret();
  if (!key || !pass) return false;
  const [rawExpiry, signature] = pass.split(".");
  const expiry = Number(rawExpiry);
  if (!Number.isFinite(expiry) || !signature) return false;
  if (expiry < Math.floor(Date.now() / 1000)) return false;
  return equal(signature, sign(expiry, key));
}

export function guestCookieName(): string {
  return COOKIE;
}

export function guestCookieMaxAge(): number {
  return TTL_SECONDS;
}
