import { cookies } from "next/headers";
import { guestCookieName, passIsValid } from "@/lib/story-pass";

// The visitor's side of the story pass: is the request in hand carrying one?
//
// The pass itself — how it's minted, signed and checked — lives in
// lib/story-pass.ts, which stays free of next/headers so proxy.ts can use it.

/** Is the current request carrying a valid pass? */
export async function hasStoryPass(): Promise<boolean> {
  const jar = await cookies();
  return passIsValid(jar.get(guestCookieName())?.value ?? "");
}
