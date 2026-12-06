"use client";
import { useState } from "react";
import type React from "react";

export function CollapsibleScopeSection({
  title,
  scope,
  children,
  actions,
  defaultOpen = true,
}: {
  title: string;
  scope: "personal" | "business";
  children: React.ReactNode;
  actions?: React.ReactNode;
  defaultOpen?: boolean;
}) {
  const [open, setOpen] = useState(defaultOpen);

  return (
    <div className="mb-8">
      <div className="flex items-center justify-between mb-3">
        <button
          onClick={() => setOpen((v) => !v)}
          className="flex items-center gap-2 group cursor-pointer"
        >
          {scope === "business" ? (
            <span className="w-5 h-5 rounded bg-warn/10 flex items-center justify-center">
              <svg className="w-3 h-3 text-warn" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 21V5a2 2 0 00-2-2H7a2 2 0 00-2 2v16m14 0h2m-2 0h-5m-9 0H3m2 0h5M9 7h1m-1 4h1m4-4h1m-1 4h1m-5 10v-5a1 1 0 011-1h2a1 1 0 011 1v5m-4 0h4" />
              </svg>
            </span>
          ) : (
            <span className="w-5 h-5 rounded bg-accent/10 flex items-center justify-center">
              <svg className="w-3 h-3 text-accent" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M16 7a4 4 0 11-8 0 4 4 0 018 0zM12 14a7 7 0 00-7 7h14a7 7 0 00-7-7z" />
              </svg>
            </span>
          )}
          <h3 className="text-base font-semibold text-foreground">{title}</h3>
          <svg
            className={`w-4 h-4 text-faint transition-transform duration-200 group-hover:text-muted ${open ? "" : "-rotate-90"}`}
            fill="none"
            stroke="currentColor"
            viewBox="0 0 24 24"
          >
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
          </svg>
        </button>

        <div className="flex items-center gap-2">{actions}</div>
      </div>

      {open && children}
    </div>
  );
}