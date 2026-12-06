import { AppShell } from "@/components/AppShell";
import { SettingsNav } from "./SettingsNav";
import { getPreferences } from "@/lib/preferences";
import { getSelectedPerson } from "@/lib/person";
import { getTopMode, getGlobalSub } from "@/lib/view";
import { getNavCustomization } from "@/app/settings/pages/actions";

export default async function SettingsLayout({ children }: { children: React.ReactNode }) {
  // Without these the header fell back to "Chris" and the sidebar to the
  // default Personal nav whatever profile or side you came from.
  const [selectedPerson, topMode, globalSub, prefs, navCustomization] = await Promise.all([
    getSelectedPerson(),
    getTopMode(),
    getGlobalSub(),
    getPreferences(),
    getNavCustomization("personal"),
  ]);
  return (
    <AppShell selectedPerson={selectedPerson} topMode={topMode} globalSub={globalSub} darkSidebar={prefs.darkSidebar} navCustomization={navCustomization}>
      <div className="flex flex-col lg:flex-row min-h-full">
        <SettingsNav />
        <div className="flex-1 min-w-0 bg-surface">{children}</div>
      </div>
    </AppShell>
  );
}