"use client";

import { useState, useTransition, useRef, useEffect } from "react";
import {
  addTagToTransaction,
  removeTagFromTransaction,
  createTag,
  type Tag,
} from "./actions";

const PRESET_COLORS = [
  "#6366f1",
  "#3b82f6",
  "#22c55e",
  "#f59e0b",
  "#ef4444",
  "#ec4899",
  "#14b8a6",
  "#f97316",
  "#8b5cf6",
  "#64748b",
];

export function TagPicker({
  transactionId,
  initialTxTags,
  allTags: initialAllTags,
  onTagsChange,
}: {
  transactionId: string;
  initialTxTags: Tag[];
  allTags: Tag[];
  /** Told the chips' current tags whenever they change (the popup's
   *  "Always tag … as …" line uses it). */
  onTagsChange?: (tags: Tag[]) => void;
}) {
  const [txTags, setTxTags] = useState<Tag[]>(initialTxTags);
  useEffect(() => {
    onTagsChange?.(txTags);
  }, [txTags, onTagsChange]);
  const [allTags, setAllTags] = useState<Tag[]>(initialAllTags);
  const [open, setOpen] = useState(false);
  const [newName, setNewName] = useState("");
  const [newColor, setNewColor] = useState(PRESET_COLORS[0]!);
  // Removing a tag must never wait on an unrelated add/create still in flight —
  // a single shared isPending disabled every chip's × the moment you added a
  // tag, which read as "can't delete the tag I just added" for a couple
  // seconds. Track each in-flight removal by tag id instead.
  const [removingIds, setRemovingIds] = useState<Set<string>>(new Set());
  const [isCreatePending, startCreateTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const dropdownRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  // Fixed-position coords for the tag dropdown. Rendered with `position: fixed`
  // (anchored to the button) so it escapes the modal body's `overflow-hidden`
  // clip — an `absolute` menu was being cut off at the top with no way to
  // scroll to items above the fold (mirrors the category picker fix).
  const [menuPos, setMenuPos] = useState<
    { left: number; width: number; top: number; bottom: number; openUp: boolean; maxHeight: number } | null
  >(null);

  useEffect(() => {
    function handleClick(e: MouseEvent) {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    }
    if (open) document.addEventListener("mousedown", handleClick);
    return () => document.removeEventListener("mousedown", handleClick);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    function place() {
      const el = buttonRef.current;
      if (!el) return;
      const WIDTH = 224; // w-56
      const r = el.getBoundingClientRect();
      const spaceBelow = window.innerHeight - r.bottom;
      const spaceAbove = r.top;
      const openUp = spaceBelow < Math.min(320, spaceAbove);
      // Opening up, the menu also stops below the iPhone status bar (the
      // render subtracts the safe-area inset) — otherwise the first tags sit
      // under it, and with the list already at its top there's no scrolling
      // up to reach them.
      const maxHeight = Math.max(160, (openUp ? spaceAbove : spaceBelow) - 16);
      setMenuPos({
        left: Math.min(r.left, window.innerWidth - WIDTH - 8),
        width: WIDTH,
        top: r.bottom + 4,
        bottom: window.innerHeight - r.top + 4,
        openUp,
        maxHeight,
      });
    }
    const raf = requestAnimationFrame(place);
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
  }, [open]);

  const appliedIds = new Set(txTags.map((t) => t.id));
  const availableTags = allTags.filter((t) => !appliedIds.has(t.id));

  function handleAdd(tag: Tag) {
    setTxTags((prev) => [...prev, tag]);
    setOpen(false);
    void (async () => {
      const result = await addTagToTransaction(transactionId, tag.id);
      if (result.error) {
        setTxTags((prev) => prev.filter((t) => t.id !== tag.id));
        setError(result.error);
      }
    })();
  }

  function handleRemove(tagId: string) {
    const removed = txTags.find((t) => t.id === tagId);
    setTxTags((prev) => prev.filter((t) => t.id !== tagId));
    setRemovingIds((prev) => new Set(prev).add(tagId));
    void (async () => {
      const result = await removeTagFromTransaction(transactionId, tagId);
      if (result.error) {
        if (removed) setTxTags((prev) => [...prev, removed]);
        setError(result.error);
      }
      setRemovingIds((prev) => {
        const next = new Set(prev);
        next.delete(tagId);
        return next;
      });
    })();
  }

  function handleCreate() {
    if (!newName.trim()) return;
    startCreateTransition(async () => {
      const result = await createTag(newName.trim(), newColor);
      if (result.error) {
        setError(result.error);
        return;
      }
      if (result.tag) {
        setAllTags((prev) =>
          [...prev, result.tag!].sort((a, b) => a.name.localeCompare(b.name))
        );
        setTxTags((prev) => [...prev, result.tag!]);
      }
      setNewName("");
      setNewColor(PRESET_COLORS[0]!);
      setOpen(false);
    });
  }

  return (
    <div>
      <label className="block text-xs font-medium text-muted mb-2">Tags</label>
      <div className="flex flex-wrap gap-1.5 items-center">
        {txTags.map((tag) => (
          <span
            key={tag.id}
            className="inline-flex items-center gap-1 text-xs font-medium px-2 py-0.5 rounded-full text-white"
            style={{ backgroundColor: tag.color }}
          >
            {tag.name}
            <button
              type="button"
              onClick={() => handleRemove(tag.id)}
              disabled={removingIds.has(tag.id)}
              className="opacity-70 hover:opacity-100 transition-opacity"
              aria-label={`Remove ${tag.name}`}
            >
              <svg className="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M6 18L18 6M6 6l12 12" />
              </svg>
            </button>
          </span>
        ))}

        <div className="relative" ref={dropdownRef}>
          <button
            ref={buttonRef}
            type="button"
            onClick={() => setOpen(!open)}
            className="inline-flex items-center gap-1 text-xs font-medium px-2 py-0.5 rounded-full border border-dashed border-ring text-muted hover:border-green-400 hover:text-pos transition-colors disabled:opacity-40"
          >
            <svg className="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M12 4v16m8-8H4" />
            </svg>
            Add tag
          </button>

          {open && menuPos && (
            <div
              style={
                menuPos.openUp
                  ? { position: "fixed", bottom: menuPos.bottom, left: menuPos.left, width: menuPos.width, maxHeight: `calc(${menuPos.maxHeight}px - env(safe-area-inset-top, 0px))` }
                  : { position: "fixed", top: menuPos.top, left: menuPos.left, width: menuPos.width, maxHeight: `${menuPos.maxHeight}px` }
              }
              className="bg-card border border-border rounded-xl shadow-lg z-50 p-2 space-y-1 overflow-y-auto overscroll-contain"
            >
              {availableTags.length > 0 && (
                <>
                  <div className="space-y-0.5">
                    {availableTags.map((tag) => (
                      <button
                        key={tag.id}
                        type="button"
                        onClick={() => handleAdd(tag)}
                        className="w-full flex items-center gap-2 px-2 py-1.5 rounded-lg hover:bg-surface text-left"
                      >
                        <span
                          className="w-3 h-3 rounded-full shrink-0"
                          style={{ backgroundColor: tag.color }}
                        />
                        <span className="text-sm text-foreground">{tag.name}</span>
                      </button>
                    ))}
                  </div>
                  <hr className="border-border" />
                </>
              )}

              <div className="space-y-2 px-1 pt-1">
                <p className="text-[11px] font-semibold uppercase tracking-wide text-faint">
                  New tag
                </p>
                <input
                  type="text"
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  onKeyDown={(e) => { if (e.key === "Enter") handleCreate(); }}
                  placeholder="Tag name…"
                  className="w-full text-sm border border-border rounded-lg px-2 py-1.5 focus:outline-none focus:ring-2 focus:ring-green-500"
                />
                <div className="flex flex-wrap gap-1">
                  {PRESET_COLORS.map((c) => (
                    <button
                      key={c}
                      type="button"
                      onClick={() => setNewColor(c)}
                      className={`w-5 h-5 rounded-full transition-transform ${
                        newColor === c ? "ring-2 ring-offset-1 ring-ring scale-110" : ""
                      }`}
                      style={{ backgroundColor: c }}
                      aria-label={c}
                    />
                  ))}
                </div>
                <button
                  type="button"
                  onClick={handleCreate}
                  disabled={!newName.trim() || isCreatePending}
                  className="w-full text-sm font-medium py-1.5 rounded-lg bg-green-600 text-white disabled:opacity-40 hover:bg-green-700 transition-colors"
                >
                  Create tag
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
      {error && <p className="text-xs text-neg mt-1">{error}</p>}
    </div>
  );
}