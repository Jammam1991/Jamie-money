import { AppShell } from "@/components/AppShell";
import { getPreferences } from "@/lib/preferences";
import { getSelectedPerson } from "@/lib/person";
import { getTopMode, getGlobalSub } from "@/lib/view";
import { getNavCustomization } from "@/app/settings/pages/actions";

export default async function NotificationsLayout({ children }: { children: React.ReactNode }) {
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
      {children}
    </AppShell>
  );
}
