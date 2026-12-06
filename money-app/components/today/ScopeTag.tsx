import type { ProjectScope } from "@/lib/projects";

// The "whose is this" tag on a Today row when Business and Personal are shown
// together. Business is the gym's blue, Personal is green — the same colours
// the two sides of the app use.

const TAGS: Record<ProjectScope, { label: string; color: string; bg: string }> = {
  business: { label: "Business", color: "#1f5fa8", bg: "rgba(31,95,168,0.11)" },
  personal: { label: "Personal", color: "#2f6f4e", bg: "rgba(47,111,78,0.11)" },
  both: { label: "Both", color: "#5a5147", bg: "rgba(90,81,71,0.11)" },
  jamie: { label: "Jamie", color: "#a3407e", bg: "rgba(163,64,126,0.11)" },
};

export function ScopeTag({ scope }: { scope: ProjectScope }) {
  const t = TAGS[scope] ?? TAGS.personal;
  return (
    <span
      className="inline-block shrink-0 text-[10px] font-bold uppercase tracking-wide px-1.5 py-px rounded leading-[14px] align-middle"
      style={{ color: t.color, background: t.bg }}
    >
      {t.label}
    </span>
  );
}

/** The row's colour for a side stripe, matching its tag. */
export function scopeColor(scope: ProjectScope): string {
  return (TAGS[scope] ?? TAGS.personal).color;
}
