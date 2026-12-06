import type { CSSProperties } from "react";

// A card washed with a hint of one colour — same recipe as the summary tiles.
const mix = (c: string, pct: number) => `color-mix(in srgb, ${c} ${pct}%, var(--card))`;

export const SOFT_AMBER = "var(--warn)";
export const SOFT_GREEN = "var(--accent)";
export const SOFT_BLUE = "#3b6ea5";

export function softCard(color: string): CSSProperties {
  return { background: `linear-gradient(135deg, ${mix(color, 15)}, ${mix(color, 4)})`, border: `1px solid ${mix(color, 22)}` };
}

// One colour per side, for telling to-dos apart where every side shows at once.
// Fixed hexes (not --accent), since --accent itself changes with the side.
export const SIDE_GREEN = "#2f6f4e";
export const SIDE_BROWN = "#8b5a2b";
export const SIDE_BLUE = SOFT_BLUE;
const SIDE_COLOR = { personal: SIDE_GREEN, jamie: SIDE_BROWN, business: SIDE_BLUE } as const;

/** A box washed with its side's colour; "both" (Personal + Business) fades green into blue. */
export function sideCard(scope: string): CSSProperties {
  if (scope === "both") {
    return { background: `linear-gradient(135deg, ${mix(SIDE_GREEN, 14)}, ${mix(SIDE_BLUE, 14)})`, border: `1px solid ${mix(SIDE_BLUE, 28)}` };
  }
  const c = SIDE_COLOR[scope as keyof typeof SIDE_COLOR] ?? SIDE_GREEN;
  return { background: `linear-gradient(135deg, ${mix(c, 14)}, ${mix(c, 5)})`, border: `1px solid ${mix(c, 30)}` };
}

/** A side's colour as a CSS background — for the little dot that tells sides apart. */
export function sideColor(scope: string): string {
  if (scope === "both") return `linear-gradient(135deg, ${SIDE_GREEN} 50%, ${SIDE_BLUE} 50%)`;
  return SIDE_COLOR[scope as keyof typeof SIDE_COLOR] ?? SIDE_GREEN;
}
