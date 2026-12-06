import {
  Configuration,
  CountryCode,
  PlaidApi,
  PlaidEnvironments,
  Products,
} from "plaid";

type PlaidEnvName = "sandbox" | "development" | "production";

// Resolve the Plaid environment from PLAID_ENV (sandbox | development | production).
// Defaults to sandbox so a fresh checkout boots cleanly with sandbox credentials.
function resolveEnv(): PlaidEnvName {
  const raw = (process.env.PLAID_ENV ?? "sandbox").toLowerCase();
  if (raw === "sandbox" || raw === "development" || raw === "production") return raw;
  return "sandbox";
}

let cached: PlaidApi | null = null;

export function plaidClient(): PlaidApi {
  if (cached) return cached;

  const clientId = process.env.PLAID_CLIENT_ID;
  const secret = process.env.PLAID_SECRET;
  if (!clientId || !secret) {
    throw new Error(
      "Plaid is not configured. Set PLAID_CLIENT_ID, PLAID_SECRET, and (optional) PLAID_ENV in .env.local.",
    );
  }

  const env = resolveEnv();
  const config = new Configuration({
    basePath: PlaidEnvironments[env],
    baseOptions: {
      headers: {
        "PLAID-CLIENT-ID": clientId,
        "PLAID-SECRET": secret,
        "Plaid-Version": "2020-09-14",
      },
    },
  });
  cached = new PlaidApi(config);
  return cached;
}

export function plaidEnv(): string {
  return resolveEnv();
}

// Required for all connections.
export const PLAID_PRODUCTS: Products[] = [Products.Transactions];
// Enabled when the institution supports them — don't block connections that lack these.
export const PLAID_OPTIONAL_PRODUCTS: Products[] = [Products.Investments, Products.Liabilities];
export const PLAID_COUNTRY_CODES: CountryCode[] = [CountryCode.Us];
