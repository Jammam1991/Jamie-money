"use client";

import { useState } from "react";
import { PaycheckUploader } from "./PaycheckUploader";
import { PaycheckSummary } from "./PaycheckSummary";

type Tab = "summary" | "paychecks";
const TABS: { key: Tab; label: string }[] = [
  { key: "summary", label: "Summary" },
  { key: "paychecks", label: "Upload paychecks" },
];

export function PaychecksTabs() {
  const [tab, setTab] = useState<Tab>("summary");
  return (
    <div className="space-y-4">
      <div className="inline-flex rounded-lg bg-surface p-1">
        {TABS.map((t) => (
          <button
            key={t.key}
            type="button"
            onClick={() => setTab(t.key)}
            className={`rounded-md px-4 py-1.5 text-sm font-semibold transition ${
              tab === t.key ? "bg-card text-foreground" : "text-muted hover:text-foreground"
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>
      {tab === "summary" && <PaycheckSummary />}
      {tab === "paychecks" && <PaycheckUploader />}
    </div>
  );
}
