/**
 * Files a shared-access user sends back: their invoice, tax returns, signature pages.
 *
 * This is the only inbound path on an otherwise read-only page, so the rules are
 * deliberately narrow and enforced here rather than in the UI:
 *
 *   * The file type is decided by its FIRST BYTES, not by its name or the
 *     Content-Type the browser claimed. Both of those are attacker-chosen.
 *   * The storage path is generated here from the owner id the guest list
 *     resolved. Nothing the uploader sends can influence where the file lands.
 *   * ONLY an invoice is ever read by Claude. A tax return or signature page
 *     carries SSNs and is stored and nothing else — `summarizeInvoice` is not
 *     reachable for those kinds, and the route doesn't call it for them.
 */

import Anthropic from "@anthropic-ai/sdk";
import type { SupabaseClient } from "@supabase/supabase-js";
import { randomUUID } from "node:crypto";

import {
  type GuestUploadReceipt,
  type InvoiceSummary,
} from "@/lib/cpa-uploads-shared";
import { TAX_DOCS_BUCKET } from "@/lib/tax-center-types";

// Kinds, limits, and shapes live in the shared module so client components can
// import them without dragging the Anthropic SDK into the browser bundle.
export {
  CPA_UPLOAD_KINDS,
  MAX_UPLOAD_BYTES,
  MAX_UPLOADS_PER_OWNER,
  type CpaUploadKind,
  type CpaUploadRow,
  type GuestUploadReceipt,
  type InvoiceSummary,
  UPLOAD_KIND_LABEL,
} from "@/lib/cpa-uploads-shared";

/**
 * What this guest has already sent, newest first.
 *
 * Pinned to BOTH the guest row and the owner id, so it can only ever return that
 * one person's own receipts — not another guest's, and not another owner's.
 * Without this the page is silent about past uploads, and an accountant who can't
 * see that yesterday's return arrived simply sends it again.
 */
export async function listGuestUploadReceipts(
  supabase: SupabaseClient,
  ownerId: string,
  cpaAccessId: string
): Promise<GuestUploadReceipt[]> {
  const { data, error } = await supabase
    .from("cpa_uploads")
    .select("id, kind, original_name, tax_year, created_at")
    .eq("owner_id", ownerId)
    .eq("cpa_access_id", cpaAccessId)
    .order("created_at", { ascending: false })
    .limit(25);
  // A missing table is the pre-migration state, not a failure worth a 500 —
  // the page still works, it just can't show receipts yet.
  if (error) return [];
  return (data ?? []) as GuestUploadReceipt[];
}

/**
 * The file's real type, from its magic bytes.
 *
 * A `.pdf` name and an `application/pdf` header are both just strings the
 * uploader picked; the leading bytes are the actual format. Returns the MIME type
 * to store, or null when the bytes match nothing we accept.
 */
export function sniffMimeType(buf: Buffer): string | null {
  if (buf.length < 12) return null;

  // %PDF
  if (buf[0] === 0x25 && buf[1] === 0x50 && buf[2] === 0x44 && buf[3] === 0x46) {
    return "application/pdf";
  }
  // \x89PNG\r\n\x1a\n
  if (
    buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47 &&
    buf[4] === 0x0d && buf[5] === 0x0a && buf[6] === 0x1a && buf[7] === 0x0a
  ) {
    return "image/png";
  }
  // JPEG: FF D8 FF
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return "image/jpeg";
  }
  // HEIC/HEIF: an ISO-BMFF box whose brand at bytes 8..12 starts "heic"/"heif"/"mif1"
  const brand = buf.subarray(8, 12).toString("latin1");
  if (buf.subarray(4, 8).toString("latin1") === "ftyp") {
    if (brand.startsWith("heic") || brand.startsWith("heif") || brand.startsWith("mif1")) {
      return "image/heic";
    }
  }
  return null;
}

/** A storage path the uploader had no hand in. The original name is kept as a
 *  separate column for display — never as part of the path, where `../` and
 *  friends would matter. */
export function uploadPath(ownerId: string, mimeType: string): string {
  const ext =
    mimeType === "application/pdf" ? "pdf" :
    mimeType === "image/png" ? "png" :
    mimeType === "image/heic" ? "heic" : "jpg";
  return `${ownerId}/cpa-uploads/${randomUUID()}.${ext}`;
}

/** Strip anything that would make a filename awkward to display or download. */
export function safeOriginalName(name: string): string {
  const base = name.split(/[/\\]/).pop() ?? "file";
  const cleaned = base
    // Control characters and quotes: they would end up inside a
    // Content-Disposition header when the owner downloads the file.
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f"\\]/g, "")
    .trim()
    .slice(0, 200);
  return cleaned || "file";
}

export { TAX_DOCS_BUCKET };

/** Nullable scalar, written as anyOf rather than `type: ["string","null"]` — the
 *  array shorthand isn't in the documented subset structured outputs accepts, and
 *  a rejected schema would surface as "no summary" with no other signal. */
const nullable = (type: "string" | "number") => ({ anyOf: [{ type }, { type: "null" }] });

const SUMMARY_SCHEMA = {
  type: "object",
  properties: {
    vendor_name: {
      ...nullable("string"),
      description: "The firm or person billing. Null if not stated.",
    },
    invoice_number: nullable("string"),
    invoice_date: {
      ...nullable("string"),
      description: "Date the invoice was issued, as YYYY-MM-DD.",
    },
    due_date: {
      ...nullable("string"),
      description: "Date payment is due, as YYYY-MM-DD.",
    },
    total: {
      ...nullable("number"),
      description: "Amount due in dollars, as a plain number. No symbols or commas.",
    },
    line_items: {
      type: "array",
      description: "Each charge listed on the invoice, in the order shown.",
      items: {
        type: "object",
        properties: {
          description: { type: "string" },
          amount: nullable("number"),
        },
        required: ["description", "amount"],
        additionalProperties: false,
      },
    },
  },
  required: [
    "vendor_name", "invoice_number", "invoice_date", "due_date", "total", "line_items",
  ],
  additionalProperties: false,
};

const SUMMARY_PROMPT = `This is an invoice sent to a business owner by a service provider.

Pull out the charges exactly as written. Do not calculate, infer, or reconcile
anything: if the line items don't add up to the stated total, report both as
they appear. Leave a field null rather than guessing at it, and give money as
plain numbers in dollars.`;

/**
 * Read an invoice's charges.
 *
 * ONLY ever called for kind='invoice'. Tax returns and signature pages are never
 * passed to this function — they contain SSNs and do not leave the app.
 *
 * Returns null on any failure, which is a normal outcome: the file is already
 * stored and listed by then, so a failed read costs the owner a summary, not the
 * document. Callers must not treat null as "reject the upload".
 */
export async function summarizeInvoice(
  buffer: Buffer,
  mimeType: string
): Promise<InvoiceSummary | null> {
  if (!process.env.ANTHROPIC_API_KEY) return null;

  const anthropic = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });
  const base64 = buffer.toString("base64");

  const media =
    mimeType === "application/pdf"
      ? {
          type: "document" as const,
          source: { type: "base64" as const, media_type: "application/pdf" as const, data: base64 },
        }
      : {
          type: "image" as const,
          source: {
            type: "base64" as const,
            // HEIC isn't a supported vision type; the route converts or rejects
            // before we get here, so anything arriving is png/jpeg.
            media_type: mimeType as "image/png" | "image/jpeg",
            data: base64,
          },
        };

  try {
    const message = await anthropic.messages.create({
      model: "claude-opus-5",
      // Thinking is on by default on this model and shares max_tokens with the
      // response, so this is sized well above the JSON itself.
      max_tokens: 8000,
      // Reading fields off a document is not a reasoning-heavy task, and low
      // effort is strong on this model — cheaper and faster for the same answer.
      output_config: {
        effort: "low",
        format: { type: "json_schema", schema: SUMMARY_SCHEMA },
      },
      messages: [{ role: "user", content: [media, { type: "text", text: SUMMARY_PROMPT }] }],
    });

    // A safety decline arrives as a normal 200 with no usable content — check
    // before indexing, or this throws on `.text` of an empty array.
    if (message.stop_reason === "refusal") return null;

    const text = message.content.find((b) => b.type === "text");
    if (!text || text.type !== "text") return null;

    const parsed = JSON.parse(text.text) as InvoiceSummary;
    return {
      vendor_name: parsed.vendor_name ?? null,
      invoice_number: parsed.invoice_number ?? null,
      invoice_date: parsed.invoice_date ?? null,
      due_date: parsed.due_date ?? null,
      total: typeof parsed.total === "number" ? parsed.total : null,
      line_items: Array.isArray(parsed.line_items)
        ? parsed.line_items
            .filter((l) => l && typeof l.description === "string")
            .map((l) => ({
              description: l.description,
              amount: typeof l.amount === "number" ? l.amount : null,
            }))
        : [],
    };
  } catch (err) {
    // The caller treats every failure the same — the file is already stored — but
    // a silent null is undiagnosable, and the likeliest causes (a rejected schema,
    // an exhausted Anthropic credit balance) both need a human. Log and move on.
    console.error("[cpa-uploads] invoice read failed:", err);
    return null;
  }
}
