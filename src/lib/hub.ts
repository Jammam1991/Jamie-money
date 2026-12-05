// ── The card look, shared by Home, Future Plan and the page headers ──────────
// Borrowed from Money App's card Overview (Chris, 2026-12-05: "redesign Jamie's
// app to kind of look like this style… I love how the pop-ups happen"). A page
// shows small coloured cards that each answer one question; tapping one opens
// its details in a panel that slides up over the page.
//
// A card never works anything out. It shows a number the page already has, so
// it can't disagree with the page it opens.
//
// Kept in a plain module (no "use client") so server pages, the header and the
// nav can all read the same colours.

import type { PageKey } from "./pages";

export type HubTone =
  | "mint"
  | "coral"
  | "grape"
  | "sky"
  | "sun"
  | "tangerine"
  | "ocean"
  | "pink"
  | "lime"
  | "teal"
  | "indigo"
  | "stone";

// Literal class strings so Tailwind sees every one of them.
export const TONES: Record<
  HubTone,
  {
    /** The small card's soft gradient and border. */
    card: string;
    /** The solid icon square. */
    chip: string;
    /** The uppercase title over the number. */
    label: string;
    /** Meter and bar fill. */
    bar: string;
    /** A pale wash behind a row's bar. */
    soft: string;
    /** The circle peeking out of the card's corner. */
    blob: string;
    /** The pop-up's header and the page header band. */
    head: string;
    /** The same colour as a plain value, for inline styles (nav, menu). */
    hex: string;
  }
> = {
  mint: {
    card: "from-emerald-50 to-white border-emerald-200/80",
    chip: "bg-emerald-500",
    label: "text-emerald-700",
    bar: "bg-emerald-400",
    soft: "bg-emerald-100",
    blob: "bg-emerald-200/50",
    head: "from-emerald-600 to-teal-700",
    hex: "#059669",
  },
  coral: {
    card: "from-rose-50 to-white border-rose-200/80",
    chip: "bg-rose-500",
    label: "text-rose-700",
    bar: "bg-rose-400",
    soft: "bg-rose-100",
    blob: "bg-rose-200/50",
    head: "from-rose-600 to-red-700",
    hex: "#e11d48",
  },
  grape: {
    card: "from-violet-50 to-white border-violet-200/80",
    chip: "bg-violet-500",
    label: "text-violet-700",
    bar: "bg-violet-400",
    soft: "bg-violet-100",
    blob: "bg-violet-200/50",
    head: "from-violet-600 to-purple-800",
    hex: "#7c3aed",
  },
  sky: {
    card: "from-sky-50 to-white border-sky-200/80",
    chip: "bg-sky-500",
    label: "text-sky-700",
    bar: "bg-sky-400",
    soft: "bg-sky-100",
    blob: "bg-sky-200/50",
    head: "from-sky-600 to-blue-700",
    hex: "#0284c7",
  },
  sun: {
    card: "from-amber-50 to-white border-amber-200/80",
    chip: "bg-amber-500",
    label: "text-amber-700",
    bar: "bg-amber-400",
    soft: "bg-amber-100",
    blob: "bg-amber-200/60",
    head: "from-amber-600 to-orange-700",
    hex: "#d97706",
  },
  tangerine: {
    card: "from-orange-50 to-white border-orange-200/80",
    chip: "bg-orange-500",
    label: "text-orange-700",
    bar: "bg-orange-400",
    soft: "bg-orange-100",
    blob: "bg-orange-200/50",
    head: "from-orange-600 to-red-700",
    hex: "#ea580c",
  },
  ocean: {
    card: "from-blue-50 to-white border-blue-200/80",
    chip: "bg-blue-600",
    label: "text-blue-700",
    bar: "bg-blue-400",
    soft: "bg-blue-100",
    blob: "bg-blue-200/50",
    head: "from-blue-600 to-indigo-800",
    hex: "#2563eb",
  },
  pink: {
    card: "from-pink-50 to-white border-pink-200/80",
    chip: "bg-pink-500",
    label: "text-pink-700",
    bar: "bg-pink-400",
    soft: "bg-pink-100",
    blob: "bg-pink-200/50",
    head: "from-pink-600 to-fuchsia-700",
    hex: "#db2777",
  },
  lime: {
    card: "from-lime-50 to-white border-lime-200/80",
    chip: "bg-lime-600",
    label: "text-lime-800",
    bar: "bg-lime-500",
    soft: "bg-lime-100",
    blob: "bg-lime-200/60",
    head: "from-lime-600 to-green-700",
    hex: "#65a30d",
  },
  teal: {
    card: "from-teal-50 to-white border-teal-200/80",
    chip: "bg-teal-500",
    label: "text-teal-700",
    bar: "bg-teal-400",
    soft: "bg-teal-100",
    blob: "bg-teal-200/50",
    head: "from-teal-600 to-cyan-800",
    hex: "#0d9488",
  },
  indigo: {
    card: "from-indigo-50 to-white border-indigo-200/80",
    chip: "bg-indigo-500",
    label: "text-indigo-700",
    bar: "bg-indigo-400",
    soft: "bg-indigo-100",
    blob: "bg-indigo-200/50",
    head: "from-indigo-600 to-violet-800",
    hex: "#4f46e5",
  },
  stone: {
    card: "from-stone-100 to-white border-stone-200",
    chip: "bg-stone-600",
    label: "text-stone-700",
    bar: "bg-stone-400",
    soft: "bg-stone-200/70",
    blob: "bg-stone-200/60",
    head: "from-stone-600 to-stone-800",
    hex: "#57534e",
  },
};

// Every page's colour, so its header band, its menu row and its tab all match
// the card that opens it on Home.
export const PAGE_TONES: Record<PageKey, HubTone> = {
  home: "mint",
  cash: "mint",
  bills: "tangerine",
  debt: "coral",
  owes: "coral",
  "future-plan": "teal",
  compare: "ocean",
  projects: "pink",
  legal: "stone",
  "job-vs-business": "ocean",
  career: "ocean",
  "credit-report": "indigo",
  "home-buying": "sun",
  cars: "sky",
  "business-finances": "sun",
  "tax-center": "lime",
  "gym-story": "tangerine",
  "gym-lease": "sun",
  "big-picture": "grape",
  "money-story": "grape",
  story: "grape",
  divorce: "coral",
  retirement: "mint",
  "married-vs-divorce": "pink",
};

export function pageTone(key: string | undefined): HubTone {
  return (key && PAGE_TONES[key as PageKey]) || "stone";
}

/** A small picture under a card's number. Every value is already computed by
 *  the page; the card only draws it. */
export type HubVisual =
  /** A fill bar, 0–100 — e.g. how much of this month's bills are paid. */
  | { kind: "meter"; pct: number; caption?: string }
  /** Up to three short rows with a bar each — e.g. owe / own / divorce. */
  | { kind: "rows"; rows: { label: string; value: string; pct: number }[] }
  /** Emoji or initials in coloured dots with a short caption. */
  | { kind: "dots"; names: string[]; caption?: string };

/** Whole dollars: "$12,345", "−$1,234". `signed` adds "+" to positives.
 *  A million or more shortens to "$1.23M" so it fits a phone card. */
export function hubMoney(n: number, opts: { signed?: boolean } = {}): string {
  const abs = Math.abs(n);
  if (Math.round(abs) === 0) return "$0";
  const body =
    abs >= 1_000_000
      ? `$${(abs / 1_000_000).toFixed(abs >= 10_000_000 ? 1 : 2)}M`
      : `$${Math.round(abs).toLocaleString("en-US")}`;
  if (n < 0) return `−${body}`;
  return opts.signed ? `+${body}` : body;
}
