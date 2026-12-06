import { renderContractsPage } from "../../contracts/render";

export const dynamic = "force-dynamic";

// Medical records (lab results, visit notes, scans, bills...). Same screen as Contracts and
// Estate, its own documents and folders — see supabase/health.sql. The rest of Health
// (visits, bills, doctors, medicines) is the page one level up.
export default async function HealthRecordsPage({ searchParams }: { searchParams: Promise<{ c?: string; at?: string }> }) {
  const { c, at } = await searchParams;
  return renderContractsPage("health", c ?? null, at);
}
