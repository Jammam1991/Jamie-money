"use client";

import { useState, useTransition } from "react";
import Image from "next/image";
import { useRouter } from "next/navigation";
import { CUTOUT_PREFIX, VEHICLE_COLORS, vehicleColor, vehiclePhoto, type Vehicle, type VehiclePerson } from "@/lib/vehicles";
import { setVehicleColor } from "./actions";

export const PERSON_LABELS: Record<VehiclePerson, string> = {
  chris: "CM",
  jamie: "JM",
  joint: "Joint",
  lennon: "LC",
};

export const PERSON_BADGE: Record<VehiclePerson, string> = {
  chris: "text-pos",
  jamie: "text-accent",
  joint: "text-purple-800",
  lennon: "text-warn",
};

/**
 * The car on a band of its colour. Built-in pictures are cut-outs (just the
 * car), shown whole under a soft spotlight so a black car on black or a white
 * car on white still stands out. A pasted photo link fills the band. No photo
 * → a plain silhouette.
 */
export function CarPhoto({
  vehicle,
  className = "",
  carArea = "inset-x-5 top-9 bottom-4",
  children,
}: {
  vehicle: Pick<Vehicle, "photo_url" | "photo_src" | "make" | "model" | "name" | "color">;
  className?: string;
  /** Where a cut-out car sits inside the band (leaves room for badges / text). */
  carArea?: string;
  children?: React.ReactNode;
}) {
  const color = vehicleColor(vehicle.color);
  const src = vehiclePhoto(vehicle);
  const [failed, setFailed] = useState(false);
  const cutout = !!src && src.startsWith(CUTOUT_PREFIX);
  const spotlight = color.dark
    ? "radial-gradient(ellipse 70% 65% at 50% 62%, rgba(255,255,255,0.55), rgba(255,255,255,0) 72%)"
    : "radial-gradient(ellipse 70% 65% at 50% 62%, rgba(255,255,255,0.9), rgba(0,0,0,0.14) 100%)";

  return (
    <div
      className={`relative overflow-hidden ${className}`}
      style={{ background: `${cutout ? `${spotlight}, ` : ""}linear-gradient(160deg, ${color.hex}, ${color.hex}d9)` }}
    >
      {src && !failed && cutout ? (
        <div className={`absolute ${carArea}`}>
          <Image
            src={src}
            alt={vehicle.name}
            fill
            sizes="(max-width: 640px) 90vw, 420px"
            onError={() => setFailed(true)}
            className="object-contain drop-shadow-[0_14px_12px_rgba(0,0,0,0.35)]"
          />
        </div>
      ) : src && !failed ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={src} alt={vehicle.name} loading="lazy" onError={() => setFailed(true)} className="absolute inset-0 w-full h-full object-cover" />
      ) : (
        <svg viewBox="0 0 64 32" className={`absolute inset-0 m-auto w-1/2 h-1/2 ${color.dark ? "text-white/70" : "text-black/40"}`} fill="currentColor">
          <path d="M6 22c0-3 1-5 4-6l8-6c2-1 4-2 7-2h12c3 0 5 1 7 3l6 5c4 0 8 2 8 6v2c0 1-1 2-2 2h-3a5 5 0 0 1-10 0H23a5 5 0 0 1-10 0H8c-1 0-2-1-2-2z" />
        </svg>
      )}
      <div className="absolute inset-x-0 bottom-0 h-1.5" style={{ background: color.hex }} />
      {children}
    </div>
  );
}

/** Round swatch button that opens the colour choices. Safe inside a card link. */
export function ColorPicker({ vehicleId, color }: { vehicleId: string; color: string | null }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const current = vehicleColor(color);

  function stop(e: React.MouseEvent) {
    e.preventDefault();
    e.stopPropagation();
  }

  function pick(e: React.MouseEvent, key: string) {
    stop(e);
    setError(null);
    startTransition(async () => {
      const res = await setVehicleColor(vehicleId, key);
      if (res.error) { setError(res.error); return; }
      setOpen(false);
      router.refresh();
    });
  }

  return (
    <div className="relative" onClick={stop}>
      <button
        type="button"
        onClick={(e) => { stop(e); setOpen((o) => !o); }}
        title="Change card colour"
        aria-label="Change card colour"
        className="flex items-center gap-1 rounded-full bg-white/90 pl-1 pr-2 py-1 text-[10px] font-semibold text-gray-700 shadow hover:bg-white"
      >
        <span className="w-4 h-4 rounded-full border border-black/10" style={{ background: current.hex }} />
        Colour
      </button>
      {open && (
        <div className="absolute right-0 mt-1 z-20 w-44 rounded-xl bg-card border border-border shadow-xl p-2">
          <div className="grid grid-cols-4 gap-2">
            {VEHICLE_COLORS.map((c) => (
              <button
                key={c.key}
                type="button"
                disabled={pending}
                onClick={(e) => pick(e, c.key)}
                title={c.label}
                className={`w-8 h-8 rounded-full border border-border ${c.key === color ? "ring-2 ring-blue-500 ring-offset-2" : ""}`}
                style={{ background: c.hex }}
              />
            ))}
          </div>
          {error && <p className="text-[11px] text-neg mt-2">{error}</p>}
        </div>
      )}
    </div>
  );
}

export function SetupNotice() {
  return (
    <div className="rounded-xl border border-blue-300 bg-blue-50 dark:bg-blue-950/30 px-4 py-3 text-sm text-blue-900 dark:text-blue-200">
      One-time setup needed for colours, selling, documents, service and reminders: paste
      <code className="mx-1 px-1 rounded bg-white/70 dark:bg-black/30">supabase/vehicle_details.sql</code>
      into the Supabase SQL editor and run it.
    </div>
  );
}
