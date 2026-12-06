"use client";

import { useTransition } from "react";
import { deletePersonalBalance } from "./actions";

/** Tiny delete button used in the PersonalSummary list rows. */
export function BalanceRow({ id }: { id: string }) {
  const [isPending, startTransition] = useTransition();

  function handleDelete() {
    if (!confirm("Delete this balance?")) return;
    startTransition(async () => {
      await deletePersonalBalance(id);
    });
  }

  return (
    <button
      type="button"
      onClick={handleDelete}
      disabled={isPending}
      aria-label="Delete"
      className="text-faint hover:text-neg transition-colors text-xs disabled:opacity-50"
      title="Delete"
    >
      ✕
    </button>
  );
}