import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getSelectedPerson, PERSON_LABELS } from "@/lib/person";
import { getTopMode } from "@/lib/view";
import { todayLocalISO } from "@/lib/date-utils";
import { loadLoanOptions, loadOpenReminders, loadVehicles } from "@/lib/vehicles-server";
import type { VehiclePerson } from "@/lib/vehicles";
import { VehiclesClient } from "./VehiclesClient";

const VALID_PERSONS = ["chris", "jamie", "joint", "lennon"] as const;

export default async function VehiclesPage() {
  const [person, topMode] = await Promise.all([getSelectedPerson(), getTopMode()]);
  const isGlobal = topMode === "global";

  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const personsToShow: VehiclePerson[] = isGlobal || person === "all"
    ? ["chris", "jamie", "joint", "lennon"]
    : person === "joint"
    ? ["chris", "jamie", "joint"]
    : person === "combined"
    ? ["chris", "lennon"]
    : (VALID_PERSONS.includes(person as VehiclePerson) ? [person as VehiclePerson] : ["chris"]);

  const { vehicles, needsSetup, linkReady } = await loadVehicles(supabase, user.id, { persons: personsToShow });
  const [reminders, loanOptions] = await Promise.all([
    needsSetup ? [] : loadOpenReminders(supabase, user.id, vehicles.map((v) => v.id)),
    linkReady ? loadLoanOptions(supabase, user.id, vehicles.map((v) => v.debt_account_id)) : [],
  ]);

  const subtitle = isGlobal
    ? "All vehicles — global view"
    : `Viewing as ${PERSON_LABELS[person]}`;

  return (
    <div className="p-4 sm:p-6 space-y-5">
      <div>
        <h1 className="text-2xl font-bold text-foreground">Vehicles</h1>
        <p className="text-xs text-muted mt-0.5">
          Value, depreciation &amp; loan tracking · {subtitle}
        </p>
      </div>
      <VehiclesClient
        vehicles={vehicles}
        reminders={reminders}
        today={todayLocalISO()}
        needsSetup={needsSetup}
        loanOptions={loanOptions}
        defaultPerson={isGlobal || person === "combined" || person === "all" ? "chris" : (VALID_PERSONS.includes(person as VehiclePerson) ? person as VehiclePerson : "chris")}
      />
    </div>
  );
}
