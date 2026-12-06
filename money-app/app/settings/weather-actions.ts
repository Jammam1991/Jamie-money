"use server";

import { cookies } from "next/headers";
import { revalidatePath } from "next/cache";
import { encodeSpot, WX_PLACE_COOKIE, type WeatherSpot } from "@/lib/weather-location";

const ONE_YEAR = 60 * 60 * 24 * 365;

/** A US zip (zippopotam.us) or a city name (Open-Meteo's geocoder) → a spot. */
async function lookUp(query: string): Promise<WeatherSpot | null> {
  const zip = query.match(/^\s*(\d{5})(?:-\d{4})?\s*$/)?.[1];
  if (zip) {
    const res = await fetch(`https://api.zippopotam.us/us/${zip}`, { signal: AbortSignal.timeout(5000), cache: "no-store" });
    if (!res.ok) return null;
    const j = (await res.json()) as { places?: { "place name": string; "state abbreviation": string; latitude: string; longitude: string }[] };
    const p = j.places?.[0];
    if (!p) return null;
    return { lat: Number(p.latitude), lon: Number(p.longitude), label: `${p["place name"]}, ${p["state abbreviation"]}` };
  }
  // "Glendale, CA" → search "Glendale", prefer a result in that state.
  const [name, region] = query.split(",").map((x) => x.trim());
  if (!name) return null;
  const res = await fetch(
    `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(name)}&count=10&language=en&format=json`,
    { signal: AbortSignal.timeout(5000), cache: "no-store" },
  );
  if (!res.ok) return null;
  const j = (await res.json()) as { results?: { name: string; latitude: number; longitude: number; admin1?: string; country_code?: string }[] };
  const results = j.results ?? [];
  const r = region
    ? results.find((x) => x.admin1?.toLowerCase().startsWith(region.toLowerCase()) || stateCode(x.admin1) === region.toUpperCase()) ?? results[0]
    : results.find((x) => x.country_code === "US") ?? results[0];
  if (!r) return null;
  const st = stateCode(r.admin1);
  return { lat: r.latitude, lon: r.longitude, label: st ? `${r.name}, ${st}` : r.name };
}

const STATES: Record<string, string> = {
  Alabama: "AL", Alaska: "AK", Arizona: "AZ", Arkansas: "AR", California: "CA", Colorado: "CO", Connecticut: "CT", Delaware: "DE",
  Florida: "FL", Georgia: "GA", Hawaii: "HI", Idaho: "ID", Illinois: "IL", Indiana: "IN", Iowa: "IA", Kansas: "KS", Kentucky: "KY",
  Louisiana: "LA", Maine: "ME", Maryland: "MD", Massachusetts: "MA", Michigan: "MI", Minnesota: "MN", Mississippi: "MS", Missouri: "MO",
  Montana: "MT", Nebraska: "NE", Nevada: "NV", "New Hampshire": "NH", "New Jersey": "NJ", "New Mexico": "NM", "New York": "NY",
  "North Carolina": "NC", "North Dakota": "ND", Ohio: "OH", Oklahoma: "OK", Oregon: "OR", Pennsylvania: "PA", "Rhode Island": "RI",
  "South Carolina": "SC", "South Dakota": "SD", Tennessee: "TN", Texas: "TX", Utah: "UT", Vermont: "VT", Virginia: "VA",
  Washington: "WA", "West Virginia": "WV", Wisconsin: "WI", Wyoming: "WY", "District of Columbia": "DC",
};
function stateCode(admin1: string | undefined): string | null {
  return admin1 ? STATES[admin1] ?? null : null;
}

/** Pin the weather to a zip code or city. */
export async function setWeatherPlace(query: string): Promise<{ ok: true; label: string } | { ok: false; message: string }> {
  const q = query.trim().slice(0, 80);
  if (!q) return { ok: false, message: "Type a zip code or a city." };
  let spot: WeatherSpot | null = null;
  try {
    spot = await lookUp(q);
  } catch {
    return { ok: false, message: "Couldn't look that up right now. Try again in a minute." };
  }
  if (!spot) return { ok: false, message: `Couldn't find "${q}". Try a 5-digit zip or "City, ST".` };
  const store = await cookies();
  store.set(WX_PLACE_COOKIE, encodeSpot(spot), { path: "/", maxAge: ONE_YEAR, sameSite: "lax" });
  revalidatePath("/", "layout");
  return { ok: true, label: spot.label ?? q };
}

/** Go back to following the phone's location. */
export async function clearWeatherPlace(): Promise<void> {
  const store = await cookies();
  store.delete(WX_PLACE_COOKIE);
  revalidatePath("/", "layout");
}
