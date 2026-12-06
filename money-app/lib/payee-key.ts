// A normalized, ILIKE-safe key for matching a payee against history. Strips
// the payment-method prefix and confirmation code ("Zelle Withdrawal Chris
// Massenzio Ob81d3jpd" -> "chris massenzio") down to the distinctive name, so
// repeat Zelle/Venmo/Cash App sends to the same person match each other even
// though each one carries a unique confirmation code.
export function payeeKey(payee: string | null): string {
  if (!payee) return "";
  let s = payee.toLowerCase();
  s = s.replace(/\b(zelle|venmo|cash\s*app|cashapp|paypal)\b/g, " ");
  s = s.replace(/\b(payment|withdrawal|deposit|transfer|pmt|to|from|for|the)\b/g, " ");
  s = s.replace(/[^a-z0-9 ]+/g, " ").replace(/\s+/g, " ").trim();
  // Drop a trailing alphanumeric confirmation code (e.g. "ob81d3jpd").
  const words = s.split(" ").filter(Boolean);
  while (words.length > 1 && /^[a-z]*\d[a-z0-9]*$/.test(words[words.length - 1])) {
    words.pop();
  }
  // Use the first 1-2 meaningful words; ILIKE %key% will catch the rest.
  const meaningful = words.filter((w) => w.length >= 3);
  const key = meaningful.slice(0, 2).join(" ");
  return key.length >= 3 ? key : "";
}
