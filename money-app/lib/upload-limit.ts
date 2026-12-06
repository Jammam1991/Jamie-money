/**
 * File uploads sent through server actions (CSV and bundle imports).
 *
 * next.config.ts raises the server-action limit to 4 MB (the default was 1 MB,
 * which a year of exported transactions passes). The host itself stops at
 * about 4.5 MB. Past the limit the action never runs and the page used to sit
 * on "Uploading…" or show a generic error, so these say what happened.
 */
export const UPLOAD_MAX_BYTES = 4_000_000;

/** A plain message when the files together are over the limit, else null. */
export function uploadTooBig(files: Iterable<File | null | undefined>): string | null {
  let total = 0;
  for (const f of files) if (f) total += f.size;
  if (total <= UPLOAD_MAX_BYTES) return null;
  const mb = (total / 1_000_000).toFixed(1);
  return `That is ${mb} MB, and uploads take up to 4 MB. Export a shorter date range (or fewer files) and upload each part.`;
}

/** The message for an upload whose action threw (too large, timed out, offline). */
export const UPLOAD_FAILED_MESSAGE =
  "The upload didn't go through. Check your connection and try again; if the file is large, export a shorter date range.";
