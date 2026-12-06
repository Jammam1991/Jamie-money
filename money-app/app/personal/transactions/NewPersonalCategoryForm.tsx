"use client";

import { useEffect, useMemo, useRef, useState } from "react";

// Making a personal category from inside a picker. A personal category is
// just a "Parent:Sub" name, so all this does is put the name together; the
// picker that opened it saves it and picks it for the transaction.

// Every level that exists, including parents that only show up as the front
// of a longer name ("Travel" from "Travel:Hotel"), so any of them can be the
// home for a new one. Kept as written so the new name lines up with its siblings.
function allLevels(categories: string[]): string[] {
  const seen = new Map<string, string>();
  for (const c of categories) {
    const parts = c.split(":");
    for (let i = 1; i <= parts.length; i++) {
      const path = parts.slice(0, i).join(":");
      const key = path.trim().toLowerCase();
      if (key && !seen.has(key)) seen.set(key, path);
    }
  }
  return [...seen.values()].sort((a, b) => a.localeCompare(b));
}

export function NewPersonalCategoryForm({
  categories,
  initialParent = "",
  onCreate,
  onCancel,
}: {
  categories: string[];
  /** Category to put the new one under; "" makes a main category. */
  initialParent?: string;
  /** Called with the full name, e.g. "Travel:Hotel:Airbnb". */
  onCreate: (name: string) => void;
  onCancel: () => void;
}) {
  const [parent, setParent] = useState(initialParent);
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const nameRef = useRef<HTMLInputElement>(null);

  useEffect(() => { nameRef.current?.focus(); }, []);

  const levels = useMemo(() => {
    const list = allLevels(categories);
    return initialParent && !list.includes(initialParent) ? [initialParent, ...list] : list;
  }, [categories, initialParent]);

  const trimmed = name.trim();
  const fullName = parent ? `${parent}:${trimmed || "…"}` : trimmed || "…";

  function submit() {
    if (!trimmed) { setError("Give it a name."); return; }
    // A colon is how names nest, so nesting goes through "Under" instead.
    if (trimmed.includes(":")) { setError("Pick where it goes with “Under” instead of typing a colon."); return; }
    const full = parent ? `${parent}:${trimmed}` : trimmed;
    // Already there under another capitalization? Use that one rather than
    // making a near-duplicate.
    const existing = categories.find((c) => c.toLowerCase() === full.toLowerCase());
    onCreate(existing ?? full);
  }

  // 16px on a phone so iOS doesn't zoom the page when a field is tapped.
  const fieldClass =
    "w-full px-2.5 py-1.5 text-base sm:text-sm text-foreground border border-border rounded-lg bg-card focus:outline-none focus:ring-2 focus:ring-accent/50";

  return (
    <div
      className="p-3 space-y-2.5"
      onKeyDown={(e) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); onCancel(); } }}
    >
      <div className="flex items-center justify-between">
        <p className="text-xs font-semibold text-foreground">New category</p>
        <button
          type="button"
          onMouseDown={(e) => e.preventDefault()}
          onClick={onCancel}
          className="text-xs text-faint hover:text-muted"
        >
          Back
        </button>
      </div>

      <label className="block">
        <span className="block text-[11px] font-semibold text-muted mb-1">Under</span>
        <select value={parent} onChange={(e) => setParent(e.target.value)} className={fieldClass}>
          <option value="">Nothing — make it a main category</option>
          {levels.map((l) => (
            <option key={l} value={l}>{l}</option>
          ))}
        </select>
      </label>

      <label className="block">
        <span className="block text-[11px] font-semibold text-muted mb-1">Name</span>
        <input
          ref={nameRef}
          type="text"
          value={name}
          onChange={(e) => { setName(e.target.value); setError(null); }}
          onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); submit(); } }}
          placeholder={parent ? "e.g. Airbnb" : "e.g. Pets"}
          className={fieldClass}
        />
      </label>

      <p className="text-[11px] text-faint truncate" title={fullName}>
        Saved as <span className="font-medium text-muted">{fullName}</span>
      </p>

      {error && <p className="text-xs text-neg">{error}</p>}

      <button
        type="button"
        onClick={submit}
        className="w-full py-2 text-sm font-semibold rounded-lg bg-accent hover:opacity-90 text-white"
      >
        Add and use it
      </button>
    </div>
  );
}
