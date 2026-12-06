"use client";

import { useState, useTransition } from "react";
import { clearWeatherPlace, setWeatherPlace } from "@/app/settings/weather-actions";

// Settings → General → Weather location: follow the phone (default), or pin
// the Today tab's weather to a zip code or city.

export function WeatherLocationPanel({ pinned }: { pinned: string | null }) {
  const [current, setCurrent] = useState<string | null>(pinned);
  const [mode, setMode] = useState<"here" | "place">(pinned ? "place" : "here");
  const [query, setQuery] = useState("");
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();

  function useHere() {
    setMode("here");
    setMessage(null);
    if (!current) return;
    start(async () => {
      await clearWeatherPlace();
      setCurrent(null);
      setMessage({ ok: true, text: "Weather now follows your current location." });
    });
  }

  function save(e: React.FormEvent) {
    e.preventDefault();
    setMessage(null);
    start(async () => {
      const r = await setWeatherPlace(query);
      if (r.ok) {
        setCurrent(r.label);
        setQuery("");
        setMessage({ ok: true, text: `Weather set to ${r.label}.` });
      } else {
        setMessage({ ok: false, text: r.message });
      }
    });
  }

  const radio = "mt-0.5 shrink-0";
  return (
    <div className="px-5 py-4 space-y-3">
      <label className="flex items-start gap-3 cursor-pointer">
        <input type="radio" name="wx" className={radio} checked={mode === "here"} onChange={useHere} disabled={pending} />
        <span>
          <span className="block text-sm font-medium text-foreground">My current location</span>
          <span className="block text-xs text-muted">Uses your phone&apos;s location when you allow it, otherwise your network&apos;s.</span>
        </span>
      </label>
      <label className="flex items-start gap-3 cursor-pointer">
        <input type="radio" name="wx" className={radio} checked={mode === "place"} onChange={() => { setMode("place"); setMessage(null); }} disabled={pending} />
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-medium text-foreground">
            A set place{current ? <span className="text-muted font-normal"> · {current}</span> : null}
          </span>
          <span className="block text-xs text-muted">A zip code or a city, like 91206 or &quot;Glendale, CA&quot;.</span>
        </span>
      </label>
      {mode === "place" && (
        <form onSubmit={save} className="flex gap-2 pl-7">
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={current ?? "Zip code or city"}
            inputMode="text"
            autoComplete="off"
            autoCapitalize="words"
            className="min-w-0 flex-1 rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground"
          />
          <button
            type="submit"
            disabled={pending || !query.trim()}
            className="shrink-0 rounded-lg bg-accent px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
          >
            {pending ? "Saving…" : "Save"}
          </button>
        </form>
      )}
      {message && <p className={`text-xs pl-7 ${message.ok ? "text-pos" : "text-neg"}`}>{message.text}</p>}
    </div>
  );
}
