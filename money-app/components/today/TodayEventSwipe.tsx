"use client";

import { useState, useTransition, type CSSProperties, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { EventEditor } from "@/app/projects/ProjectsCalendar";
import { deleteGoogleEventAction } from "@/app/projects/actions";
import { SwipeActionsRow } from "@/components/SwipeActionsRow";

// One of today's appointments on the Today tab. A Google event you can change
// opens the Calendar page's editor with a tap, a swipe right (Edit) or a swipe
// left (Edit, Delete). One from a calendar you can only view swipes to a
// "View only" button that says so, rather than not moving at all.

export function TodayEventSwipe({ title, calendar, google, rowStyle, children }: {
  title: string;
  /** the calendar's name, for the "can only view" note */
  calendar?: string;
  google?: { calendarId: string; eventId: string };
  /** the row's own look (the "now / next" tint), drawn on the part that slides */
  rowStyle?: CSSProperties;
  children: ReactNode;
}) {
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const [gone, setGone] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [, start] = useTransition();

  if (gone) return null;

  function remove() {
    if (!google || !confirm(`Delete "${title}" from Google Calendar?`)) return;
    setError(null);
    setGone(true);
    start(async () => {
      const r = await deleteGoogleEventAction(google.calendarId, google.eventId).catch(() => ({ ok: false as const, message: "Couldn't delete it." }));
      if (!r.ok) { setGone(false); setError(r.message); return; }
      router.refresh();
    });
  }

  const edit = () => { setError(null); setEditing(true); };
  const viewOnly = { label: "View only", tone: "muted" as const, onClick: () => setError(`${calendar ? `"${calendar}"` : "This calendar"} is one you can only view, so this event can't be changed here.`) };

  return (
    <li className="border-t border-border">
      <SwipeActionsRow
        rounded=""
        leading={google ? [{ label: "Edit", tone: "edit", onClick: edit }] : [viewOnly]}
        actions={google ? [{ label: "Edit", tone: "edit", onClick: edit }, { label: "Delete", tone: "delete", onClick: remove }] : [viewOnly]}
      >
        {google ? (
          <div
            role="button"
            tabIndex={0}
            aria-label={`Edit ${title}`}
            className="flex items-stretch gap-3 px-4 py-2.5 cursor-pointer"
            style={rowStyle}
            onClick={edit}
            onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); edit(); } }}
          >
            {children}
          </div>
        ) : (
          <div className="flex items-stretch gap-3 px-4 py-2.5" style={rowStyle}>{children}</div>
        )}
      </SwipeActionsRow>
      {error && <p role="alert" className="px-4 pb-2 text-xs text-neg">{error}</p>}
      {editing && google && (
        <EventEditor
          title={title}
          calendarId={google.calendarId}
          eventId={google.eventId}
          onClose={() => setEditing(false)}
          onChanged={() => { setEditing(false); router.refresh(); }}
        />
      )}
    </li>
  );
}
