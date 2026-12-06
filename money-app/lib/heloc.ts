// Identifies accounts as HELOC (Home Equity Line of Credit)
export function isHelocAccount(name: string): boolean {
  const n = name.toLowerCase();
  return (
    n.includes("berkshire") ||
    n.includes("beacon") ||
    n.includes("home equity") ||
    n.includes("heloc")
  );
}
