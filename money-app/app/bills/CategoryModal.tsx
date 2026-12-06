"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { type BillCategory } from "./actions";

const COLORS = ["slate", "sky", "emerald", "violet", "rose", "amber", "pink"] as const;
type Color = (typeof COLORS)[number];

const COLOR_DOT: Record<Color, string> = {
  slate:   "bg-surface",
  sky:     "bg-sky-500",
  emerald: "bg-emerald-500",
  violet:  "bg-violet-500",
  rose:    "bg-rose-500",
  amber:   "bg-amber-500",
  pink:    "bg-pink-500",
};

export function CategoryModal({
  open,
  initial,
  onSave,
  onClose,
}: {
  open: boolean;
  initial: BillCategory | null;
  onSave: (id: string | undefined, name: string, color: string) => Promise<void>;
  onClose: () => void;
}) {
  const router = useRouter();
  const [name, setName] = useState(initial?.name ?? "");
  const [color, setColor] = useState<Color>((initial?.color as Color) ?? "slate");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!open) return null;

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim()) { setError("Name required"); return; }
    setSubmitting(true);
    setError(null);
    try {
      await onSave(initial?.id, name, color);
      onClose();
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div
      className="fixed inset-0 bg-black/40 z-[70] flex items-end sm:items-center justify-center p-4"
      onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}
    >
      <div className="bg-card rounded-2xl sm:rounded-xl w-full max-w-sm shadow-2xl">
        <div className="flex items-center justify-between px-5 py-4 border-b border-border">
          <h2 className="text-sm font-semibold text-foreground">
            {initial ? "Edit group" : "New group"}
          </h2>
          <button type="button" onClick={onClose} className="text-faint hover:text-foreground text-lg leading-none">✕</button>
        </div>
        <form onSubmit={handleSubmit} className="p-5 space-y-4">
          <div>
            <label className="text-xs font-medium text-muted mb-1 block">Group name</label>
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Streaming, Utilities, Loans"
              autoFocus
              className="w-full bg-card border border-border rounded-lg px-3 py-2 text-sm text-foreground focus:outline-none focus:ring-1 focus:ring-indigo-400"
            />
          </div>
          <div>
            <label className="text-xs font-medium text-muted mb-2 block">Color</label>
            <div className="flex gap-2.5 flex-wrap">
              {COLORS.map((c) => (
                <button
                  key={c}
                  type="button"
                  onClick={() => setColor(c)}
                  aria-label={c}
                  className={`w-9 h-9 rounded-full ${COLOR_DOT[c]} transition-all ${
                    color === c
                      ? "ring-2 ring-offset-2 ring-ring scale-110"
                      : "opacity-60 hover:opacity-90 hover:scale-105"
                  }`}
                />
              ))}
            </div>
          </div>

          {error && <p className="text-xs text-neg bg-neg/10 border border-neg/30 rounded-md px-3 py-2">{error}</p>}

          <div className="flex gap-3 pt-1">
            <button type="button" onClick={onClose}
              className="flex-1 py-2 text-sm text-muted border border-border rounded-lg hover:bg-surface transition-colors">
              Cancel
            </button>
            <button type="submit" disabled={submitting}
              className="flex-1 py-2 text-sm font-semibold bg-indigo-600 text-white rounded-lg hover:bg-indigo-700 disabled:opacity-50 transition-colors">
              {submitting ? "Saving…" : initial ? "Save changes" : "Create group"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}