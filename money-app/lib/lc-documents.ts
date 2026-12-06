/**
 * Lennon Court documents — server side.
 *
 * Two doors put a file in the locker: the page's Upload button (browser sends
 * the file straight to storage on a signed URL, so phone photos and big PDFs
 * aren't squeezed through a server action) and the email webhook
 * (/api/inbound/lc-docs). Both finish here: a row in lc_documents, with the
 * title/category/dates filled in by a quick AI read when one is possible.
 */

import Anthropic from "@anthropic-ai/sdk";
import type { SupabaseClient } from "@supabase/supabase-js";
import { randomUUID } from "node:crypto";
import { createServiceClient } from "@/lib/supabase/server";
import {
  LC_DOCS_BUCKET,
  guessLcDocCategory,
  isLcDocCategory,
  type LcDocCategory,
} from "@/lib/lc-documents-shared";

export { LC_DOCS_BUCKET };

export async function ensureLcDocsBucket() {
  const admin = createServiceClient();
  try {
    await admin.storage.createBucket(LC_DOCS_BUCKET, { public: false });
  } catch {
    // already exists
  }
  return admin;
}

/** Storage path the uploader has no say in; the original name is kept on the row. */
export function lcDocPath(userId: string, fileName: string): string {
  const ext = (fileName.match(/\.([a-z0-9]{1,8})$/i)?.[1] ?? "bin").toLowerCase();
  return `${userId}/${randomUUID()}.${ext}`;
}

export type LcDocReading = {
  title: string | null;
  category: LcDocCategory | null;
  doc_date: string | null;
  expires_on: string | null;
  summary: string | null;
};

const nullable = (type: "string") => ({ anyOf: [{ type }, { type: "null" }] });

const READ_SCHEMA = {
  type: "object",
  properties: {
    title: {
      ...nullable("string"),
      description: 'Short name a landlord would file this under, e.g. "Dishwasher warranty — Bosch". Under 60 characters.',
    },
    category: {
      type: "string",
      enum: ["warranty", "lease", "repair", "receipt", "insurance", "tax", "manual", "other"],
    },
    doc_date: {
      ...nullable("string"),
      description: "The document's own date (purchase, service, signing, issue), as YYYY-MM-DD.",
    },
    expires_on: {
      ...nullable("string"),
      description: "When the warranty, policy or lease ends, as YYYY-MM-DD. Only if stated or directly computable from a stated start date and term.",
    },
    summary: {
      ...nullable("string"),
      description: "One or two plain sentences: what it covers, model/serial or policy number, who to call.",
    },
  },
  required: ["title", "category", "doc_date", "expires_on", "summary"],
  additionalProperties: false,
};

const READ_PROMPT = `This document belongs to the owner of a rental property (Lennon Court).
It may be an appliance warranty, a lease, a repair invoice, a receipt, an insurance
policy, a tax notice or a manual. Say what it is so it can be filed and found later.
Leave a field null rather than guessing.`;

const VISION_TYPES = new Set(["image/png", "image/jpeg", "image/gif", "image/webp"]);
const MAX_READ_BYTES = 20 * 1024 * 1024;

const isoDate = (v: unknown) =>
  typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null;

/**
 * Best-effort read of a document (and/or the email it came in). Returns null on
 * any failure — the file is already stored by then, so a failed read only costs
 * the auto-filled title, never the document.
 */
export async function readLcDocument(input: {
  buffer?: Buffer | null;
  mimeType?: string | null;
  fileName?: string | null;
  emailSubject?: string | null;
  emailText?: string | null;
}): Promise<LcDocReading | null> {
  if (!process.env.ANTHROPIC_API_KEY) return null;

  const content: Anthropic.ContentBlockParam[] = [];
  const { buffer, mimeType } = input;
  if (buffer && buffer.length <= MAX_READ_BYTES) {
    const data = buffer.toString("base64");
    if (mimeType === "application/pdf") {
      content.push({ type: "document", source: { type: "base64", media_type: "application/pdf", data } });
    } else if (mimeType && VISION_TYPES.has(mimeType)) {
      content.push({
        type: "image",
        source: { type: "base64", media_type: mimeType as "image/png" | "image/jpeg" | "image/gif" | "image/webp", data },
      });
    }
  }

  const context = [
    input.fileName ? `File name: ${input.fileName}` : null,
    input.emailSubject ? `Email subject: ${input.emailSubject}` : null,
    input.emailText ? `Email text:\n${input.emailText.slice(0, 8000)}` : null,
  ].filter(Boolean).join("\n\n");

  // Nothing to look at (e.g. a .docx with no email around it) — the keyword guess will do.
  if (content.length === 0 && !context) return null;

  content.push({ type: "text", text: context ? `${READ_PROMPT}\n\n${context}` : READ_PROMPT });

  try {
    const anthropic = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });
    const message = await anthropic.messages.create({
      model: "claude-opus-5-5",
      max_tokens: 8000,
      // Filing a document is not reasoning-heavy; low effort is cheaper and faster.
      output_config: {
        effort: "low",
        format: { type: "json_schema", schema: READ_SCHEMA },
      },
      messages: [{ role: "user", content }],
    });

    // A safety decline arrives as a normal 200 with no usable content.
    if (message.stop_reason === "refusal") return null;

    const text = message.content.find((b) => b.type === "text");
    if (!text || text.type !== "text") return null;

    const parsed = JSON.parse(text.text) as Record<string, unknown>;
    return {
      title: typeof parsed.title === "string" && parsed.title.trim() ? parsed.title.trim().slice(0, 120) : null,
      category: isLcDocCategory(parsed.category) ? parsed.category : null,
      doc_date: isoDate(parsed.doc_date),
      expires_on: isoDate(parsed.expires_on),
      summary: typeof parsed.summary === "string" && parsed.summary.trim() ? parsed.summary.trim() : null,
    };
  } catch (err) {
    // Likeliest causes (exhausted credit balance, rejected schema) need a human.
    console.error("[lc-documents] AI read failed:", err);
    return null;
  }
}

function stripExt(name: string) {
  return name.replace(/\.[a-z0-9]{1,8}$/i, "").replace(/[_-]+/g, " ").trim();
}

/** Insert one locker row, filling blanks from the AI read, then the keyword guess. */
export async function insertLcDocument(
  db: SupabaseClient,
  row: {
    user_id: string;
    title?: string | null;
    category?: LcDocCategory | null;
    doc_date?: string | null;
    expires_on?: string | null;
    notes?: string | null;
    file_path?: string | null;
    file_name?: string | null;
    mime_type?: string | null;
    size_bytes?: number | null;
    source: "upload" | "email";
    email_from?: string | null;
    email_subject?: string | null;
    body_text?: string | null;
  },
  reading: LcDocReading | null,
) {
  const fallbackTitle =
    row.email_subject?.replace(/^(fwd?|fw|re):\s*/gi, "").trim() ||
    (row.file_name ? stripExt(row.file_name) : "") ||
    "Untitled document";

  const { error } = await db.from("lc_documents").insert({
    user_id: row.user_id,
    title: row.title?.trim() || reading?.title || fallbackTitle,
    category: row.category ?? reading?.category ?? guessLcDocCategory(row.email_subject, row.file_name),
    doc_date: row.doc_date ?? reading?.doc_date ?? null,
    expires_on: row.expires_on ?? reading?.expires_on ?? null,
    notes: row.notes?.trim() || reading?.summary || null,
    file_path: row.file_path ?? null,
    file_name: row.file_name ?? null,
    mime_type: row.mime_type ?? null,
    size_bytes: row.size_bytes ?? null,
    source: row.source,
    email_from: row.email_from ?? null,
    email_subject: row.email_subject ?? null,
    body_text: row.body_text ?? null,
  });
  if (error) throw error;
}
