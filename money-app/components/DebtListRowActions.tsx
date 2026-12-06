"use client";

import { useState, useTransition } from "react";
import { markDebtClosed, markDebtReopened } from "@/lib/debt-actions";
import { thrownActionMessage } from "@/lib/action-error";

// The debt list's archive icon and Reopen button. They were plain forms bound
// to the server action, so when the save failed nothing on screen said so:
// the row just stayed where it was (or the page fell over). Same messages as
// the detail page's CloseDebtButton / ReopenDebtButton.

function useRun(what: string) {
  const [isPending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  function run(fn: () => Promise<void>) {
    setError(null);
    startTransition(async () => {
      try { await fn(); } catch (e) { setError(thrownActionMessage(e, what)); }
    });
  }
  return { isPending, error, run };
}

function ErrorText({ error }: { error: string }) {
  return (
    <span role="alert" title={error} className="text-[11px] leading-tight text-neg max-w-[14rem] line-clamp-2">
      {error}
    </span>
  );
}

/** Hover-only archive icon on an open debt row. */
export function ArchiveDebtIconButton({ accountId }: { accountId: string }) {
  const { isPending, error, run } = useRun("Couldn't archive it");
  return (
    // An error stays on screen after the pointer leaves the row.
    <div className={error ? "flex items-center gap-1.5" : "hidden group-hover/row:block"}>
      {error && <ErrorText error={error} />}
      <button
        type="button"
        title="Archive account"
        aria-label="Archive account"
        disabled={isPending}
        onClick={() => run(() => markDebtClosed(accountId))}
        className="p-1 rounded-md text-faint hover:text-muted hover:bg-surface transition-colors disabled:opacity-50"
      >
        <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden>
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
            d="M5 8h14M5 8a2 2 0 110-4h14a2 2 0 110 4M5 8l1 12a2 2 0 002 2h8a2 2 0 002-2l1-12" />
        </svg>
      </button>
    </div>
  );
}

/** Hover-only Reopen button on a closed debt row. */
export function ReopenDebtListButton({ accountId }: { accountId: string }) {
  const { isPending, error, run } = useRun("Couldn't reopen it");
  return (
    <div className="flex items-center gap-1.5">
      {error && <ErrorText error={error} />}
      <button
        type="button"
        disabled={isPending}
        onClick={() => run(() => markDebtReopened(accountId))}
        className={`${error || isPending ? "opacity-100" : "opacity-0"} group-hover/closed:opacity-100 transition-opacity text-xs font-medium px-2 py-1 rounded-md border border-border text-muted hover:bg-surface hover:text-foreground disabled:opacity-50`}
      >
        {isPending ? "Saving…" : "Reopen"}
      </button>
    </div>
  );
}
