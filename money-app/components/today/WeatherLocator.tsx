"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { decodeSpot, encodeSpot, kmBetween, WX_HERE_COOKIE, type WeatherSpot } from "@/lib/weather-location";

// Puts the Today weather where the phone actually is. Asks for the location
// (the phone shows its own permission prompt the first time), saves it in a
// cookie the server reads, and refreshes the page only when that changes the
// answer — a first fix, or a move of more than a few km. Draws nothing.
//
// Skipped while a place is picked in Settings. A "no" is remembered for a week
// so the prompt doesn't come back on every visit; until then the weather uses
// the network's location.

const CHECK_EVERY_MS = 10 * 60 * 1000;
const DENIED_FOR_MS = 7 * 24 * 60 * 60 * 1000;
const MOVED_KM = 3;

function readCookie(name: string): string | null {
  const m = document.cookie.match(new RegExp(`(?:^|; )${name}=([^;]*)`));
  return m ? m[1] : null;
}

function store(key: string, value?: string): string | null {
  try {
    if (value === undefined) return localStorage.getItem(key);
    localStorage.setItem(key, value);
  } catch {}
  return null;
}

async function placeName(lat: number, lon: number): Promise<string | null> {
  try {
    const res = await fetch(
      `https://api.bigdatacloud.net/data/reverse-geocode-client?latitude=${lat}&longitude=${lon}&localityLanguage=en`,
      { signal: AbortSignal.timeout(4000) },
    );
    if (!res.ok) return null;
    const j = (await res.json()) as { city?: string; locality?: string };
    return j.city || j.locality || null;
  } catch {
    return null;
  }
}

export function WeatherLocator() {
  const router = useRouter();

  useEffect(() => {
    if (typeof navigator === "undefined" || !navigator.geolocation) return;
    const now = Date.now();
    const denied = Number(store("wx_denied_at") ?? 0);
    if (denied && now - denied < DENIED_FOR_MS) return;
    const last = Number(store("wx_checked_at") ?? 0);
    const saved = decodeSpot(readCookie(WX_HERE_COOKIE));
    if (saved && now - last < CHECK_EVERY_MS) return;

    let cancelled = false;
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        store("wx_checked_at", String(Date.now()));
        const here = { lat: pos.coords.latitude, lon: pos.coords.longitude };
        if (saved && saved.label && kmBetween(saved, here) < MOVED_KM) return;
        const label = await placeName(here.lat, here.lon);
        if (cancelled) return;
        const spot: WeatherSpot = { ...here, label };
        document.cookie = `${WX_HERE_COOKIE}=${encodeURIComponent(encodeSpot(spot))}; path=/; max-age=${60 * 60 * 24 * 30}; samesite=lax`;
        router.refresh();
      },
      (err) => {
        if (err.code === err.PERMISSION_DENIED) store("wx_denied_at", String(Date.now()));
      },
      { maximumAge: 15 * 60 * 1000, timeout: 10_000, enableHighAccuracy: false },
    );
    return () => {
      cancelled = true;
    };
  }, [router]);

  return null;
}
