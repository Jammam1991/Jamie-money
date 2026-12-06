import { AppShell } from "@/components/AppShell";
import { getSelectedPerson } from "@/lib/person";
import { getTopMode, getGlobalSub } from "@/lib/view";
import { getPreferences } from "@/lib/preferences";

export default async function ProjectsLayout({ children }: { children: React.ReactNode }) {
  const [selectedPerson, topMode, globalSub, prefs] = await Promise.all([
    getSelectedPerson(),
    getTopMode(),
    getGlobalSub(),
    getPreferences(),
  ]);
  return (
    <AppShell selectedPerson={selectedPerson} topMode={topMode} globalSub={globalSub} darkSidebar={prefs.darkSidebar}>
      {children}
    </AppShell>
  );
}
