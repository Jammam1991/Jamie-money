"use client";

import { useState, useTransition } from "react";
import { saveDisplayName } from "@/app/settings/actions";

export function ProfileEditForm({ displayName, email }: { displayName: string; email: string }) {
  const [name, setName] = useState(displayName);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  function handleSave() {
    setError(null);
    setSaved(false);
    startTransition(async () => {
      const result = await saveDisplayName(name);
      if (result.error) {
        setError(result.error);
      } else {
        setSaved(true);
        setTimeout(() => setSaved(false), 2500);
      }
    });
  }

  return (
    <div className="px-5 py-4 space-y-4">
      <div className="flex items-center gap-4">
        <div className="w-14 h-14 rounded-full bg-indigo-600 flex items-center justify-center text-white text-lg font-bold shrink-0">
          {name.trim() ? name.trim().charAt(0).toUpperCase() : "?"}
        </div>
        <div>
          <p className="text-sm font-semibold text-foreground">{email}</p>
          <p className="text-xs text-muted">Connected via Supabase</p>
        </div>
      </div>

      {error && (
        <p className="text-sm text-neg bg-neg/10 border border-neg/30 px-3 py-2 rounded-lg">{error}</p>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-1">
        {/* Editable display name */}
        <label className="block">
          <span className="text-xs font-semibold text-muted uppercase tracking-wider">Display name</span>
          <div className="flex gap-2 mt-1">
            <input
              type="text"
              value={name}
              onChange={(e) => { setName(e.target.value); setSaved(false); }}
              onKeyDown={(e) => { if (e.key === "Enter") handleSave(); }}
              className="flex-1 px-3 py-2 rounded-lg border border-border bg-card text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:border-transparent"
            />
            <button
              type="button"
              onClick={handleSave}
              disabled={isPending || name.trim() === displayName}
              className="px-3 py-2 rounded-lg text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 disabled:opacity-40 transition-colors shrink-0"
            >
              {saved ? "Saved ✓" : "Save"}
            </button>
          </div>
        </label>

        {/* Read-only email */}
        <label className="block">
          <span className="text-xs font-semibold text-muted uppercase tracking-wider">Email</span>
          <input
            type="text"
            defaultValue={email}
            disabled
            className="mt-1 w-full px-3 py-2 rounded-lg border border-border bg-surface text-[16px] sm:text-sm text-muted cursor-not-allowed"
          />
        </label>

        {/* Read-only timezone */}
        <label className="block">
          <span className="text-xs font-semibold text-muted uppercase tracking-wider">Time zone</span>
          <input
            type="text"
            defaultValue="America/Los_Angeles"
            disabled
            className="mt-1 w-full px-3 py-2 rounded-lg border border-border bg-surface text-[16px] sm:text-sm text-muted cursor-not-allowed"
          />
        </label>

        {/* Read-only currency */}
        <label className="block">
          <span className="text-xs font-semibold text-muted uppercase tracking-wider">Currency</span>
          <input
            type="text"
            defaultValue="USD"
            disabled
            className="mt-1 w-full px-3 py-2 rounded-lg border border-border bg-surface text-[16px] sm:text-sm text-muted cursor-not-allowed"
          />
        </label>
      </div>
    </div>
  );
}