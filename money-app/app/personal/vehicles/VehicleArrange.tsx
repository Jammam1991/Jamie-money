"use client";

import { useState, useTransition } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import { closestCenter, DndContext, KeyboardSensor, MouseSensor, TouchSensor, useSensor, useSensors, type DragEndEvent } from "@dnd-kit/core";
import { arrayMove, SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import type { Vehicle } from "@/lib/vehicles";
import { reorderVehicles } from "./actions";
import { CarPhoto, PERSON_BADGE, PERSON_LABELS } from "./VehicleBits";

/**
 * Arrange: drag the grip or tap ↑ ↓ to set the order of the car cards.
 * The new order shows on the page straight away (`onChange`) and is saved
 * when you tap Done.
 */
export function VehicleArrange({
  vehicles,
  onChange,
  onClose,
}: {
  vehicles: Vehicle[];
  onChange: (ids: string[]) => void;
  onClose: () => void;
}) {
  const router = useRouter();
  const [startIds] = useState(() => vehicles.map((v) => v.id));
  const [error, setError] = useState<string | null>(null);
  const [saving, startSaving] = useTransition();

  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 6 } }),
    // iPhone: a 200ms hold reads as a drag; a finger that slides sooner is a scroll.
    useSensor(TouchSensor, { activationConstraint: { delay: 200, tolerance: 5 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
  const ids = vehicles.map((v) => v.id);
  const move = (from: number, to: number) => {
    if (to >= 0 && to < ids.length && from !== to) onChange(arrayMove(ids, from, to));
  };
  function onDragEnd({ active, over }: DragEndEvent) {
    if (over) move(ids.indexOf(String(active.id)), ids.indexOf(String(over.id)));
  }

  function done() {
    if (ids.join() === startIds.join()) return onClose();
    setError(null);
    startSaving(async () => {
      const res = await reorderVehicles(ids);
      if (res.error) {
        setError(res.error);
        return;
      }
      router.refresh();
      onClose();
    });
  }

  function cancel() {
    onChange(startIds);
    onClose();
  }

  return createPortal(
    <div className="fixed inset-0 z-[70] flex items-end sm:items-center justify-center sm:p-4 bg-black/40" onClick={cancel} role="dialog" aria-modal="true" aria-label="Arrange vehicles">
      <div
        className="w-full sm:max-w-md max-h-[80vh] flex flex-col rounded-t-2xl sm:rounded-2xl border border-border bg-card shadow-xl"
        style={{ paddingBottom: "env(safe-area-inset-bottom)" }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-4 py-3 flex items-center justify-between gap-3 border-b border-border">
          <div>
            <h3 className="text-base font-semibold text-foreground">Arrange vehicles</h3>
            <p className="text-[11px] text-muted">Tap ↑ ↓ to move one · hold the grip to drag</p>
          </div>
          <div className="flex items-center gap-2">
            <button onClick={cancel} disabled={saving}
              className="px-3 py-1.5 rounded-lg text-sm font-medium text-muted hover:text-foreground disabled:opacity-50">
              Cancel
            </button>
            <button onClick={done} disabled={saving}
              className="px-3 py-1.5 rounded-lg bg-blue-600 text-white text-sm font-medium hover:bg-blue-700 disabled:opacity-60">
              {saving ? "Saving…" : "Done"}
            </button>
          </div>
        </div>
        {error && <p className="px-4 py-2 text-xs text-neg border-b border-border">{error}</p>}
        <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
          <SortableContext items={ids} strategy={verticalListSortingStrategy}>
            <ul className="overflow-y-auto divide-y divide-border">
              {vehicles.map((v, i) => (
                <ArrangeRow
                  key={v.id}
                  vehicle={v}
                  first={i === 0}
                  last={i === vehicles.length - 1}
                  onUp={() => move(i, i - 1)}
                  onDown={() => move(i, i + 1)}
                />
              ))}
            </ul>
          </SortableContext>
        </DndContext>
      </div>
    </div>,
    document.body,
  );
}

function ArrangeRow({ vehicle: v, first, last, onUp, onDown }: {
  vehicle: Vehicle; first: boolean; last: boolean; onUp: () => void; onDown: () => void;
}) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({ id: v.id });
  const arrow = "h-9 w-9 shrink-0 grid place-items-center rounded-lg text-muted hover:bg-blue-50 dark:hover:bg-blue-950/30 hover:text-foreground disabled:opacity-25 disabled:pointer-events-none cursor-pointer";
  return (
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      className={`flex items-center gap-2 pl-1 pr-2 py-2 bg-card ${isDragging ? "relative z-10 shadow-lg" : ""}`}
    >
      <button
        ref={setActivatorNodeRef}
        {...attributes}
        {...listeners}
        className="h-10 w-8 shrink-0 grid place-items-center text-muted cursor-grab active:cursor-grabbing touch-none"
        aria-label={`Drag ${v.name}`}
      >
        <svg width="12" height="16" viewBox="0 0 12 16" fill="currentColor" aria-hidden="true">
          <circle cx="3" cy="3" r="1.5" /><circle cx="9" cy="3" r="1.5" />
          <circle cx="3" cy="8" r="1.5" /><circle cx="9" cy="8" r="1.5" />
          <circle cx="3" cy="13" r="1.5" /><circle cx="9" cy="13" r="1.5" />
        </svg>
      </button>
      <CarPhoto vehicle={v} className="h-10 w-16 shrink-0 rounded-md" carArea="inset-1" />
      <div className="flex-1 min-w-0">
        <span className="block text-sm font-medium text-foreground truncate">{v.name}</span>
        <span className={`block text-[11px] font-semibold ${PERSON_BADGE[v.person]}`}>{PERSON_LABELS[v.person]}</span>
      </div>
      <button className={arrow} onClick={onUp} disabled={first} aria-label={`Move ${v.name} up`}>↑</button>
      <button className={arrow} onClick={onDown} disabled={last} aria-label={`Move ${v.name} down`}>↓</button>
    </li>
  );
}
