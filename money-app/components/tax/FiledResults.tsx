"use client";

/**
 * "Filed" — the after-the-fact record for each tax year: what was actually
 * paid, what came back as a refund (Federal, State, ...), and — for each of
 * those refunds — where the money actually went and why. Unlike the rest of
 * the Global Tax Center this isn't planning — it's typed in once a year,
 * after the return is done. jamie-money's Tax Center reads it through
 * /api/tax-center/export, so this is the one screen that feeds it.
 */

import { useState, useTransition } from "react";
import { deleteTaxFilingResult, saveTaxFilingYear } from "@/lib/tax-center-actions";
import { defaultCpaYear } from "@/lib/tax-actuals";
import type { TaxFilingResult } from "@/lib/tax-center-types";
import type { FilingStatus } from "@/lib/tax-rates";

type Props = {
  results: TaxFilingResult[];
  /** ISO date, e.g. "2026-08-14" — same convention GlobalTaxCompare uses. */
  today: string;
  /** Filing status for each year, e.g. { 2024: "mfj", 2023: "single" } */
  filingStatusByYear?: Record<number, FilingStatus>;
};

type AllocationDraft = {
  id: string | null;
  amount: string;
  destination: string;
  description: string;
};

type RefundDraft = {
  id: string | null;
  refundType: string;
  amount: string;
  allocations: AllocationDraft[];
};

type Draft = {
  year: number;
  taxesPaid: string;
  jamieIncome: string;
  refunds: RefundDraft[];
};

const REFUND_TYPE_SUGGESTIONS = ["Federal", "State", "Local"];

const FILING_STATUS_LABELS: Record<FilingStatus, string> = {
  single: "Single",
  mfj: "Married Filing Jointly",
  mfs: "Married Filing Separately",
  hoh: "Head of Household",
};

function toDraft(r: TaxFilingResult): Draft {
  return {
    year: r.tax_year,
    taxesPaid: r.taxes_paid != null ? String(r.taxes_paid) : "",
    jamieIncome: r.jamie_income != null ? String(r.jamie_income) : "",
    refunds: r.refunds.map((refund) => ({
      id: refund.id,
      refundType: refund.refund_type,
      amount: String(refund.amount),
      allocations: refund.allocations.map((a) => ({
        id: a.id,
        amount: String(a.amount),
        destination: a.destination,
        description: a.description ?? "",
      })),
    })),
  };
}

function emptyDraft(year: number): Draft {
  return { year, taxesPaid: "", jamieIncome: "", refunds: [] };
}

function fmtMoney(n: number | null) {
  if (n == null) return "—";
  return n.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });
}

function fmtRefund(n: number) {
  return `-${fmtMoney(n)}`;
}

function parseMoney(s: string): number | null {
  const trimmed = s.trim();
  if (!trimmed) return null;
  const n = Number(trimmed.replace(/,/g, ""));
  return Number.isFinite(n) ? n : NaN;
}

export function FiledResults({ results, today, filingStatusByYear = {} }: Props) {
  const [rows, setRows] = useState(results);
  const [editing, setEditing] = useState<Draft | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const [expandedYears, setExpandedYears] = useState<Set<number>>(new Set());

  const usedYears = new Set(rows.map((r) => r.tax_year));
  // Most of the year, the return actually being finished is the PRIOR
  // calendar year's — same "which year needs attention" rule the Personal
  // and Business planners default to. Picking the current year here (as this
  // used to) meant the very first "+ Add a year" silently defaulted two
  // years too late.
  const nextAddableYear = defaultCpaYear(new Date(`${today}T12:00:00Z`), usedYears);

  function startEdit(r?: TaxFilingResult) {
    setError(null);
    setEditing(r ? toDraft(r) : emptyDraft(nextAddableYear));
  }

  function toggleExpanded(year: number) {
    setExpandedYears((prev) => {
      const next = new Set(prev);
      if (next.has(year)) {
        next.delete(year);
      } else {
        next.add(year);
      }
      return next;
    });
  }

  function save() {
    if (!editing) return;
    const taxesPaid = parseMoney(editing.taxesPaid);
    if (Number.isNaN(taxesPaid)) {
      setError("Taxes paid needs to be a number.");
      return;
    }
    const jamieIncome = parseMoney(editing.jamieIncome);
    if (Number.isNaN(jamieIncome)) {
      setError("Jamie's income needs to be a number.");
      return;
    }

    const refunds: Array<{
      id: string | null;
      refundType: string;
      amount: number;
      allocations: Array<{ id: string | null; amount: number; destination: string; description: string | null }>;
    }> = [];
    for (const r of editing.refunds) {
      if (!r.refundType.trim()) {
        setError("Every refund needs a type (e.g. Federal, State).");
        return;
      }
      const amount = parseMoney(r.amount);
      if (amount == null || Number.isNaN(amount)) {
        setError(`Give the ${r.refundType} refund an amount.`);
        return;
      }
      const allocations: Array<{ id: string | null; amount: number; destination: string; description: string | null }> = [];
      for (const a of r.allocations) {
        if (!a.destination.trim()) {
          setError(`Every split under ${r.refundType} needs a destination.`);
          return;
        }
        const allocAmount = parseMoney(a.amount);
        if (allocAmount == null || Number.isNaN(allocAmount)) {
          setError(`Give the "${a.destination}" split an amount.`);
          return;
        }
        allocations.push({ id: a.id, amount: allocAmount, destination: a.destination.trim(), description: a.description.trim() || null });
      }
      refunds.push({ id: r.id, refundType: r.refundType.trim(), amount, allocations });
    }

    setError(null);
    startTransition(async () => {
      const res = await saveTaxFilingYear({ year: editing.year, taxesPaid, jamieIncome, refunds });
      if (res.error) {
        setError(res.error);
        return;
      }
      setRows((prev) => {
        const without = prev.filter((r) => r.tax_year !== editing.year);
        const prior = prev.find((r) => r.tax_year === editing.year);
        const merged: TaxFilingResult = {
          id: prior?.id ?? crypto.randomUUID(),
          tax_year: editing.year,
          taxes_paid: taxesPaid,
          jamie_income: jamieIncome,
          refunds: refunds.map((r, i) => ({
            id: r.id ?? crypto.randomUUID(),
            tax_year: editing.year,
            refund_type: r.refundType,
            amount: r.amount,
            sort_order: i,
            created_at: prior?.refunds.find((x) => x.id === r.id)?.created_at ?? new Date().toISOString(),
            updated_at: new Date().toISOString(),
            allocations: r.allocations.map((a, j) => ({
              id: a.id ?? crypto.randomUUID(),
              refund_id: r.id ?? "",
              amount: a.amount,
              destination: a.destination,
              description: a.description,
              sort_order: j,
              created_at:
                prior?.refunds.find((x) => x.id === r.id)?.allocations.find((y) => y.id === a.id)?.created_at ??
                new Date().toISOString(),
              updated_at: new Date().toISOString(),
            })),
          })),
          created_at: prior?.created_at ?? new Date().toISOString(),
          updated_at: new Date().toISOString(),
        };
        return [...without, merged].sort((a, b) => b.tax_year - a.tax_year);
      });
      setEditing(null);
    });
  }

  function remove(year: number) {
    if (!confirm(`Delete the filed record for ${year}?`)) return;
    startTransition(async () => {
      const res = await deleteTaxFilingResult(year);
      if (res.error) {
        setError(res.error);
        return;
      }
      setRows((prev) => prev.filter((r) => r.tax_year !== year));
    });
  }

  return (
    <div className="space-y-3">
      <p className="text-xs text-faint">
        What actually happened once each year's return was filed. This is what
        jamie-money's Tax Center shows Jamie — it reads straight from here.
      </p>

      {error && <div className="rounded-lg bg-red-50 p-2 text-xs text-red-700">{error}</div>}

      <div className="space-y-2">
        {rows.map((r) => (
          <div key={r.tax_year} className="rounded-xl border border-border bg-card">
            {editing?.year === r.tax_year ? (
              <div className="p-3">
                <EditForm draft={editing} setDraft={setEditing} onSave={save} onCancel={() => setEditing(null)} pending={pending} />
              </div>
            ) : (
              <>
                <button
                  onClick={() => toggleExpanded(r.tax_year)}
                  className="w-full px-3 py-3 text-left hover:bg-surface transition-colors"
                >
                  <YearHeader
                    result={r}
                    filingStatus={filingStatusByYear[r.tax_year]}
                    isExpanded={expandedYears.has(r.tax_year)}
                  />
                </button>
                {expandedYears.has(r.tax_year) && (
                  <div className="px-3 pb-3 border-t border-border">
                    <YearDetails
                      result={r}
                      onEdit={() => startEdit(r)}
                      onDelete={() => remove(r.tax_year)}
                      pending={pending}
                    />
                  </div>
                )}
              </>
            )}
          </div>
        ))}

        {editing && !usedYears.has(editing.year) && (
          <div className="rounded-xl border border-border bg-card p-3">
            <EditForm draft={editing} setDraft={setEditing} onSave={save} onCancel={() => setEditing(null)} pending={pending} isNew />
          </div>
        )}
      </div>

      {!editing && (
        <button
          onClick={() => startEdit()}
          className="text-sm font-medium text-muted hover:text-foreground"
        >
          + Add a year
        </button>
      )}
    </div>
  );
}

function YearHeader({
  result,
  filingStatus,
  isExpanded,
}: {
  result: TaxFilingResult;
  filingStatus?: FilingStatus;
  isExpanded: boolean;
}) {
  const totalRefund = result.refunds.reduce((sum, r) => sum + r.amount, 0);
  return (
    <div className="flex items-center justify-between gap-3">
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2">
          <span className="font-medium text-foreground text-lg">{result.tax_year}</span>
          {filingStatus && (
            <span className="text-xs text-muted">· {FILING_STATUS_LABELS[filingStatus]}</span>
          )}
          <span className="text-xs text-faint ml-auto">
            {isExpanded ? "▼" : "▶"}
          </span>
        </div>
        <div className="mt-1 text-sm text-muted">
          Paid {fmtMoney(result.taxes_paid)}
          {result.refunds.length > 0 && (
            <>
              {" · Refund "}
              <span className="text-red-700">{fmtRefund(totalRefund)}</span>
            </>
          )}
          {result.jamie_income != null && <> · Jamie earned {fmtMoney(result.jamie_income)}</>}
        </div>
      </div>
    </div>
  );
}

function YearDetails({
  result,
  onEdit,
  onDelete,
  pending,
}: {
  result: TaxFilingResult;
  onEdit: () => void;
  onDelete: () => void;
  pending: boolean;
}) {
  const totalRefund = result.refunds.reduce((sum, r) => sum + r.amount, 0);
  return (
    <div className="pt-3 space-y-3">
      {result.refunds.length > 0 && (
        <div className="space-y-3">
          {result.refunds.map((refund) => {
            const allocated = refund.allocations.reduce((sum, a) => sum + a.amount, 0);
            const unallocated = refund.amount - allocated;
            return (
              <div key={refund.id} className="overflow-hidden rounded-lg border border-border">
                <div className="flex items-center justify-between bg-surface px-3 py-1.5">
                  <span className="text-sm font-medium text-foreground">{refund.refund_type}</span>
                  <span className="text-sm font-medium text-red-700">{fmtRefund(refund.amount)}</span>
                </div>
                {refund.allocations.length > 0 ? (
                  <div className="divide-y divide-border">
                    {refund.allocations.map((a) => (
                      <div key={a.id} className="px-3 py-2">
                        <div className="flex items-baseline justify-between gap-3">
                          <span className="text-sm text-foreground">{a.destination}</span>
                          <span className="shrink-0 text-sm font-medium text-foreground">{fmtMoney(a.amount)}</span>
                        </div>
                        {a.description && (
                          <div className="mt-1 text-xs text-faint">
                            <span className="font-medium">Note:</span> {a.description}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="px-3 py-2 text-xs text-faint">Not split out yet.</div>
                )}
                {Math.abs(unallocated) >= 1 && (
                  <div className="border-t border-border px-3 py-1.5 text-xs text-faint">
                    {unallocated > 0 ? `${fmtMoney(unallocated)} unaccounted for` : `${fmtMoney(-unallocated)} over the refund amount`}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
      <div className="flex gap-1 justify-end pt-2">
        <button
          onClick={onEdit}
          className="rounded-lg px-2 py-1 text-xs font-medium text-muted hover:bg-surface hover:text-foreground"
          aria-label={`Edit ${result.tax_year}`}
        >
          Edit
        </button>
        <button
          onClick={onDelete}
          disabled={pending}
          className="rounded-lg px-2 py-1 text-xs font-medium text-muted hover:bg-surface hover:text-red-700"
          aria-label={`Delete ${result.tax_year}`}
        >
          Delete
        </button>
      </div>
    </div>
  );
}

function EditForm({
  draft,
  setDraft,
  onSave,
  onCancel,
  pending,
  isNew,
}: {
  draft: Draft;
  setDraft: (d: Draft) => void;
  onSave: () => void;
  onCancel: () => void;
  pending: boolean;
  isNew?: boolean;
}) {
  function addRefund() {
    setDraft({ ...draft, refunds: [...draft.refunds, { id: null, refundType: "", amount: "", allocations: [] }] });
  }
  function updateRefund(index: number, patch: Partial<RefundDraft>) {
    setDraft({ ...draft, refunds: draft.refunds.map((r, i) => (i === index ? { ...r, ...patch } : r)) });
  }
  function removeRefund(index: number) {
    setDraft({ ...draft, refunds: draft.refunds.filter((_, i) => i !== index) });
  }
  function addAllocation(refundIndex: number) {
    updateRefund(refundIndex, {
      allocations: [...draft.refunds[refundIndex].allocations, { id: null, amount: "", destination: "", description: "" }],
    });
  }
  function updateAllocation(refundIndex: number, allocIndex: number, patch: Partial<AllocationDraft>) {
    const refund = draft.refunds[refundIndex];
    updateRefund(refundIndex, {
      allocations: refund.allocations.map((a, i) => (i === allocIndex ? { ...a, ...patch } : a)),
    });
  }
  function removeAllocation(refundIndex: number, allocIndex: number) {
    const refund = draft.refunds[refundIndex];
    updateRefund(refundIndex, { allocations: refund.allocations.filter((_, i) => i !== allocIndex) });
  }

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        {isNew ? (
          <label className="text-xs text-muted">
            Tax year
            <input
              type="number"
              value={draft.year}
              onChange={(e) => setDraft({ ...draft, year: parseInt(e.target.value, 10) || draft.year })}
              className="mt-0.5 block w-24 rounded-lg border border-border bg-surface px-2 py-1 text-sm font-medium text-foreground"
            />
          </label>
        ) : (
          <span className="font-medium">{draft.year}</span>
        )}
        <button onClick={onCancel} className="rounded-lg px-2 py-1 text-xs font-medium text-muted hover:text-foreground" aria-label="Cancel">
          Cancel
        </button>
      </div>

      <div className="grid grid-cols-2 gap-2">
        <label className="text-xs text-muted">
          Taxes paid
          <input
            type="text"
            inputMode="decimal"
            value={draft.taxesPaid}
            onChange={(e) => setDraft({ ...draft, taxesPaid: e.target.value })}
            placeholder="0"
            className="mt-0.5 w-full rounded-lg border border-border bg-surface px-2 py-1 text-sm text-foreground"
          />
        </label>
        <label className="text-xs text-muted">
          Jamie&apos;s income
          <input
            type="text"
            inputMode="decimal"
            value={draft.jamieIncome}
            onChange={(e) => setDraft({ ...draft, jamieIncome: e.target.value })}
            placeholder="0"
            className="mt-0.5 w-full rounded-lg border border-border bg-surface px-2 py-1 text-sm text-foreground"
          />
        </label>
      </div>
      <p className="-mt-2 text-[11px] text-faint">
        Money App only tracks Chris&apos;s books — this is typed in by hand, and
        feeds the married-vs-single estimate on jamie-money&apos;s Tax Story.
      </p>

      <div className="space-y-3">
        <div className="text-xs font-medium text-muted">Refunds</div>
        {draft.refunds.map((refund, ri) => (
          <div key={ri} className="overflow-hidden rounded-lg border border-border">
            <div className="grid grid-cols-[1fr_auto_auto] items-end gap-2 bg-surface p-2">
              <label className="text-xs text-muted">
                Type
                <input
                  type="text"
                  list="tax-refund-type-suggestions"
                  value={refund.refundType}
                  onChange={(e) => updateRefund(ri, { refundType: e.target.value })}
                  placeholder="e.g. Federal, State"
                  className="mt-0.5 w-full rounded-lg border border-border bg-card px-2 py-1 text-sm text-foreground"
                />
              </label>
              <label className="text-xs text-muted">
                Amount
                <input
                  type="text"
                  inputMode="decimal"
                  value={refund.amount}
                  onChange={(e) => updateRefund(ri, { amount: e.target.value })}
                  placeholder="0"
                  className="mt-0.5 w-28 rounded-lg border border-border bg-card px-2 py-1 text-sm text-foreground"
                />
              </label>
              <button
                onClick={() => removeRefund(ri)}
                className="rounded-lg px-2 py-1 text-xs font-medium text-muted hover:text-red-700"
                aria-label={`Remove ${refund.refundType || "refund"}`}
              >
                Remove
              </button>
            </div>

            <div className="divide-y divide-border">
              {refund.allocations.map((alloc, ai) => (
                <div key={ai} className="space-y-1.5 p-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-medium text-muted">Split {ai + 1}</span>
                    <button
                      onClick={() => removeAllocation(ri, ai)}
                      className="text-xs font-medium text-muted hover:text-red-700"
                      aria-label="Remove split"
                    >
                      Remove
                    </button>
                  </div>
                  <div className="grid grid-cols-[1fr_auto] gap-1.5">
                    <label className="text-xs text-muted">
                      Where it went
                      <input
                        type="text"
                        value={alloc.destination}
                        onChange={(e) => updateAllocation(ri, ai, { destination: e.target.value })}
                        placeholder="e.g. paid down the Amex"
                        className="mt-0.5 w-full rounded-lg border border-border bg-card px-2 py-1 text-sm text-foreground"
                      />
                    </label>
                    <label className="text-xs text-muted">
                      Amount
                      <input
                        type="text"
                        inputMode="decimal"
                        value={alloc.amount}
                        onChange={(e) => updateAllocation(ri, ai, { amount: e.target.value })}
                        placeholder="0"
                        className="mt-0.5 w-24 rounded-lg border border-border bg-card px-2 py-1 text-sm text-foreground"
                      />
                    </label>
                  </div>
                  <label className="block text-xs text-muted">
                    Note (optional) — explain why
                    <input
                      type="text"
                      value={alloc.description}
                      onChange={(e) => updateAllocation(ri, ai, { description: e.target.value })}
                      placeholder="e.g. cleared the highest-interest card first"
                      className="mt-0.5 w-full rounded-lg border border-border bg-card px-2 py-1 text-sm text-foreground"
                    />
                  </label>
                </div>
              ))}
              <button
                onClick={() => addAllocation(ri)}
                className="p-2 text-left text-xs font-medium text-muted hover:text-foreground"
              >
                + Split out where it went
              </button>
            </div>
          </div>
        ))}
        <button onClick={addRefund} className="text-xs font-medium text-muted hover:text-foreground">
          + Add a refund (Federal, State, ...)
        </button>
      </div>

      <datalist id="tax-refund-type-suggestions">
        {REFUND_TYPE_SUGGESTIONS.map((t) => (
          <option key={t} value={t} />
        ))}
      </datalist>

      <button
        onClick={onSave}
        disabled={pending}
        className="w-full rounded-lg bg-foreground py-1.5 text-sm font-medium text-card disabled:opacity-50"
      >
        {pending ? "Saving…" : "Save"}
      </button>
    </div>
  );
}
