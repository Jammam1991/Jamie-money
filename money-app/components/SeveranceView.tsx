"use client";

import { createContext, useContext, useOptimistic, useTransition, type ComponentProps, type ReactNode } from "react";
import { setSeveranceExcluded } from "@/lib/severance-actions";
import { TodayHero } from "@/components/TodayHero";

/**
 * Makes the "S" (severance) switch answer at once.
 *
 * Flipping it sets a cookie and re-renders the whole overview on the server,
 * which takes 4–6 s on /personal: nearly all of it waiting on the database,
 * none of it avoidable for a switch that changes every figure on the page.
 * Before this, nothing moved until that was done, so a tap looked like it
 * hadn't registered (Chris, 2026-11-29: "I toggled from severance off and on
 * and nothing changes … it just had a long delay").
 *
 * Now the page also hands the hero the change the switch makes to its figures
 * (`SeveranceFlip`: severance pay in, and the Large Paydowns it paid for). On a
 * tap the hero's big number and list move to the new state straight away, the
 * cards below dim with "Updating…", and the server's render replaces it all a
 * few seconds later with the exact figures.
 */

type Ctx = {
  /** What the switch shows: the server's state, or the one just tapped. */
  excluded: boolean;
  /** A tap is still waiting on the server's re-render. */
  updating: boolean;
  set: (exclude: boolean) => void;
};

const SeveranceViewContext = createContext<Ctx | null>(null);

export function useSeveranceView(): Ctx | null {
  return useContext(SeveranceViewContext);
}

/** Wraps an overview. Renders no element, so a sticky header inside keeps its parent. */
export function SeveranceViewProvider({ excluded, children }: { excluded: boolean; children: ReactNode }) {
  const [updating, startTransition] = useTransition();
  const [shown, setShown] = useOptimistic(excluded);

  function set(exclude: boolean) {
    startTransition(async () => {
      setShown(exclude);
      await setSeveranceExcluded(exclude);
    });
  }

  return (
    <SeveranceViewContext.Provider value={{ excluded: shown, updating, set }}>
      {children}
    </SeveranceViewContext.Provider>
  );
}

/** Dims what can't follow the switch until the server's render lands. */
export function SeveranceStale({ children }: { children: ReactNode }) {
  const ctx = useSeveranceView();
  const updating = !!ctx?.updating;
  return (
    <div aria-busy={updating} className={`transition-opacity duration-200 ${updating ? "opacity-40 pointer-events-none" : ""}`}>
      {children}
    </div>
  );
}

/**
 * What flipping the switch does to the hero's figures, from where the page is
 * now. Signed: `income` is added to money in; `largePaydowns` to the Large
 * Paydowns row (positive = more paid out). The bottom line and each side move
 * by income − largePaydowns.
 */
export type SeveranceFlip = {
  income: number;
  largePaydowns: number;
  /** The `below` row the paydown change lands on. */
  largePaydownsLabel: string;
  /** `sides` label that holds the severance (Global: "Personal"). */
  sideLabel?: string;
  /** The hero's note in the flipped state. */
  note?: string;
};

type HeroProps = ComponentProps<typeof TodayHero>;

/** TodayHero that moves to the switch's new state the moment it's tapped. */
export function SeveranceHero({ flip, ...props }: HeroProps & { flip?: SeveranceFlip }) {
  const ctx = useSeveranceView();
  if (!flip || !ctx?.updating) return <TodayHero {...props} />;

  const move = flip.income - flip.largePaydowns;
  let below = props.below;
  if (flip.largePaydowns !== 0) {
    const has = (below ?? []).some((b) => b.label === flip.largePaydownsLabel);
    below = has
      ? below!.map((b) => (b.label === flip.largePaydownsLabel ? { ...b, amount: b.amount + flip.largePaydowns } : b))
      : [...(below ?? []), { label: flip.largePaydownsLabel, amount: flip.largePaydowns }];
  }
  return (
    <TodayHero
      {...props}
      income={props.income + flip.income}
      net={props.net + flip.income}
      leftOver={props.leftOver === undefined ? undefined : props.leftOver + move}
      below={below}
      sides={props.sides?.map((s) => (s.label === flip.sideLabel ? { ...s, amount: s.amount + move } : s))}
      note={flip.note}
      noteAction={undefined}
      updating
    />
  );
}
