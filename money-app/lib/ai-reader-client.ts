/**
 * Browser-side helpers for the AI statement readers
 * (/api/extract-transactions, /api/vision-extract-transactions,
 * /api/categorize-statement).
 */

/** The host refuses request bodies over about 4.5 MB. A PDF is sent as base64,
 *  which is 4/3 its size, so about 3.3 MB of PDF is the most that gets through.
 *  Past that the host answers with a plain-text "too large" page, which used to
 *  surface as a confusing "Unexpected token" error. */
export const VISION_MAX_BYTES = 3_300_000;

/** A plain message when the PDF is too big for the picture reader, else null. */
export function pdfTooBigForVision(file: File): string | null {
  if (file.size <= VISION_MAX_BYTES) return null;
  const mb = (file.size / 1_000_000).toFixed(1);
  return `This PDF is ${mb} MB, and the AI reader takes up to about 3.3 MB. Split it into smaller files (a few months each), or download a CSV from the bank.`;
}

/** Reads a reply that should be JSON. When the host answers instead (too
 *  large, timed out, server down) the body is not JSON: say what happened in
 *  plain words rather than throw a parsing error. */
export async function readJsonReply<T = Record<string, unknown>>(res: Response): Promise<T> {
  const raw = await res.text();
  try {
    return JSON.parse(raw) as T;
  } catch {
    if (res.status === 413) throw new Error("This file is too big to send to the AI reader. Split it into smaller files.");
    if (res.status === 504 || res.status === 408) throw new Error("The AI reader took too long on this file. Try again, or split it into smaller files.");
    throw new Error(`The AI reader didn't answer properly (error ${res.status}). Try again.`);
  }
}
