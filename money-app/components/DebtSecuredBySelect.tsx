"use client";

import { useTransition } from "react";
import { useRouter } from "next/navigation";
import { setDebtSecuredBy } from "@/lib/debt-actions";
import { DEBT_SECURED_BY, isDebtSecuredBy, type DebtSecuredBy } from "@/lib/debt";

const TONE: Record<DebtSecuredBy, string> = {
  chris: "bg-blue-500/15 text-blue-700 border-blue-500/30",
  jamie: "bg-violet-500/15 text-violet-700 border-violet-500/30",
  joint: "bg-amber-500/15 text-amber-800 border-amber-500/30",
};

/**
 * Who personally signed for a business debt. Sits next to the owner tag, and
 * says "unsecured" when nothing is pledged — the distinction between "business
 * debt nobody is personally on the hook for" and "business debt Chris signed
 * for" is the whole reason this field exists.
 */
export function DebtSecuredBySelect({
  accountId,
  securedBy,
}: {
  accountId: string;
  securedBy: DebtSecuredBy | null;
}) {
  const [isPending, startTransition] = useTransition();
  const router = useRouter();

  return (
    <select
      value={securedBy ?? ""}
      disabled={isPending}
      aria-label="Who personally secured this debt"
      onChange={(e) => {
        const raw = e.target.value;
        const next = isDebtSecuredBy(raw) ? raw : null;
        if (next === securedBy) return;
        startTransition(async () => {
          await setDebtSecuredBy(accountId, next);
          router.refresh();
        });
      }}
      className={`shrink-0 rounded-md border px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wider cursor-pointer disabled:opacity-50 ${
        securedBy ? TONE[securedBy] : "bg-surface text-faint border-border"
      }`}
    >
      <option value="" className="bg-card text-foreground normal-case">
        Unsecured
      </option>
      {DEBT_SECURED_BY.map((o) => (
        <option key={o.value} value={o.value} className="bg-card text-foreground normal-case">
          {o.label} secured
        </option>
      ))}
    </select>
  );
}
