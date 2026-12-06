"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { createCategoryAndReturn, type BillCategory } from "./actions";

export type BillForm = {
  id?: string;
  payee_name: string;
  amount: number;
  due_day_of_month: number;
  autopay: boolean;
  affects_credit: boolean;
  notes: string;
  pay_from_account?: string | null;
  category_id?: string | null;
};

const INPUT =
  "w-full bg-card border border-border rounded-lg px-3 py-2 text-sm text-foreground focus:outline-none focus:ring-1 focus:ring-indigo-400";
const LABEL = "text-xs font-medium text-muted mb-1 block";

export type BillSavePayload = {
  payee_name: string;
  amount: number;
  due_day_of_month: number;
  autopay: boolean;
  affects_credit: boolean;
  notes?: string | null;
  pay_from_account?: string | null;
  category_id?: string | null;
};

export function BillModal({
  open,
  initial,
  accountNames = [],
  categories = [],
  onSave,
  onClose,
}: {
  open: boolean;
  initial: BillForm | null;
  accountNames?: string[];
  categories?: BillCategory[];
  onSave: (id: string | undefined, payload: BillSavePayload) => Promise<void>;
  onClose: () => void;
}) {
  const router = useRouter();
  const formRef = useRef<HTMLFormElement>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [categoryId, setCategoryId] = useState<string>("");
  const [newGroupName, setNewGroupName] = useState<string>("");

  useEffect(() => {
    if (open) { setCategoryId(initial?.category_id ?? ""); setNewGroupName(""); }
  }, [open, initial?.category_id]); // eslint-disable-line react-hooks/exhaustive-deps

  const isEdit = !!initial?.id;

  if (!open) return null;

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (categoryId === "__new__" && !newGroupName.trim()) {
      setError("Enter a name for the new group."); return;
    }
    setSubmitting(true);
    setError(null);

    // Read the form BEFORE any await — after an await the submit event has
    // been dispatched and e.currentTarget is reset to null, so reading it
    // then throws and leaves the button stuck on "Saving…".
    const fd = new FormData(e.currentTarget);

    let resolvedCategoryId: string | null = categoryId === "__new__" ? null : categoryId || null;
    if (categoryId === "__new__" && newGroupName.trim()) {
      try {
        const created = await createCategoryAndReturn(newGroupName.trim());
        resolvedCategoryId = created.id;
      } catch { setError("Failed to create group."); setSubmitting(false); return; }
    }
    const payload = {
      payee_name: String(fd.get("payee_name") ?? "").trim(),
      amount: Number(fd.get("amount") ?? 0),
      due_day_of_month: Number(fd.get("due_day_of_month") ?? 1),
      autopay: fd.get("autopay") === "on",
      affects_credit: fd.get("affects_credit") === "on",
      notes: String(fd.get("notes") ?? "").trim() || null,
      pay_from_account: String(fd.get("pay_from_account") ?? "").trim() || null,
      category_id: resolvedCategoryId,
    };

    if (!payload.payee_name) {
      setError("Payee name is required");
      setSubmitting(false);
      return;
    }

    try {
      await onSave(isEdit ? initial?.id : undefined, payload);
      formRef.current?.reset();
      onClose();
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save bill");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div
      className="fixed inset-0 bg-black/50 z-[70] flex items-center justify-center p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="bg-card border border-border rounded-xl w-full max-w-md shadow-xl">
        <div className="flex items-center justify-between px-5 py-4 border-b border-border">
          <div>
            <h2 className="text-sm font-semibold text-foreground">
              {isEdit ? "Edit bill" : "Add a bill"}
            </h2>
            <p className="text-xs text-muted mt-0.5">
              Recurring monthly bill — shows up on the checklist every month.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-faint hover:text-foreground text-lg leading-none"
          >
            ✕
          </button>
        </div>

        <form ref={formRef} onSubmit={handleSubmit} className="p-5 space-y-4">
          <div>
            <label className={LABEL}>Payee *</label>
            <input
              name="payee_name"
              required
              defaultValue={initial?.payee_name ?? ""}
              placeholder="e.g. Verizon, PG&E, Chase Card"
              className={INPUT}
              autoFocus
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className={LABEL}>Amount ($) *</label>
              <input
                name="amount"
                type="number"
                step="0.01"
                min="0"
                required
                defaultValue={initial?.amount ?? ""}
                placeholder="0.00"
                className={INPUT}
              />
            </div>
            <div>
              <label className={LABEL}>Due day of month *</label>
              <input
                name="due_day_of_month"
                type="number"
                min="1"
                max="31"
                required
                defaultValue={initial?.due_day_of_month ?? 1}
                className={INPUT}
              />
            </div>
          </div>

          <div>
            <label className={LABEL}>Paid from <span className="text-faint font-normal">(optional)</span></label>
            <select
              name="pay_from_account"
              defaultValue={initial?.pay_from_account ?? ""}
              className={INPUT}
            >
              <option value="">— Select account —</option>
              {(() => {
                const current = initial?.pay_from_account?.trim();
                const opts = current && !accountNames.includes(current)
                  ? [current, ...accountNames]
                  : accountNames;
                return opts.map((name) => (
                  <option key={name} value={name}>{name}</option>
                ));
              })()}
            </select>
          </div>

          <div>
            <label className={LABEL}>Group <span className="text-faint font-normal">(optional)</span></label>
            <select
              value={categoryId}
              onChange={(e) => { setCategoryId(e.target.value); setNewGroupName(""); }}
              className={INPUT}
            >
              <option value="">— No group —</option>
              {categories.map((cat) => (
                <option key={cat.id} value={cat.id}>{cat.name}</option>
              ))}
              <option value="__new__">+ New group…</option>
            </select>
            {categoryId === "__new__" && (
              <input type="text" value={newGroupName} onChange={(e) => setNewGroupName(e.target.value)}
                placeholder="Group name (e.g. Credit Cards, Utilities)"
                className={`${INPUT} mt-2`} autoFocus />
            )}
          </div>

          <div className="space-y-2 pt-1">
            <label className="flex items-center gap-2 text-sm text-foreground">
              <input
                type="checkbox"
                name="affects_credit"
                defaultChecked={initial?.affects_credit ?? false}
                className="w-4 h-4 rounded border-ring text-purple-700 focus:ring-purple-400"
              />
              <span className="inline-flex items-center gap-1.5">
                <svg className="w-3.5 h-3.5 text-purple-700" fill="currentColor" viewBox="0 0 20 20">
                  <path d="M10 2l2.39 4.84L18 7.62l-4 3.9.94 5.48L10 14.4l-4.94 2.6L6 11.52l-4-3.9 5.61-.78L10 2z" />
                </svg>
                Affects credit report (missing this hurts my score)
              </span>
            </label>
            <label className="flex items-center gap-2 text-sm text-foreground">
              <input
                type="checkbox"
                name="autopay"
                defaultChecked={initial?.autopay ?? false}
                className="w-4 h-4 rounded border-ring text-accent focus:ring-sky-400"
              />
              <span>Autopay is on for this bill</span>
            </label>
          </div>

          <div>
            <label className={LABEL}>Notes <span className="text-faint font-normal">(optional)</span></label>
            <input
              name="notes"
              defaultValue={initial?.notes ?? ""}
              placeholder="e.g. paid from Chase checking"
              className={INPUT}
            />
          </div>

          {error && (
            <p className="text-xs text-neg bg-neg/10 border border-neg/30 rounded-md px-3 py-2">
              {error}
            </p>
          )}

          <div className="flex gap-3 pt-1">
            <button
              type="button"
              onClick={onClose}
              className="flex-1 py-2 text-sm text-muted border border-border rounded-lg hover:bg-surface transition-colors"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="flex-1 py-2 text-sm font-semibold bg-indigo-600 text-white rounded-lg hover:bg-indigo-700 disabled:opacity-50 transition-colors"
            >
              {submitting ? "Saving…" : isEdit ? "Save changes" : "Add bill"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}