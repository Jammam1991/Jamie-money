"use client";

import { useState } from "react";
import {
  MAX_PLAN_VERSIONS,
  MAX_VERSION_LABEL,
  type PlanVersion,
} from "@/lib/refinance-plan";

/**
 * The dropdown above the payoff plan: pick which version you're looking at,
 * rename it, start a blank one, copy the current one, or delete one. Every
 * version is a whole, separate plan — waves, assignments and filters.
 */
export function PlanVersionPicker({
  versions,
  activeId,
  onSwitch,
  onRename,
  onAdd,
  onDelete,
}: {
  versions: PlanVersion[];
  activeId: string;
  onSwitch: (id: string) => void;
  onRename: (id: string, label: string) => void;
  onAdd: (mode: "blank" | "copy") => void;
  onDelete: (id: string) => void;
}) {
  const active = versions.find((v) => v.id === activeId) ?? versions[0];
  const [renaming, setRenaming] = useState(false);
  const [draft, setDraft] = useState("");
  const atLimit = versions.length >= MAX_PLAN_VERSIONS;

  const startRename = () => {
    setDraft(active.label);
    setRenaming(true);
  };
  const commitRename = () => {
    onRename(active.id, draft);
    setRenaming(false);
  };

  const onSelect = (value: string) => {
    if (value === "__blank") onAdd("blank");
    else if (value === "__copy") onAdd("copy");
    else onSwitch(value);
  };

  return (
    <div className="bg-card rounded-2xl border border-border shadow-sm px-5 py-3.5 space-y-2.5">
      <div className="text-[10px] font-semibold uppercase tracking-wider text-faint">
        Plan version
      </div>

      {renaming ? (
        <form
          className="flex items-center gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            commitRename();
          }}
        >
          <input
            autoFocus
            value={draft}
            maxLength={MAX_VERSION_LABEL}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") setRenaming(false);
            }}
            placeholder="e.g. Sell the house"
            aria-label="Version name"
            className="min-w-0 flex-1 rounded-lg border border-border bg-surface px-3 py-2 text-base sm:text-sm text-foreground"
          />
          <button
            type="submit"
            className="shrink-0 rounded-lg bg-accent px-3 py-2 text-xs font-semibold text-white"
          >
            Save
          </button>
          <button
            type="button"
            onClick={() => setRenaming(false)}
            className="shrink-0 px-1 text-xs font-semibold text-muted hover:text-foreground"
          >
            Cancel
          </button>
        </form>
      ) : (
        <div className="flex items-center gap-2">
          {/* Native select: on a phone this opens the system picker. */}
          <select
            value={active.id}
            onChange={(e) => onSelect(e.target.value)}
            aria-label="Plan version"
            className="min-w-0 flex-1 rounded-lg border border-border bg-surface px-3 py-2 text-base sm:text-sm font-semibold text-foreground"
          >
            {versions.map((v, i) => (
              <option key={v.id} value={v.id}>
                {`V${i + 1} · ${v.label}`}
              </option>
            ))}
            {!atLimit && (
              <>
                <option disabled>──────────</option>
                <option value="__blank">＋ New blank version</option>
                <option value="__copy">＋ Copy of this version</option>
              </>
            )}
          </select>
          <button
            type="button"
            onClick={startRename}
            className="shrink-0 px-1 text-xs font-semibold text-accent hover:underline"
          >
            Rename
          </button>
        </div>
      )}

      {!renaming && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] font-semibold">
          <button
            type="button"
            disabled={atLimit}
            onClick={() => onAdd("blank")}
            className="text-accent hover:underline disabled:text-faint disabled:no-underline"
          >
            ＋ New blank
          </button>
          <button
            type="button"
            disabled={atLimit}
            onClick={() => onAdd("copy")}
            className="text-accent hover:underline disabled:text-faint disabled:no-underline"
          >
            Copy this one
          </button>
          {versions.length > 1 && (
            <button
              type="button"
              onClick={() => {
                if (window.confirm(`Delete "${active.label}"? This can't be undone.`)) {
                  onDelete(active.id);
                }
              }}
              className="text-neg hover:underline"
            >
              Delete
            </button>
          )}
          {atLimit && (
            <span className="font-normal text-faint">{MAX_PLAN_VERSIONS} versions max</span>
          )}
        </div>
      )}
    </div>
  );
}
