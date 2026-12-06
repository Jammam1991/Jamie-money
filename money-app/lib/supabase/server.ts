import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";
import { cache } from "react";

// Every layout, page, card and helper that needs the signed-in user calls
// supabase.auth.getUser(), and each call is its own trip to Supabase's auth
// server. A single open of the Personal overview made several of them — the
// layout, the page, the net-worth card, the category lists — some back to back
// in front of the page's real queries. The user can't change partway through
// one request, so the first answer is shared with the rest of it. React's
// cache() is scoped to a single server render; outside one (route handlers,
// server actions) it simply calls through, so those still check every time.
const getUserForRequest = cache(async () => (await buildClient()).auth.getUser());

export async function createClient() {
  const client = await buildClient();
  const getUserUncached = client.auth.getUser.bind(client.auth);
  // An explicit token is a different question, so it still goes straight through.
  client.auth.getUser = (jwt?: string) => (jwt ? getUserUncached(jwt) : getUserForRequest());
  return client;
}

async function buildClient() {
  const cookieStore = await cookies();

  return createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return cookieStore.getAll();
        },
        setAll(cookiesToSet) {
          try {
            cookiesToSet.forEach(({ name, value, options }) =>
              cookieStore.set(name, value, options)
            );
          } catch {}
        },
      },
    }
  );
}

export function createServiceClient() {
  return createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { cookies: { getAll: () => [], setAll: () => {} } }
  );
}
