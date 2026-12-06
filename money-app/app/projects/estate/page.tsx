import { renderContractsPage } from "../contracts/render";

export const dynamic = "force-dynamic";

// Estate papers (wills, trusts, powers of attorney, the estate plan). Same screen as
// Contracts, its own documents and folders — see supabase/estate.sql.
export default async function EstatePage({ searchParams }: { searchParams: Promise<{ c?: string; at?: string }> }) {
  const { c, at } = await searchParams;
  return renderContractsPage("estate", c ?? null, at);
}
