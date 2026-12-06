"use client";

import { useState, useTransition } from "react";
import { createTag, updateTag, deleteTag, type Tag } from "@/app/personal/transactions/actions";

const PRESET_COLORS = [
  "#6366f1", "#3b82f6", "#22c55e", "#f59e0b", "#ef4444",
  "#ec4899", "#14b8a6", "#f97316", "#8b5cf6", "#64748b",
];

function ColorDot({ color, selected, onClick }: { color: string; selected: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`w-6 h-6 rounded-full border-2 transition-all ${selected ? "border-ring scale-110" : "border-transparent hover:scale-105"}`}
      style={{ backgroundColor: color }}
    />
  );
}

export function TagsList({
  tags: initialTags,
  usageCounts,
  side,
}: {
  tags: Tag[];
  usageCounts: Record<string, number>;
  side: "personal" | "business";
}) {
  const [tags, setTags] = useState<Tag[]>(initialTags);
  const [counts, setCounts] = useState<Record<string, number>>(usageCounts);

  // New tag form
  const [newName, setNewName] = useState("");
  const [newColor, setNewColor] = useState(PRESET_COLORS[0]!);

  // Edit state
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState("");
  const [editColor, setEditColor] = useState("");

  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  function startEdit(tag: Tag) {
    setEditingId(tag.id);
    setEditName(tag.name);
    setEditColor(tag.color);
    setError(null);
  }

  function cancelEdit() {
    setEditingId(null);
    setError(null);
  }

  function handleCreate() {
    if (!newName.trim()) return;
    setError(null);
    startTransition(async () => {
      const result = await createTag(newName.trim(), newColor);
      if (result.error) {
        setError(result.error);
      } else if (result.tag) {
        setTags((prev) => [...prev, result.tag!].sort((a, b) => a.name.localeCompare(b.name)));
        setCounts((prev) => ({ ...prev, [result.tag!.id]: 0 }));
        setNewName("");
        setNewColor(PRESET_COLORS[0]!);
      }
    });
  }

  function handleUpdate() {
    if (!editingId || !editName.trim()) return;
    setError(null);
    startTransition(async () => {
      const result = await updateTag(editingId, editName.trim(), editColor);
      if (result.error) {
        setError(result.error);
      } else {
        setTags((prev) =>
          prev
            .map((t) => t.id === editingId ? { ...t, name: editName.trim(), color: editColor } : t)
            .sort((a, b) => a.name.localeCompare(b.name))
        );
        setEditingId(null);
      }
    });
  }

  function handleDelete(tagId: string) {
    // Deleting strips the tag off every transaction that has it, with no undo.
    const tag = tags.find((t) => t.id === tagId);
    const n = counts[tagId] ?? 0;
    const ok = window.confirm(
      `Delete the tag "${tag?.name ?? ""}"?\n\n` +
        (n > 0
          ? `It will be taken off ${n.toLocaleString()} transaction${n === 1 ? "" : "s"}. `
          : "") +
        "This can't be undone.",
    );
    if (!ok) return;
    startTransition(async () => {
      const result = await deleteTag(tagId);
      // "Tag deleted, but …" means it's gone and only a rule clean-up failed.
      const gone = !result.error || result.error.startsWith("Tag deleted");
      if (result.error) setError(result.error);
      if (gone) {
        setTags((prev) => prev.filter((t) => t.id !== tagId));
        setCounts((prev) => { const next = { ...prev }; delete next[tagId]; return next; });
      }
    });
  }

  return (
    <div className="space-y-6 max-w-2xl">
      {error && (
        <p className="text-sm text-neg bg-neg/10 border border-neg/30 px-4 py-2 rounded-lg">{error}</p>
      )}

      {/* Create new tag */}
      <div className="bg-card rounded-xl border border-border p-5 space-y-4">
        <h2 className="text-sm font-semibold text-foreground">New tag</h2>
        <div className="flex gap-3 items-center">
          <input
            type="text"
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter") handleCreate(); }}
            placeholder="Tag name"
            className="flex-1 text-sm border border-ring rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-indigo-500"
          />
          <button
            type="button"
            onClick={handleCreate}
            disabled={isPending || !newName.trim()}
            className="text-sm font-semibold text-white bg-indigo-600 hover:bg-indigo-700 disabled:opacity-40 px-4 py-2 rounded-lg"
          >
            Add
          </button>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          <span className="text-xs text-faint mr-1">Color</span>
          {PRESET_COLORS.map((c) => (
            <ColorDot key={c} color={c} selected={newColor === c} onClick={() => setNewColor(c)} />
          ))}
        </div>
        {/* Preview */}
        {newName.trim() && (
          <div className="flex items-center gap-2">
            <span className="text-xs text-faint">Preview</span>
            <span
              className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium text-white"
              style={{ backgroundColor: newColor }}
            >
              {newName.trim()}
            </span>
          </div>
        )}
      </div>

      {/* Existing tags */}
      {tags.length === 0 ? (
        <div className="text-center py-10 text-faint text-sm">
          No tags yet. Create your first one above.
        </div>
      ) : (
        <div className="bg-card rounded-xl border border-border overflow-hidden">
          <div className="px-5 py-3 bg-surface border-b border-border">
            <h2 className="text-sm font-semibold text-foreground">
              {tags.length} tag{tags.length !== 1 ? "s" : ""}
            </h2>
          </div>
          <ul className="divide-y divide-border">
            {tags.map((tag) => (
              <li key={tag.id} className="px-5 py-4">
                {editingId === tag.id ? (
                  <div className="space-y-3">
                    <div className="flex gap-3 items-center">
                      <input
                        type="text"
                        value={editName}
                        onChange={(e) => setEditName(e.target.value)}
                        onKeyDown={(e) => { if (e.key === "Enter") handleUpdate(); if (e.key === "Escape") cancelEdit(); }}
                        autoFocus
                        className="flex-1 text-sm border border-indigo-400 rounded-lg px-3 py-1.5 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                      />
                      <button
                        type="button"
                        onClick={handleUpdate}
                        disabled={isPending}
                        className="text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 px-3 py-1.5 rounded-lg"
                      >
                        Save
                      </button>
                      <button
                        type="button"
                        onClick={cancelEdit}
                        className="text-xs text-muted hover:text-foreground px-2 py-1.5"
                      >
                        Cancel
                      </button>
                    </div>
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-xs text-faint mr-1">Color</span>
                      {PRESET_COLORS.map((c) => (
                        <ColorDot key={c} color={c} selected={editColor === c} onClick={() => setEditColor(c)} />
                      ))}
                    </div>
                    <span
                      className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium text-white"
                      style={{ backgroundColor: editColor }}
                    >
                      {editName || tag.name}
                    </span>
                  </div>
                ) : (
                  <div className="flex items-center gap-3">
                    <span
                      className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium text-white shrink-0"
                      style={{ backgroundColor: tag.color }}
                    >
                      {tag.name}
                    </span>
                    <span className="text-xs text-faint flex-1">
                      {counts[tag.id] ?? 0} transaction{(counts[tag.id] ?? 0) !== 1 ? "s" : ""}
                    </span>
                    <button
                      type="button"
                      onClick={() => startEdit(tag)}
                      className="text-xs text-muted hover:text-accent px-2 py-1"
                    >
                      Edit
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDelete(tag.id)}
                      disabled={isPending}
                      className="text-xs text-neg hover:text-neg disabled:opacity-50 px-2 py-1"
                    >
                      Delete
                    </button>
                  </div>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}