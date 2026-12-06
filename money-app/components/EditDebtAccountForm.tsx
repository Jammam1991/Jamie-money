"use client";

import { useState, useTransition } from "react";
import { deleteDebtAccount, updateDebtAccount } from "@/lib/debt-actions";
import { thrownActionMessage } from "@/lib/action-error";

function MoneyInput({ name, defaultValue }: { name: string; defaultValue: number }) {
  const fmtMoney = (n: number) =>
    "$" + n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const [raw, setRaw] = useState(defaultValue);
  const [text, setText] = useState(() => fmtMoney(defaultValue));
  return (
    <>
      <input
        type="text"
        inputMode="decimal"
        value={text}
        onChange={e => setText(e.target.value)}
        onFocus={e => { setText(raw === 0 ? "" : String(raw)); e.target.select(); }}
        onBlur={() => {
          const n = parseFloat(text.replace(/[$,]/g, ""));
          const safe = isNaN(n) ? 0 : Math.abs(n);
          setRaw(safe);
          setText(fmtMoney(safe));
        }}
        className={INPUT}
      />
      <input type="hidden" name={name} value={raw} />
    </>
  );
}
import {
  DEBT_SECTIONS,
  DEBT_SECURED_BY,
  DEBT_TYPES,
  type DebtAccount,
  type DebtScope,
  type RateType,
} from "@/lib/debt";

const INPUT =
  "w-full bg-card border border-border rounded-lg px-3 py-2 text-sm text-foreground focus:outline-none focus:ring-1 focus:ring-indigo-400";
const LABEL = "text-xs font-medium text-muted mb-1 block";

const SCOPE_OPTIONS: { value: DebtScope; label: string }[] = [
  { value: "chris", label: "Chris" },
  { value: "jamie", label: "Jamie" },
  { value: "joint", label: "Joint" },
  { value: "business", label: "Business" },
  { value: "lennon", label: "Lennon" },
];

export function EditDebtAccountForm({
  account,
  sections,
}: {
  account: DebtAccount;
  sections?: string[];
}) {
  const [isSaving, startSave] = useTransition();
  const [isDeleting, startDelete] = useTransition();
  const [rateType, setRateType] = useState<RateType>(account.rate_type);
  const [hasIntro, setHasIntro] = useState(account.intro_rate != null);

  // A failed save keeps the form as typed and says so (it used to jump to the
  // page's error screen, losing the edits, or close as if it had saved).
  const [error, setError] = useState<string | null>(null);
  function handleSubmit(formData: FormData) {
    setError(null);
    startSave(async () => {
      try {
        await updateDebtAccount(account.id, formData);
      } catch (e) {
        setError(thrownActionMessage(e, "Couldn't save the changes"));
      }
    });
  }

  function handleDelete() {
    if (!confirm(`Delete "${account.name}"? This cannot be undone.`)) return;
    startDelete(async () => {
      await deleteDebtAccount(account.id, account.scope);
    });
  }

  return (
    <form action={handleSubmit} className="space-y-4">
      <div>
        <label className={LABEL}>Name *</label>
        <input name="name" required defaultValue={account.name} className={INPUT} />
      </div>

      <div className="grid grid-cols-2 gap-3">
        <div>
          <label className={LABEL}>Type *</label>
          <select name="type" required className={INPUT} defaultValue={account.type}>
            {DEBT_TYPES.map((t) => (
              <option key={t.value} value={t.value}>
                {t.label}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className={LABEL}>Owner *</label>
          <select name="scope" required className={INPUT} defaultValue={account.scope}>
            {SCOPE_OPTIONS.map((s) => (
              <option key={s.value} value={s.value}>
                {s.label}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Who's personally on the hook, which is a different question from whose
          debt it is — a business card someone signed for is still their risk. */}
      <div>
        <label className={LABEL}>Personally secured by</label>
        <select name="secured_by" className={INPUT} defaultValue={account.secured_by ?? ""}>
          <option value="">Nobody — no personal guarantee</option>
          {DEBT_SECURED_BY.map((s) => (
            <option key={s.value} value={s.value}>
              {s.label}
            </option>
          ))}
        </select>
      </div>

      <div className="grid grid-cols-2 gap-3">
        <div>
          <label className={LABEL}>Balance ($)</label>
          <MoneyInput name="balance" defaultValue={account.balance} />
        </div>
        <div>
          <label className={LABEL}>
            {hasIntro ? "Regular APR (%) — after intro" : "APR (%)"}
          </label>
          <input
            name="interest_rate"
            type="number"
            min="0"
            step="0.01"
            defaultValue={account.interest_rate.toString()}
            className={INPUT}
          />
        </div>
      </div>

      {/* Rate type toggle */}
      <div>
        <label className={LABEL}>Interest rate type</label>
        <input type="hidden" name="rate_type" value={rateType} />
        <div className="flex rounded-lg border border-border overflow-hidden text-sm font-medium">
          {(["fixed", "variable"] as const).map((t) => (
            <button
              key={t}
              type="button"
              onClick={() => setRateType(t)}
              className={`flex-1 py-2 transition-colors capitalize ${
                rateType === t
                  ? "bg-indigo-600 text-white"
                  : "bg-card text-muted hover:bg-surface"
              }`}
            >
              {t}
            </button>
          ))}
        </div>
      </div>

      {/* Intro rate */}
      <label className="flex items-center gap-3 cursor-pointer select-none">
        <input
          type="checkbox"
          checked={hasIntro}
          onChange={(e) => setHasIntro(e.target.checked)}
          className="w-4 h-4 rounded border-ring text-accent focus:ring-indigo-400"
        />
        <span className="text-sm text-foreground">Has intro / promotional rate</span>
      </label>

      {hasIntro && (
        <div className="grid grid-cols-2 gap-3 pl-7">
          <div>
            <label className={LABEL}>Intro APR (%)</label>
            <input
              name="intro_rate"
              type="number"
              min="0"
              step="0.01"
              placeholder="e.g. 0.00"
              defaultValue={account.intro_rate ?? ""}
              className={INPUT}
            />
          </div>
          <div>
            <label className={LABEL}>Intro expires</label>
            <input
              name="intro_rate_expires"
              type="date"
              defaultValue={account.intro_rate_expires ?? ""}
              className={INPUT}
            />
          </div>
        </div>
      )}

      <div className="grid grid-cols-2 gap-3">
        <div>
          <label className={LABEL}>Min payment / mo ($)</label>
          <MoneyInput name="min_monthly_payment" defaultValue={account.min_monthly_payment} />
        </div>
        <div>
          <label className={LABEL}>Opened</label>
          <input
            name="opened_date"
            type="date"
            defaultValue={account.opened_date ?? ""}
            className={INPUT}
          />
        </div>
      </div>

      <div>
        <label className={LABEL}>Section</label>
        <select name="section" className={INPUT} defaultValue={account.section ?? ""}>
          <option value="">Personal</option>
          {(sections ?? [...DEBT_SECTIONS]).map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </select>
      </div>

      <div className="grid grid-cols-2 gap-3">
        <div>
          <label className={LABEL}>Credit report day</label>
          <input
            name="credit_report_day"
            type="number"
            min="1"
            max="28"
            placeholder="e.g. 15"
            defaultValue={account.credit_report_day ?? ""}
            className={INPUT}
          />
          <p className="text-[10px] text-faint mt-1">Day of month balance reports to bureau</p>
        </div>
        <div>
          <label className={LABEL}>Loan term (months)</label>
          <input
            name="term_months"
            type="number"
            min="1"
            step="1"
            placeholder="e.g. 60"
            defaultValue={account.term_months ?? ""}
            className={INPUT}
          />
          <p className="text-[10px] text-faint mt-1">e.g. 60 = 5 yr · 360 = 30 yr</p>
        </div>
      </div>

      <div>
        <label className={LABEL}>Notes</label>
        <textarea
          name="notes"
          rows={2}
          defaultValue={account.notes ?? ""}
          className={INPUT + " resize-none"}
        />
      </div>

      {error && <p role="alert" className="text-sm text-neg">{error}</p>}
      <div className="flex flex-col-reverse sm:flex-row gap-3 pt-1">
        <button
          type="button"
          onClick={handleDelete}
          disabled={isDeleting || isSaving}
          className="sm:flex-1 py-2 text-sm font-semibold text-neg border border-neg/30 rounded-lg hover:bg-neg/10 disabled:opacity-50 transition-colors"
        >
          {isDeleting ? "Deleting…" : "Delete account"}
        </button>
        <button
          type="submit"
          disabled={isSaving || isDeleting}
          className="sm:flex-1 py-2 text-sm font-semibold bg-indigo-600 text-white rounded-lg hover:bg-indigo-700 disabled:opacity-50 transition-colors"
        >
          {isSaving ? "Saving…" : "Save changes"}
        </button>
      </div>
    </form>
  );
}