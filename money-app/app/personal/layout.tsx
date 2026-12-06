import { AppShell } from "@/components/AppShell";
import { getSelectedPerson } from "@/lib/person";
import { getTopMode, getGlobalSub } from "@/lib/view";
import { getPreferences } from "@/lib/preferences";
import { getNavCustomization } from "@/app/settings/pages/actions";

export default async function PersonalLayout({ children }: { children: React.ReactNode }) {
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
