"use client";

/**
 * The file list and the upload button, shared by CPA Prep (Personal/Business)
 * and the "What the CPA needs" checklist (Global).
 *
 * Lives on its own so there's exactly one implementation of "put a tax document
 * somewhere": one path convention, one size limit, one orphan-cleanup rule. The
 * two screens differ only in what they hang the file off — a note, a checklist
 * line, or nothing at all.
 *
 * File bytes go straight from the browser to Supabase Storage — routing a
 * multi-megabyte PDF through a server action would blow the request body limit.
 * Storage RLS pins every path to `${user.id}/…`, and the server action that
 * records the row re-checks that prefix before trusting it.
 */

import { useCallback, useRef, useState, useTransition } from "react";
import { createClient } from "@/lib/supabase/client";
import {
  deleteTaxDocument,
  recordTaxDocument,
  setTaxDocumentLabel,
  setTaxDocumentNote,
  setTaxDocumentShared,
  setTaxDocumentsShared,
} from "@/lib/tax-center-actions";
import { TAX_DOCS_BUCKET, type TaxDocument, type TaxSide } from "@/lib/tax-center-types";

/** Anything bigger than this is a scan that should have been a PDF. */
const MAX_BYTES = 25 * 1024 * 1024;

export const fileSize = (bytes: number | null) => {
  if (!bytes) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
};

export function TaxDocumentList({
  documents,
  side,
  onError,
  onChanged,
  compact,
  renderExtra,
}: {
  documents: TaxDocument[];
  /**
   * Which page to revalidate after a delete. Falls back to the document's own
   * side, which is what the checklist wants — it shows both sides at once.
   */
  side?: TaxSide;
  onError: (m: string | null) => void;
  onChanged?: () => void;
  compact?: boolean;
  /**
   * Rendered under each file. The checklist hangs its "file it under…" picker
   * here rather than reimplementing the row, which would mean a second copy of
   * the signed-URL and delete-then-unlink dance.
   */
  renderExtra?: (doc: TaxDocument) => React.ReactNode;
}) {
  if (documents.length === 0) return null;

  return (
    <div className={compact ? "space-y-1" : "space-y-1.5"}>
      <ShareAll documents={documents} onError={onError} />
      {documents.map((doc) => (
        <DocRow
          key={doc.id}
          doc={doc}
          side={side}
          onError={onError}
          onChanged={onChanged}
          renderExtra={renderExtra}
        />
      ))}
    </div>
  );
}

/** One file: its name, its note, and whether it's shared. */
function DocRow({
  doc,
  side,
  onError,
  onChanged,
  renderExtra,
}: {
  doc: TaxDocument;
  side?: TaxSide;
  onError: (m: string | null) => void;
  onChanged?: () => void;
  renderExtra?: (doc: TaxDocument) => React.ReactNode;
}) {
  const [pending, startTransition] = useTransition();
  const [renaming, setRenaming] = useState(false);

  const open = useCallback(async () => {
    const supabase = createClient();
    // Short-lived signed URL — the bucket is private, so a raw path is useless
    // on its own and nothing durable ends up in browser history.
    const { data, error } = await supabase.storage
      .from(TAX_DOCS_BUCKET)
      .createSignedUrl(doc.file_path, 3600);
    if (error || !data) {
      onError(error?.message ?? "Couldn't open that file.");
      return;
    }
    window.open(data.signedUrl, "_blank", "noopener,noreferrer");
  }, [doc.file_path, onError]);

  return (
    <div className="bg-surface rounded-lg px-2.5 py-1.5">
      {renaming ? (
        <DocRename doc={doc} onError={onError} onDone={() => setRenaming(false)} />
      ) : (
        <div className="flex items-center gap-2 text-xs">
          <svg
            className="w-3.5 h-3.5 text-faint shrink-0"
            fill="none"
            stroke="currentColor"
            viewBox="0 0 24 24"
          >
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeWidth={1.8}
              d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z"
            />
          </svg>
          <button
            onClick={open}
            className="min-w-0 flex-1 text-left text-foreground hover:underline truncate"
          >
            {doc.label || doc.file_name}
          </button>
          <span className="text-faint shrink-0">{fileSize(doc.size_bytes)}</span>
          <button
            onClick={() => setRenaming(true)}
            className="text-muted hover:text-foreground hover:underline shrink-0"
          >
            Rename
          </button>
          <button
            onClick={() =>
              startTransition(async () => {
                const res = await deleteTaxDocument(doc.id, side ?? doc.side);
                if (res.error) {
                  onError(res.error);
                  return;
                }
                if (res.filePath) {
                  const supabase = createClient();
                  await supabase.storage.from(TAX_DOCS_BUCKET).remove([res.filePath]);
                }
                onChanged?.();
              })
            }
            disabled={pending}
            className="text-neg hover:underline shrink-0 disabled:opacity-50"
          >
            Remove
          </button>
        </div>
      )}
      {/* Keyed on the saved value so a server-side change (or a delete and
          re-add) remounts the box rather than leaving a stale draft in it. */}
      <DocNote key={`${doc.id}:${doc.note ?? ""}`} doc={doc} onError={onError} />
      {/* Keyed on the saved value for the same reason as the note above: Share
          all writes straight to the database, and a box holding its own stale
          copy would still read "not shared" afterwards. */}
      <ShareToggle key={`${doc.id}:${doc.shared_with_cpa}`} doc={doc} onError={onError} />
      {renderExtra?.(doc)}
    </div>
  );
}

/**
 * Renaming a file for display. This writes `label`, which every list reads as
 * `label || file_name` — the stored blob keeps the path and the real filename
 * it was uploaded under, so nothing about opening or removing it changes.
 *
 * Unlike the note, this one has Save and Cancel buttons rather than saving on
 * blur: overwriting the name of a document is the kind of thing worth meaning
 * to do, and a half-typed name left by a stray tap elsewhere would stick.
 */
function DocRename({
  doc,
  onError,
  onDone,
}: {
  doc: TaxDocument;
  onError: (m: string | null) => void;
  onDone: () => void;
}) {
  const [pending, startTransition] = useTransition();
  const [name, setName] = useState(doc.label || doc.file_name);

  function save() {
    const trimmed = name.trim();
    // Blank, or typed back to the real filename, means "no custom name" — the
    // row goes back to showing the file's own name rather than pinning a copy
    // of it that would then never move again.
    const next = !trimmed || trimmed === doc.file_name ? null : trimmed;
    if (next === (doc.label ?? null)) {
      onDone();
      return;
    }
    startTransition(async () => {
      const res = await setTaxDocumentLabel(doc.id, next);
      onError(res.error);
      if (!res.error) onDone();
    });
  }

  return (
    <div className="flex items-center gap-2 text-xs">
      <input
        autoFocus
        value={name}
        disabled={pending}
        onChange={(e) => setName(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") save();
          if (e.key === "Escape") onDone();
        }}
        placeholder={doc.file_name}
        aria-label="File name"
        className="min-w-0 flex-1 px-2 py-1 rounded-md bg-card border border-border text-foreground placeholder:text-faint disabled:opacity-50"
      />
      <button
        onClick={save}
        disabled={pending}
        className="text-pos font-medium hover:underline shrink-0 disabled:opacity-50"
      >
        {pending ? "Saving…" : "Save"}
      </button>
      <button
        onClick={onDone}
        disabled={pending}
        className="text-muted hover:text-foreground hover:underline shrink-0 disabled:opacity-50"
      >
        Cancel
      </button>
    </div>
  );
}

/**
 * The note that travels with a file. Saved on blur, like every other note field
 * in the Tax Center, so there's no button to forget to press.
 */
function DocNote({ doc, onError }: { doc: TaxDocument; onError: (m: string | null) => void }) {
  const [pending, startTransition] = useTransition();
  const [note, setNote] = useState(doc.note ?? "");

  return (
    <input
      value={note}
      disabled={pending}
      onChange={(e) => setNote(e.target.value)}
      onBlur={() => {
        if (note.trim() === (doc.note ?? "")) return;
        startTransition(async () => {
          const res = await setTaxDocumentNote(doc.id, note);
          onError(res.error);
        });
      }}
      placeholder="Add a note — shared readers see this"
      className="mt-1 w-full text-[11px] px-2 py-1 rounded-md bg-card border border-border text-foreground placeholder:text-faint disabled:opacity-50"
    />
  );
}

/**
 * How many of these files the accountant can actually open, and both switches
 * for changing that in one go.
 *
 * Sharing is per file on purpose and stays that way. What this fixes is the
 * arithmetic: a filing season's worth of uploads is thirty-odd files, every one
 * of them private until ticked, and the first sign that they're all private is
 * an accountant saying he can't see anything. The count is the real feature —
 * it answers "is he looking at what I think he's looking at" without opening
 * the portal.
 */
function ShareAll({
  documents,
  onError,
}: {
  documents: TaxDocument[];
  onError: (m: string | null) => void;
}) {
  const [pending, startTransition] = useTransition();
  const sharedCount = documents.filter((d) => d.shared_with_cpa).length;
  const allShared = sharedCount === documents.length;

  // One file has its own tick right underneath; a second control for it would
  // just be two ways to do the same thing.
  if (documents.length < 2) return null;

  const apply = (shared: boolean) => {
    onError(null);
    startTransition(async () => {
      const ids = documents.filter((d) => d.shared_with_cpa !== shared).map((d) => d.id);
      const res = await setTaxDocumentsShared(ids, shared);
      if (res.error) onError(res.error);
    });
  };

  return (
    <div className="flex items-center gap-2 flex-wrap px-2.5 pb-0.5 text-[11px]">
      <span className={sharedCount === 0 ? "text-warn" : "text-muted"}>
        {sharedCount === 0
          ? `None of these ${documents.length} are shared — your accountant sees an empty list`
          : `${sharedCount} of ${documents.length} shared with your accountant`}
      </span>
      {!allShared && (
        <button
          onClick={() => apply(true)}
          disabled={pending}
          className="font-medium text-emerald-700 hover:underline disabled:opacity-50"
        >
          Share all
        </button>
      )}
      {sharedCount > 0 && (
        <button
          onClick={() => apply(false)}
          disabled={pending}
          className="font-medium text-muted hover:text-foreground hover:underline disabled:opacity-50"
        >
          Share none
        </button>
      )}
    </div>
  );
}

/**
 * Whether this one file reaches the shared-access page.
 *
 * Off until said otherwise, and the label names the consequence rather than the
 * setting: everyone on the shared list sees a shared file, and that list isn't
 * always just the accountant.
 */
function ShareToggle({ doc, onError }: { doc: TaxDocument; onError: (m: string | null) => void }) {
  const [pending, startTransition] = useTransition();
  const [shared, setShared] = useState(doc.shared_with_cpa);

  return (
    <label
      className="mt-1 flex items-center gap-1.5 text-[11px] text-muted cursor-pointer select-none"
      title="Anyone on your shared-access list can open this file, if you left their Documents section on."
    >
      <input
        type="checkbox"
        checked={shared}
        disabled={pending}
        onChange={(e) => {
          const next = e.target.checked;
          setShared(next);
          startTransition(async () => {
            const res = await setTaxDocumentShared(doc.id, next);
            // Put the box back where it was if the write didn't land, rather
            // than showing a tick that promises sharing that isn't happening.
            if (res.error) setShared(!next);
            onError(res.error);
          });
        }}
        className="h-3 w-3 accent-emerald-600"
      />
      {shared ? (
        <span className="text-emerald-700 font-medium">Shared — anyone on your access list can open this</span>
      ) : (
        "Share this file with my accountant"
      )}
    </label>
  );
}

export function TaxFileUploader({
  side,
  year,
  noteId = null,
  checklistItemKey = null,
  onError,
  onUploaded,
  compact,
  buttonLabel,
}: {
  side: TaxSide;
  year: number;
  /** Hangs the file off a CPA Prep note. */
  noteId?: string | null;
  /**
   * Hangs the file off a line of the Global checklist. Note that nothing sets
   * `label` on upload: under a line titled "W-2 from each employer", two files
   * both displaying that title tells you nothing about which is which, so the
   * real filename always wins and the line supplies the meaning.
   */
  checklistItemKey?: string | null;
  onError: (m: string | null) => void;
  /** Fires once per successful upload, so a checklist line can tick itself off. */
  onUploaded?: () => void;
  compact?: boolean;
  buttonLabel?: string;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [, startTransition] = useTransition();

  async function handleFiles(files: FileList | null) {
    if (!files || files.length === 0) return;
    const supabase = createClient();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) {
      onError("Not signed in.");
      return;
    }

    let anyLanded = false;

    for (const file of Array.from(files)) {
      if (file.size > MAX_BYTES) {
        onError(`${file.name} is over 25 MB — too big to attach.`);
        continue;
      }
      setBusy(file.name);
      // Random segment keeps two uploads of "W2.pdf" from overwriting each other.
      const safe = file.name.replace(/[^\w.\-]+/g, "_").slice(-80);
      const path = `${user.id}/${side}/${year}/${crypto.randomUUID()}-${safe}`;

      const { error: upErr } = await supabase.storage
        .from(TAX_DOCS_BUCKET)
        .upload(path, file, { contentType: file.type || "application/octet-stream", upsert: false });
      if (upErr) {
        onError(`Couldn't upload ${file.name}: ${upErr.message}`);
        setBusy(null);
        continue;
      }

      await new Promise<void>((resolve) =>
        startTransition(async () => {
          const res = await recordTaxDocument({
            side,
            taxYear: year,
            noteId,
            checklistItemKey,
            fileName: file.name,
            filePath: path,
            mimeType: file.type || null,
            sizeBytes: file.size,
          });
          // The row is what makes the file findable — if it fails, don't leave
          // an orphan blob sitting in the bucket forever.
          if (res.error) {
            await supabase.storage.from(TAX_DOCS_BUCKET).remove([path]);
            onError(res.error);
          } else {
            anyLanded = true;
            onError(null);
          }
          resolve();
        })
      );
      setBusy(null);
    }
    if (inputRef.current) inputRef.current.value = "";
    // Once per batch, not once per file — otherwise a three-file drop fires
    // three redundant status writes at the same checklist line.
    if (anyLanded) onUploaded?.();
  }

  return (
    <div>
      <input
        ref={inputRef}
        type="file"
        multiple
        onChange={(e) => handleFiles(e.target.files)}
        className="hidden"
      />
      <button
        onClick={() => inputRef.current?.click()}
        disabled={!!busy}
        className={`inline-flex items-center gap-1.5 rounded-lg font-medium transition-colors disabled:opacity-50 ${
          compact
            ? "text-[11px] px-2 py-1 text-muted hover:text-foreground"
            : "text-xs px-3 py-1.5 bg-surface text-muted hover:text-foreground"
        }`}
      >
        <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" />
        </svg>
        {busy
          ? `Uploading ${busy}…`
          : (buttonLabel ?? (compact ? "Attach a file" : "Upload documents"))}
      </button>
    </div>
  );
}
