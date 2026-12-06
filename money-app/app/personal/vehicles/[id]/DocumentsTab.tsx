"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { DOC_CATEGORIES, type VehicleDocument, type VehicleService } from "@/lib/vehicles";
import { deleteVehicleDoc, finishVehicleDocUpload, getVehicleDocUrl, startVehicleDocUpload } from "../detail-actions";
import { BTN, DeleteButton, ErrorText, INPUT, LABEL, Section, fmtDay, useAct } from "./shared";

const CATEGORY_LABEL: Record<string, string> = Object.fromEntries(DOC_CATEGORIES.map((c) => [c.value, c.label]));

/** Browser → storage directly (signed URL), then the row. Same two steps as LC Documents. */
export async function uploadVehicleFile(input: {
  vehicleId: string;
  file: File;
  category: string;
  title: string;
  expiresOn: string | null;
  serviceId: string | null;
}) {
  const { path, token } = await startVehicleDocUpload(input.vehicleId, input.file.name, input.file.size);
  const { error } = await createClient()
    .storage.from("vehicle-docs")
    .uploadToSignedUrl(path, token, input.file, { contentType: input.file.type || "application/octet-stream" });
  if (error) throw error;
  const res = await finishVehicleDocUpload({
    vehicleId: input.vehicleId,
    path,
    fileName: input.file.name,
    mimeType: input.file.type,
    size: input.file.size,
    category: input.category,
    title: input.title,
    expiresOn: input.expiresOn,
    serviceId: input.serviceId,
  });
  if (res.error) throw new Error(res.error);
}

/** Opens the file in a new tab. The tab is opened before the link is fetched so phones don't block it. */
export function DocLink({ doc }: { doc: VehicleDocument }) {
  const [opening, setOpening] = useState(false);
  return (
    <button
      type="button"
      disabled={opening}
      onClick={async () => {
        setOpening(true);
        const tab = window.open("", "_blank");
        try {
          const url = await getVehicleDocUrl(doc.id);
          if (tab) tab.location.href = url;
          else window.location.href = url;
        } catch {
          tab?.close();
        } finally {
          setOpening(false);
        }
      }}
      className="text-sm font-medium text-blue-600 hover:underline text-left"
    >
      📄 {doc.title}{opening && " …"}
    </button>
  );
}

/** Big View / Download buttons for one file. */
export function DocButtons({ doc }: { doc: VehicleDocument }) {
  const [busy, setBusy] = useState<"view" | "download" | null>(null);
  async function go(kind: "view" | "download") {
    setBusy(kind);
    const tab = kind === "view" ? window.open("", "_blank") : null;
    try {
      const url = await getVehicleDocUrl(doc.id, kind === "download");
      if (tab) tab.location.href = url;
      else window.location.href = url; // a download link saves the file and stays on this page
    } catch {
      tab?.close();
    } finally {
      setBusy(null);
    }
  }
  const btn = "px-3 py-1.5 rounded-lg text-sm font-medium border border-border bg-card hover:bg-surface disabled:opacity-50";
  return (
    <div className="flex gap-2 shrink-0">
      <button type="button" disabled={!!busy} onClick={() => go("view")} className={btn}>{busy === "view" ? "Opening…" : "View"}</button>
      <button type="button" disabled={!!busy} onClick={() => go("download")} className={btn}>{busy === "download" ? "Saving…" : "Download"}</button>
    </div>
  );
}

export function DocumentsTab({ vehicleId, documents, service }: { vehicleId: string; documents: VehicleDocument[]; service: VehicleService[] }) {
  const router = useRouter();
  const { pending, error, act, setError } = useAct();
  const [uploading, setUploading] = useState<string | null>(null);
  const [category, setCategory] = useState("warranty");
  const formRef = useRef<HTMLFormElement>(null);

  async function onUpload(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    const files = (fd.getAll("file") as File[]).filter((f) => f.size > 0);
    if (files.length === 0) { setError("Pick a file first."); return; }
    setError(null);
    try {
      for (const [i, file] of files.entries()) {
        setUploading(files.length > 1 ? `Uploading ${i + 1} of ${files.length}…` : "Uploading…");
        await uploadVehicleFile({
          vehicleId,
          file,
          category,
          title: files.length > 1 ? "" : String(fd.get("title") ?? ""),
          expiresOn: (fd.get("expires_on") as string) || null,
          serviceId: null,
        });
      }
      formRef.current?.reset();
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Upload failed — try again.");
    } finally {
      setUploading(null);
    }
  }

  const serviceTitle = (id: string | null) => service.find((s) => s.id === id)?.title;

  return (
    <div className="space-y-4">
      <Section title="Upload a document">
        <form ref={formRef} onSubmit={onUpload} className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className={LABEL}>Type</label>
            <select value={category} onChange={(e) => setCategory(e.target.value)} className={INPUT}>
              {DOC_CATEGORIES.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
            </select>
          </div>
          <div>
            <label className={LABEL}>Name (optional)</label>
            <input name="title" placeholder={category === "warranty" ? "e.g. Porsche factory warranty" : "Blank = file name"} className={INPUT} />
          </div>
          <div>
            <label className={LABEL}>{category === "warranty" ? "Warranty ends on" : "Expires on (optional)"}</label>
            <input name="expires_on" type="date" className={INPUT} />
            <p className="text-[11px] text-faint mt-1">Pick a date and you&apos;ll get a reminder before it runs out.</p>
          </div>
          <div>
            <label className={LABEL}>File(s)</label>
            <input name="file" type="file" multiple accept=".pdf,image/*,.doc,.docx,.heic" className="block w-full text-sm text-muted file:mr-3 file:px-3 file:py-2 file:rounded-lg file:border-0 file:bg-surface file:text-foreground" />
          </div>
          <div className="sm:col-span-2 flex items-center justify-end gap-3">
            <ErrorText error={error} />
            <button type="submit" disabled={!!uploading} className={BTN}>{uploading ?? "Upload"}</button>
          </div>
        </form>
      </Section>

      {DOC_CATEGORIES.map((c) => {
        const docs = documents.filter((d) => d.category === c.value);
        if (docs.length === 0) return null;
        return (
          <Section key={c.value} title={`${CATEGORY_LABEL[c.value]} (${docs.length})`}>
            <ul className="divide-y divide-border -my-2">
              {docs.map((d) => (
                <li key={d.id} className="py-2.5 flex items-center gap-3 flex-wrap">
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-medium text-foreground">📄 {d.title}</p>
                    <p className="text-xs text-faint">
                      Added {fmtDay(d.created_at.slice(0, 10))}
                      {d.expires_on && ` · ends ${fmtDay(d.expires_on)}`}
                      {serviceTitle(d.service_id) && ` · for ${serviceTitle(d.service_id)}`}
                    </p>
                  </div>
                  <DocButtons doc={d} />
                  <DeleteButton disabled={pending} onClick={() => act(() => deleteVehicleDoc(d.id))} label="Delete document" />
                </li>
              ))}
            </ul>
          </Section>
        );
      })}
      {documents.length === 0 && <p className="text-sm text-muted text-center py-6">No documents yet — upload warranty papers, the title, sale papers or service receipts above.</p>}
    </div>
  );
}
