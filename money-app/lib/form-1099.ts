import type { SupabaseClient } from "@supabase/supabase-js";

/** A contractor must clear this in Box 1 before a 1099-NEC is required. */
export const NEC_THRESHOLD = 600;

export type PayerProfile = {
  legal_name: string | null;
  dba_name: string | null;
  ein_last4: string | null;
  address_line1: string | null;
  address_line2: string | null;
  city: string | null;
  state: string | null;
  postal_code: string | null;
  phone: string | null;
  state_payer_no: string | null;
};

export type Filing = {
  id: string;
  tax_year: number;
  contractor_id: string | null;
  recipient_name: string;
  recipient_business_name: string | null;
  recipient_address: string | null;
  recipient_tin_last4: string | null;
  recipient_tin_type: string | null;
  box1_nonemployee_comp: number;
  box4_federal_withheld: number;
  box5_state_withheld: number;
  box6_state_payer_no: string | null;
  box7_state_income: number;
  account_number: string | null;
  status: FilingStatus;
  furnished_at: string | null;
  filed_at: string | null;
  is_correction: boolean;
  notes: string | null;
};

export type FilingStatus = "draft" | "furnished" | "filed" | "void";

export const STATUS_LABEL: Record<FilingStatus, string> = {
  draft: "Not sent yet",
  furnished: "Copy sent to contractor",
  filed: "Filed with the IRS",
  void: "Voided",
};

/**
 * Money figures come back from Postgres `numeric` as strings through PostgREST.
 * Every read goes through here so a form never renders "0" for $4,200.
 */
export function num(v: unknown): number {
  const n = Number(v ?? 0);
  return Number.isFinite(n) ? n : 0;
}

export function money(n: number): string {
  return n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

/**
 * The $600 test, done in whole cents.
 *
 * Box 1 is a float sum of many payment lines, so a contractor paid exactly
 * $600 across several checks can land on 599.9999999999999 and silently drop
 * out of the filing list.
 */
export function meetsThreshold(box1: number): boolean {
  return Math.round(box1 * 100) >= Math.round(NEC_THRESHOLD * 100);
}

/** Everything the IRS requires on the payer side of a 1099-NEC. */
export function payerGaps(p: PayerProfile | null): string[] {
  if (!p) return ["Your business name, EIN and address"];
  const gaps: string[] = [];
  if (!p.legal_name) gaps.push("Business legal name");
  if (!p.ein_last4) gaps.push("EIN");
  if (!p.address_line1) gaps.push("Street address");
  if (!p.city) gaps.push("City");
  if (!p.state) gaps.push("State");
  if (!p.postal_code) gaps.push("ZIP code");
  return gaps;
}

export type RecipientLike = {
  name: string | null;
  address: string | null;
  tax_id_last4: string | null;
  w9_on_file?: boolean;
};

/** Everything the IRS requires on the recipient side of a 1099-NEC. */
export function recipientGaps(c: RecipientLike): string[] {
  const gaps: string[] = [];
  if (!c.name) gaps.push("Legal name");
  if (!c.tax_id_last4) gaps.push("Tax ID (SSN or EIN)");
  if (!c.address) gaps.push("Mailing address");
  if (c.w9_on_file === false) gaps.push("Signed W-9");
  return gaps;
}

/**
 * Deadlines for a given tax year. 1099-NEC is the strict one: the recipient
 * copy AND the IRS copy are both due January 31, unlike most other 1099s
 * where the IRS copy gets an extra month.
 *
 * Returned as plain YYYY-MM-DD strings and formatted by the caller — building
 * a Date here would shift the day backwards in US timezones.
 */
export function deadlines(taxYear: number): { furnish: string; file: string } {
  const due = `${taxYear + 1}-01-31`;
  return { furnish: due, file: due };
}

/** Renders a plain YYYY-MM-DD as MM/DD/YYYY without touching Date/timezones. */
export function formatPlainDate(ymd: string): string {
  const [y, m, d] = ymd.split("-");
  return `${m}/${d}/${y}`;
}

export function payerCityLine(p: PayerProfile): string {
  return [p.city, [p.state, p.postal_code].filter(Boolean).join(" ")].filter(Boolean).join(", ");
}

export async function getPayerProfile(
  supabase: SupabaseClient,
  userId: string,
): Promise<PayerProfile | null> {
  const { data } = await supabase
    .from("business_payer_profile")
    .select(
      "legal_name, dba_name, ein_last4, address_line1, address_line2, city, state, postal_code, phone, state_payer_no",
    )
    .eq("user_id", userId)
    .maybeSingle();
  return (data as PayerProfile | null) ?? null;
}

export async function getFilings(
  supabase: SupabaseClient,
  userId: string,
  taxYear: number,
): Promise<Filing[]> {
  const { data } = await supabase
    .from("form_1099_filings")
    .select("*")
    .eq("user_id", userId)
    .eq("tax_year", taxYear)
    .order("recipient_name");

  return (data ?? []).map((r) => ({
    id: r.id as string,
    tax_year: r.tax_year as number,
    contractor_id: (r.contractor_id as string | null) ?? null,
    recipient_name: r.recipient_name as string,
    recipient_business_name: (r.recipient_business_name as string | null) ?? null,
    recipient_address: (r.recipient_address as string | null) ?? null,
    recipient_tin_last4: (r.recipient_tin_last4 as string | null) ?? null,
    recipient_tin_type: (r.recipient_tin_type as string | null) ?? null,
    box1_nonemployee_comp: num(r.box1_nonemployee_comp),
    box4_federal_withheld: num(r.box4_federal_withheld),
    box5_state_withheld: num(r.box5_state_withheld),
    box6_state_payer_no: (r.box6_state_payer_no as string | null) ?? null,
    box7_state_income: num(r.box7_state_income),
    account_number: (r.account_number as string | null) ?? null,
    status: (r.status as FilingStatus) ?? "draft",
    furnished_at: (r.furnished_at as string | null) ?? null,
    filed_at: (r.filed_at as string | null) ?? null,
    is_correction: Boolean(r.is_correction),
    notes: (r.notes as string | null) ?? null,
  }));
}

/**
 * CSV for e-filing. Deliberately one flat row per form with the payer repeated,
 * which is the shape Tax1099 / Track1099 / IRIS bulk-upload templates expect and
 * the shape a CPA can paste straight into their filing software.
 */
export function filingsToCsv(payer: PayerProfile, filings: Filing[], taxYear: number): string {
  const headers = [
    "Tax Year",
    "Payer Name",
    "Payer DBA",
    "Payer EIN",
    "Payer Address 1",
    "Payer Address 2",
    "Payer City",
    "Payer State",
    "Payer Zip",
    "Payer Phone",
    "Recipient Name",
    "Recipient Business Name",
    "Recipient TIN",
    "Recipient TIN Type",
    "Recipient Address",
    "Recipient City",
    "Recipient State",
    "Recipient Zip",
    "Account Number",
    "Box 1 Nonemployee Compensation",
    "Box 4 Federal Income Tax Withheld",
    "Box 5 State Tax Withheld",
    "Box 6 State/Payer State No",
    "Box 7 State Income",
    "Corrected",
  ];

  const rows = filings.map((f) => {
    const addr = splitAddress(f.recipient_address);
    return [
      String(taxYear),
      payer.legal_name ?? "",
      payer.dba_name ?? "",
      // Full TINs are never stored in plaintext, so the export carries the last
      // four and the filer fills the rest from the W-9. Shipping a masked value
      // would be worse: it can look like a real number to import software.
      payer.ein_last4 ? `****${payer.ein_last4}` : "",
      payer.address_line1 ?? "",
      payer.address_line2 ?? "",
      payer.city ?? "",
      payer.state ?? "",
      payer.postal_code ?? "",
      payer.phone ?? "",
      f.recipient_name,
      f.recipient_business_name ?? "",
      f.recipient_tin_last4 ? `****${f.recipient_tin_last4}` : "",
      f.recipient_tin_type === "ein" ? "EIN" : f.recipient_tin_type === "ssn" ? "SSN" : "",
      addr.street,
      addr.city,
      addr.state,
      addr.zip,
      f.account_number ?? "",
      f.box1_nonemployee_comp.toFixed(2),
      f.box4_federal_withheld.toFixed(2),
      f.box5_state_withheld.toFixed(2),
      f.box6_state_payer_no ?? payer.state_payer_no ?? "",
      f.box7_state_income.toFixed(2),
      f.is_correction ? "YES" : "",
    ];
  });

  return [headers, ...rows].map((r) => r.map(csvCell).join(",")).join("\r\n");
}

function csvCell(v: string): string {
  // A leading =/+/-/@ makes Excel treat the cell as a formula, so those get a
  // quote prefix. Everything else only needs quoting when it holds a delimiter.
  const risky = /^[=+\-@]/.test(v);
  const body = risky ? `'${v}` : v;
  return /[",\r\n]/.test(body) ? `"${body.replace(/"/g, '""')}"` : body;
}

/**
 * Contractor addresses are free text (one blob, usually multi-line), but filing
 * software wants street / city / state / zip in separate columns. Parses the
 * common "street ⏎ city, ST 12345" shape and falls back to putting everything
 * in the street column rather than guessing wrong.
 */
export function splitAddress(raw: string | null): {
  street: string;
  city: string;
  state: string;
  zip: string;
} {
  const empty = { street: "", city: "", state: "", zip: "" };
  if (!raw) return empty;

  const lines = raw
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length === 0) return empty;

  const last = lines[lines.length - 1];
  const m = last.match(/^(.*?),?\s*([A-Za-z]{2})\s+(\d{5}(?:-\d{4})?)$/);
  if (lines.length >= 2 && m) {
    return {
      street: lines.slice(0, -1).join(", "),
      city: m[1].replace(/,\s*$/, "").trim(),
      state: m[2].toUpperCase(),
      zip: m[3],
    };
  }
  return { ...empty, street: lines.join(", ") };
}
