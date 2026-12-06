import type { SupabaseClient } from "@supabase/supabase-js";
import { CATEGORY_CATALOG } from "./plaid-category";
import { merchantKey } from "./merchant-key";

// "What kind of business is this?" — the question the app could never answer.
//
// History tells us what YOU filed a payee under, the keyword list knows ~180
// household brands, and Plaid tags what it can. A charge from "TUMI INC" beats
// all three: never seen before, not a household name, and Plaid's code is
// GENERAL_MERCHANDISE at best. The model knows TUMI sells luggage, so it gets
// asked — once, ever, because the answer is cached in `merchant_categories`
// (see supabase/merchant_categories.sql) and every later TUMI charge is a
// plain table read.
//
// Two entry points, and the difference matters:
//   readMerchantCache  — DB only, never calls the API. Safe inside a page
//                        render, where a network round trip would be felt.
//   resolveMerchants   — cache first, then asks about the leftovers. Only for
//                        background work (a sync) or a request the user is
//                        already waiting on (the transaction popup).

export type MerchantInfo = {
  merchantKey: string;
  /** A string from CATEGORY_CATALOG, or null when the model didn't know. */
  personalCategory: string | null;
  /** A business chart-of-accounts path the user actually has, or null. */
  businessAccountPath: string | null;
  /** Plain-English note ("luggage and travel bags") for the UI to show. */
  whatTheySell: string | null;
};

const MODEL = "claude-opus-5";
// Merchants per API call. Small enough that one bad batch costs little, big
// enough that a first sync isn't hundreds of round trips.
const BATCH = 40;
// Ceiling per invocation. A first-ever sync can surface hundreds of unknown
// merchants; this keeps one sync from turning into a long serial job. The
// remainder is picked up the next time those payees are looked at.
const MAX_PER_RUN = 240;

type CacheRow = {
  merchant_key: string;
  personal_category: string | null;
  business_account_path: string | null;
  what_they_sell: string | null;
};

function toInfo(key: string, row: CacheRow | undefined): MerchantInfo {
  return {
    merchantKey: key,
    personalCategory: row?.personal_category ?? null,
    businessAccountPath: row?.business_account_path ?? null,
    whatTheySell: row?.what_they_sell ?? null,
  };
}

/** Unique, non-empty merchant keys for a list of raw payee strings. */
function keysFor(payees: Array<string | null | undefined>): {
  keyByPayee: Map<string, string>;
  keys: string[];
} {
  const keyByPayee = new Map<string, string>();
  for (const p of payees) {
    if (!p) continue;
    const k = merchantKey(p);
    if (k) keyByPayee.set(p, k);
  }
  return { keyByPayee, keys: [...new Set(keyByPayee.values())] };
}

async function fetchCache(
  supabase: SupabaseClient,
  userId: string,
  keys: string[],
): Promise<{ cache: Map<string, CacheRow>; readFailed: boolean }> {
  const byKey = new Map<string, CacheRow>();
  if (keys.length === 0) return { cache: byKey, readFailed: false };
  // Chunked: `.in()` with a few hundred keys builds a request URL past what
  // undici accepts, and that rejects rather than returning an error.
  const CHUNK = 150;
  for (let i = 0; i < keys.length; i += CHUNK) {
    const { data, error } = await supabase
      .from("merchant_categories")
      .select("merchant_key, personal_category, business_account_path, what_they_sell")
      .eq("user_id", userId)
      .in("merchant_key", keys.slice(i, i + CHUNK));
    if (error) {
      console.error(
        "[merchant-ai-category] cache read failed. Has supabase/merchant_categories.sql been run?",
        error.message,
      );
      return { cache: byKey, readFailed: true };
    }
    for (const r of (data ?? []) as CacheRow[]) byKey.set(r.merchant_key, r);
  }
  return { cache: byKey, readFailed: false };
}

/**
 * Cache-only lookup. Returns an entry for every payee whose merchant we have
 * already identified; payees we haven't are simply absent. Makes no API call,
 * so this is the one to use on a server-rendered page.
 */
export async function readMerchantCache(
  supabase: SupabaseClient,
  userId: string,
  payees: Array<string | null | undefined>,
): Promise<Map<string, MerchantInfo>> {
  const { keyByPayee, keys } = keysFor(payees);
  const { cache } = await fetchCache(supabase, userId, keys);

  const out = new Map<string, MerchantInfo>();
  for (const [payee, key] of keyByPayee) {
    const row = cache.get(key);
    // A cached miss (recognized = false) has all-null columns and is skipped
    // here exactly like an absent row — the caller wants usable answers.
    if (row && (row.personal_category || row.business_account_path)) {
      out.set(payee, toInfo(key, row));
    }
  }
  return out;
}

/** Business accounts the model is allowed to choose from. */
async function businessExpensePaths(
  supabase: SupabaseClient,
  userId: string,
): Promise<string[]> {
  const { data } = await supabase
    .from("business_accounts")
    .select("path, classification")
    .eq("user_id", userId)
    .in("classification", ["expense", "cogs", "other_expense"]);

  // Owner-draw, distribution and due-to-Chris accounts are judgment calls that
  // depend on where the money came from, never on what the merchant sells —
  // and getting one wrong quietly corrupts the equity picture. They are
  // liabilities/equity so they're already outside the filter above; this is a
  // belt-and-braces guard for ones miscoded as an expense.
  const OFF_LIMITS = /owner|draw|distribution|due to|contribution|equity|retained/i;
  return (data ?? [])
    .map((a) => (a as { path: string | null }).path)
    .filter((p): p is string => !!p && !OFF_LIMITS.test(p));
}

const RESULT_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["merchants"],
  properties: {
    merchants: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["name", "recognized", "personal_category", "business_account_path", "what_they_sell"],
        properties: {
          name: { type: "string", description: "The merchant name exactly as given." },
          recognized: {
            type: "boolean",
            description: "True only if you actually know this specific business.",
          },
          personal_category: { type: ["string", "null"] },
          business_account_path: { type: ["string", "null"] },
          what_they_sell: {
            type: ["string", "null"],
            description: "At most six words, e.g. 'luggage and travel bags'.",
          },
        },
      },
    },
  },
} as const;

type ModelMerchant = {
  name: string;
  recognized: boolean;
  personal_category: string | null;
  business_account_path: string | null;
  what_they_sell: string | null;
};

function buildPrompt(catalog: string[], bizPaths: string[]): string {
  return `You identify merchants from bank transaction descriptions so a bookkeeping app can pre-fill a category.

For each merchant name you are given, say what kind of business it is, then pick the best matching category.

PERSONAL CATEGORIES — pick exactly one of these strings, or null:
${catalog.map((c) => `- ${c}`).join("\n")}

BUSINESS EXPENSE ACCOUNTS — pick exactly one of these strings, or null:
${bizPaths.length ? bizPaths.map((p) => `- ${p}`).join("\n") : "(none configured — always return null)"}

Rules:
- Set "recognized" to true ONLY when you actually know this specific business. A name you cannot place is recognized:false with null categories. Guessing from a generic-sounding word is worse than admitting you don't know — a wrong category is harder for the user to spot than a blank one.
- Judge the merchant by what it SELLS. You are given no amounts and should not infer from name length, formatting, or anything else.
- The strings you return must be copied EXACTLY from the two lists above. Anything else is discarded.
- Never return a transfer, payment, or account-to-account category. Moving money between the user's own accounts is worked out elsewhere from the two matching sides; a merchant name is not evidence of it. Credit-card payments, Zelle, Venmo, ACH transfers and wires are all recognized:false here.
- Never return an owner draw, distribution, equity or loan account.
- "business_account_path" is for a merchant a gym would plausibly buy from as a business expense. For a merchant that is clearly personal (a restaurant, a clothing store), return null for it and fill in personal_category only.
- A person's name, a bank's name, or a bare reference code is not a merchant: recognized:false.
- "what_they_sell" is a short plain-English phrase, no more than six words, shown to the user to explain the suggestion.`;
}

async function askModel(
  names: string[],
  catalog: string[],
  bizPaths: string[],
): Promise<ModelMerchant[]> {
  // Imported here rather than at the top so the cache-only path — which the
  // bank feed runs on every render — never pays to load the SDK.
  const { default: Anthropic } = await import("@anthropic-ai/sdk");
  const anthropic = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });

  const message = await anthropic.messages.create({
    model: MODEL,
    max_tokens: 8000,
    // Recall, not reasoning — the model either knows the merchant or doesn't.
    output_config: { effort: "low", format: { type: "json_schema", schema: RESULT_SCHEMA } },
    // The instructions and both lists are identical across batches and across
    // syncs; only the merchant names below change. Caching the prefix keeps
    // repeat batches cheap.
    system: [
      { type: "text", text: buildPrompt(catalog, bizPaths), cache_control: { type: "ephemeral" } },
    ],
    messages: [
      {
        role: "user",
        content: `Identify these merchants:\n${names.map((n) => `- ${n}`).join("\n")}`,
      },
    ],
  });

  const text = message.content.find((b) => b.type === "text");
  if (!text || text.type !== "text") return [];
  const parsed = JSON.parse(text.text) as { merchants?: ModelMerchant[] };
  return parsed.merchants ?? [];
}

/**
 * Cache first, then ask the model about merchants we've never identified, then
 * write those answers back. Returns an entry only for payees we can categorize.
 *
 * Never throws: the caller is always doing something more important than this
 * (finishing a sync, rendering a popup), so a model or network failure
 * degrades to "no suggestion" rather than taking that down with it.
 */
export async function resolveMerchants(
  supabase: SupabaseClient,
  userId: string,
  payees: Array<string | null | undefined>,
): Promise<Map<string, MerchantInfo>> {
  const { keyByPayee, keys } = keysFor(payees);
  if (keys.length === 0) return new Map();

  const { cache, readFailed } = await fetchCache(supabase, userId, keys);
  const unknown = keys.filter((k) => !cache.has(k)).slice(0, MAX_PER_RUN);

  // An unreadable cache makes every merchant look new, and answers we can't
  // read back would be paid for again on every sync — so don't ask at all.
  if (unknown.length > 0 && !readFailed && process.env.ANTHROPIC_API_KEY) {
    try {
      const [catalog, bizPaths] = [
        CATEGORY_CATALOG,
        await businessExpensePaths(supabase, userId),
      ];
      const catalogSet = new Set(catalog);
      const bizSet = new Set(bizPaths);
      const now = new Date().toISOString();

      for (let i = 0; i < unknown.length; i += BATCH) {
        const batch = unknown.slice(i, i + BATCH);
        const answers = await askModel(batch, catalog, bizPaths);
        const byName = new Map(answers.map((a) => [a.name, a]));

        const rows = batch.map((key) => {
          const a = byName.get(key);
          // Only strings the user really has survive. The model is told to copy
          // them exactly, but a near-miss ("Shopping: Online") would otherwise
          // be written as a category no picker can show and no report can group.
          const personal =
            a?.recognized && a.personal_category && catalogSet.has(a.personal_category)
              ? a.personal_category
              : null;
          const business =
            a?.recognized && a.business_account_path && bizSet.has(a.business_account_path)
              ? a.business_account_path
              : null;
          const recognized = !!(personal || business);
          return {
            user_id: userId,
            merchant_key: key,
            sample_payee: [...keyByPayee].find(([, k]) => k === key)?.[0] ?? key,
            recognized,
            personal_category: personal,
            business_account_path: business,
            what_they_sell: recognized ? (a?.what_they_sell ?? null) : null,
            model: MODEL,
            updated_at: now,
          };
        });

        // Already paid for, so this call uses the answers even if saving fails.
        for (const r of rows) {
          cache.set(r.merchant_key, {
            merchant_key: r.merchant_key,
            personal_category: r.personal_category,
            business_account_path: r.business_account_path,
            what_they_sell: r.what_they_sell,
          });
        }

        // Cached even when nothing was recognized — a row with recognized:false
        // is what stops us paying to re-ask about the same unidentifiable
        // descriptor on every future sync. If the save fails, every answer we
        // buy from here on would be bought again next sync, so stop asking.
        const { error: cacheErr } = await supabase
          .from("merchant_categories")
          .upsert(rows, { onConflict: "user_id,merchant_key" });
        if (cacheErr) {
          console.error("[merchant-ai-category] cache write failed", cacheErr.message);
          break;
        }
      }
    } catch (e) {
      console.error("[merchant-ai-category] lookup failed", e);
    }
  }

  const out = new Map<string, MerchantInfo>();
  for (const [payee, key] of keyByPayee) {
    const row = cache.get(key);
    if (row && (row.personal_category || row.business_account_path)) {
      out.set(payee, toInfo(key, row));
    }
  }
  return out;
}
