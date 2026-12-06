"use client";

import { useState, useTransition } from "react";
import { orderSections, moveSectionKey } from "@/lib/recurring-section-order";
import type { NavCustomization, NavScope } from "@/lib/nav-customization";
import { saveNavPageOrder, renameNavPage, setNavPageHidden } from "@/app/settings/pages/actions";

type NavItemRef = { label: string; href: string };

type Props = {
  personalItems: NavItemRef[];
  businessItems?: NavItemRef[];
  personalCustomization: NavCustomization;
  businessCustomization?: NavCustomization;
};

// Personal-only copy: one sidebar to arrange (Money App also had Business).
export function NavPagesManager({ personalItems, personalCustomization }: Props) {
  return (
    <div>
      <ScopeList key="personal" scope="personal" items={personalItems} customization={personalCustomization} />
    </div>
  );
}

function ScopeList({ scope, items, customization }: { scope: NavScope; items: NavItemRef[]; customization: NavCustomization }) {
  const [order, setOrder] = useState(customization.order);
  const [hidden, setHidden] = useState(new Set(customization.hidden));
  const [labels, setLabels] = useState(customization.labels);
  const [isPending, startTransition] = useTransition();
  const [editingHref, setEditingHref] = useState<string | null>(null);
  const [editValue, setEditValue] = useState("");

  const ordered = orderSections(items.map((i) => ({ ...i, key: i.href })), order);
  const visibleHrefs = ordered.filter((i) => !hidden.has(i.href)).map((i) => i.href);

  function move(href: string, dir: -1 | 1) {
    const allKeys = ordered.map((i) => i.key);
    const next = moveSectionKey(allKeys, visibleHrefs, href, dir);
    setOrder(next);
    startTransition(async () => {
      await saveNavPageOrder(scope, next);
    });
  }

  function startRename(item: NavItemRef) {
    setEditingHref(item.href);
    setEditValue(labels[item.href] || item.label);
  }

  function saveRename(item: NavItemRef) {
    const trimmed = editValue.trim();
    setLabels((prev) => {
      const next = { ...prev };
      if (trimmed && trimmed !== item.label) next[item.href] = trimmed;
      else delete next[item.href];
      return next;
    });
    setEditingHref(null);
    startTransition(async () => {
      await renameNavPage(scope, item.href, trimmed === item.label ? "" : trimmed);
    });
  }

  function toggleHidden(item: NavItemRef) {
    const nextHidden = new Set(hidden);
    const isHidden = nextHidden.has(item.href);
    if (isHidden) nextHidden.delete(item.href);
    else nextHidden.add(item.href);
    setHidden(nextHidden);
    startTransition(async () => {
      await setNavPageHidden(scope, item.href, !isHidden);
    });
  }

  return (
    <div className="rounded-2xl border border-border bg-card shadow-sm overflow-hidden">
      {ordered.map((item, i) => {
        const isHidden = hidden.has(item.href);
        const displayLabel = labels[item.href] || item.label;
        const isEditing = editingHref === item.href;
        const vi = visibleHrefs.indexOf(item.href);
        return (
          <div
            key={item.href}
            className={`flex items-center gap-2 px-4 py-3 border-b border-border last:border-b-0 ${isHidden ? "opacity-50" : ""}`}
          >
            {/* Up/down */}
            <div className="flex flex-col gap-0.5 shrink-0">
              <button
                type="button"
                onClick={() => move(item.href, -1)}
                disabled={isHidden || vi <= 0}
                className="p-0.5 text-faint hover:text-foreground rounded disabled:opacity-25 disabled:cursor-default"
                title="Move up"
                aria-label="Move page up"
              >
                <svg className="w-3.5 h-3.5" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <polyline points="2,7.5 6,3.5 10,7.5" />
                </svg>
              </button>
              <button
                type="button"
                onClick={() => move(item.href, 1)}
                disabled={isHidden || vi < 0 || vi >= visibleHrefs.length - 1}
                className="p-0.5 text-faint hover:text-foreground rounded disabled:opacity-25 disabled:cursor-default"
                title="Move down"
                aria-label="Move page down"
              >
                <svg className="w-3.5 h-3.5" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <polyline points="2,4.5 6,8.5 10,4.5" />
                </svg>
              </button>
            </div>

            {/* Name */}
            <div className="flex-1 min-w-0">
              {isEditing ? (
                <input
                  value={editValue}
                  onChange={(e) => setEditValue(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") saveRename(item);
                    if (e.key === "Escape") setEditingHref(null);
                  }}
                  autoFocus
                  className="w-full text-sm font-medium border border-accent/30 rounded-md px-2 py-1 bg-card focus:outline-none focus:ring-2 focus:ring-indigo-200"
                />
              ) : (
                <div className="text-sm font-medium text-foreground truncate">
                  {displayLabel}
                  {labels[item.href] && <span className="ml-2 text-xs text-faint font-normal">(was {item.label})</span>}
                </div>
              )}
              <div className="text-xs text-faint truncate">{item.href}</div>
            </div>

            {/* Actions */}
            <div className="flex items-center gap-1 shrink-0">
              {isEditing ? (
                <>
                  <button type="button" onClick={() => saveRename(item)} className="text-xs font-semibold text-pos px-2 py-1">
                    Save
                  </button>
                  <button type="button" onClick={() => setEditingHref(null)} className="text-xs text-muted px-2 py-1">
                    Cancel
                  </button>
                </>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={() => startRename(item)}
                    className="p-1.5 text-faint hover:text-foreground rounded-md hover:bg-surface transition-colors"
                    title="Rename page"
                  >
                    <svg className="w-3.5 h-3.5" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M11.5 2.5a1.414 1.414 0 0 1 2 2L5 13H3v-2L11.5 2.5z" />
                    </svg>
                  </button>
                  <button
                    type="button"
                    onClick={() => toggleHidden(item)}
                    className={`px-2.5 py-1 rounded-md text-xs font-semibold transition-colors ${
                      isHidden ? "text-pos hover:bg-pos/10" : "text-faint hover:text-neg hover:bg-neg/10"
                    }`}
                    title={isHidden ? "Show page in sidebar" : "Hide page from sidebar"}
                  >
                    {isHidden ? "Show" : "Hide"}
                  </button>
                </>
              )}
            </div>
          </div>
        );
      })}
      {isPending && <div className="px-4 py-2 text-xs text-faint border-t border-border">Saving…</div>}
    </div>
  );
}
