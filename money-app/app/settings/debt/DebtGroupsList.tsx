"use client";

import { useTransition, useState } from "react";
import { createDebtSection, deleteDebtSection } from "@/lib/debt-section-actions";
import { DEBT_SECTIONS } from "@/lib/debt";

const INPUT =
  "bg-card border border-border rounded-lg px-3 py-2 text-sm text-foreground focus:outline-none focus:ring-1 focus:ring-indigo-400";

export type DebtSectionRow = { id: string; name: string };

export function DebtGroupsList({ custom }: { custom: DebtSectionRow[] }) {
  const [rows, setRows] = useState(custom);
  const [newName, setNewName] = useState("");
  const [formError, setFormError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  function handleAdd(e: React.FormEvent) {
    e.preventDefault();
    setFormError(null);
    const fd = new FormData();
    fd.set("name", newName);
    startTransition(async () => {
      const result = await createDebtSection(fd);
      if (result.error) {
        setFormError(result.error);
      } else {
        setNewName("");
      }
    });
  }

  function handleDelete(id: string, name: string) {
    if (!confirm(`Delete group "${name}"? Accounts in this group won't be affected.`)) return;
    setRows((prev) => prev.filter((r) => r.id !== id));
    startTransition(async () => {
      await deleteDebtSection(id);
    });
  }

  return (
    <div className="space-y-6">
      <div className="bg-card rounded-2xl border border-border shadow-sm overflow-hidden">
        <div className="px-5 py-4 border-b border-border bg-surface">
          <p className="text-xs font-semibold text-muted uppercase tracking-wider">Built-in</p>
        </div>
        <ul className="divide-y divide-border">
          {DEBT_SECTIONS.map((name) => (
            <li key={name} className="flex items-center justify-between px-5 py-3.5">
              <span className="text-sm font-medium text-foreground">{name}</span>
              <span className="text-xs text-faint bg-surface px-2 py-0.5 rounded-full">
                built-in
              </span>
            </li>
          ))}
        </ul>
      </div>

      {rows.length > 0 && (
        <div className="bg-card rounded-2xl border border-border shadow-sm overflow-hidden">
          <div className="px-5 py-4 border-b border-border bg-surface">
            <p className="text-xs font-semibold text-muted uppercase tracking-wider">Custom</p>
          </div>
          <ul className="divide-y divide-border">
            {rows.map((row) => (
              <li key={row.id} className="flex items-center justify-between px-5 py-3.5">
                <span className="text-sm font-medium text-foreground">{row.name}</span>
                <button
                  onClick={() => handleDelete(row.id, row.name)}
                  disabled={isPending}
                  className="text-xs text-neg hover:text-neg disabled:opacity-50 transition-colors"
                >
                  Delete
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      <form onSubmit={handleAdd} className="flex gap-2">
        <input
          value={newName}
          onChange={(e) => setNewName(e.target.value)}
          placeholder="New group name…"
          className={INPUT + " flex-1"}
          required
        />
        <button
          type="submit"
          disabled={isPending || !newName.trim()}
          className="px-4 py-2 text-sm font-semibold bg-indigo-600 text-white rounded-lg hover:bg-indigo-700 disabled:opacity-50 transition-colors"
        >
          Add
        </button>
      </form>
      {formError && <p className="text-xs text-neg">{formError}</p>}
    </div>
  );
}