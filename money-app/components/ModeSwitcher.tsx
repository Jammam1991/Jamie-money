"use client";

import type { Person } from "@/lib/person";
import type { GlobalSub } from "@/lib/view";

/**
 * Where you are, top left of the header.
 *
 * In Money App this was a switcher between profiles (Chris, Rental, Jamie,
 * Joint, Everything) and the Business and Global sides. This copy has one
 * person and one side, so it is just the label, wearing the same badge the
 * Personal row wore in that switcher.
 */
export function ModeSwitcher(props: {
  mode?: string;
  selectedPerson?: Person;
  globalSub?: GlobalSub;
}) {
  void props;
  return (
    <div className="flex items-center gap-2 min-w-0 rounded-full pl-1 pr-2.5 py-1">
      <span
        className="w-7 h-7 rounded-full shrink-0 grid place-items-center text-[11px] font-extrabold text-white leading-none"
        style={{ background: "#0d6c86" }}
        aria-hidden
      >
        P
      </span>
      <span className="block text-[13px] font-bold truncate" style={{ color: "var(--sidebar-text)" }}>
        Personal
      </span>
    </div>
  );
}
