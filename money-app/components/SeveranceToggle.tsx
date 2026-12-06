"use client";

import { useOptimistic, useTransition } from "react";
import { useFormStatus } from "react-dom";
import { setSeveranceExcluded } from "@/lib/severance-actions";
import { useSeveranceView } from "@/components/SeveranceView";

/**
 * The "S" switch next to the date filter. Off: severance counts like any other
 * income. On: every figure on the page is recomputed as if it never arrived.
 * See lib/severance.ts.
 */
export function SeveranceToggle({
  excluded,
  amount,
}: {
  excluded: boolean;
  /** Severance in the selected period, before the switch is applied. */
  amount: number;
}) {
  const [localPending, startTransition] = useTransition();
  const [localOn, setOn] = useOptimistic(excluded);
  // Inside an overview's SeveranceViewProvider the hero follows the tap at
  // once (components/SeveranceView.tsx); on its own, just this button does.
  const view = useSeveranceView();
  const on = view ? view.excluded : localOn;
  const isPending = view ? view.updating : localPending;

  function toggle() {
    const next = !on;
    if (view) return view.set(next);
    startTransition(async () => {
      setOn(next);
      await setSeveranceExcluded(next);
    });
  }

  const amt = amount > 0 ? `$${Math.round(amount).toLocaleString("en-US")}` : null;

  return (
    <button
      type="button"
      onClick={toggle}
      aria-pressed={on}
      title={
        on
          ? "Severance is removed from every total — tap to put it back"
          : `Remove severance${amt ? ` (${amt})` : ""} from every total`
      }
      className={`flex items-center gap-1.5 pl-1.5 pr-3 py-1.5 rounded-lg border text-xs font-semibold shadow-sm transition-colors ${
        on
          ? "bg-violet-600 border-violet-600 text-white"
          : "bg-card border-border text-muted hover:bg-surface"
      } ${isPending ? "opacity-70" : ""}`}
    >
      <span
        aria-hidden
        className={`grid place-items-center w-5 h-5 rounded-full text-[11px] font-extrabold ${
          on ? "bg-white text-violet-700" : "bg-violet-100 text-violet-700"
        }`}
      >
        S
      </span>
      <span>{on ? "No severance" : "Severance"}</span>
    </button>
  );
}

/**
 * "Add it back" — sits next to the overview's "Leaving out the $X severance"
 * note so the note does what it says, instead of sending Chris to hunt for the
 * Filters menu. Same cookie as the switch above.
 *
 * A real <form> with a bound server action, not a button + onClick: it posts
 * even before the page's JavaScript has loaded, which on an iPhone can take a
 * few seconds on the heavy overview pages.
 */
export function SeveranceAddBack() {
  return (
    <form action={setSeveranceExcluded.bind(null, false)} className="inline">
      <AddBackButton />
    </form>
  );
}

function AddBackButton() {
  const { pending: posting } = useFormStatus();
  const view = useSeveranceView();
  const pending = posting || !!view?.updating;
  return (
    <button
      type="submit"
      // Once the page's JavaScript is running, go through the overview's
      // switch so the hero moves at once; before that, the form still posts.
      onClick={(e) => {
        if (!view) return;
        e.preventDefault();
        view.set(false);
      }}
      disabled={pending}
      className="font-semibold text-violet-700 underline underline-offset-2 hover:text-violet-800 disabled:opacity-60"
    >
      {pending ? "Adding it back…" : "Add it back"}
    </button>
  );
}
