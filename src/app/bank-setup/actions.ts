"use server";

import { revalidatePath } from "next/cache";
import { isLoggedIn } from "@/lib/auth";
import { checkPlaidKeys, savePlaidKeys } from "@/lib/plaid";

export type KeysState = { ok?: boolean; error?: string } | null;

// Plaid's keys are plain letters and numbers. Pasting from a phone often drags
// along a space or a line break, so those are dropped before checking.
const KEY = /^[A-Za-z0-9]{10,64}$/;

// Step 3 of "Link your bank". Jamie (or Chris) pastes the two keys; they're
// tried against Plaid first, so a wrong paste is caught here, in plain words,
// rather than later as a broken "Connect your bank" button.
export async function savePlaidKeysAction(_prev: KeysState, form: FormData): Promise<KeysState> {
  if (!(await isLoggedIn())) return { error: "Please log in first." };

  const clientId = String(form.get("clientId") ?? "").replace(/\s+/g, "");
  const secret = String(form.get("secret") ?? "").replace(/\s+/g, "");
  if (!clientId || !secret) return { error: "Paste both keys first." };
  if (clientId === secret) return { error: "Both boxes have the same key. The client_id goes in the first one, the secret in the second." };
  if (!KEY.test(clientId)) return { error: "That client_id doesn't look right. It's about 24 letters and numbers." };
  if (!KEY.test(secret)) return { error: "That secret doesn't look right. It's about 30 letters and numbers." };

  const keys = { clientId, secret, env: "production" as const };
  const problem = await checkPlaidKeys(keys);
  if (problem) return { error: problem };

  const saveError = await savePlaidKeys(keys);
  if (saveError) return { error: saveError };

  revalidatePath("/bank-setup");
  revalidatePath("/debt/details");
  return { ok: true };
}
