"use server";

import { cookies } from "next/headers";
import { revalidatePath } from "next/cache";
import { PREF_DARK_SIDEBAR, PREF_HIDE_HIDDEN, PREF_SHOW_PENDING } from "@/lib/preference-keys";
import { DISPLAY_NAME_COOKIE } from "@/lib/preferences";

const ONE_YEAR = 60 * 60 * 24 * 365;
const VALID_KEYS = new Set([PREF_DARK_SIDEBAR, PREF_HIDE_HIDDEN, PREF_SHOW_PENDING]);

export async function setPreference(key: string, value: boolean) {
  if (!VALID_KEYS.has(key)) return;
  const store = await cookies();
  store.set(key, String(value), { path: "/", maxAge: ONE_YEAR, sameSite: "lax" });
  revalidatePath("/", "layout");
}

export async function saveDisplayName(name: string): Promise<{ error?: string }> {
  const trimmed = name.trim();
  if (!trimmed) return { error: "Name cannot be empty." };
  const store = await cookies();
  store.set(DISPLAY_NAME_COOKIE, trimmed, { path: "/", maxAge: ONE_YEAR, sameSite: "lax" });
  revalidatePath("/", "layout");
  return {};
}
