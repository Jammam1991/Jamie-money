"use client";

import { useEffect, useState } from "react";

// Shared recharts theme so every chart reads on the dark surfaces and uses
// consistent series colors. These are literal dark hex (recharts SVG props
// don't reliably resolve CSS `var()`), kept in sync with app/globals.css.

export const GRID = "#232c39";       // CartesianGrid stroke (was #f1f5f9/#e2e8f0)
export const AXIS = "#2d3848";       // axis line stroke
export const AXIS_LABEL = "#94a3b8"; // axis tick label fill

export const POS = "#34d399";        // income / positive series
export const NEG = "#f87171";        // expense / negative series
export const WARN = "#fbbf24";       // warning / amber series

/** Categorical palette for multi-series charts. */
export const SERIES = ["#22c55e", "#3b82f6", "#a855f7", "#fbbf24", "#f87171", "#06b6d4"];

/** Standard tooltip styling for <Tooltip contentStyle={TOOLTIP} />. */
export const TOOLTIP = {
  background: "#161c25",
  border: "1px solid #232c39",
  color: "#e6edf3",
  borderRadius: 12,
} as const;

/**
 * The active mode accent (green/blue/purple) as a hex string, read from the
 * `--accent` CSS variable so a chart on a business page draws blue without the
 * caller knowing the mode. Falls back to personal green during SSR.
 */
export function useAccentColor(): string {
  const [accent, setAccent] = useState("#22c55e");
  useEffect(() => {
    const v = getComputedStyle(document.documentElement)
      .getPropertyValue("--accent")
      .trim();
    if (v) setAccent(v);
  }, []);
  return accent;
}
