// Shapes and helpers for the card Overview (components/overview/OverviewHub.tsx).
//
// The three overview pages (/personal, /business, /global) each hand the hub
// the same things: one big "how's the month going" hero, a handful of small
// coloured cards that each answer one question, and the detailed sections the
// page has always built. A card never computes anything — it shows a number the
// page already worked out, and tapping it opens the page's existing detailed
// section(s) for that topic. So the cards can't disagree with the details.
//
// Kept in a plain module (no "use client") so server pages can call the money
// helpers below while they build their cards.

import type { ReactNode } from "react";

export type OverviewTone =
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

export type OverviewIcon =
  | "bell"
  | "card"
  | "bag"
  | "calendar"
  | "chart"
  | "trend"
  | "scale"
  | "home"
  | "users"
  | "bolt"
  | "cash"
  | "list"
  | "grid"
  | "star"
  | "building"
  | "pie"
  | "doc"
  | "link"
  | "wallet"
  | "swap"
  | "heart"
  | "check"
  | "receipt"
  | "bookmark"
  | "folder";

/** A small picture under a card's number. Every value is already computed by
 *  the page; the hub only draws it. */
export type OverviewVisual =
  /** Little bars, oldest first — e.g. six months of profit. Negative bars
   *  hang below the line in red. */
  | { kind: "bars"; values: number[]; labels?: string[] }
  /** A fill bar, 0–100 — e.g. how much of the credit limit is used. */
  | { kind: "meter"; pct: number; caption?: string }
  /** Up to three short rows with a bar each — e.g. top spending categories. */
  | { kind: "rows"; rows: { label: string; value: string; pct: number }[] }
  /** Initials in coloured dots with a short caption — e.g. recent payees. */
  | { kind: "dots"; names: string[]; caption?: string }
  /** Up to four short lines: a "when" column, the thing, an optional amount —
   *  e.g. the rest of today's schedule, or the bills coming out. */
  | { kind: "list"; items: OverviewListItem[]; more?: string };

export type OverviewListItem = {
  /** Short, in the card's colour: "7 PM", "Today", "Late". */
  when?: string;
  label: string;
  /** Right-aligned, e.g. an amount. */
  end?: string;
  /** "dim" for done, "neg" for late (red "when"). */
  tone?: "dim" | "neg";
  /** A small coloured dot before the label (whose it is). */
  dot?: string;
};

/** One of the page's existing detailed sections, as it used to sit in the
 *  draggable dashboard. */
export type OverviewSection = {
  id: string;
  label: string;
  node: ReactNode;
};

export type OverviewCard = {
  /** Also the hash the detail opens under: `#ov-<id>`. */
  id: string;
  title: string;
  tone: OverviewTone;
  icon: OverviewIcon;
  /** The big number, already formatted (use `ovMoney`). A node is allowed for
   *  a figure that streams in on its own (wrap it in Suspense). */
  value: ReactNode;
  /** Colour of the big number. Default "plain". */
  valueTone?: "pos" | "neg" | "plain";
  /** One short line under the number, in plain words. */
  sub?: ReactNode;
  visual?: OverviewVisual;
  /** Section ids (from the page's `sections`) to open when the card is tapped,
   *  in this order. Ids the page didn't build this time are skipped. */
  show?: string[];
  /** Extra detail shown above the sections. */
  detail?: ReactNode;
  /** A full page for this topic, linked at the bottom of the detail. */
  href?: string;
  hrefLabel?: string;
  /** Which heading the card sits under. */
  group: string;
  /** Takes two columns on wider screens. */
  wide?: boolean;
};

export type OverviewHero = {
  /** The bottom line: positive = money left over. */
  value: number;
  /** "This Month", "Last Month"… */
  periodLabel: string;
  daysLeft?: number | null;
  /** Plain words under the big number, by its sign. */
  aheadSentence?: string;
  behindSentence?: string;
  income: number;
  out: number;
  incomeLabel?: string;
  outLabel?: string;
  /** Optional little trend under the in/out bars, oldest first. */
  trend?: { label: string; value: number }[];
  trendCaption?: string;
  /** What opens when the hero is tapped. */
  show?: string[];
  detail?: ReactNode;
  href?: string;
  hrefLabel?: string;
};

export type OverviewAlerts = {
  count: number;
  /** The first few alert titles, shown in the banner. */
  titles: string[];
  /** Section ids to open — normally ["alerts"]. */
  show?: string[];
  detail?: ReactNode;
};

/** A heading over a set of cards. `hint` is one plain line on what's under
 *  it; `icon` and `tone` give the heading its coloured badge. */
export type OverviewGroup = { id: string; label: string; hint?: string; icon?: OverviewIcon; tone?: OverviewTone };

/** Whole dollars: "$12,345", "−$1,234". `signed` adds "+" to positives.
 *  A million or more shortens to "$1.23M" so it fits a phone card. */
export function ovMoney(n: number, opts: { signed?: boolean } = {}): string {
  const abs = Math.abs(n);
  const body =
    abs >= 1_000_000
      ? `$${(abs / 1_000_000).toFixed(abs >= 10_000_000 ? 1 : 2)}M`
      : `$${Math.round(abs).toLocaleString("en-US")}`;
  if (Math.round(abs) === 0) return "$0";
  if (n < 0) return `−${body}`;
  return opts.signed ? `+${body}` : body;
}

/** "pos" for money in / good news, "neg" for money out / bad news. */
export function ovTone(n: number): "pos" | "neg" | "plain" {
  if (Math.round(n) === 0) return "plain";
  return n > 0 ? "pos" : "neg";
}

/** Short month label for a "YYYY-MM" key or a date: "Jul". */
export function ovMonthLabel(key: string): string {
  const m = Number(key.slice(5, 7));
  return ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][m - 1] ?? key;
}
