import { notFound, redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { todayLocalISO } from "@/lib/date-utils";
import { loadLoanOptions, loadVehicleExtras, loadVehicles } from "@/lib/vehicles-server";
import { loadCostSummary } from "@/lib/vehicle-costs";
import { VehicleDetailClient, type DetailTab } from "./VehicleDetailClient";

const TABS: DetailTab[] = ["overview", "cost", "photos", "selling", "documents", "service", "reminders"];

export default async function VehicleDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ tab?: string }>;
}) {
  const [{ id }, { tab }] = await Promise.all([params, searchParams]);

  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const { vehicles, needsSetup, linkReady } = await loadVehicles(supabase, user.id, { id });
  const vehicle = vehicles[0];
  if (!vehicle) notFound();

  const [extras, loanOptions, costSummary] = await Promise.all([
    needsSetup
      ? { tasks: [], listings: [], service: [], documents: [], photos: [], reminders: [] }
      : loadVehicleExtras(supabase, user.id, id),
    linkReady ? loadLoanOptions(supabase, user.id, [vehicle.debt_account_id]) : [],
    needsSetup ? { ready: false, costs: [], interest: null } : loadCostSummary(supabase, user.id, vehicle),
  ]);

  return (
    <div className="p-4 sm:p-6 space-y-5 max-w-5xl">
      <VehicleDetailClient
        vehicle={vehicle}
        {...extras}
        today={todayLocalISO()}
        needsSetup={needsSetup}
        loanOptions={loanOptions}
        costSummary={costSummary}
        initialTab={TABS.includes(tab as DetailTab) ? (tab as DetailTab) : "overview"}
      />
    </div>
  );
}
