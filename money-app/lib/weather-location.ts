// Where the Today tab's weather is for. Kept in cookies, like the app's other
// display preferences, so it applies on the device you set it on.
//
//   wx_place — a place you picked in Settings (zip or city). Wins when set.
//   wx_here  — this device's own location, saved by the Today tab after the
//              phone shares it. Used when no place is picked.
// With neither, the weather falls back to the network's location.

export const WX_PLACE_COOKIE = "wx_place";
export const WX_HERE_COOKIE = "wx_here";

export type WeatherSpot = { lat: number; lon: number; label: string | null };

/** "34.14,-118.25,Glendale" ⇄ spot. Labels never contain commas we keep. */
export function encodeSpot(s: WeatherSpot): string {
  return [s.lat.toFixed(3), s.lon.toFixed(3), (s.label ?? "").replace(/,/g, " ").trim()].join(",");
}

export function decodeSpot(raw: string | undefined | null): WeatherSpot | null {
  if (!raw) return null;
  let v = raw;
  try {
    v = decodeURIComponent(raw);
  } catch {}
  const [a, b, ...rest] = v.split(",");
  const lat = Number(a);
  const lon = Number(b);
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
  const label = rest.join(",").trim();
  return { lat, lon, label: label || null };
}

/** Rough distance in km — enough to tell "moved across town" from GPS jitter. */
export function kmBetween(a: { lat: number; lon: number }, b: { lat: number; lon: number }): number {
  const rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad;
  const dLon = (b.lon - a.lon) * rad;
  const x = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLon / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(x));
}
