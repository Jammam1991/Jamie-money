"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

function Tooltip({ text }: { text: string }) {
  return (
    <span className="absolute bottom-full left-1/2 -translate-x-1/2 mb-1.5 w-48 rounded-lg bg-inverted px-2.5 py-1.5 text-[11px] leading-snug text-white shadow-lg opacity-0 group-hover:opacity-100 pointer-events-none transition-opacity duration-150 z-50 text-center">
      {text}
      <span className="absolute top-full left-1/2 -translate-x-1/2 border-4 border-transparent border-t-border" />
    </span>
  );
}

type Scope = "personal" | "business" | "both";

function parseScope(currentScope: string | null, itemScope: "personal" | "business"): Scope {
  const s = currentScope ?? itemScope;
  if (s === "both") return "both";
  if (s === "business") return "business";
  return "personal";
}

export function AccountScopeToggle({
  accountId,
  currentScope,
  itemScope,
}: {
  accountId: string;
  currentScope: string | null;
  itemScope: "personal" | "business";
}) {
  const router = useRouter();
  const initial = parseScope(currentScope, itemScope);
  const [inPersonal, setInPersonal] = useState(initial !== "business");
  const [inBusiness, setInBusiness] = useState(initial === "business" || initial === "both");
  const [saving, setSaving] = useState(false);

  async function save(scope: Scope) {
    setSaving(true);
    try {
      await fetch(`/api/plaid/accounts/${accountId}/scope`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ scope }),
      });
      router.refresh();
    } finally {
      setSaving(false);
    }
  }

  function togglePersonal() {
    if (saving) return;
    if (inPersonal && !inBusiness) return; // can't turn off the only active one
    const next = !inPersonal;
    setInPersonal(next);
    save(next && inBusiness ? "both" : inBusiness ? "business" : "personal");
  }

  function toggleBusiness() {
    if (saving) return;
    if (inBusiness && !inPersonal) return; // can't turn off the only active one
    const next = !inBusiness;
    setInBusiness(next);
    save(inPersonal && next ? "both" : inPersonal ? "personal" : "business");
  }

  return (
    <div className="flex items-center gap-1">
      <div className="relative group">
        <button
          type="button"
          onClick={togglePersonal}
          disabled={saving}
          className={`text-[10px] px-1.5 py-0.5 rounded font-semibold transition-colors disabled:opacity-40 ${
            inPersonal
              ? "bg-indigo-600 text-white"
              : "bg-surface text-muted hover:bg-surface"
          }`}
        >
          Personal
        </button>
        <Tooltip text={inPersonal ? "Shown in personal finances. Click to remove." : "Add to personal finances."} />
      </div>
      <div className="relative group">
        <button
          type="button"
          onClick={toggleBusiness}
          disabled={saving}
          className={`text-[10px] px-1.5 py-0.5 rounded font-semibold transition-colors disabled:opacity-40 ${
            inBusiness
              ? "bg-amber-600 text-white"
              : "bg-surface text-muted hover:bg-surface"
          }`}
        >
          Business
        </button>
        <Tooltip text={inBusiness ? "Shown in business books. Click to remove." : "Add to business books."} />
      </div>
    </div>
  );
}