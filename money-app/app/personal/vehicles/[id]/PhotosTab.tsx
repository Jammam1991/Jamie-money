"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { PHOTO_REF, type VehiclePhoto } from "@/lib/vehicles";
import { deleteVehicleDoc, getVehicleDocUrl, renameVehicleDoc, setCoverPhoto } from "../detail-actions";
import { uploadVehicleFile } from "./DocumentsTab";
import { BTN, ErrorText, INPUT, Section, useAct } from "./shared";

const MAX_SIDE = 2400;

/**
 * Shrinks a picture to at most 2400px on its long side and saves it as a JPEG,
 * so phone photos upload fast and show in every browser. A format this browser
 * can't open (an iPhone .HEIC in Chrome) throws.
 */
async function toJpeg(file: File): Promise<File> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  const blob = await new Promise<Blob | null>((res) => canvas.toBlob(res, "image/jpeg", 0.85));
  if (!blob) throw new Error("Couldn't read that picture.");
  return new File([blob], file.name.replace(/\.[^.]+$/, "") + ".jpg", { type: "image/jpeg" });
}

function Viewer({
  photos,
  index,
  coverId,
  vehicleId,
  onIndex,
  onClose,
}: {
  photos: VehiclePhoto[];
  index: number;
  coverId: string | null;
  vehicleId: string;
  onIndex: (i: number) => void;
  onClose: () => void;
}) {
  const { pending, error, act } = useAct();
  const photo = photos[index];
  const [caption, setCaption] = useState(photo.title);
  const [editing, setEditing] = useState(false);
  const isCover = coverId === photo.id;

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (editing) return;
      if (e.key === "Escape") onClose();
      if (e.key === "ArrowRight") onIndex((index + 1) % photos.length);
      if (e.key === "ArrowLeft") onIndex((index - 1 + photos.length) % photos.length);
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [editing, index, photos.length, onClose, onIndex]);

  async function download() {
    // A failed link used to do nothing at all; now it says so.
    try {
      window.location.href = await getVehicleDocUrl(photo.id, true);
    } catch {
      alert("Couldn't get the photo to download. Try again.");
    }
  }

  const btn = "px-3 py-2 rounded-lg text-sm font-medium bg-white/10 text-white hover:bg-white/20 disabled:opacity-50";
  return (
    <div className="fixed inset-0 z-[80] bg-black/90 flex flex-col" onClick={onClose}>
      <div className="flex items-center justify-between px-4 py-3 text-white" onClick={(e) => e.stopPropagation()}>
        <span className="text-sm text-white/70">{index + 1} of {photos.length}</span>
        <button type="button" onClick={onClose} className="p-2 rounded-lg hover:bg-white/10" aria-label="Close">
          <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" /></svg>
        </button>
      </div>

      <div className="relative flex-1 min-h-0 flex items-center justify-center px-2" onClick={(e) => e.stopPropagation()}>
        {photo.url && (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={photo.url} alt={photo.title} className="max-h-full max-w-full object-contain rounded-lg" />
        )}
        {photos.length > 1 && (
          <>
            <button type="button" onClick={() => onIndex((index - 1 + photos.length) % photos.length)} className="absolute left-2 sm:left-4 p-3 rounded-full bg-black/50 text-white hover:bg-black/70" aria-label="Previous">
              <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M15 19l-7-7 7-7" /></svg>
            </button>
            <button type="button" onClick={() => onIndex((index + 1) % photos.length)} className="absolute right-2 sm:right-4 p-3 rounded-full bg-black/50 text-white hover:bg-black/70" aria-label="Next">
              <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M9 5l7 7-7 7" /></svg>
            </button>
          </>
        )}
      </div>

      <div className="px-4 py-4 space-y-3" onClick={(e) => e.stopPropagation()}>
        {editing ? (
          <form
            className="flex gap-2 max-w-xl mx-auto"
            onSubmit={(e) => { e.preventDefault(); act(() => renameVehicleDoc(photo.id, caption), () => setEditing(false)); }}
          >
            <input autoFocus value={caption} onChange={(e) => setCaption(e.target.value)} placeholder="Caption, e.g. Front, left side" className={INPUT} />
            <button type="submit" disabled={pending} className={BTN}>Save</button>
            <button type="button" onClick={() => { setCaption(photo.title); setEditing(false); }} className="px-3 text-sm text-white/70">Cancel</button>
          </form>
        ) : (
          <p className="text-center text-white text-sm">{photo.title}</p>
        )}
        <div className="flex flex-wrap justify-center gap-2">
          {!editing && <button type="button" className={btn} onClick={() => { setCaption(photo.title); setEditing(true); }}>✏️ Edit caption</button>}
          <button type="button" className={btn} disabled={pending} onClick={() => act(() => setCoverPhoto(vehicleId, isCover ? null : photo.id))}>
            {isCover ? "★ On the card — remove" : "☆ Use on the card"}
          </button>
          <button type="button" className={btn} onClick={download}>⬇️ Download</button>
          <button
            type="button"
            className={`${btn} text-red-300`}
            disabled={pending}
            onClick={() => {
              if (!confirm("Delete this picture? This can't be undone.")) return;
              act(() => deleteVehicleDoc(photo.id), () => (photos.length <= 1 ? onClose() : onIndex(Math.max(0, index - 1))));
            }}
          >
            🗑 Delete
          </button>
        </div>
        <div className="max-w-xl mx-auto"><ErrorText error={error} /></div>
      </div>
    </div>
  );
}

export function PhotosTab({ vehicleId, photos, photoUrl }: { vehicleId: string; photos: VehiclePhoto[]; photoUrl: string | null }) {
  const router = useRouter();
  const { error, setError } = useAct();
  const [uploading, setUploading] = useState<string | null>(null);
  const [open, setOpen] = useState<number | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const coverId = photoUrl?.startsWith(PHOTO_REF) ? photoUrl.slice(PHOTO_REF.length) : null;

  async function onFiles(files: FileList | null) {
    const list = Array.from(files ?? []);
    if (list.length === 0) return;
    setError(null);
    const failed: string[] = [];
    for (const [i, file] of list.entries()) {
      setUploading(list.length > 1 ? `Uploading ${i + 1} of ${list.length}…` : "Uploading…");
      try {
        const jpeg = await toJpeg(file);
        // "3 - Driver side.jpg" → caption "Driver side"; a camera name like IMG_2803 stays as is.
        const title = file.name.replace(/\.[^.]+$/, "").replace(/^\d+\s*[-–]\s*/, "");
        await uploadVehicleFile({ vehicleId, file: jpeg, category: "photo", title, expiresOn: null, serviceId: null });
      } catch {
        failed.push(file.name);
      }
    }
    setUploading(null);
    if (inputRef.current) inputRef.current.value = "";
    if (failed.length) {
      setError(
        `Couldn't add ${failed.join(", ")}. iPhone .HEIC pictures only open in Safari — upload from the iPhone or Safari, or export them as JPEG first.`,
      );
    }
    router.refresh();
  }

  return (
    <div className="space-y-4">
      <Section
        title={`Pictures (${photos.length})`}
        right={
          <button type="button" disabled={!!uploading} onClick={() => inputRef.current?.click()} className={BTN}>
            {uploading ?? "+ Add pictures"}
          </button>
        }
      >
        <input ref={inputRef} type="file" accept="image/*" multiple className="hidden" onChange={(e) => onFiles(e.target.files)} />
        <ErrorText error={error} />
        {photos.length === 0 ? (
          <button
            type="button"
            onClick={() => inputRef.current?.click()}
            className="w-full py-12 rounded-xl border-2 border-dashed border-border text-sm text-muted hover:bg-surface"
          >
            No pictures yet — tap to add some
          </button>
        ) : (
          <div className={`grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-2 ${error ? "mt-3" : ""}`}>
            {photos.map((p, i) => (
              <button
                key={p.id}
                type="button"
                onClick={() => setOpen(i)}
                className="group relative aspect-[4/3] rounded-xl overflow-hidden bg-surface focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
              >
                {p.url && (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={p.url} alt={p.title} loading="lazy" className="absolute inset-0 w-full h-full object-cover transition-transform group-hover:scale-105" />
                )}
                {coverId === p.id && (
                  <span className="absolute top-2 left-2 text-[10px] font-semibold px-2 py-0.5 rounded-full bg-white/90 text-gray-800">★ On card</span>
                )}
                <span className="absolute inset-x-0 bottom-0 px-2 py-1.5 text-left text-[11px] text-white bg-gradient-to-t from-black/70 to-transparent truncate">
                  {p.title}
                </span>
              </button>
            ))}
          </div>
        )}
        <p className="text-[11px] text-faint mt-3">Tap a picture to see it big, edit its caption, put it on the car&apos;s card, download or delete it.</p>
      </Section>

      {open != null && photos[open] && (
        <Viewer
          key={photos[open].id}
          photos={photos}
          index={open}
          coverId={coverId}
          vehicleId={vehicleId}
          onIndex={setOpen}
          onClose={() => setOpen(null)}
        />
      )}
    </div>
  );
}
