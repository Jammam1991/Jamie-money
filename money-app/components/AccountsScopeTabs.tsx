"use client";
import { useState } from "react";
import type React from "react";

export function AccountsScopeTabs({
  personal,
  business,
  personalActions,
  businessActions,
}: {
  personal: React.ReactNode;
  business: React.ReactNode;
  personalActions?: React.ReactNode;
  businessActions?: React.ReactNode;
}) {
  const [tab, setTab] = useState<"personal" | "business">("personal");

  return (
    <div>
      <div className="flex items-center justify-between mb-5 flex-wrap gap-3">
        <div className="flex rounded-lg border border-border bg-surface p-0.5 gap-0.5">
          <button
            onClick={() => setTab("personal")}
            className={`px-4 py-1.5 rounded-md text-sm font-medium transition-colors ${
              tab === "personal"
                ? "bg-card text-foreground shadow-sm"
                : "text-muted hover:text-foreground"
            }`}
          >
            Personal
          </button>
          <button
            onClick={() => setTab("business")}
            className={`px-4 py-1.5 rounded-md text-sm font-medium transition-colors ${
              tab === "business"
                ? "bg-card text-foreground shadow-sm"
                : "text-muted hover:text-foreground"
            }`}
          >
            Business
          </button>
        </div>
        <div className="flex items-center gap-2">
          {tab === "personal" ? personalActions : businessActions}
        </div>
      </div>
      {tab === "personal" ? personal : business}
    </div>
  );
}