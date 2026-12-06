"use client";

import { useEffect, useState, useTransition } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import {
  setCashflowInstanceOverride,
  clearCashflowInstanceOverride,
  skipCashflowInstanceOccurrence,
  markCashflowInstanceAlreadyOut,
} from "@/app/cashflow/instance-actions";
import { saveRecurringNextDate } from "@/app/personal/recurring/actions";
import { NEARBY_TOLERANCE_LABEL } from "@/lib/cashflow-match";
import { firstUpcomingOnPhase } from "@/lib/cashflow";
import { todayLocalISO } from "@/lib/date-utils";
import type { CfAcctOption, CfActions, CfCandidateTx, CfTxItem } from "./types";
import { fmtDay, fmtSigned } from "./format";
import { usePastDueExcluded, togglePastDueExcluded } from "./pastDueExclusions";

/**
 * ONE editor for a projected row.
 *
 * Every per-row action used to be its own hover-only icon (pencil, ⇄, ≈, ×)
 * plus a parallel set of swipe buttons on touch. That was four targets to aim
 * at, two interaction models, and four popovers to maintain. Now the whole row
 * is one tap and everything lives here: amount, date, which account it belongs
 * to, matching it to a real transaction, and removing it.
 */

export type CfRowContext = {
  item: CfTxItem;
  /** The day this occurrence currently renders under. */
  date: string;
  /** Account the row is showing on — the "current" account for a move. */
  accountPath: string;
  /** Card/LOC sign convention, for the amount preview. */
  isCard: boolean;
  /**
   * Set on not-yet-cleared rows: the key of the local "count this in the
   * forecast?" toggle (see pastDueExclusions.ts). Absent everywhere else.
   */
  countKey?: string;
};

/** A row is only worth opening when it has something to show or change. */
export function cfRowIsActionable(item: CfTxItem): boolean {
  return (
    !!item.payeeKey ||
    !!item.recurringKey ||
    !!item.occDate ||
    (item.members?.length ?? 0) > 0 ||
    (item.coaches?.length ?? 0) > 0
  );
}

export function CfRowSheet({
  ctx,
  acctOptions,
  actions,
  onClose,
}: {
  ctx: CfRowContext;
  acctOptions: CfAcctOption[];
  actions: CfActions;
  onClose: () => void;
}) {
  const { item, date, accountPath, isCard, countKey } = ctx;
  const router = useRouter();
  const excludedHere = usePastDueExcluded(accountPath);
  const notCounted = !!countKey && excludedHere.has(countKey);
  const [pane, setPane] = useState<"main" | "move" | "match">("main");
  const [isPending, startTransition] = useTransition();
  const [err, setErr] = useState<string | null>(null);
  // Delete is the only action here with nothing behind it — no undo, no Arrange
  // list to restore from. "Skip" and "Hide" sit right above it and are both
  // reversible, so a stray tap on the third one has to cost something: it opens
  // a confirm whose safe half is under the finger that just tapped.
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleteErr, setDeleteErr] = useState<string | null>(null);

  const rawAmount = item.editRaw ?? item.amount;
  const itemKey = item.overrideKey ?? item.recurringKey ?? "";
  // Writing a per-occurrence override needs exactly two things: which series
  // (itemKey) and which occurrence (occDate). Anything else — Stripe payout
  // roll-ups, coach-pay batches — is still editable, just date-only, because
  // its amount is derived rather than stored.
  const canEdit = !!item.occDate && !!itemKey;
  // Rewriting the template needs the series identity too, and only makes sense
  // when the amount is a stored number in the first place.
  const canApplyAll = canEdit && !item.oneOff && !item.dateOnly && !!item.payeeKey;
  // "Already came out / Mark as received" is a fact about money that was due by
  // now — there's nothing to say about a bill three weeks out. It's also only
  // honoured on waiting-to-clear rows (see lib/cashflow-already-out.ts), so
  // offering it on a forward-dated row would be a button that silently does
  // nothing today and then shifts the balance when the date rolls around.
  // A row the bank balance already shows was detected, not marked — there's no
  // mark to undo, so no toggle. It drops off once the transaction arrives.
  const canMarkReceived = canEdit && !item.bankCleared && (!!item.pastDue || !!item.dueToday);

  const [sign, setSign] = useState<1 | -1>(rawAmount >= 0 ? 1 : -1);
  const [amtStr, setAmtStr] = useState(Math.abs(rawAmount).toFixed(2));
  const [dateStr, setDateStr] = useState(item.expectedDate ?? date);
  const [applyAll, setApplyAll] = useState(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  function done() {
    onClose();
    router.refresh();
  }

  function save() {
    const parsed = parseFloat(amtStr);
    if (!item.dateOnly && (isNaN(parsed) || parsed < 0)) { setErr("Enter a valid amount."); return; }
    if (!dateStr) { setErr("Pick a date."); return; }
    const signedAmount = Math.round(sign * parsed * 100) / 100;
    const amountChanged = !item.dateOnly && signedAmount !== Math.round(rawAmount * 100) / 100;
    const dateChanged = dateStr !== (item.expectedDate ?? date);
    if (!amountChanged && !dateChanged && !item.hasOverride) { onClose(); return; }

    startTransition(async () => {
      if (applyAll && canApplyAll) {
        // Whole series → rewrite the recurring template.
        if (amountChanged) {
          const r = await actions.setSeriesAmount(
            item.payeeKey!,
            signedAmount,
            item.payeeRaw ?? item.label,
            item.cadence ?? "monthly",
            item.manualKey,
          );
          if (!r.ok) { setErr(r.message ?? "Failed to save."); return; }
        }
        if (dateChanged) {
          // The saved date is where the forecast starts the series. When this
          // row is a later occurrence (February's, with December and January
          // still ahead), keep the new day but start from the first one after
          // today — saving February's date dropped December and January.
          const seriesStart = firstUpcomingOnPhase(dateStr, item.cadence ?? "monthly", todayLocalISO());
          const r = await saveRecurringNextDate(item.nextDateKey ?? "", seriesStart, actions.side);
          if (!r.ok) { setErr(r.message ?? "Failed to save date."); return; }
        }
        // Drop any per-instance override so the new series values show through.
        if (item.hasOverride) await clearCashflowInstanceOverride(itemKey, item.occDate!);
      } else {
        const r = await setCashflowInstanceOverride(
          itemKey,
          item.occDate!,
          // A derived amount has nothing to override — leave it null so the
          // roll-up keeps recomputing while the date moves.
          item.dateOnly ? null : signedAmount,
          // Compare against the ORIGINAL occurrence date, not the day the row is
          // currently rendering under. A row that was already moved renders on
          // its new day, so comparing against that would read "date unchanged"
          // and null out `new_date` — silently snapping the row back the moment
          // you edit only its amount.
          dateStr === item.occDate ? null : dateStr,
        );
        if (!r.ok) { setErr(r.message ?? "Failed to save."); return; }
      }
      done();
    });
  }

  const title = pane === "move" ? "Move to account" : pane === "match" ? "Match to a real transaction" : item.label;

  return (
    <Shell title={title} subtitle={pane === "main" ? undefined : item.label} onBack={pane === "main" ? undefined : () => setPane("main")} onClose={onClose}>
      {pane === "move" && (
        <MovePane
          item={item}
          accountPath={accountPath}
          acctOptions={acctOptions}
          actions={actions}
          onDone={done}
        />
      )}

      {pane === "match" && (
        <MatchPane item={item} actions={actions} onDone={done} itemKey={itemKey} canEdit={canEdit} />
      )}

      {pane === "main" && (
        <div className="divide-y divide-border">
          {/* What this row is, in plain words */}
          <div className="px-5 py-3.5 flex items-center justify-between gap-4">
            <div className="min-w-0">
              <p className="text-xs text-muted">
                {item.pastDue ? "Was expected" : item.dueToday ? "Due" : "Planned for"} {fmtDay(item.expectedDate ?? date)}
              </p>
              {item.alreadyOut && (
                <p className="text-[11px] text-faint mt-0.5">
                  {item.bankCleared
                    ? "Your bank balance already shows this one — waiting for the transaction to show up"
                    : "Already out of the account"}
                </p>
              )}
              {item.cadence && !item.oneOff && (
                <p className="text-[11px] text-faint capitalize mt-0.5">Repeats {item.cadence}</p>
              )}
            </div>
            <p className={`text-xl font-bold tabular-nums shrink-0 ${item.amount === 0 ? "text-muted" : ""}`}>
              {fmtSigned(item.amount, isCard)}
            </p>
          </div>

          {canEdit && (
            <div className="px-5 py-4 space-y-4">
              {!item.dateOnly && (
              <div>
                <p className="text-[11px] font-semibold uppercase tracking-wider text-faint mb-1.5">Amount</p>
                <div className="flex gap-2">
                  <div className="flex rounded-xl border border-border overflow-hidden text-xs font-semibold shrink-0">
                    <button
                      type="button"
                      onClick={() => setSign(-1)}
                      className={`px-3 transition-colors ${sign < 0 ? "bg-neg text-white" : "text-muted hover:bg-surface"}`}
                    >
                      − Out
                    </button>
                    <button
                      type="button"
                      onClick={() => setSign(1)}
                      className={`px-3 transition-colors ${sign > 0 ? "bg-pos text-black" : "text-muted hover:bg-surface"}`}
                    >
                      + In
                    </button>
                  </div>
                  <div className="flex-1 flex items-center gap-1.5 rounded-xl border border-border bg-surface px-3 focus-within:border-accent">
                    <span className="text-sm text-faint">$</span>
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      inputMode="decimal"
                      value={amtStr}
                      onChange={(e) => setAmtStr(e.target.value)}
                      className="w-full min-w-0 bg-transparent py-2.5 text-base text-foreground tabular-nums outline-none"
                    />
                  </div>
                </div>
              </div>
              )}

              <div>
                <p className="text-[11px] font-semibold uppercase tracking-wider text-faint mb-1.5">Date</p>
                <input
                  type="date"
                  value={dateStr}
                  onChange={(e) => setDateStr(e.target.value)}
                  className="w-full rounded-xl border border-border bg-surface px-3 py-2.5 text-base text-foreground outline-none focus:border-accent"
                />
                {item.dateOnly && (
                  <p className="mt-1.5 text-[11px] text-faint">
                    Move the day this lands. The amount adds itself up from what&apos;s inside it.
                  </p>
                )}
              </div>

              {canApplyAll && (
                <label className="flex items-start gap-2.5 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={applyAll}
                    onChange={(e) => setApplyAll(e.target.checked)}
                    className="mt-0.5 w-4 h-4 accent-accent shrink-0"
                  />
                  <span className="text-sm text-muted leading-snug">
                    Change every future one too
                    <span className="block text-[11px] text-faint">
                      {applyAll ? "Updates the repeating item." : "Only this one changes."}
                    </span>
                  </span>
                </label>
              )}

              {err && <p className="text-xs text-neg">{err}</p>}

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={save}
                  disabled={isPending}
                  className="flex-1 rounded-xl bg-accent text-white text-sm font-semibold py-2.5 hover:opacity-90 transition-opacity disabled:opacity-50"
                >
                  {isPending ? "Saving…" : "Save"}
                </button>
                {item.hasOverride && (
                  <button
                    type="button"
                    onClick={() => startTransition(async () => {
                      await clearCashflowInstanceOverride(itemKey, item.occDate!);
                      done();
                    })}
                    disabled={isPending}
                    title="Drop this one-off change and go back to the repeating amount"
                    className="rounded-xl border border-border px-4 py-2.5 text-sm font-medium text-muted hover:text-foreground transition-colors disabled:opacity-50"
                  >
                    Undo change
                  </button>
                )}
              </div>
            </div>
          )}

          {/* What's inside a batched row (Stripe payout members, coach pay) */}
          <Breakdown item={item} />

          {/* Everything else this row can do */}
          <div className="py-1">
            {item.payeeKey && acctOptions.length > 1 && (
              item.moveBlockedHint
                ? <RowLink label="Move to another account" hint={item.moveBlockedHint} onClick={() => {}} disabled />
                : <RowLink label="Move to another account" hint="Pay it from somewhere else" onClick={() => setPane("move")} />
            )}
            {item.payeeKey && !item.dateOnly && (
              <RowLink label="Match to a real transaction" hint="Copy the amount that actually hit" onClick={() => setPane("match")} />
            )}
            {canMarkReceived && (
              <RowLink
                label={item.alreadyOut ? "It hasn't come out yet" : "Mark as received"}
                hint={item.alreadyOut
                  ? "Put it back to waiting, and back into the forecast"
                  : "Money's already in or out of the account — the sync just hasn't caught up. Takes it off today's balance."}
                chevron={false}
                disabled={isPending}
                onClick={() => startTransition(async () => {
                  const r = await markCashflowInstanceAlreadyOut(itemKey, item.occDate!, !item.alreadyOut);
                  if (!r.ok) { setErr(r.message ?? "Failed to save."); return; }
                  done();
                })}
              />
            )}
            {countKey && (
              <RowLink
                label={notCounted ? "Count it again" : "Don't count this one"}
                hint={notCounted
                  ? "Put it back into the balances below"
                  : "A what-if: leaves it out of the balances below without deleting anything"}
                chevron={false}
                onClick={() => { togglePastDueExcluded(accountPath, countKey); onClose(); }}
              />
            )}
          </div>

          <div className="py-1">
            {canEdit && (
              <RowLink
                label="Skip just this one"
                hint="The rest of the series keeps going"
                danger
                disabled={isPending}
                onClick={() => startTransition(async () => {
                  const r = await skipCashflowInstanceOccurrence(itemKey, item.occDate!);
                  if (!r.ok) { setErr(r.message ?? "Failed to skip."); return; }
                  done();
                })}
              />
            )}
            {item.recurringKey && (
              <RowLink
                label="Hide from Cash Flow"
                hint="Stops showing everywhere — undo it under Arrange"
                danger
                disabled={isPending}
                onClick={() => startTransition(async () => {
                  await actions.dismissEntry(item.recurringKey!);
                  done();
                })}
              />
            )}
            {item.manualKey && actions.deleteEntry && !confirmDelete && (
              <RowLink
                label="Delete this entry"
                hint="Throws away the whole thing, not just this one date"
                danger
                chevron={false}
                disabled={isPending}
                onClick={() => setConfirmDelete(true)}
              />
            )}
            {item.manualKey && actions.deleteEntry && confirmDelete && (
              <div className="px-5 py-3 space-y-2.5">
                <p className="text-sm font-medium text-foreground">
                  Delete &ldquo;{item.label}&rdquo; for good?
                </p>
                <p className="text-[11px] text-faint leading-snug">
                  It leaves Cash Flow, Recurring and Bill Pay together, and it can&apos;t be
                  brought back. Hide from Cash Flow is the one you can undo.
                </p>
                <div className="flex gap-2">
                  {/* "Keep it" sits where the row you just tapped was, so a
                      double-tap lands on the safe half. */}
                  <button
                    type="button"
                    onClick={() => setConfirmDelete(false)}
                    disabled={isPending}
                    className="flex-1 rounded-xl border border-border py-2.5 text-sm font-medium text-muted hover:text-foreground transition-colors disabled:opacity-50"
                  >
                    Keep it
                  </button>
                  <button
                    type="button"
                    disabled={isPending}
                    onClick={() => startTransition(async () => {
                      const r = await actions.deleteEntry!({
                        manualKey: item.manualKey!,
                        assignmentKey: item.payeeKey ?? item.manualKey!,
                        // Every shape a hide could have been written under: the
                        // one this row writes (`cf|acct|payee`) and the one the
                        // Recurring page writes (`payee|sign|cadence`).
                        exclusionKeys: [item.recurringKey, item.nextDateKey].filter(
                          (k): k is string => !!k,
                        ),
                        // Business keys overrides by recurringKey, Personal by
                        // the bare payee_key. Send both rather than guess.
                        overrideKeys: [item.overrideKey, item.recurringKey].filter(
                          (k): k is string => !!k,
                        ),
                      });
                      if (!r.ok) { setDeleteErr(r.message ?? "Failed to delete."); return; }
                      done();
                    })}
                    className="flex-1 rounded-xl bg-neg py-2.5 text-sm font-semibold text-white hover:opacity-90 transition-opacity disabled:opacity-50"
                  >
                    {isPending ? "Deleting…" : "Delete for good"}
                  </button>
                </div>
                {deleteErr && <p className="text-xs text-neg">{deleteErr}</p>}
              </div>
            )}
          </div>
        </div>
      )}
    </Shell>
  );
}

// ─── Panes ───────────────────────────────────────────────────────────────────

/**
 * Batched rows (a Stripe payout, a coach-pay run) carry their line items. They
 * used to expand inline in the middle of the forecast, which pushed every
 * balance below them down the screen. They live here now instead.
 */
function Breakdown({ item }: { item: CfTxItem }) {
  const members = item.members ?? [];
  const coaches = item.coaches ?? [];
  if (members.length === 0 && coaches.length === 0) return null;

  return (
    <div className="px-5 py-3.5">
      <p className="text-[11px] font-semibold uppercase tracking-wider text-faint mb-2">
        {coaches.length > 0 ? "Coach pay" : "What's in it"}
      </p>
      <ul className="space-y-1.5 max-h-64 overflow-y-auto">
        {members.map((m, i) => (
          <li key={`m-${i}`} className="flex items-baseline justify-between gap-3 text-xs">
            <span className="truncate text-muted">
              {m.name} <span className="text-faint">· {fmtDay(m.date)}</span>
            </span>
            <span className="shrink-0 tabular-nums text-pos">+${m.amount.toFixed(2)}</span>
          </li>
        ))}
        {coaches.map((c, i) => (
          <li key={`c-${i}`}>
            <div className="flex items-baseline justify-between gap-3 text-xs font-semibold text-foreground">
              <span className="truncate">{c.name}</span>
              <span className="shrink-0 tabular-nums text-neg">−${c.total.toFixed(2)}</span>
            </div>
            {(c.groups ?? []).map((g, gi) => (
              <div key={gi} className="flex items-baseline justify-between gap-3 text-[11px] text-faint pl-3">
                <span className="truncate">{g.label}</span>
                <span className="shrink-0 tabular-nums">${g.total.toFixed(2)}</span>
              </div>
            ))}
          </li>
        ))}
      </ul>
    </div>
  );
}

function MovePane({
  item,
  accountPath,
  acctOptions,
  actions,
  onDone,
}: {
  item: CfTxItem;
  accountPath: string;
  acctOptions: CfAcctOption[];
  actions: CfActions;
  onDone: () => void;
}) {
  const [isPending, startTransition] = useTransition();
  return (
    <div className="py-1">
      {acctOptions.map((a) => {
        const current = a.path === accountPath;
        return (
          <button
            key={a.path}
            type="button"
            disabled={isPending}
            onClick={() => {
              if (current) { onDone(); return; }
              startTransition(async () => {
                await actions.assignItem(item.payeeKey!, a.path);
                onDone();
              });
            }}
            className="w-full flex items-center justify-between gap-3 px-5 py-3.5 text-left hover:bg-surface active:bg-surface transition-colors disabled:opacity-50"
          >
            <span className={`truncate text-sm ${current ? "font-semibold text-accent" : "text-foreground"}`}>{a.label}</span>
            {current && <span className="shrink-0 text-xs text-accent">Currently here</span>}
          </button>
        );
      })}
      <button
        type="button"
        disabled={isPending}
        onClick={() => startTransition(async () => {
          await actions.clearAssignment(item.payeeKey!);
          onDone();
        })}
        className="w-full px-5 py-3.5 text-left text-sm text-muted border-t border-border hover:bg-surface transition-colors disabled:opacity-50"
      >
        Let the app pick automatically
      </button>
    </div>
  );
}

function MatchPane({
  item,
  actions,
  onDone,
  itemKey,
  canEdit,
}: {
  item: CfTxItem;
  actions: CfActions;
  onDone: () => void;
  itemKey: string;
  canEdit: boolean;
}) {
  // The narrowed (±tolerance) and unfiltered lists are fetched and cached
  // separately, so flipping "Show every transaction" back and forth is instant.
  const [nearList, setNearList] = useState<CfCandidateTx[] | null>(null);
  const [allList, setAllList] = useState<CfCandidateTx[] | null>(null);
  const [showAll, setShowAll] = useState(false);
  const [isPending, startTransition] = useTransition();
  const [err, setErr] = useState<string | null>(null);
  const projected = item.amount;
  const absProjected = Math.abs(projected);
  const endpoint = actions.nearbyTxEndpoint;
  const candidates = showAll ? allList : nearList;

  // A match is normally a fact about ONE month — "the $250 transfer actually
  // went out at $350 this time" — so it defaults to this occurrence only. It
  // used to always rewrite the template, silently changing every future month.
  // One-offs have no future to change; rows with no occurrence date (Stripe
  // roll-ups) can't hold a per-instance override, so those go to the series.
  const canChooseScope = !item.oneOff && canEdit;
  const [applyAll, setApplyAll] = useState(false);
  const writesSeries = applyAll || !canEdit;

  useEffect(() => {
    if ((showAll ? allList : nearList) !== null) return; // already fetched
    let active = true;
    const set = showAll ? setAllList : setNearList;
    fetch(`${endpoint}?amount=${encodeURIComponent(projected)}${showAll ? "&all=1" : ""}`)
      .then((r) => r.json())
      .then((j: { candidates?: CfCandidateTx[] }) => { if (active) set(j.candidates ?? []); })
      .catch(() => { if (active) set([]); });
    return () => { active = false; };
  }, [projected, endpoint, showAll, allList, nearList]);

  return (
    <div>
      <p className="px-5 py-3 text-xs text-faint border-b border-border">
        Planned <span className="font-semibold text-muted tabular-nums">${absProjected.toFixed(2)}</span> ·{" "}
        {writesSeries ? "picking one updates every future month." : "picking one changes just this month."}
      </p>

      {canChooseScope && (
        <div className="px-5 py-3 border-b border-border">
          <div className="flex rounded-xl border border-border overflow-hidden text-xs font-semibold">
            <button
              type="button"
              onClick={() => setApplyAll(false)}
              className={`flex-1 px-3 py-2 transition-colors ${!applyAll ? "bg-accent text-white" : "text-muted hover:bg-surface"}`}
            >
              Just this one
            </button>
            <button
              type="button"
              onClick={() => setApplyAll(true)}
              className={`flex-1 px-3 py-2 transition-colors ${applyAll ? "bg-accent text-white" : "text-muted hover:bg-surface"}`}
            >
              This and future
            </button>
          </div>
          <p className="mt-1.5 text-[11px] text-faint">
            {applyAll
              ? "The repeating amount changes too, so every future month follows."
              : "Only this month changes — the repeating amount stays as it is."}
          </p>
        </div>
      )}

      {err && <p className="px-5 py-2 text-xs text-neg">{err}</p>}

      <label className="flex items-center gap-2 px-5 py-3 text-xs text-muted border-b border-border cursor-pointer select-none">
        <input
          type="checkbox"
          checked={showAll}
          onChange={(e) => setShowAll(e.target.checked)}
          className="w-4 h-4 accent-accent cursor-pointer"
        />
        Show every transaction
      </label>
      {candidates === null && <p className="px-5 py-6 text-sm text-faint text-center">Loading…</p>}
      {candidates?.length === 0 && (
        <p className="px-5 py-6 text-sm text-faint text-center">
          {showAll
            ? "Nothing recent to show."
            : `Nothing recent within ${NEARBY_TOLERANCE_LABEL} of that amount. Tick “Show every transaction” to see them all.`}
        </p>
      )}
      {candidates?.map((tx) => {
        const diff = tx.amount - absProjected;
        return (
          <button
            key={tx.id}
            type="button"
            disabled={isPending}
            onClick={() => startTransition(async () => {
              // Both writes store the manual_recurring convention (pre-card-
              // flip), which is what `editRaw` carries. Signing off
              // `item.amount` inverts a credit-card row: a -$15.99 Netflix
              // shows as +15.99 there, so "this and future" saved +17.99 and
              // the charge turned into money coming in every month.
              const raw = item.editRaw ?? item.amount;
              if (writesSeries) {
                const r = await actions.matchAmount(item.payeeKey!, (raw < 0 ? -1 : 1) * tx.amount, {
                  manualKey: item.manualKey,
                  cadence: item.cadence,
                });
                if (r && !r.ok) { setErr(r.message ?? "Failed to save."); return; }
              } else {
                const r = await setCashflowInstanceOverride(
                  itemKey,
                  item.occDate!,
                  (raw < 0 ? -1 : 1) * tx.amount,
                  null,
                );
                if (!r.ok) { setErr(r.message ?? "Failed to save."); return; }
              }
              onDone();
            })}
            className="w-full flex items-center justify-between gap-3 px-5 py-3 text-left hover:bg-surface active:bg-surface transition-colors disabled:opacity-50"
          >
            <span className="min-w-0">
              <span className="block text-sm text-foreground truncate">{tx.name}</span>
              <span className="block text-[11px] text-faint">{fmtDay(tx.date)}</span>
            </span>
            <span className="shrink-0 text-right">
              <span className="block text-sm font-semibold tabular-nums text-foreground">
                {tx.outflow ? "−" : ""}${tx.amount.toFixed(2)}
              </span>
              {Math.abs(diff) > 0.01 && (
                <span className={`block text-[11px] tabular-nums ${diff > 0 ? "text-warn" : "text-muted"}`}>
                  {diff > 0 ? "+" : ""}{diff.toFixed(2)}
                </span>
              )}
            </span>
          </button>
        );
      })}
    </div>
  );
}

// ─── Chrome ──────────────────────────────────────────────────────────────────

function RowLink({
  label,
  hint,
  onClick,
  danger,
  disabled,
  chevron = true,
}: {
  label: string;
  hint?: string;
  onClick: () => void;
  danger?: boolean;
  disabled?: boolean;
  /** Off for actions that happen right here instead of opening another pane. */
  chevron?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className="w-full flex items-center justify-between gap-3 px-5 py-3 text-left hover:bg-surface active:bg-surface transition-colors disabled:opacity-50"
    >
      <span className="min-w-0">
        <span className={`block text-sm font-medium ${danger ? "text-neg" : "text-foreground"}`}>{label}</span>
        {hint && <span className="block text-[11px] text-faint">{hint}</span>}
      </span>
      {!danger && chevron && (
        <svg viewBox="0 0 12 12" className="w-3 h-3 shrink-0 text-faint" fill="none" aria-hidden="true">
          <path d="M4 2.5l4 3.5-4 3.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      )}
    </button>
  );
}

/** Bottom sheet on phones, centered dialog on desktop. */
function Shell({
  title,
  subtitle,
  onBack,
  onClose,
  children,
}: {
  title: string;
  subtitle?: string;
  onBack?: () => void;
  onClose: () => void;
  children: React.ReactNode;
}) {
  if (typeof document === "undefined") return null;
  return createPortal(
    <div className="fixed inset-0 z-[70] flex items-end sm:items-center justify-center">
      <div className="absolute inset-0 bg-black/50" onClick={onClose} aria-hidden="true" />
      <div
        role="dialog"
        aria-modal="true"
        className="relative w-full sm:max-w-md max-h-[85vh] flex flex-col bg-card border border-border rounded-t-3xl sm:rounded-3xl shadow-2xl overflow-hidden"
      >
        <div className="flex items-center gap-3 px-5 py-3.5 border-b border-border shrink-0">
          {onBack && (
            <button type="button" onClick={onBack} aria-label="Back" className="shrink-0 text-muted hover:text-foreground">
              <svg viewBox="0 0 12 12" className="w-4 h-4 rotate-180" fill="none" aria-hidden="true">
                <path d="M4 2.5l4 3.5-4 3.5" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </button>
          )}
          <div className="min-w-0 flex-1">
            <p className="text-base font-bold text-foreground truncate">{title}</p>
            {subtitle && <p className="text-[11px] text-faint truncate">{subtitle}</p>}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="shrink-0 w-8 h-8 flex items-center justify-center rounded-full text-muted hover:bg-surface hover:text-foreground transition-colors text-lg leading-none"
          >
            ×
          </button>
        </div>
        <div className="flex-1 overflow-y-auto overscroll-contain pb-[max(1rem,env(safe-area-inset-bottom))] sm:pb-0">{children}</div>
      </div>
    </div>,
    document.body,
  );
}
