import { renderContractsPage } from "./render";

export const dynamic = "force-dynamic";

export default async function ContractsPage({ searchParams }: { searchParams: Promise<{ c?: string; at?: string }> }) {
  const { c, at } = await searchParams;
  return renderContractsPage("contracts", c ?? null, at);
}
