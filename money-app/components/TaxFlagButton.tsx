"use client";

import { useState, useTransition } from "react";
import { useUndo } from "@/lib/undo-context";

type Props = {
  txId: string;
  taxFlagged: boolean;
  action: (id: string, taxFlagged: boolean) => Promise<{ error: string | null } | void>;
};

export function TaxFlagButton({ txId, taxFlagged: initialTaxFlagged, action }: Props) {
  const [taxFlagged, setTaxFlagged] = useState(initialTaxFlagged);
  const [isPending, startTransition] = useTransition();
  const { recordUndo } = useUndo();

  function handleClick(e: React.MouseEvent) {
    e.preventDefault();
    e.stopPropagation();
    const prev = taxFlagged;
    const next = !taxFlagged;
    setTaxFlagged(next);
    startTransition(async () => {
      const res = await action(txId, next);
      if (res?.error) { setTaxFlagged(prev); alert(`Couldn't save — change reverted.\n${res.error}`); return; }
    });
    recordUndo(next ? "Marked for tax review" : "Tax flag removed", async () => {
      setTaxFlagged(prev);
      await action(txId, prev);
    });
  }

  return (
    <button
      type="button"
      onClick={handleClick}
      disabled={isPending}
      title={taxFlagged ? "Tax-flagged — click to remove" : "Flag for tax / CPA review"}
      aria-label={taxFlagged ? "Remove tax flag" : "Flag for tax review"}
      className={`shrink-0 p-0.5 rounded transition-colors ${isPending ? "opacity-50" : ""} ${
        taxFlagged ? "text-pos" : "text-faint hover:text-pos"
      }`}
    >
      <svg
        className="w-3.5 h-3.5"
        viewBox="0 0 20 20"
        fill={taxFlagged ? "currentColor" : "none"}
        stroke="currentColor"
        strokeWidth={taxFlagged ? 0 : 1.5}
        aria-hidden="true"
      >
        <path
          fillRule="evenodd"
          d="M10 18a8 8 0 100-16 8 8 0 000 16zm.75-11.25a.75.75 0 00-1.5 0v2.5h-2.5a.75.75 0 000 1.5h2.5v2.5a.75.75 0 001.5 0v-2.5h2.5a.75.75 0 000-1.5h-2.5v-2.5z"
          clipRule="evenodd"
        />
      </svg>
    </button>
  );
}