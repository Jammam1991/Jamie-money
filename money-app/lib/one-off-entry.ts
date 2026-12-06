// One-time Cash Flow entries ("$2,000 tax refund on Dec 20") are stored in
// manual_recurring like everything else, as cadence "monthly" with category
// "oneoff:YYYY-MM-DD" and a payee_key whose tail starts "oneoff-". Cash Flow
// treats them as a single date. Anything that lists RECURRING items must skip
// them, or a one-time $2,000 shows as $2,000 every month, forever.

export function isOneOffEntry(row: { category?: string | null; payee_key?: string | null }): boolean {
  const cat = row.category ?? "";
  const keyTail = (row.payee_key ?? "").replace(/^[a-z]+\|/, "");
  return cat.startsWith("oneoff:") || keyTail.startsWith("oneoff-");
}
