"use client";

import { createContext, useContext, useState, type ReactNode } from "react";

// The switch on the Today tab's sky card. On the Personal tab it reads
// "Business": off (always, each time the tab opens) shows only personal things;
// on adds the gym's calendar, tasks (from the gym dashboard), bills and
// projects, each row tagged. On the Business tab it reads "Personal" and adds
// Chris's own. Both views come down with the page, so flipping it is instant
// and nothing is remembered.

const AllCtx = createContext<{ on: boolean; set: (on: boolean) => void }>({ on: false, set: () => {} });

/** Holds the switch for everything under it (the button and the cards). */
export function TodayAllProvider({ children }: { children: ReactNode }) {
  const [on, set] = useState(false);
  return <AllCtx.Provider value={{ on, set }}>{children}</AllCtx.Provider>;
}

/** A small on/off switch with its label ("Business" or "Personal"): tap to
 *  add that side, tap again to go back to this page's side only. */
export function TodayScopeToggle({ label }: { label: string }) {
  const { on, set } = useContext(AllCtx);
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      onClick={() => set(!on)}
      className="inline-flex shrink-0 items-center gap-2 rounded-full py-1 pl-1 pr-3 text-xs font-bold shadow-sm transition-colors"
      style={
        on
          ? { background: "var(--inverted)", color: "#fff", border: "1px solid var(--inverted)" }
          : { background: "var(--card)", color: "var(--text-muted)", border: "1px solid var(--card-border)" }
      }
    >
      <span aria-hidden className={`relative h-[18px] w-8 rounded-full transition-colors ${on ? "bg-emerald-400" : "bg-black/15"}`}>
        <span
          className={`absolute left-0.5 top-0.5 h-3.5 w-3.5 rounded-full bg-white shadow transition-transform ${on ? "translate-x-3.5" : ""}`}
        />
      </span>
      {label}
    </button>
  );
}

/** Shows the both-sides view while the switch is on, this side's view otherwise. */
export function TodayAllSwitch({ off, on }: { off: ReactNode; on: ReactNode }) {
  const { on: isOn } = useContext(AllCtx);
  return <>{isOn ? on : off}</>;
}
