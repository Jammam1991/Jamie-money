"use client";

import {
  DndContext,
  type DragEndEvent,
  PointerSensor,
  TouchSensor,
  useSensor,
  useSensors,
  closestCenter,
} from "@dnd-kit/core";
import {
  SortableContext,
  arrayMove,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { DeferredMount } from "./DeferredMount";

export type DashboardSection = {
  id: string;
  label: string;
  node: ReactNode;
  /** Never collapses: no tap-to-hide on its header, "collapse all" skips it,
   *  and any old saved "collapsed" for it is ignored (used for Alerts, which
   *  Chris wants on screen every time). It can still be dragged. */
  alwaysOpen?: boolean;
  /** Small count shown beside the label, so a closed section still says how
   *  much is inside it. */
  badge?: number;
};

/** Keep the first occurrence of each id.
 *
 *  The three overview pages share ONE cookie, and each writes the sibling
 *  pages' ids back untouched (see `persist`). A section that renders
 *  conditionally — "Debt Added" only appears when something actually grew —
 *  can therefore sit in this page's own order AND in the "foreign" tail at the
 *  same time: `order` state is seeded once at mount, so when a date-range
 *  change re-renders the page without that section, `mine` no longer claims
 *  the id, the tail keeps it, and the merge writes it twice.
 *
 *  A duplicated id renders the section twice under the same React key, which
 *  leaves the first copy stranded as a never-mounted DeferredMount placeholder
 *  (an empty header over ~200px of blank space) while the second renders the
 *  real card. */
function dedupe(ids: string[]): string[] {
  return [...new Set(ids)];
}

/** Merge a saved order with the current section ids: keep saved ids that still
 *  exist (in saved order, first occurrence wins), then append any new sections
 *  at the end. Deduping here also heals a cookie that already holds a repeat. */
function reconcileOrder(saved: string[] | null | undefined, ids: string[]): string[] {
  if (!saved || saved.length === 0) return dedupe(ids);
  const valid = dedupe(saved.filter((id) => ids.includes(id)));
  if (valid.length === 0) return dedupe(ids);
  const added = ids.filter((id) => !valid.includes(id));
  return dedupe([...valid, ...added]);
}

/** The scroll container the dashboard lives in (AppShell's <main>). Used to
 *  preserve scroll position during the one-time localStorage→cookie migration. */
function getScroller(): HTMLElement | null {
  if (typeof document === "undefined") return null;
  return document.querySelector("main");
}

function SortableSection({
  id,
  label,
  node,
  badge,
  alwaysOpen,
  collapsed,
  onToggle,
}: DashboardSection & { collapsed: boolean; onToggle: () => void }) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } =
    useSortable({ id });

  return (
    <div
      ref={setNodeRef}
      style={{
        transform: CSS.Transform.toString(transform),
        transition,
        opacity: isDragging ? 0.45 : 1,
      }}
      className="group"
    >
      {/* Collapse header row — toggle on left, drag handle on right */}
      <div className="flex items-center mb-1.5 mt-1">
        {(() => {
          const inner = (
            <>
              {/* Demoted to a quiet group marker. At foreground weight this sat
                  directly above cards that carry their own heading, so every
                  section announced itself twice — "DEBT ADDED" over a card whose
                  own band also reads "Debt added". The card is the title now; this
                  is just the divider you drag and collapse by. */}
              <span className="text-[11px] font-bold uppercase tracking-[0.12em] text-faint">
                {label}
              </span>
              {badge != null && badge > 0 && (
                <span className="text-[10px] font-bold tabular-nums text-neg bg-neg/10 px-2 py-0.5 rounded-full">
                  {badge}
                </span>
              )}
              {collapsed && badge == null && (
                <span className="text-[10px] font-medium text-faint bg-surface px-2 py-0.5 rounded-full">
                  hidden
                </span>
              )}
            </>
          );
          // An always-open section's header is just a label — nothing to tap.
          return alwaysOpen ? (
            <div className="flex-1 flex items-center gap-2 px-1 py-1 select-none">{inner}</div>
          ) : (
            <button
              type="button"
              onClick={onToggle}
              className="flex-1 flex items-center gap-2 px-1 py-1 rounded-lg hover:bg-surface transition-colors select-none text-left group/hdr"
            >
              {inner}
            </button>
          );
        })()}

        {/* Grip handle — inline in header row, visible on all devices */}
        <button
          {...attributes}
          {...listeners}
          className="flex items-center gap-1 px-1.5 py-1 rounded-lg text-faint hover:text-muted opacity-50 hover:opacity-100 group-hover:opacity-100 transition-opacity duration-150 cursor-grab active:cursor-grabbing select-none"
          aria-label={`Drag to reorder ${label}`}
        >
          <svg width="12" height="14" viewBox="0 0 12 14" fill="currentColor" className="shrink-0">
            <circle cx="3.5" cy="2.5" r="1.3" />
            <circle cx="3.5" cy="7" r="1.3" />
            <circle cx="3.5" cy="11.5" r="1.3" />
            <circle cx="8.5" cy="2.5" r="1.3" />
            <circle cx="8.5" cy="7" r="1.3" />
            <circle cx="8.5" cy="11.5" r="1.3" />
          </svg>
        </button>
      </div>

      {/* Card content — deferred until it scrolls near the viewport so the
          page doesn't hydrate every chart at once (the cause of the multi-second
          scroll freeze). Skip deferral while dragging so the live preview is
          always present. */}
      {!collapsed && (isDragging ? node : <DeferredMount>{node}</DeferredMount>)}
    </div>
  );
}

export function DraggableDashboard({
  sections,
  storageKey,
  initialOrder = null,
  initialCollapsed,
}: {
  sections: DashboardSection[];
  storageKey: string;
  /** Saved order from the server (cookie). When provided, the server already
   *  rendered the correct layout, so we skip the post-hydration localStorage
   *  read that used to reshuffle the page and reset scroll position. */
  initialOrder?: string[] | null;
  initialCollapsed?: Record<string, boolean>;
}) {
  const initialIdsRef = useRef(sections.map((s) => s.id));
  // The raw saved order, including ids this page doesn't render. The three
  // overview pages (/personal, /business, /global) share one cookie so a drag
  // on any of them reorders the others; each page must therefore write back the
  // sibling pages' section ids untouched instead of dropping them, or visiting
  // one page would reset the others' extras. See lib/overview-layout.ts.
  const savedOrderRef = useRef(initialOrder ?? []);
  // Whether the server already gave us a layout (cookie present). If so we must
  // NOT re-read localStorage on mount — that's the reshuffle that snapped scroll
  // to the top mid-scroll.
  const hasServerLayout = initialOrder != null;
  const [order, setOrder] = useState(() =>
    reconcileOrder(initialOrder, sections.map((s) => s.id)),
  );
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>(
    () => initialCollapsed ?? {},
  );
  // Same idea as savedOrderRef, for the collapsed map.
  const savedCollapsedRef = useRef(initialCollapsed ?? {});

  // Persist to BOTH localStorage (instant, per-device) and a cookie via a
  // plain fetch so the SERVER renders the correct layout on the next load.
  // Using a regular API route (not a Server Action) avoids Next.js auto-
  // rerendering the server component tree after the call, which was the
  // root cause of the page scrolling back to the top mid-scroll.
  function persist(nextOrder: string[], nextCollapsed: Record<string, boolean>) {
    // Carry over sibling pages' ids (see savedOrderRef). They go after this
    // page's order, which is also where they belong once reconciled back onto
    // their own page: core sections in the freshly dragged order, extras below.
    const mine = new Set(sections.map((s) => s.id));
    const foreignOrder = savedOrderRef.current.filter((id) => !mine.has(id));
    // dedupe: `nextOrder` is seeded at mount and can still name a section this
    // render no longer shows, which `foreignOrder` would then add a second time.
    const mergedOrder = dedupe([...nextOrder, ...foreignOrder]);
    const mergedCollapsed = { ...savedCollapsedRef.current, ...nextCollapsed };
    savedOrderRef.current = mergedOrder;
    savedCollapsedRef.current = mergedCollapsed;
    try {
      localStorage.setItem(storageKey, JSON.stringify(mergedOrder));
      localStorage.setItem(`${storageKey}-collapsed`, JSON.stringify(mergedCollapsed));
    } catch {
      // storage quota exceeded — ignore
    }
    void fetch("/api/dashboard-layout", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ storageKey, order: mergedOrder, collapsed: mergedCollapsed }),
    }).catch(() => {});
  }

  // Migration / fallback: when the server had no saved cookie yet, adopt any
  // existing localStorage layout — but PRESERVE scroll position while doing so
  // (this is the reshuffle that used to yank the page to the top), and write it
  // through to the cookie so subsequent loads render server-side with no
  // post-hydration change at all.
  useEffect(() => {
    if (hasServerLayout) return; // server already rendered the right layout
    const ids = initialIdsRef.current;
    let nextOrder: string[] | null = null;
    let nextCollapsed: Record<string, boolean> | null = null;
    try {
      const raw = localStorage.getItem(storageKey);
      if (raw) {
        const reconciled = reconcileOrder(JSON.parse(raw) as string[], ids);
        if (reconciled.join("|") !== ids.join("|")) nextOrder = reconciled;
      }
    } catch {
      // malformed storage — keep default order
    }
    try {
      const raw = localStorage.getItem(`${storageKey}-collapsed`);
      if (raw) {
        const parsed = JSON.parse(raw) as Record<string, boolean>;
        if (parsed && Object.keys(parsed).length > 0) nextCollapsed = parsed;
      }
    } catch {
      // malformed storage — keep default (all expanded)
    }
    if (!nextOrder && !nextCollapsed) return;

    // Snapshot scroll, apply the saved layout, then restore so adopting it
    // doesn't pull the viewport out from under the user.
    const scroller = getScroller();
    const prevTop = scroller?.scrollTop ?? 0;
    if (nextOrder) setOrder(nextOrder);
    if (nextCollapsed) setCollapsed(nextCollapsed);
    requestAnimationFrame(() => {
      if (scroller) scroller.scrollTop = prevTop;
    });

    // Write through to the cookie using the values we just applied.
    persist(nextOrder ?? order, nextCollapsed ?? collapsed);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [storageKey, hasServerLayout]);

  // Sections that never collapse. Checked before the saved map, so an old
  // "collapsed: true" left in the shared cookie can't hide them.
  const alwaysOpenIds = new Set(sections.filter((s) => s.alwaysOpen).map((s) => s.id));
  const isCollapsed = (id: string) => !alwaysOpenIds.has(id) && !!collapsed[id];

  function toggleCollapsed(id: string) {
    if (alwaysOpenIds.has(id)) return;
    setCollapsed((prev) => {
      const next = { ...prev, [id]: !prev[id] };
      persist(order, next);
      return next;
    });
  }

  // "Collapse all" works on the sections that can collapse; always-open ones
  // stay put and don't count toward "all collapsed".
  const ids = sections.map((s) => s.id).filter((id) => !alwaysOpenIds.has(id));
  const allCollapsed = ids.length > 0 && ids.every(isCollapsed);

  function toggleAll() {
    // Write an explicit entry for every section on this page — including the
    // `false`s when expanding. persist() merges over the saved map (which also
    // holds the sibling overview pages' sections), so omitting them would leave
    // stale `true`s behind and "expand all" would do nothing.
    const next: Record<string, boolean> = {};
    for (const id of ids) next[id] = !allCollapsed;
    setCollapsed(next);
    persist(order, next);
  }

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 8 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 250, tolerance: 5 } }),
  );

  function handleDragEnd({ active, over }: DragEndEvent) {
    if (!over || active.id === over.id) return;
    // Work off the same deduped list SortableContext was given, or the indices
    // wouldn't line up with what the user actually dragged. Bail on a miss:
    // arrayMove with -1 silently shuffles the wrong row to the end.
    const current = dedupe(order);
    const from = current.indexOf(String(active.id));
    const to = current.indexOf(String(over.id));
    if (from === -1 || to === -1) return;
    const next = arrayMove(current, from, to);
    setOrder(next);
    persist(next, collapsed);
  }

  const map = new Map(sections.map((s) => [s.id, s]));
  // Last line of defence: a stale cookie written before the dedupe above would
  // otherwise still render one section twice under the same key.
  const renderOrder = dedupe(order);
  const ordered = renderOrder.map((id) => map.get(id)).filter(Boolean) as DashboardSection[];

  return (
    <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleDragEnd}>
      <SortableContext items={renderOrder} strategy={verticalListSortingStrategy}>
        <div className="space-y-5">
          <div className="flex justify-end -mb-2">
            <button
              type="button"
              onClick={toggleAll}
              aria-label={allCollapsed ? "Expand all sections" : "Collapse all sections"}
              title={allCollapsed ? "Expand all" : "Collapse all"}
              className="w-7 h-7 flex items-center justify-center rounded-full bg-card border border-border text-muted hover:text-foreground hover:border-ring hover:shadow-sm transition-all select-none"
            >
              <span className="text-base font-medium leading-none">{allCollapsed ? "+" : "−"}</span>
            </button>
          </div>
          {ordered.map((s) => (
            <SortableSection
              key={s.id}
              {...s}
              collapsed={isCollapsed(s.id)}
              onToggle={() => toggleCollapsed(s.id)}
            />
          ))}
        </div>
      </SortableContext>
    </DndContext>
  );
}