import { cookies } from "next/headers";
import {
  TOP_MODE_COOKIE,
  GLOBAL_SUB_COOKIE,
  isTopMode,
  isGlobalSub,
  type TopMode,
  type GlobalSub,
} from "./view-cookie";

// Re-exported so every existing `from "@/lib/view"` import keeps working.
// The definitions live in view-cookie.ts because proxy.ts needs them and
// cannot import a module that pulls in `next/headers`.
export { TOP_MODE_COOKIE, GLOBAL_SUB_COOKIE, isTopMode, isGlobalSub } from "./view-cookie";
export type { TopMode, GlobalSub } from "./view-cookie";

// Personal-only copy: there is no Global side, so the top mode is always Personal.
export async function getTopMode(): Promise<TopMode> {
  await cookies();
  return "personal";
}

export async function getGlobalSub(): Promise<GlobalSub> {
  const store = await cookies();
  const raw = store.get(GLOBAL_SUB_COOKIE)?.value;
  return isGlobalSub(raw) ? raw : "all";
}
