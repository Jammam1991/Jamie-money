"use server";

import { cookies } from "next/headers";
import { revalidatePath } from "next/cache";
import { SEVERANCE_COOKIE } from "./severance";

const ONE_YEAR = 60 * 60 * 24 * 365;

/**
 * Turn the "S" switch on (exclude severance) or off. Remembered for a year, so
 * it stays on whatever Chris last picked — across closing the app, signing out
 * and signing back in (sign-out only clears the Supabase auth cookies). It
 * follows him between /global and /personal.
 */
export async function setSeveranceExcluded(exclude: boolean) {
  const store = await cookies();
  store.set(SEVERANCE_COOKIE, exclude ? "exclude" : "include", {
    path: "/",
    sameSite: "lax",
    maxAge: ONE_YEAR,
  });
  revalidatePath("/global");
  revalidatePath("/personal");
}

export async function getSeveranceExcluded(): Promise<boolean> {
  const store = await cookies();
  return store.get(SEVERANCE_COOKIE)?.value === "exclude";
}
