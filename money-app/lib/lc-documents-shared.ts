/**
 * Lennon Court documents — the parts both the page and the server need.
 * No server imports here: the client component reads the category list too.
 */

/** Private storage bucket; the browser uploads into it on a signed URL. */
export const LC_DOCS_BUCKET = "lc-documents";

export const LC_DOC_CATEGORIES = [
  { value: "warranty", label: "Warranty" },
  { value: "lease", label: "Lease" },
  { value: "repair", label: "Repair" },
  { value: "receipt", label: "Receipt" },
  { value: "insurance", label: "Insurance" },
  { value: "tax", label: "Tax" },
  { value: "manual", label: "Manual" },
  { value: "other", label: "Other" },
] as const;

export type LcDocCategory = (typeof LC_DOC_CATEGORIES)[number]["value"];

export function isLcDocCategory(v: unknown): v is LcDocCategory {
  return LC_DOC_CATEGORIES.some((c) => c.value === v);
}

export type LcDocument = {
  id: string;
  category: LcDocCategory;
  title: string;
  doc_date: string | null;
  expires_on: string | null;
  notes: string | null;
  file_path: string | null;
  file_name: string | null;
  mime_type: string | null;
  size_bytes: number | null;
  source: "upload" | "email";
  email_from: string | null;
  email_subject: string | null;
  body_text: string | null;
  created_at: string;
};

/** A lease PDF already attached on the LC Tenants page, listed here read-only. */
export type LcTenantLease = {
  term_id: string;
  tenant_name: string;
  start_date: string;
  end_date: string | null;
};

// Order matters: "warranty" before "receipt" so "warranty receipt" files as a
// warranty, "lease" before "repair" so a lease addendum about repairs stays a lease.
const KEYWORDS: [LcDocCategory, RegExp][] = [
  ["warranty", /warrant|guarantee|protection plan/i],
  ["lease", /\blease|rental agreement|tenancy|addendum|move[- ]?in|move[- ]?out/i],
  ["insurance", /insur|policy|declarations?\b|premium/i],
  ["tax", /\btax|1099|1098|assess|property tax|\bw-?9\b/i],
  ["manual", /manual|instructions|user guide|owner'?s guide|install/i],
  ["repair", /repair|service call|plumb|hvac|electric|handyman|invoice|estimate|work order|fix/i],
  ["receipt", /receipt|order|purchase|paid|payment confirmation/i],
];

/** Cheap first guess from a subject line or file name. The AI read overrides it. */
export function guessLcDocCategory(...texts: (string | null | undefined)[]): LcDocCategory {
  const hay = texts.filter(Boolean).join(" ");
  for (const [cat, re] of KEYWORDS) if (re.test(hay)) return cat;
  return "other";
}
