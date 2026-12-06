"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { createPortal } from "react-dom";
import { todayLocalISO } from "@/lib/date-utils";
import { useKeyboardOffset } from "@/lib/useKeyboardOffset";
import type { CfAcctOption, CfTransferAcctOption } from "@/components/cashflow/types";

type FoundTx = { id: string; date: string; name: string; amount: number };

/** Which side of the ledger the new entry sits on. */
type EntryKind = "deposit" | "transfer" | "expense";

const CADENCES = [
  { value: "monthly", label: "Monthly" },
  { value: "weekly", label: "Weekly" },
  { value: "biweekly", label: "Every 2 weeks" },
  { value: "quarterly", label: "Quarterly" },
  { value: "yearly", label: "Yearly" },
  { value: "once", label: "One-time" },
];

export function AddOneTxButton({
  createEntry,
  createTransfer,
  searchEndpoint = "/api/business/cashflow/search-txs",
  acctOptions = [],
  transferAcctOptions,
  selectedPath,
}: {
  // cadence is one of the CADENCES values; date is only needed when cadence === "once".
  // accountPath pins the entry to one account — without it the engine guesses.
  createEntry: (
    label: string,
    amount: number,
    cadence: string,
    date?: string,
    accountPath?: string,
  ) => Promise<void>;
  /** Two-legged move between two of the user's own accounts. */
  createTransfer?: (
    label: string,
    amount: number,
    cadence: string,
    date: string | undefined,
    from: { path: string; label: string },
    to: { path: string; label: string },
  ) => Promise<void>;
  searchEndpoint?: string;
  /** Accounts the entry can be posted to (same list the page renders). */
  acctOptions?: CfAcctOption[];
  /**
   * Every account a Transfer can move money between — broader than
   * `acctOptions` (includes term loans, etc). Falls back to `acctOptions`
   * when a page hasn't wired this through yet.
   */
  transferAcctOptions?: CfTransferAcctOption[];
  /** Account currently being viewed — the default target. */
  selectedPath?: string;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<FoundTx[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [selected, setSelected] = useState<FoundTx | null>(null);
  const [manualMode, setManualMode] = useState(false);

  const defaultAcct = selectedPath ?? acctOptions[0]?.path ?? "";

  // Form fields (populated from selected tx or typed manually)
  const [label, setLabel] = useState("");
  const [rawAmount, setRawAmount] = useState("");
  const [kind, setKind] = useState<EntryKind>("expense");
  const [cadence, setCadence] = useState("once");
  const [date, setDate] = useState(todayLocalISO());
  const [acctPath, setAcctPath] = useState(defaultAcct);
  const [fromPath, setFromPath] = useState(defaultAcct);
  const [toPath, setToPath] = useState("");
  const [error, setError] = useState("");
  const [isPending, startTransition] = useTransition();

  // Touch devices get no autoFocus: the keyboard springs up the instant the
  // dialog opens and shoves the type toggle off-screen before it can be tapped.
  // Sampled when the dialog opens (a client event) so there's nothing to
  // mismatch at hydration.
  const [isTouch, setIsTouch] = useState(false);

  const keyboardOffset = useKeyboardOffset();

  const dialogRef = useRef<HTMLDivElement>(null);
  const searchTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Debounced search
  useEffect(() => {
    if (searchTimer.current) clearTimeout(searchTimer.current);
    if (query.length < 2 || manualMode) { setResults(null); return; }
    searchTimer.current = setTimeout(async () => {
      setSearching(true);
      try {
        const res = await fetch(`${searchEndpoint}?q=${encodeURIComponent(query)}`);
        const json = (await res.json()) as { txs?: FoundTx[] };
        setResults(json.txs ?? []);
      } catch { setResults([]); }
      finally { setSearching(false); }
    }, 280);
  }, [query, manualMode, searchEndpoint]);

  // The account dropdown above the dialog can change while this button sits
  // mounted, so re-seed the target account every time the dialog opens —
  // otherwise "Add" would post to whichever account was selected at first paint.
  function openDialog() {
    setAcctPath(defaultAcct);
    setFromPath(defaultAcct);
    setIsTouch(window.matchMedia?.("(pointer: coarse)").matches ?? false);
    setOpen(true);
  }

  // Close on Escape. Outside-click is handled by the backdrop's own onClick —
  // a document-level mousedown listener double-fires on iOS and can close the
  // dialog mid-scroll or while a native <select> picker is open.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") close(); };
    document.addEventListener("keydown", onKey);
    return () => { document.removeEventListener("keydown", onKey); };
  }, [open]);

  function close() {
    setOpen(false);
    setQuery(""); setResults(null); setSelected(null); setManualMode(false);
    setLabel(""); setRawAmount(""); setKind("expense"); setCadence("once");
    setDate(todayLocalISO()); setError("");
    setAcctPath(defaultAcct); setFromPath(defaultAcct); setToPath("");
  }

  function selectTx(tx: FoundTx) {
    setSelected(tx);
    setLabel(tx.name);
    setRawAmount(Math.abs(tx.amount).toFixed(2));
    setKind(tx.amount >= 0 ? "deposit" : "expense");
    setResults(null); setQuery("");
  }

  function switchToManual() { setManualMode(true); setSelected(null); setResults(null); setQuery(""); }

  // Transfers can move between ANY of the user's accounts (checking, savings,
  // cards, loans, LOCs) — not just the subset the cash-flow forecast projects.
  // Falls back to acctOptions (tagging credit_card rows) for any caller that
  // hasn't wired the broader list through yet.
  const transferOptions: CfTransferAcctOption[] =
    transferAcctOptions ?? acctOptions.map((a) => ({ path: a.path, label: a.label, isCreditCard: a.type === "credit_card" }));

  const acctLabel = (path: string) =>
    acctOptions.find((a) => a.path === path)?.label
    ?? transferOptions.find((a) => a.path === path)?.label
    ?? "";

  // A card can never pay off another card — whichever side is picked first
  // knocks every other card out of the other dropdown.
  const fromIsCard = transferOptions.find((a) => a.path === fromPath)?.isCreditCard ?? false;
  const toIsCard = transferOptions.find((a) => a.path === toPath)?.isCreditCard ?? false;
  const fromOptions = transferOptions.filter((a) => !(toIsCard && a.isCreditCard));
  const toOptions = transferOptions.filter((a) => !(fromIsCard && a.isCreditCard));

  // Picking a card on one side can leave the other side's <select> holding a
  // now-filtered-out card path — the browser shows it blank rather than
  // resetting the state, so clear it explicitly instead of leaving a stale
  // value neither dropdown displays.
  useEffect(() => {
    if (fromIsCard && toIsCard) setToPath("");
  }, [fromIsCard, toIsCard]);

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const isTransfer = kind === "transfer";
    const trimLabel = label.trim();
    const amt = parseFloat(rawAmount);
    if (!isTransfer && !trimLabel) { setError("Label is required."); return; }
    if (isNaN(amt) || amt <= 0) { setError("Enter a positive amount."); return; }
    if (cadence === "once" && !date) { setError("Pick a date."); return; }
    if (isTransfer) {
      if (!fromPath || !toPath) { setError("Pick both accounts."); return; }
      if (fromPath === toPath) { setError("Pick two different accounts."); return; }
      if (fromIsCard && toIsCard) { setError("A credit card can't pay off another credit card."); return; }
    }
    setError("");
    const when = cadence === "once" ? date : undefined;
    startTransition(() => {
      const p = isTransfer && createTransfer
        ? createTransfer(
            trimLabel || "Transfer",
            amt,
            cadence,
            when,
            { path: fromPath, label: acctLabel(fromPath) },
            { path: toPath, label: acctLabel(toPath) },
          )
        : createEntry(trimLabel, kind === "deposit" ? amt : -amt, cadence, when, acctPath || undefined);
      return p.then(() => close());
    });
  }

  const showForm = selected !== null || manualMode;
  const isTransfer = kind === "transfer";
  const canTransfer = !!createTransfer && transferOptions.length > 1;

  const selectCls =
    "w-full border border-border rounded-lg px-3 py-2 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-indigo-300 bg-card";
  const fieldLabelCls =
    "block text-[10px] font-semibold uppercase tracking-wider text-faint mb-1";

  return (
    <>
      <button
        type="button"
        onClick={openDialog}
        className="flex items-center gap-1 text-xs font-semibold px-3 py-1.5 rounded-lg border border-border bg-card text-muted hover:bg-surface transition-colors"
      >
        <span className="text-base leading-none">+</span> Add transaction
      </button>

      {open && typeof document !== "undefined" && createPortal(
        // Portal to <body>: this button renders inside the page's sticky header,
        // and that header's backdrop-blur makes it the containing block for any
        // position:fixed child — which pinned the dialog to the header box and
        // let other layers paint over the type toggle on iOS.
        <div
          className="fixed inset-0 z-[70] flex items-start sm:items-center justify-center p-4 bg-black/25 overflow-y-auto"
          style={{ paddingBottom: keyboardOffset + 16 }}
          onClick={(e) => { if (e.target === e.currentTarget) close(); }}
        >
          <div
            ref={dialogRef}
            style={{ maxHeight: `calc(100dvh - ${keyboardOffset}px - 2rem)` }}
            className="bg-card rounded-2xl shadow-xl border border-border w-full max-w-sm flex flex-col overflow-hidden"
          >

            {/* Header */}
            <div className="px-5 pt-5 pb-3 border-b border-border flex-shrink-0">
              <h3 className="text-sm font-bold text-foreground">Add transaction</h3>
              <p className="text-xs text-muted mt-0.5">
                Search a past transaction to link it, or{" "}
                <button type="button" onClick={switchToManual} className="underline hover:text-foreground">
                  enter manually
                </button>
                .
              </p>
            </div>

            <form onSubmit={handleSubmit} className="p-5 space-y-4 flex-1 overflow-y-auto">

              {/* ── Search / selected ── */}
              {!showForm ? (
                <div className="space-y-2">
                  <div className="relative">
                    <input
                      type="text"
                      value={query}
                      onChange={(e) => setQuery(e.target.value)}
                      placeholder="Search past transactions…"
                      autoFocus={!isTouch}
                      className="w-full border border-border rounded-xl px-3 py-2.5 text-sm text-foreground placeholder:text-faint focus:outline-none focus:ring-2 focus:ring-indigo-300 pr-8"
                    />
                    {searching && (
                      <span className="absolute right-3 top-1/2 -translate-y-1/2 text-faint text-xs">…</span>
                    )}
                  </div>

                  {results !== null && results.length === 0 && (
                    <p className="text-xs text-faint text-center py-2">No results. <button type="button" onClick={switchToManual} className="underline">Enter manually</button></p>
                  )}

                  {results !== null && results.length > 0 && (
                    <div className="border border-border rounded-xl divide-y divide-border max-h-52 overflow-y-auto">
                      {results.map((tx) => {
                        const d = new Date(`${tx.date}T00:00:00`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "2-digit" });
                        const isIncome = tx.amount >= 0;
                        return (
                          <button
                            key={tx.id}
                            type="button"
                            onClick={() => selectTx(tx)}
                            className="w-full text-left px-3 py-2.5 flex items-center gap-2 hover:bg-surface transition-colors"
                          >
                            <div className="flex-1 min-w-0">
                              <p className="text-xs font-medium text-foreground truncate">{tx.name}</p>
                              <p className="text-[10px] text-faint">{d}</p>
                            </div>
                            <span className={`text-xs font-semibold tabular-nums shrink-0 ${isIncome ? "text-pos" : "text-muted"}`}>
                              {isIncome ? "+" : "−"}${Math.abs(tx.amount).toFixed(2)}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  )}

                  {query.length < 2 && (
                    <p className="text-[10px] text-faint text-center">Type at least 2 characters to search your bank history</p>
                  )}
                </div>
              ) : (
                <div className="space-y-3">
                  {/* Selected TX card or manual label */}
                  {selected && (
                    <div className="flex items-center gap-2 px-3 py-2 bg-accent/10 rounded-xl border border-accent/30">
                      <div className="flex-1 min-w-0">
                        <p className="text-xs font-semibold text-accent truncate">{selected.name}</p>
                        <p className="text-[10px] text-accent">{new Date(`${selected.date}T00:00:00`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })} · ${Math.abs(selected.amount).toFixed(2)}</p>
                      </div>
                      <button type="button" onClick={() => { setSelected(null); setManualMode(false); setLabel(""); setRawAmount(""); }} className="text-accent hover:text-accent text-sm">✕</button>
                    </div>
                  )}

                  {/* Deposit / Transfer / Expense */}
                  <div className="flex rounded-lg border border-border overflow-hidden text-xs font-semibold">
                    <button
                      type="button"
                      onClick={() => setKind("deposit")}
                      aria-pressed={kind === "deposit"}
                      className={`flex-1 py-3 touch-manipulation transition-colors ${kind === "deposit" ? "bg-emerald-500 text-white" : "bg-card text-muted hover:bg-surface"}`}
                    >
                      + Deposit
                    </button>
                    {canTransfer && (
                      <button
                        type="button"
                        onClick={() => setKind("transfer")}
                        aria-pressed={kind === "transfer"}
                        className={`flex-1 py-3 touch-manipulation border-l border-border transition-colors ${kind === "transfer" ? "bg-indigo-600 text-white" : "bg-card text-muted hover:bg-surface"}`}
                      >
                        ⇄ Transfer
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setKind("expense")}
                      aria-pressed={kind === "expense"}
                      className={`flex-1 py-3 touch-manipulation border-l border-border transition-colors ${kind === "expense" ? "bg-rose-500 text-white" : "bg-card text-muted hover:bg-surface"}`}
                    >
                      − Expense
                    </button>
                  </div>

                  {/* Label */}
                  <div>
                    <label className={fieldLabelCls}>
                      {isTransfer ? "Label (optional)" : "Label"}
                    </label>
                    <input
                      type="text"
                      value={label}
                      onChange={(e) => setLabel(e.target.value)}
                      placeholder={isTransfer ? "Transfer" : "e.g. SoFi loan payment"}
                      autoFocus={manualMode && !isTouch}
                      className="w-full border border-border rounded-lg px-3 py-2 text-sm text-foreground placeholder:text-faint focus:outline-none focus:ring-2 focus:ring-indigo-300"
                    />
                  </div>

                  {/* Amount + Cadence */}
                  <div className="flex gap-2">
                    <div className="flex-1">
                      <label className={fieldLabelCls}>Amount ($)</label>
                      <input
                        type="number"
                        min="0.01"
                        step="0.01"
                        value={rawAmount}
                        onChange={(e) => setRawAmount(e.target.value)}
                        placeholder="0.00"
                        className="w-full border border-border rounded-lg px-3 py-2 text-sm text-foreground placeholder:text-faint focus:outline-none focus:ring-2 focus:ring-indigo-300"
                      />
                    </div>
                    <div className="flex-1">
                      <label className={fieldLabelCls}>Repeats</label>
                      <select value={cadence} onChange={(e) => setCadence(e.target.value)} className={selectCls}>
                        {CADENCES.map((c) => (
                          <option key={c.value} value={c.value}>{c.label}</option>
                        ))}
                      </select>
                    </div>
                  </div>

                  {/* Where the money lands */}
                  {(isTransfer ? transferOptions.length > 0 : acctOptions.length > 0) && (
                    isTransfer ? (
                      <div className="flex gap-2">
                        <div className="flex-1">
                          <label className={fieldLabelCls}>From</label>
                          <select value={fromPath} onChange={(e) => setFromPath(e.target.value)} className={selectCls}>
                            <option value="">Pick account…</option>
                            {fromOptions.map((a) => (
                              <option key={a.path} value={a.path}>{a.label}</option>
                            ))}
                          </select>
                        </div>
                        <div className="flex-1">
                          <label className={fieldLabelCls}>To</label>
                          <select value={toPath} onChange={(e) => setToPath(e.target.value)} className={selectCls}>
                            <option value="">Pick account…</option>
                            {toOptions.map((a) => (
                              <option key={a.path} value={a.path}>{a.label}</option>
                            ))}
                          </select>
                        </div>
                      </div>
                    ) : (
                      <div>
                        <label className={fieldLabelCls}>Account</label>
                        <select value={acctPath} onChange={(e) => setAcctPath(e.target.value)} className={selectCls}>
                          <option value="">Pick automatically</option>
                          {acctOptions.map((a) => (
                            <option key={a.path} value={a.path}>{a.label}</option>
                          ))}
                        </select>
                      </div>
                    )
                  )}

                  {/* Date (only for one-time) */}
                  {cadence === "once" && (
                    <div>
                      <label className={fieldLabelCls}>Date</label>
                      <input
                        type="date"
                        value={date}
                        onChange={(e) => setDate(e.target.value)}
                        className="w-full border border-border rounded-lg px-3 py-2 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-indigo-300"
                      />
                    </div>
                  )}

                  {cadence !== "once" && (
                    <p className="text-[10px] text-faint bg-surface rounded-lg px-3 py-2">
                      {isTransfer
                        ? "Shows as money out of the From account and money into the To account."
                        : <>Will appear in <strong>Cash Flow</strong> and <strong>Recurring</strong>. Edit or remove on the Recurring page.</>}
                    </p>
                  )}

                  {error && <p className="text-xs text-neg">{error}</p>}
                </div>
              )}

              {/* Actions */}
              <div className="flex gap-2 pt-1">
                <button type="button" onClick={close} className="flex-1 py-2 rounded-xl border border-border text-sm text-muted hover:bg-surface transition-colors">Cancel</button>
                {showForm && (
                  <button type="submit" disabled={isPending} className="flex-1 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-semibold transition-colors disabled:opacity-50">
                    {isPending ? "Saving…" : "Add"}
                  </button>
                )}
              </div>
            </form>
          </div>
        </div>,
        document.body,
      )}
    </>
  );
}
