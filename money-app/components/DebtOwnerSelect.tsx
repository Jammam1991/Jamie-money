"use client";

import { useTransition } from "react";
import { useRouter } from "next/navigation";
import { setDebtScope } from "@/lib/debt-actions";
import { isDebtScope, type DebtScope } from "@/lib/debt";

const OPTIONS: { value: DebtScope; label: string }[] = [
  { value: "chris", label: "Chris" },
  { value: "jamie", label: "Jamie" },
  { value: "joint", label: "Joint" },
  { value: "business", label: "Business" },
  { value: "lennon", label: "Lennon" },
];

const TONE: Record<DebtScope, string> = {
  chris: "bg-blue-500/15 text-blue-700 border-blue-500/30",
  jamie: "bg-violet-500/15 text-violet-700 border-violet-500/30",
  joint: "bg-amber-500/15 text-amber-800 border-amber-500/30",
  business: "bg-red-500/15 text-red-700 border-red-500/30",
  lennon: "bg-emerald-500/15 text-emerald-700 border-emerald-500/30",
};

export function DebtOwnerSelect({ accountId, scope }: { accountId: string; scope: DebtScope }) {
  const [isPending, startTransition] = useTransition();
  const router = useRouter();

  return (
    <select
      value={scope}
      disabled={isPending}
      aria-label="Who this debt belongs to"
      onChange={(e) => {
        const next = e.target.value;
        if (!isDebtScope(next) || next === scope) return;
        startTransition(async () => {
          await setDebtScope(accountId, next);
          router.refresh();
        });
      }}
      className={`shrink-0 rounded-md border px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wider cursor-pointer disabled:opacity-50 ${TONE[scope]}`}
    >
      {OPTIONS.map((o) => (
        <option key={o.value} value={o.value} className="bg-card text-foreground normal-case">
          {o.label}
        </option>
      ))}
    </select>
  );
}
