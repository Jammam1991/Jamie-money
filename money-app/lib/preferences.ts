import { cookies } from "next/headers";
import { type Prefs, type BusinessEra, PREF_DARK_SIDEBAR, PREF_HIDE_HIDDEN, PREF_SHOW_PENDING, PREF_BUSINESS_ERA } from "./preference-keys";

export type { Prefs, BusinessEra };
export { PREF_DARK_SIDEBAR, PREF_HIDE_HIDDEN, PREF_SHOW_PENDING, PREF_BUSINESS_ERA };

export const DISPLAY_NAME_COOKIE = "pref_display_name";

export async function getPreferences(): Promise<Prefs> {
  const store = await cookies();
  // Default: darkSidebar=true, hideHidden=true, showPending=false
  const darkSidebar = store.get(PREF_DARK_SIDEBAR)?.value !== "false";
  const hideHiddenAccounts = store.get(PREF_HIDE_HIDDEN)?.value !== "false";
  const showPending = store.get(PREF_SHOW_PENDING)?.value === "true";
  return { darkSidebar, hideHiddenAccounts, showPending };
}

// Default to 'boxing_rx' — most views should show post-acquisition data
export async function getBusinessEra(): Promise<BusinessEra> {
  const store = await cookies();
  const val = store.get(PREF_BUSINESS_ERA)?.value;
  return val === "montier" ? "montier" : "boxing_rx";
}

export async function getDisplayName(): Promise<string> {
  const store = await cookies();
  return store.get(DISPLAY_NAME_COOKIE)?.value ?? "Chris";
}
