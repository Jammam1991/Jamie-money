"use client";

import { useEffect, useRef, useState } from "react";
import { AddManualAccountModal } from "@/components/AddManualAccountModal";
import { PlaidLinkButton } from "@/components/PlaidLinkButton";

type Props = { plaidEnabled: boolean };

export function NewAccountMenu({ plaidEnabled }: Props) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    function handler(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) {
        setOpen(false);
      }
    }
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, [open]);

  return (
    <div className="relative" ref={ref}>
      <button
        onClick={() => setOpen((v) => !v)}
        className="text-sm font-semibold text-faint hover:text-white transition-colors"
      >
        + New
      </button>

      {open && (
        <div className="absolute right-0 top-full mt-2 w-52 bg-inverted border border-ring rounded-xl shadow-2xl z-50 p-1.5 flex flex-col">
          {plaidEnabled && (
            <PlaidLinkButton variant="menu">Link bank account</PlaidLinkButton>
          )}
          <AddManualAccountModal variant="menu" />
        </div>
      )}
    </div>
  );
}