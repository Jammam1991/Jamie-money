// Buckets Plaid accounts into the four reconcile sections the UI groups by:
// Banking, Credit Cards, Loans, Other. A line of credit (KeyBank LOC, Kinecta
// LOC, PenFed) is treated as a Loan even when Plaid types it "credit", since
// that's how Chris thinks about it.

export type AccountCategory = "banking" | "credit" | "loans" | "other";

export const ACCOUNT_SECTIONS: { key: AccountCategory; label: string }[] = [
  { key: "banking", label: "Banking" },
  { key: "credit", label: "Credit Cards" },
  { key: "loans", label: "Loans" },
  { key: "other", label: "Other" },
];

export function accountCategory(
  type?: string | null,
  subtype?: string | null,
): AccountCategory {
  const t = (type ?? "").toLowerCase();
  const s = (subtype ?? "").toLowerCase();
  if (s === "line of credit" || s === "line_of_credit") return "loans";
  if (t === "depository") return "banking";
  if (t === "credit") return "credit";
  if (t === "loan" || t === "mortgage") return "loans";
  return "other";
}
