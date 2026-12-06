"use client";

// A record's files, on its page. Closed until you tap Show (Chris, 12/04/2026: "only
// open if I ask"). PDFs are drawn page by page here in the browser, because an iPhone
// only shows the first page of a PDF placed inside a page. Photos show as pictures,
// text files as text. Each file also gets "Full screen" (a new tab, or a sheet in the
// iPhone app) and "Download", which work while the box is closed.

import { useEffect, useRef, useState, type ReactNode } from "react";
import type { PDFDocumentProxy } from "pdfjs-dist";
import { DOCX_MIME, type ContractFile } from "@/lib/contracts";

/** A lasting address for one file: the server checks it's yours and passes the
 *  browser on to a short-lived storage link (app/api/contracts/file). */
export function fileHref(contractId: string, index: number, file: ContractFile, download = false): string {
  // Each newer version is stored under a new name, so a fresh upload never shows the old copy.
  const v = encodeURIComponent(file.path.split("/").pop() ?? "");
  return `/api/contracts/file?id=${encodeURIComponent(contractId)}&i=${index}&v=${v}${download ? "&download=1" : ""}`;
}

const linkCls = "text-xs font-medium text-accent hover:underline whitespace-nowrap";
const toggleCls =
  "rounded-lg border border-card-border px-2.5 py-1 text-xs font-medium text-foreground hover:bg-surface-2 whitespace-nowrap";

export function FileViewer({ contractId, files }: { contractId: string; files: ContractFile[] }) {
  // Starts closed on every record; nothing is fetched until it's opened.
  const [open, setOpen] = useState(false);
  if (files.length === 0) return null;
  const many = files.length > 1;

  return (
    <div id="the-file" className="rounded-2xl border border-card-border bg-card p-4 scroll-mt-24">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <h3 className="font-semibold text-foreground">{many ? `The files (${files.length})` : "The file"}</h3>
        <div className="flex items-center gap-3">
          <button type="button" className={toggleCls} aria-expanded={open} aria-controls="the-file-body" onClick={() => setOpen((o) => !o)}>
            {open ? "Hide" : "Show"}
          </button>
          {!many && <FileLinks contractId={contractId} index={0} file={files[0]} />}
        </div>
      </div>
      {open && (
        <div id="the-file-body" className="mt-3 max-h-[70vh] overflow-y-auto rounded-xl bg-surface-2 p-2 space-y-4">
          {files.map((f, i) => (
            <div key={f.path}>
              {many && (
                <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 px-1 pb-1.5">
                  <span className="min-w-0 truncate text-xs text-muted">File {i + 1} of {files.length} · {f.name}</span>
                  <FileLinks contractId={contractId} index={i} file={f} />
                </div>
              )}
              <OneFile key={fileHref(contractId, i, f)} href={fileHref(contractId, i, f)} file={f} />
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function FileLinks({ contractId, index, file }: { contractId: string; index: number; file: ContractFile }) {
  return (
    <span className="flex items-center gap-3">
      <a href={fileHref(contractId, index, file)} target="_blank" rel="noopener noreferrer" className={linkCls}>Full screen ↗</a>
      <a href={fileHref(contractId, index, file, true)} className={linkCls}>Download</a>
    </span>
  );
}

const Note = ({ children }: { children: ReactNode }) => (
  <p className="px-2 py-6 text-center text-sm text-muted">{children}</p>
);

function OneFile({ href, file }: { href: string; file: ContractFile }) {
  if (file.mime === "application/pdf") return <PdfPages href={href} />;
  if (file.mime.startsWith("image/")) return <Picture href={href} name={file.name} />;
  if (file.mime === "text/plain") return <TextFile href={href} />;
  return (
    <Note>
      {file.mime === DOCX_MIME ? "Word files can't be shown here." : "This kind of file can't be shown here."} Tap Download to open it.
    </Note>
  );
}

function Picture({ href, name }: { href: string; name: string }) {
  const [broken, setBroken] = useState(false);
  if (broken) return <Note>Couldn&apos;t show this picture here. Try Full screen.</Note>;
  return (
    // eslint-disable-next-line @next/next/no-img-element -- a private file behind a short-lived link, which Next's image service can't fetch
    <img src={href} alt={name} loading="lazy" onError={() => setBroken(true)} className="block w-full h-auto rounded-lg bg-white" />
  );
}

/** More than this much text and the rest stays in the file. */
const MAX_TEXT = 200_000;

function TextFile({ href }: { href: string }) {
  const [text, setText] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let live = true;
    fetch(href)
      .then((r) => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.text(); })
      .then((t) => { if (live) setText(t.length > MAX_TEXT ? `${t.slice(0, MAX_TEXT)}\n\n… the rest is in the file.` : t); })
      .catch(() => { if (live) setFailed(true); });
    return () => { live = false; };
  }, [href]);
  if (failed) return <Note>Couldn&apos;t show this file here. Try Full screen.</Note>;
  if (text === null) return <Note>Opening the file…</Note>;
  return <pre className="whitespace-pre-wrap break-words rounded-lg bg-card p-3 text-xs text-foreground">{text}</pre>;
}

/** Pages drawn before asking for more; a long scan takes a while on a phone. */
const PAGE_BATCH = 15;

function PdfPages({ href }: { href: string }) {
  const boxRef = useRef<HTMLDivElement>(null);
  const [doc, setDoc] = useState<PDFDocumentProxy | null>(null);
  const [pages, setPages] = useState<string[]>([]);
  const [limit, setLimit] = useState(PAGE_BATCH);
  const [failed, setFailed] = useState(false);
  // Pages drawn so far, read by the drawing loop without re-running it.
  const drawn = useRef(0);
  // Every page picture made, freed when this goes away.
  const made = useRef<string[]>([]);

  useEffect(() => {
    const list = made.current;
    return () => { list.forEach((u) => URL.revokeObjectURL(u)); };
  }, []);

  // Fetch the file and open it.
  useEffect(() => {
    let live = true;
    let opened: PDFDocumentProxy | null = null;
    (async () => {
      const pdfjs = await import("pdfjs-dist");
      pdfjs.GlobalWorkerOptions.workerSrc = `https://unpkg.com/pdfjs-dist@${pdfjs.version}/build/pdf.worker.min.mjs`;
      const res = await fetch(href);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = new Uint8Array(await res.arrayBuffer());
      if (!live) return;
      opened = await pdfjs.getDocument({ data }).promise;
      if (live) setDoc(opened);
      else void opened.destroy();
    })().catch(() => { if (live) setFailed(true); });
    return () => {
      live = false;
      void opened?.destroy();
    };
  }, [href]);

  // Draw pages one at a time into pictures, up to the current limit.
  useEffect(() => {
    if (!doc) return;
    let live = true;
    (async () => {
      const width = Math.max(300, boxRef.current?.clientWidth ?? 800);
      const sharp = Math.min(window.devicePixelRatio || 1, 2);
      const canvas = document.createElement("canvas");
      try {
        while (live && drawn.current < Math.min(limit, doc.numPages)) {
          const page = await doc.getPage(drawn.current + 1);
          const viewport = page.getViewport({ scale: (width * sharp) / page.getViewport({ scale: 1 }).width });
          canvas.width = Math.ceil(viewport.width);
          canvas.height = Math.ceil(viewport.height);
          await page.render({ canvas, viewport }).promise;
          const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, "image/jpeg", 0.92));
          page.cleanup();
          if (!live) break;
          if (!blob) throw new Error("Couldn't draw the page.");
          const url = URL.createObjectURL(blob);
          made.current.push(url);
          drawn.current += 1;
          setPages((p) => [...p, url]);
        }
      } finally {
        // Frees the drawing memory right away; iPhones are strict about it.
        canvas.width = 0;
        canvas.height = 0;
      }
    })().catch(() => { if (live) setFailed(true); });
    return () => { live = false; };
  }, [doc, limit]);

  if (failed && pages.length === 0) return <Note>Couldn&apos;t show this PDF here. Try Full screen.</Note>;
  const total = doc?.numPages ?? 0;
  const left = total - pages.length;
  return (
    <div ref={boxRef} className="space-y-2">
      {pages.map((src, n) => (
        // eslint-disable-next-line @next/next/no-img-element -- a page drawn here in the browser
        <img key={src} src={src} alt={`Page ${n + 1}`} className="block w-full h-auto rounded-md bg-white shadow-sm" />
      ))}
      {failed ? (
        <Note>Some pages couldn&apos;t be shown here. Try Full screen.</Note>
      ) : !doc ? (
        <Note>Opening the file…</Note>
      ) : pages.length < Math.min(limit, total) ? (
        <Note>Loading page {pages.length + 1} of {total}…</Note>
      ) : left > 0 ? (
        <div className="py-3 text-center">
          <button type="button" onClick={() => setLimit((l) => l + PAGE_BATCH)}
            className="rounded-lg border border-card-border bg-card px-3 py-1.5 text-sm text-foreground hover:bg-surface-2">
            Show {Math.min(PAGE_BATCH, left)} more {Math.min(PAGE_BATCH, left) === 1 ? "page" : "pages"} ({left} left)
          </button>
        </div>
      ) : null}
    </div>
  );
}
