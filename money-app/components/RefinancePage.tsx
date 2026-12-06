"use client";

import { useRef, useState } from "react";
import type { DebtAccount } from "@/lib/debt";
import type { PlanBook } from "@/lib/refinance-plan";
import { RefinanceSimple } from "@/components/RefinanceSimple";
import { RefinanceWorkspace } from "@/components/RefinanceWorkspace";

/**
 * The Refinance & Payoff page: the simple screen by default, the detailed
 * planner one tap away. Both edit the same saved plans; this holds the latest
 * copy so switching never shows something older than what you just typed.
 */
export function RefinancePage({
  accounts,
  allAccounts,
  initialBook,
  todayYmd,
}: {
  accounts: DebtAccount[];
  allAccounts: DebtAccount[];
  initialBook: PlanBook;
  todayYmd: string;
}) {
  const [mode, setMode] = useState<"simple" | "detailed">("simple");
  const [book, setBook] = useState<PlanBook>(initialBook);
  const topRef = useRef<HTMLDivElement>(null);

  const switchTo = (next: "simple" | "detailed") => {
    setMode(next);
    requestAnimationFrame(() => topRef.current?.scrollIntoView({ block: "start" }));
  };

  return (
    <div ref={topRef} className={`scroll-mt-4 space-y-5 ${mode === "simple" ? "max-w-3xl" : ""}`}>
      {mode === "simple" ? (
        <RefinanceSimple
          accounts={accounts}
          allAccounts={allAccounts}
          initialBook={book}
          todayYmd={todayYmd}
          onBookChange={setBook}
          onOpenDetailed={() => switchTo("detailed")}
        />
      ) : (
        <>
          <button
            type="button"
            onClick={() => switchTo("simple")}
            className="rounded-full bg-violet-600 px-4 py-2 text-sm font-bold text-white shadow-sm hover:bg-violet-700"
          >
            ← Back to the simple view
          </button>
          <RefinanceWorkspace
            accounts={accounts}
            allAccounts={allAccounts}
            initialBook={book}
            onBookChange={setBook}
          />
        </>
      )}
    </div>
  );
}
