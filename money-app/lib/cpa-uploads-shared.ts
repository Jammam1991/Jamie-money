/**
 * The parts of shared-access uploads that the browser needs: kinds, limits, shapes.
 *
 * Kept apart from `cpa-uploads.ts` for the same reason `cpa-access-shared.ts` is
 * kept apart from `cpa-access.ts` — that module imports the Anthropic SDK and
 * `node:crypto`, and pulling either into a client component fails the build.
 * Types are erased; anything a client component needs at runtime lives here.
 */

/** What a guest may send. Each kind is handled differently server-side. */
export type CpaUploadKind = "invoice" | "return" | "signature";

export const CPA_UPLOAD_KINDS: Array<{
  kind: CpaUploadKind;
  label: string;
  hint: string;
}> = [
  {
    kind: "invoice",
    label: "Your invoice",
    hint: "What you're charging — the charges get summarized for the owner",
  },
  { kind: "return", label: "Tax return", hint: "The finished return, as filed or as a draft" },
  { kind: "signature", label: "Signature pages", hint: "Pages that need signing, or signed copies" },
];

/** 25 MB. A scanned return runs large; a whole client folder does not. */
export const MAX_UPLOAD_BYTES = 25 * 1024 * 1024;

/** How many files one owner can accumulate, so a compromised guest account can't
 *  be used to fill the bucket. */
export const MAX_UPLOADS_PER_OWNER = 300;

/** Charges pulled out of an invoice. Every field is nullable — a read that gets
 *  only the total is still worth showing. */
export type InvoiceSummary = {
  vendor_name: string | null;
  invoice_number: string | null;
  invoice_date: string | null;
  due_date: string | null;
  total: number | null;
  line_items: Array<{ description: string; amount: number | null }>;
};

/** How each kind is labelled wherever a stored file is listed. One source, so the
 *  owner's inbox and the guest's own receipts can't drift apart. */
export const UPLOAD_KIND_LABEL: Record<CpaUploadKind, string> = {
  invoice: "Invoice",
  return: "Tax return",
  signature: "Signature pages",
};

/**
 * What a guest is shown about their own past uploads.
 *
 * Enough to know the file arrived, and nothing to re-open it with: they sent it,
 * so they don't need it back, and a link nobody needs is a link that can leak.
 */
export type GuestUploadReceipt = {
  id: string;
  kind: CpaUploadKind;
  original_name: string;
  tax_year: number | null;
  created_at: string;
};

/** One stored file, as the owner's settings screen lists it. */
export type CpaUploadRow = {
  id: string;
  kind: CpaUploadKind;
  tax_year: number | null;
  original_name: string;
  mime_type: string;
  size_bytes: number;
  uploaded_by_email: string;
  created_at: string;
  summary: InvoiceSummary | null;
};
