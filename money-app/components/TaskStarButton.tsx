"use client";

import { useState } from "react";

/**
 * The quick ★ on a to-do row (Tasks page and the Overview's Tasks card). A
 * starred to-do pops up on the phone when it's due and counts on the app
 * icon; an unstarred one stays quiet (lib/task-push.ts).
 *
 * It flips the moment it's tapped, before the save comes back; a failed save
 * puts it back. Once the saved value arrives the tap is forgotten, so a later
 * change (another tab, the Reminders flag) shows as it should.
 */
export function TaskStarButton({
  starred,
  title,
  onToggle,
  className = "",
}: {
  starred: boolean;
  title: string;
  /** Save the new value; resolve false (or throw) if it didn't save. */
  onToggle: (next: boolean) => Promise<boolean>;
  className?: string;
}) {
  // The tapped value, and what the saved value was at that tap.
  const [tap, setTap] = useState<{ from: boolean; to: boolean } | null>(null);
  const on = tap && tap.from === starred ? tap.to : starred;

  function toggle() {
    const next = !on;
    setTap({ from: starred, to: next });
    onToggle(next)
      .then((ok) => { if (!ok) setTap(null); })
      .catch(() => setTap(null));
  }

  return (
    <button
      type="button"
      aria-pressed={on}
      aria-label={on ? `Unstar "${title}": no phone alert` : `Star "${title}": alert my phone when it's due`}
      title={on ? "Starred: pops up on your phone when it's due (tap to unstar)" : "Star it to get a phone alert when it's due"}
      onClick={(e) => { e.stopPropagation(); toggle(); }}
      // A 36px tap target, pulled in with negative margins so the row doesn't grow.
      className={`shrink-0 -my-1.5 -mr-2 h-9 w-9 rounded-full text-lg leading-none flex items-center justify-center transition-colors hover:bg-surface-2 active:bg-surface-2 ${on ? "text-warn" : "text-muted-foreground/70 hover:text-warn"} ${className}`}
    >{on ? "★" : "☆"}</button>
  );
}
