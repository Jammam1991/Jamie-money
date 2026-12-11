import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { PageTitle } from "@/components/ui";
import BankSetup from "@/components/BankSetup";
import { getRole } from "@/lib/auth";
import { getPlaidSetup } from "@/lib/plaid";
import { getLinkedBanks } from "@/lib/store";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Link your bank",
  robots: { index: false, follow: false, nocache: true },
};

// ── Link your bank ────────────────────────────────────────────────────────────
// Everything Jamie needs to get his debts pulled straight from his bank, one
// step at a time, without anyone opening Vercel: make a free Plaid account,
// turn on Plaid's free Trial plan, paste the two keys, connect the bank.
// Open to Jamie as well as Chris (Chris, 12/11/2026: "make this extremely easy
// for Jamie… step by step right in there").
export default async function BankSetupPage() {
  const role = await getRole();
  if (!role) redirect("/login");

  const [setup, banks] = await Promise.all([getPlaidSetup(), getLinkedBanks()]);

  return (
    <div>
      <PageTitle>Link your bank</PageTitle>
      <BankSetup setup={setup} banks={banks} />
    </div>
  );
}
