import crypto from "node:crypto";
import { cache } from "react";
import {
  Configuration,
  CountryCode,
  PlaidApi,
  PlaidEnvironments,
  Products,
} from "plaid";
import { client } from "./store";

// ── Plaid server client ───────────────────────────────────────────────────────
// Talks to Jamie's OWN Plaid account. Until keys exist, `plaidReady()` is false
// and the app quietly skips every bank-feed feature (the manual "Add a debt"
// path still works).
//
// The keys come from one of two places, first match wins:
//   1. Pasted on the "Link your bank" page (/bank-setup). Kept in the
//      `settings` table with the secret sealed (AES-256-GCM, key worked out
//      from ADMIN_PASSWORD), so Jamie can set it all up from his phone without
//      anyone touching Vercel.
//   2. Vercel env vars: PLAID_CLIENT_ID, PLAID_SECRET and PLAID_ENV
//      ("sandbox" | "production", default sandbox).
//
// Changing ADMIN_PASSWORD makes a pasted secret unreadable; the setup page
// notices and asks for the keys again.

export type PlaidEnvName = "sandbox" | "production";
export type PlaidKeys = { clientId: string; secret: string; env: PlaidEnvName };
type PlaidConfig = PlaidKeys & { from: "app" | "vercel" };

export const PLAID_KEYS_SETTING = "plaid_keys";

// Jamie's Debt page only needs the "debts" feed (balances, APR, minimums).
export const PLAID_PRODUCTS: Products[] = [Products.Liabilities];
export const PLAID_COUNTRY_CODES: CountryCode[] = [CountryCode.Us];

function toEnv(raw: string | undefined): PlaidEnvName {
  return (raw ?? "").toLowerCase() === "production" ? "production" : "sandbox";
}

// ── Sealing the pasted secret ─────────────────────────────────────────────────

let derived: { pw: string; key: Buffer } | null = null;

function sealKey(): Buffer | null {
  const pw = process.env.ADMIN_PASSWORD;
  if (!pw) return null;
  if (derived?.pw !== pw) derived = { pw, key: crypto.scryptSync(pw, "jamie-plaid-keys-v1", 32) };
  return derived.key;
}

// The client ID rides along as associated data, so a sealed secret can't be
// paired with somebody else's client ID.
function seal(secret: string, clientId: string): string | null {
  const key = sealKey();
  if (!key) return null;
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv("aes-256-gcm", key, iv);
  c.setAAD(Buffer.from(`plaid-secret-v1|${clientId}`));
  const ct = Buffer.concat([c.update(secret, "utf8"), c.final()]);
  return ["v1", iv.toString("base64"), c.getAuthTag().toString("base64"), ct.toString("base64")].join(":");
}

function unseal(sealed: string, clientId: string): string | null {
  const key = sealKey();
  const [v, iv, tag, ct] = sealed.split(":");
  if (!key || v !== "v1" || !iv || !tag || !ct) return null;
  try {
    const d = crypto.createDecipheriv("aes-256-gcm", key, Buffer.from(iv, "base64"));
    d.setAAD(Buffer.from(`plaid-secret-v1|${clientId}`));
    d.setAuthTag(Buffer.from(tag, "base64"));
    return Buffer.concat([d.update(Buffer.from(ct, "base64")), d.final()]).toString("utf8");
  } catch {
    return null;
  }
}

// ── Where the keys are ────────────────────────────────────────────────────────

type StoredRow = { clientId: string; secret: string; env: PlaidEnvName; savedAt: string };

const readStored = cache(async function readStored(): Promise<{
  keys: PlaidKeys | null;
  unreadable: boolean;
}> {
  const c = client();
  if (!c) return { keys: null, unreadable: false };
  const { data, error } = await c
    .from("settings")
    .select("value")
    .eq("key", PLAID_KEYS_SETTING)
    .maybeSingle();
  if (error || !data?.value) return { keys: null, unreadable: false };
  try {
    const row = JSON.parse(data.value) as StoredRow;
    const secret = unseal(row.secret, row.clientId);
    if (!secret) return { keys: null, unreadable: true };
    return { keys: { clientId: row.clientId, secret, env: toEnv(row.env) }, unreadable: false };
  } catch {
    return { keys: null, unreadable: true };
  }
});

function fromVercel(): PlaidKeys | null {
  const clientId = process.env.PLAID_CLIENT_ID;
  const secret = process.env.PLAID_SECRET;
  if (!clientId || !secret) return null;
  return { clientId, secret, env: toEnv(process.env.PLAID_ENV) };
}

async function getConfig(): Promise<PlaidConfig | null> {
  const stored = (await readStored()).keys;
  if (stored) return { ...stored, from: "app" };
  const vercel = fromVercel();
  return vercel ? { ...vercel, from: "vercel" } : null;
}

export async function plaidReady(): Promise<boolean> {
  return (await getConfig()) !== null;
}

// What the setup page may show: never the secret, only the last few characters
// of the client ID so Jamie can tell which account it is.
export type PlaidSetup = {
  from: "app" | "vercel" | null;
  env: PlaidEnvName | null;
  clientIdEnd: string | null;
  unreadable: boolean;
};

export async function getPlaidSetup(): Promise<PlaidSetup> {
  const [cfg, stored] = await Promise.all([getConfig(), readStored()]);
  return {
    from: cfg?.from ?? null,
    env: cfg?.env ?? null,
    clientIdEnd: cfg ? cfg.clientId.slice(-4) : null,
    unreadable: stored.unreadable && cfg?.from !== "vercel",
  };
}

// Returns an error message, or null when saved.
export async function savePlaidKeys(keys: PlaidKeys): Promise<string | null> {
  const c = client();
  if (!c) return "The database isn't connected yet.";
  const sealed = seal(keys.secret, keys.clientId);
  if (!sealed) return "The app's lock isn't set up (ADMIN_PASSWORD is missing in Vercel).";
  const row: StoredRow = {
    clientId: keys.clientId,
    secret: sealed,
    env: keys.env,
    savedAt: new Date().toISOString(),
  };
  const { error } = await c
    .from("settings")
    .upsert(
      { key: PLAID_KEYS_SETTING, value: JSON.stringify(row), updated_at: row.savedAt },
      { onConflict: "key" },
    );
  return error ? error.message : null;
}

// ── Talking to Plaid ──────────────────────────────────────────────────────────

function apiFor(keys: PlaidKeys): PlaidApi {
  return new PlaidApi(
    new Configuration({
      basePath: PlaidEnvironments[keys.env],
      baseOptions: {
        headers: {
          "PLAID-CLIENT-ID": keys.clientId,
          "PLAID-SECRET": keys.secret,
          "Plaid-Version": "2020-09-14",
        },
      },
    }),
  );
}

export async function plaidClient(): Promise<PlaidApi> {
  const cfg = await getConfig();
  if (!cfg) throw new Error("Plaid is not set up yet. Open Link your bank to add the keys.");
  return apiFor(cfg);
}

export function linkTokenRequest() {
  return {
    user: { client_user_id: "jamie" },
    client_name: "Jamie Money",
    language: "en",
    country_codes: PLAID_COUNTRY_CODES,
    products: PLAID_PRODUCTS,
  };
}

type PlaidError = {
  error_code?: string;
  error_message?: string;
  display_message?: string | null;
};

// Try the keys before saving them: asking for a "connect your bank" token
// proves the client ID, the secret, real-bank access and the debts feed in one
// go. Returns a plain-English problem, or null when they work.
export async function checkPlaidKeys(keys: PlaidKeys): Promise<string | null> {
  try {
    await apiFor(keys).linkTokenCreate(linkTokenRequest());
    return null;
  } catch (err) {
    const data = (err as { response?: { data?: PlaidError } }).response?.data;
    // No Plaid error code means the answer never came from Plaid itself.
    if (!data || typeof data !== "object" || !data.error_code) {
      return "Couldn't reach Plaid just now. Try again in a minute.";
    }
    console.error("[plaid/check]", data.error_code, data.error_message);
    switch (data.error_code) {
      case "INVALID_API_KEYS":
        return "Plaid didn't accept those keys. Copy them again from your Keys page: the client_id, then the Production secret (not the Sandbox one). If the Production secret is locked, finish step 2 first.";
      case "UNAUTHORIZED_ENVIRONMENT":
        return "Those keys are right, but Plaid hasn't turned on real banks for your account yet. Finish step 2 (the free Trial plan), then try again.";
      case "INVALID_PRODUCT":
      case "PRODUCTS_NOT_SUPPORTED":
      case "UNAUTHORIZED_ROUTE_ACCESS":
        return "Those keys work, but your Plaid account doesn't include Liabilities (the debts feed) yet. Turn it on in Plaid, then try again.";
      default:
        return `Plaid said: ${data.display_message || data.error_message || data.error_code || "something went wrong"}`;
    }
  }
}
