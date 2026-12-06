import { PERSONAL_NAV_ITEMS } from "@/lib/nav-items";
import { getNavCustomization } from "./actions";
import { NavPagesManager } from "@/components/NavPagesManager";

export default async function ManagePagesSettings() {
  const personalCustomization = await getNavCustomization("personal");

  return (
    <div className="p-6 sm:p-8 max-w-7xl mx-auto">
      <div className="mb-6">
        <h2 className="text-2xl font-bold text-foreground">Manage pages</h2>
        <p className="text-sm text-muted mt-0.5">
          Rename, reorder, or hide the pages in your sidebar. Hiding a page never deletes it or its
          data — you can bring it back any time.
        </p>
      </div>

      <NavPagesManager personalItems={PERSONAL_NAV_ITEMS} personalCustomization={personalCustomization} />
    </div>
  );
}
