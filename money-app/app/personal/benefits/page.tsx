import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { loadBenefits, toggleBenefitUsed, createBenefit, updateBenefit, deleteBenefit, logPointsBalance } from "./actions";
import { BenefitsClient, type BenefitsActions } from "./BenefitsClient";

export const dynamic = "force-dynamic";

export default async function BenefitsPage() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const { rows, points } = await loadBenefits();

  const actions: BenefitsActions = {
    toggleBenefitUsed,
    createBenefit,
    updateBenefit,
    deleteBenefit,
    logPointsBalance,
  };

  return <BenefitsClient rows={rows} points={points} actions={actions} />;
}
