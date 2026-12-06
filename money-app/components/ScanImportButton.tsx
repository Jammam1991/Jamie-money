"use client";

import { useState } from "react";
import { bulkImportDetectedRecurring } from "@/app/personal/recurring/actions";

type State = "idle" | "loading" | "done" | "error";
type Debug = { txCount: number; withPayee: number; repeatedPayees: number; detected: number } | undefined;

export function ScanImportButton() {
  const [state, setState] = useState<State>("idle");
  const [count, setCount] = useState<number | null>(null);
  const [errorMsg, setErrorMsg] = useState<string>("");
  const [debug, setDebug] = useState<Debug>(undefined);

  async function handleClick() {
    setState("loading");
    setCount(null);
    setErrorMsg("");
    setDebug(undefined);
    try {
      const result = await bulkImportDetectedRecurring();
      if (!result.ok) {
        setErrorMsg(result.message ?? "Import failed");
        setState("error");
        return;
      }
      setCount(result.imported);
      if ("debug" in result && result.debug) setDebug(result.debug as Debug);
      setState("done");
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : "Unexpected error");
      setState("error");
    }
  }

  if (state === "loading") {
    return (
      <span className="text-xs px-3 py-1 rounded-full bg-accent/10 text-accent font-semibold">
        Scanning…
      </span>
    );
  }

  if (state === "done") {
    const noneFound = count === 0;
    return (
      <div className="flex items-center gap-2 flex-wrap justify-end">
        {noneFound && debug ? (
          <span className="text-xs text-muted" title={`${debug.txCount} transactions, ${debug.withPayee} unique payees, ${debug.repeatedPayees} repeated 2+ times`}>
            {debug.txCount === 0
              ? "No transactions found in QBO data"
              : debug.repeatedPayees === 0
              ? `${debug.txCount} transactions scanned — no payee repeats found`
              : `${debug.repeatedPayees} payee${debug.repeatedPayees !== 1 ? "s" : ""} repeat — none matched pattern`}
          </span>
        ) : (
          <span className="text-xs text-pos font-medium">✓ {count} imported</span>
        )}
        <button
          onClick={() => setState("idle")}
          className="text-xs px-3 py-1 rounded-full bg-accent/10 text-accent font-semibold hover:bg-accent/10 transition-colors"
        >
          Scan again
        </button>
      </div>
    );
  }

  if (state === "error") {
    return (
      <div className="flex items-center gap-2">
        <span className="text-xs text-neg font-medium" title={errorMsg}>Import failed</span>
        <button
          onClick={() => setState("idle")}
          className="text-xs text-faint hover:text-muted"
        >
          Retry
        </button>
      </div>
    );
  }

  return (
    <button
      onClick={handleClick}
      className="text-xs px-3 py-1 rounded-full bg-accent/10 text-accent font-semibold hover:bg-accent/10 transition-colors"
    >
      Scan & Import
    </button>
  );
}