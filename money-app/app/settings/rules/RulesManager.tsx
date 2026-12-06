"use client";

import { useState, useTransition } from "react";
import { createRule, updateRule, deleteRule, applyRules } from "./actions";
import type { RuleInput } from "./actions";
import {
  summarizeConditions,
  summarizeActions,
  type TransactionRule,
} from "@/lib/transaction-rules";

// ─── form state ───────────────────────────────────────────────────────────────

type FormState = {
  name: string;
  payee_match: "contains" | "starts_with" | "exact";
  payee_value: string;
  amount_min: string;
  amount_max: string;
  account_value: string;
  direction: "" | "spending" | "income";
  set_category: string;
  set_category_enabled: boolean;
  set_payee: string;
  set_payee_enabled: boolean;
  set_exclusion: string;
  set_reviewed: string;
};

const BLANK: FormState = {
  name: "",
  payee_match: "contains",
  payee_value: "",
  amount_min: "",
  amount_max: "",
  account_value: "",
  direction: "",
  set_category: "",
  set_category_enabled: false,
  set_payee: "",
  set_payee_enabled: false,
  set_exclusion: "",
  set_reviewed: "",
};

function ruleToForm(rule: TransactionRule): FormState {
  return {
    name: rule.name,
    payee_match: rule.payee_match ?? "contains",
    payee_value: rule.payee_value ?? "",
    amount_min: rule.amount_min != null ? String(rule.amount_min) : "",
    amount_max: rule.amount_max != null ? String(rule.amount_max) : "",
    account_value: rule.account_value ?? "",
    direction: rule.direction ?? "",
    set_category: rule.set_category ?? "",
    set_category_enabled: rule.set_category != null,
    set_payee: rule.set_payee ?? "",
    set_payee_enabled: rule.set_payee != null,
    set_exclusion: rule.set_exclusion != null ? String(rule.set_exclusion) : "",
    set_reviewed: rule.set_reviewed != null ? String(rule.set_reviewed) : "",
  };
}

function formToInput(form: FormState, priority: number): RuleInput {
  return {
    name: form.name.trim(),
    enabled: true,
    priority,
    payee_match: form.payee_value.trim() ? form.payee_match : null,
    payee_value: form.payee_value.trim() || null,
    amount_min: form.amount_min ? Number(form.amount_min) : null,
    amount_max: form.amount_max ? Number(form.amount_max) : null,
    account_value: form.account_value.trim() || null,
    direction: form.direction || null,
    set_category: form.set_category_enabled ? form.set_category.trim() : null,
    set_payee: form.set_payee_enabled ? form.set_payee.trim() || null : null,
    set_exclusion: form.set_exclusion !== "" ? form.set_exclusion === "true" : null,
    set_reviewed: form.set_reviewed !== "" ? form.set_reviewed === "true" : null,
  };
}

// ─── main component ───────────────────────────────────────────────────────────

export function RulesManager({
  initialRules,
  categories,
  tagNames,
}: {
  initialRules: TransactionRule[];
  categories: string[];
  /** Personal tag id → name, so tag rules read "Add tag → Amex". */
  tagNames?: Record<string, string>;
}) {
  const tagNameMap = new Map(Object.entries(tagNames ?? {}));
  const [rules, setRules] = useState(initialRules);
  const [modalRule, setModalRule] = useState<TransactionRule | "new" | null>(null);
  const [form, setForm] = useState<FormState>(BLANK);
  const [applyStatus, setApplyStatus] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  const openCreate = () => {
    setForm(BLANK);
    setModalRule("new");
  };

  const openEdit = (rule: TransactionRule) => {
    setForm(ruleToForm(rule));
    setModalRule(rule);
  };

  const closeModal = () => setModalRule(null);

  const handleSave = () => {
    const input = formToInput(
      form,
      modalRule === "new" ? (rules.length > 0 ? Math.max(...rules.map((r) => r.priority)) + 1 : 0) : (modalRule as TransactionRule).priority
    );
    if (!input.name) return;

    startTransition(async () => {
      if (modalRule === "new") {
        const res = await createRule(input);
        if (!res.error) {
          const fake: TransactionRule = {
            ...input,
            id: crypto.randomUUID(),
            user_id: "",
            created_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
          };
          setRules((prev) => [...prev, fake]);
        }
      } else {
        const rule = modalRule as TransactionRule;
        const res = await updateRule(rule.id, input);
        if (!res.error) {
          setRules((prev) => prev.map((r) => (r.id === rule.id ? { ...r, ...input } : r)));
        }
      }
      closeModal();
    });
  };

  const handleDelete = (id: string) => {
    startTransition(async () => {
      await deleteRule(id);
      setRules((prev) => prev.filter((r) => r.id !== id));
    });
  };

  const handleToggle = (rule: TransactionRule) => {
    startTransition(async () => {
      await updateRule(rule.id, { enabled: !rule.enabled });
      setRules((prev) => prev.map((r) => (r.id === rule.id ? { ...r, enabled: !r.enabled } : r)));
    });
  };

  const handleMove = (id: string, dir: "up" | "down") => {
    const idx = rules.findIndex((r) => r.id === id);
    if (idx === -1) return;
    const next = dir === "up" ? idx - 1 : idx + 1;
    if (next < 0 || next >= rules.length) return;

    const reordered = [...rules];
    [reordered[idx], reordered[next]] = [reordered[next], reordered[idx]];
    const updated = reordered.map((r, i) => ({ ...r, priority: i }));
    setRules(updated);

    startTransition(async () => {
      await Promise.all([
        updateRule(updated[idx].id, { priority: updated[idx].priority }),
        updateRule(updated[next].id, { priority: updated[next].priority }),
      ]);
    });
  };

  const handleApply = () => {
    // No undo, and it can touch every past row — say what it will and won't do.
    const ok = window.confirm(
      "Run your rules on every past transaction?\n\n" +
        "This can change a lot of rows and can't be undone.\n\n" +
        "Left alone: categories you picked yourself, split charges, rows sent to " +
        "Business, and anything already reconciled.",
    );
    if (!ok) return;
    setApplyStatus("applying");
    startTransition(async () => {
      const res = await applyRules();
      if (res.error) {
        setApplyStatus(`Error: ${res.error}`);
      } else {
        setApplyStatus(`Done — ${res.updated} transaction${res.updated !== 1 ? "s" : ""} updated`);
        setTimeout(() => setApplyStatus(null), 4000);
      }
    });
  };

  const set = (k: keyof FormState, v: string | boolean) =>
    setForm((f) => ({ ...f, [k]: v }));

  const enabledCount = rules.filter((r) => r.enabled).length;

  return (
    <>
      {/* header row */}
      <div className="flex items-center justify-between mb-4 flex-wrap gap-3">
        <p className="text-xs text-faint bg-surface border border-border rounded-lg px-4 py-2.5">
          {rules.length} rule{rules.length !== 1 ? "s" : ""} · {enabledCount} enabled · first matching rule wins
        </p>
        <div className="flex items-center gap-2">
          {applyStatus && (
            <span className={`text-xs font-medium px-3 py-1.5 rounded-lg border ${applyStatus === "applying" ? "text-muted border-border bg-card" : applyStatus.startsWith("Error") ? "text-neg border-neg/30 bg-neg/10" : "text-pos border-pos/30 bg-pos/10"}`}>
              {applyStatus === "applying" ? "Applying…" : applyStatus}
            </span>
          )}
          <button
            onClick={handleApply}
            disabled={isPending || rules.filter((r) => r.enabled).length === 0}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold text-foreground bg-card border border-border hover:bg-surface disabled:opacity-50 shadow-sm"
          >
            Apply to all transactions
          </button>
          <button
            onClick={openCreate}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-semibold shadow-sm transition-colors"
          >
            <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" />
            </svg>
            New rule
          </button>
        </div>
      </div>

      {/* empty state */}
      {rules.length === 0 && (
        <div className="rounded-xl border border-dashed border-ring bg-card p-10 text-center">
          <div className="w-12 h-12 mx-auto rounded-xl bg-accent/10 flex items-center justify-center mb-3">
            <svg className="w-6 h-6 text-accent" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2" />
            </svg>
          </div>
          <p className="text-sm font-semibold text-foreground">No rules yet</p>
          <p className="text-xs text-muted mt-1 mb-4">Rules auto-categorize or rename transactions when they match a pattern.</p>
          <button onClick={openCreate} className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-semibold shadow-sm">
            Create your first rule
          </button>
        </div>
      )}

      {/* rule list */}
      <div className="space-y-2">
        {rules.map((rule, idx) => (
          <div
            key={rule.id}
            className={`rounded-xl border bg-card shadow-sm overflow-hidden transition-opacity ${rule.enabled ? "" : "opacity-60"}`}
          >
            <div className="px-4 py-3 flex items-start gap-3">
              {/* priority arrows */}
              <div className="flex flex-col gap-0.5 mt-0.5 shrink-0">
                <button onClick={() => handleMove(rule.id, "up")} disabled={idx === 0} className="p-0.5 text-faint hover:text-muted disabled:opacity-0">
                  <svg className="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 15l7-7 7 7" /></svg>
                </button>
                <button onClick={() => handleMove(rule.id, "down")} disabled={idx === rules.length - 1} className="p-0.5 text-faint hover:text-muted disabled:opacity-0">
                  <svg className="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" /></svg>
                </button>
              </div>

              {/* content */}
              <div className="flex-1 min-w-0">
                <p className="text-sm font-semibold text-foreground">{rule.name}</p>
                <p className="text-xs text-muted mt-0.5">
                  <span className="font-medium text-faint">IF</span> {summarizeConditions(rule)}
                </p>
                <p className="text-xs text-accent mt-0.5">
                  <span className="font-medium text-faint">THEN</span> {summarizeActions(rule, tagNameMap)}
                </p>
              </div>

              {/* actions */}
              <div className="flex items-center gap-2 shrink-0">
                {/* toggle */}
                <button
                  onClick={() => handleToggle(rule)}
                  className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors focus:outline-none ${rule.enabled ? "bg-indigo-600" : "bg-surface"}`}
                >
                  <span className={`pointer-events-none inline-block h-4 w-4 rounded-full bg-card shadow ring-0 transition-transform ${rule.enabled ? "translate-x-4" : "translate-x-0"}`} />
                </button>
                <button onClick={() => openEdit(rule)} className="p-1.5 text-faint hover:text-muted rounded hover:bg-surface">
                  <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" /></svg>
                </button>
                <button onClick={() => handleDelete(rule.id)} className="p-1.5 text-faint hover:text-neg rounded hover:bg-neg/10">
                  <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" /></svg>
                </button>
              </div>
            </div>
          </div>
        ))}
      </div>

      {/* modal */}
      {modalRule !== null && (
        <div
          className="fixed inset-0 z-[70] flex items-center justify-center p-4 bg-black/40 backdrop-blur-sm"
          // Only close when the press starts on the backdrop — otherwise a
          // drag-select inside a field that ends outside the card closes the form.
          onMouseDown={(e) => { if (e.target === e.currentTarget) closeModal(); }}
        >
          <div className="bg-card rounded-2xl shadow-xl w-full max-w-lg overflow-hidden" onClick={(e) => e.stopPropagation()}>
            <div className="px-6 py-4 border-b border-border flex items-center justify-between">
              <h3 className="text-base font-bold text-foreground">
                {modalRule === "new" ? "New rule" : "Edit rule"}
              </h3>
              <button onClick={closeModal} className="p-1 text-faint hover:text-muted rounded">
                <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" /></svg>
              </button>
            </div>

            <div className="px-6 py-5 space-y-5 max-h-[70vh] overflow-y-auto">
              {/* name */}
              <div>
                <label className="block text-xs font-semibold text-muted mb-1">Rule name</label>
                <input
                  type="text"
                  value={form.name}
                  onChange={(e) => set("name", e.target.value)}
                  placeholder="e.g. Gas stations"
                  className="w-full px-3 py-2 text-sm border border-border rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </div>

              {/* conditions */}
              <div>
                <p className="text-xs font-bold text-muted uppercase tracking-wider mb-3">Conditions — IF…</p>
                <div className="space-y-3">
                  {/* direction */}
                  <div>
                    <label className="block text-xs font-semibold text-muted mb-1">Direction</label>
                    <div className="flex gap-2">
                      {([
                        { v: "", label: "Either" },
                        { v: "spending", label: "Spending" },
                        { v: "income", label: "Income" },
                      ] as const).map((opt) => (
                        <button
                          key={opt.v}
                          type="button"
                          onClick={() => set("direction", opt.v)}
                          className={`flex-1 px-3 py-2 text-xs font-semibold rounded-lg border transition-colors ${
                            form.direction === opt.v
                              ? "bg-indigo-600 text-white border-indigo-600"
                              : "bg-card text-muted border-border hover:bg-surface"
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* payee */}
                  <div>
                    <label className="block text-xs font-semibold text-muted mb-1">Payee</label>
                    <div className="flex gap-2">
                      <select
                        value={form.payee_match}
                        onChange={(e) => set("payee_match", e.target.value)}
                        className="px-2 py-2 text-xs border border-border rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500 bg-card"
                      >
                        <option value="contains">contains</option>
                        <option value="starts_with">starts with</option>
                        <option value="exact">exactly</option>
                      </select>
                      <input
                        type="text"
                        value={form.payee_value}
                        onChange={(e) => set("payee_value", e.target.value)}
                        placeholder="e.g. SHELL"
                        className="flex-1 px-3 py-2 text-sm border border-border rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500"
                      />
                    </div>
                  </div>

                  {/* amount */}
                  <div>
                    <label className="block text-xs font-semibold text-muted mb-1">Amount (optional — absolute value)</label>
                    <div className="flex items-center gap-2">
                      <span className="text-xs text-faint">between $</span>
                      <input
                        type="number"
                        min="0"
                        step="0.01"
                        value={form.amount_min}
                        onChange={(e) => set("amount_min", e.target.value)}
                        placeholder="0"
                        className="w-24 px-2 py-2 text-sm border border-border rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500"
                      />
                      <span className="text-xs text-faint">and $</span>
                      <input
                        type="number"
                        min="0"
                        step="0.01"
                        value={form.amount_max}
                        onChange={(e) => set("amount_max", e.target.value)}
                        placeholder="any"
                        className="w-24 px-2 py-2 text-sm border border-border rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500"
                      />
                    </div>
                  </div>

                  {/* account */}
                  <div>
                    <label className="block text-xs font-semibold text-muted mb-1">Account (optional)</label>
                    <input
                      type="text"
                      value={form.account_value}
                      onChange={(e) => set("account_value", e.target.value)}
                      placeholder="e.g. BOA Checking 4192"
                      className="w-full px-3 py-2 text-sm border border-border rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500"
                    />
                  </div>
                </div>
              </div>

              {/* actions */}
              <div>
                <p className="text-xs font-bold text-muted uppercase tracking-wider mb-3">Actions — THEN…</p>
                <div className="space-y-3">
                  {/* set category */}
                  <div>
                    <label className="flex items-center gap-2 text-xs font-semibold text-muted mb-1 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={form.set_category_enabled}
                        onChange={(e) => set("set_category_enabled", e.target.checked)}
                        className="rounded border-ring text-accent"
                      />
                      Set category
                    </label>
                    {form.set_category_enabled && (
                      <input
                        type="text"
                        list="categories-list"
                        value={form.set_category}
                        onChange={(e) => set("set_category", e.target.value)}
                        placeholder="e.g. Gas & Fuel"
                        className="w-full px-3 py-2 text-sm border border-border rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500"
                      />
                    )}
                    <datalist id="categories-list">
                      {categories.map((c) => <option key={c} value={c} />)}
                    </datalist>
                  </div>

                  {/* rename payee */}
                  <div>
                    <label className="flex items-center gap-2 text-xs font-semibold text-muted mb-1 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={form.set_payee_enabled}
                        onChange={(e) => set("set_payee_enabled", e.target.checked)}
                        className="rounded border-ring text-accent"
                      />
                      Rename payee to
                    </label>
                    {form.set_payee_enabled && (
                      <input
                        type="text"
                        value={form.set_payee}
                        onChange={(e) => set("set_payee", e.target.value)}
                        placeholder="e.g. Shell Gas Station"
                        className="w-full px-3 py-2 text-sm border border-border rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500"
                      />
                    )}
                  </div>

                  {/* exclusion */}
                  <div>
                    <label className="block text-xs font-semibold text-muted mb-1">Exclusion</label>
                    <select
                      value={form.set_exclusion}
                      onChange={(e) => set("set_exclusion", e.target.value)}
                      className="px-2 py-2 text-xs border border-border rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500 bg-card"
                    >
                      <option value="">Don&apos;t change</option>
                      <option value="true">Mark excluded</option>
                      <option value="false">Mark not excluded</option>
                    </select>
                  </div>

                  {/* reviewed */}
                  <div>
                    <label className="block text-xs font-semibold text-muted mb-1">Reviewed</label>
                    <select
                      value={form.set_reviewed}
                      onChange={(e) => set("set_reviewed", e.target.value)}
                      className="px-2 py-2 text-xs border border-border rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500 bg-card"
                    >
                      <option value="">Don&apos;t change</option>
                      <option value="true">Mark reviewed</option>
                      <option value="false">Mark unreviewed</option>
                    </select>
                  </div>
                </div>
              </div>
            </div>

            <div className="px-6 py-4 border-t border-border flex items-center justify-end gap-2">
              <button onClick={closeModal} className="px-4 py-2 text-sm text-muted hover:text-foreground rounded-lg hover:bg-surface">
                Cancel
              </button>
              <button
                onClick={handleSave}
                disabled={!form.name.trim() || isPending}
                className="px-4 py-2 text-sm font-semibold text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg disabled:opacity-50 shadow-sm"
              >
                {isPending ? "Saving…" : "Save rule"}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}