import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getPreferences, getDisplayName } from "@/lib/preferences";
import CsvUploadSection from "./CsvUploadSection";
import { PreferencesPanel } from "./PreferencesPanel";
import { AppLockPanel } from "./AppLockPanel";
import { ProfileEditForm } from "./ProfileEditForm";
import { WeatherLocationPanel } from "./WeatherLocationPanel";
import { cookies } from "next/headers";
import { decodeSpot, WX_PLACE_COOKIE } from "@/lib/weather-location";

export default async function GeneralSettingsPage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const [prefs, displayName, jar] = await Promise.all([
    getPreferences(),
    getDisplayName(),
    cookies(),
  ]);
  const pinned = decodeSpot(jar.get(WX_PLACE_COOKIE)?.value);

  return (
    <div className="p-6 sm:p-8 max-w-7xl mx-auto">
      <div className="mb-6">
        <h2 className="text-2xl font-bold text-foreground">General</h2>
        <p className="text-sm text-muted mt-0.5">Your profile and app preferences</p>
      </div>

      <div className="rounded-2xl border border-border bg-card shadow-sm overflow-hidden">
        <div className="px-5 py-4 border-b border-border">
          <p className="text-sm font-semibold text-foreground">Profile</p>
        </div>
        <ProfileEditForm displayName={displayName} email={user.email ?? ""} />
      </div>

      <div className="mt-5 rounded-2xl border border-border bg-card shadow-sm overflow-hidden">
        <div className="px-5 py-4 border-b border-border">
          <p className="text-sm font-semibold text-foreground">Preferences</p>
        </div>
        <PreferencesPanel prefs={prefs} />
      </div>

      <div id="security" className="mt-5 rounded-2xl border border-border bg-card shadow-sm overflow-hidden scroll-mt-4">
        <div className="px-5 py-4 border-b border-border">
          <p className="text-sm font-semibold text-foreground">Security</p>
          <p className="text-xs text-muted mt-0.5">Saved on this device.</p>
        </div>
        <AppLockPanel />
      </div>

      <div id="weather" className="mt-5 rounded-2xl border border-border bg-card shadow-sm overflow-hidden scroll-mt-4">
        <div className="px-5 py-4 border-b border-border">
          <p className="text-sm font-semibold text-foreground">Weather location</p>
          <p className="text-xs text-muted mt-0.5">Where the weather on the Today tab is for. Saved on this device.</p>
        </div>
        <WeatherLocationPanel pinned={pinned ? pinned.label ?? `${pinned.lat}, ${pinned.lon}` : null} />
      </div>

      <CsvUploadSection />
    </div>
  );
}