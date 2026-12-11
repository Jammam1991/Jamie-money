import Link from "next/link";
import { ChevronRight, Landmark } from "lucide-react";

// The way into "Link your bank" (/bank-setup), shown until a bank is linked.
export default function BankSetupLink({ className = "mb-4" }: { className?: string }) {
  return (
    <Link
      href="/bank-setup"
      className={`flex items-center gap-3 rounded-[1.375rem] border border-border bg-card p-4 shadow-sm ${className}`}
    >
      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-tint text-good">
        <Landmark size={18} />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-[15px] font-medium">Link your bank</span>
        <span className="block text-[13px] text-muted">
          Balances, rates and minimums fill in by themselves. About 10 minutes, step by step.
        </span>
      </span>
      <ChevronRight size={18} className="shrink-0 text-muted" />
    </Link>
  );
}
