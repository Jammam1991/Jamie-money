"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  addManualRecurring,
  saveRecurringGroup,
  deleteRecurringGroup,
  searchTransactionsForRecurring,
  saveRecurringNextDate,
  saveRecurringPlannedDate,
} from "@/app/personal/recurring/actions";
import { normalizePayee } from "@/lib/cashflow";
import { rankCategorySearch } from "@/lib/category-search";

function CategoryCombo({
  value,
  onChange,
  categories,
  placeholder = "Any category",
  onEnter,
  onDelete,
  autoFocus,
}: {
  value: string;
  onChange: (next: string) => void;
  categories: string[];
  placeholder?: string;
  onEnter?: () => void;
  // When provided, each existing item gets a delete (✕) button. Used for
  // sections so they can be removed right from the picker.
  onDelete?: (item: string) => void;
  autoFocus?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    function onDocMouseDown(e: MouseEvent) {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    }
    document.addEventListener("mousedown", onDocMouseDown);
    return () => document.removeEventListener("mousedown", onDocMouseDown);
  }, [open]);

  const term = value.trim().toLowerCase();
  const filtered = term
    ? rankCategorySearch(categories, term, (c) => c)
    : categories;

  return (
    <div ref={ref} className="relative">
      <input
        type="text"
        value={value}
        autoFocus={autoFocus}
        onChange={(e) => { onChange(e.target.value); setOpen(true); }}
        onFocus={() => setOpen(true)}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            if (filtered.length === 1) { onChange(filtered[0]); setOpen(false); }
            onEnter?.();
          } else if (e.key === "Escape") {
            setOpen(false);
          }
        }}
        placeholder={placeholder}
        className="w-full text-sm border border-border rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-indigo-300"
      />
      {open && (
        <div className="absolute left-0 right-0 mt-1 bg-card rounded-lg shadow-xl border border-border max-h-52 overflow-y-auto z-50">
          {value && (
            <button
              type="button"
              onMouseDown={(e) => { e.preventDefault(); onChange(""); setOpen(false); }}
              className="w-full text-left px-3 py-1.5 text-xs text-muted hover:bg-surface border-b border-border"
            >
              Clear
            </button>
          )}
          {filtered.length === 0 ? (
            <div className="px-3 py-2 text-xs text-faint">No categories match.</div>
          ) : (
            filtered.map((c) => (
              <div key={c} className="flex items-stretch group/row">
                <button
                  type="button"
                  onMouseDown={(e) => { e.preventDefault(); onChange(c); setOpen(false); }}
                  className="flex-1 text-left px-3 py-1.5 text-xs text-foreground hover:bg-pos/10 hover:text-pos truncate"
                >
                  {c}
                </button>
                {onDelete && (
                  <button
                    type="button"
                    title={`Delete "${c}"`}
                    onMouseDown={(e) => { e.preventDefault(); onDelete(c); }}
                    className="px-2 text-faint hover:text-neg opacity-60 hover:opacity-100 transition-colors"
                  >
                    ✕
                  </button>
                )}
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
}

const CADENCES = [
  { value: "monthly", label: "Monthly" },
  { value: "biweekly", label: "Biweekly" },
  { value: "weekly", label: "Weekly" },
  { value: "quarterly", label: "Quarterly" },
  { value: "yearly", label: "Yearly" },
];

// Profile -> payee_key prefix. ALL means the user picks at save time.
const PROFILES: { value: string; label: string; prefix: string }[] = [
  { value: "Personal",     label: "Personal (Chris)",  prefix: "" },
  { value: "Lennon Court", label: "Lennon Court",      prefix: "lc|" },
  { value: "Jamie",        label: "Jamie",             prefix: "jm|" },
  { value: "Joint",        label: "Joint",             prefix: "joint|" },
  { value: "Business",     label: "Business",          prefix: "biz|" },
];

function prefixForProfile(value: string): string {
  return PROFILES.find((p) => p.value === value)?.prefix ?? "";
}

// Rebuild the same recurring-item id the page uses to key groups/sections, so a
// section chosen at add-time attaches to the right row. The Business page keys
// off the raw (prefix-stripped) payee_key; Personal/LC/Joint pages run it
// through normalizePayee. Keep this in sync with app/*/recurring/page.tsx.
function recurringKeyFor(profile: string, payeeKey: string, signedAmount: number, cadence: string): string {
  const sign = signedAmount >= 0 ? 1 : -1;
  if (profile === "Business") {
    return `${payeeKey.replace(/^biz\|/, "")}|${sign}|${cadence}`;
  }
  const base = payeeKey.replace(/^(?:lc|joint|jm)\|/, "");
  return `${normalizePayee(base)}|${sign}|${cadence}`;
}

function defaultProfile(usage: string): string {
  if (usage === "Lennon Court") return "Lennon Court";
  if (usage === "Joint") return "Joint";
  if (usage === "Business") return "Business";
  return "Personal";
}

type View = "chooser" | "manual" | "find";

type FoundTx = {
  id: string;
  date: string;
  payee: string;
  category: string | null;
  amount: number;
  account: string | null;
};

function formatMoney(n: number): string {
  return n.toLocaleString("en-US", { style: "currency", currency: "USD" });
}

export function AddManualRecurringButton({
  usage,
  categories = [],
  sections = [],
  accounts = [],
  showProfilePicker = false,
  defaultProfileValue,
}: {
  usage: string;
  categories?: string[];
  sections?: { name: string; isIncome: boolean }[];
  accounts?: string[];
  showProfilePicker?: boolean;
  // Profile to file new items under when it can't be derived from `usage` —
  // Jamie's tab searches usage='Personal' (her Joint Household rows are all
  // tagged that way) but its items must carry the "jm|" prefix.
  defaultProfileValue?: string;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [view, setView] = useState<View>("chooser");
  // Which entry point the user picked: "Add manually" shows the full item form,
  // "New section" shows just the section-name field.
  const [manualEntryPoint, setManualEntryPoint] = useState<"manual" | "newSection">("manual");

  // shared form fields used by both manual + find flows
  const [payeeRaw, setPayeeRaw] = useState("");
  const [amount, setAmount] = useState("");
  const [type, setType] = useState<"expense" | "income">("expense");
  const [cadence, setCadence] = useState("monthly");
  const [category, setCategory] = useState("");
  const [section, setSection] = useState("");
  const [account, setAccount] = useState("");
  // Optional first/next payment date. Blank = let the page auto-calculate it
  // from the cadence, same as before this field existed.
  const [nextDate, setNextDate] = useState("");
  const [profile, setProfile] = useState<string>(defaultProfileValue ?? defaultProfile(usage));
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  // Sections the user just deleted — hidden from the picker immediately while
  // the server revalidation / router.refresh catches up.
  const [deletedSections, setDeletedSections] = useState<string[]>([]);

  // find-existing state
  const [findQ, setFindQ] = useState("");
  const [findCategory, setFindCategory] = useState("");
  const [findStart, setFindStart] = useState("");
  const [findEnd, setFindEnd] = useState("");
  const [findMin, setFindMin] = useState("");
  const [findMax, setFindMax] = useState("");
  const [findRows, setFindRows] = useState<FoundTx[]>([]);
  const [findLoading, setFindLoading] = useState(false);
  const [findErr, setFindErr] = useState("");
  const [didSearch, setDidSearch] = useState(false);

  function resetAll() {
    setView("chooser");
    setManualEntryPoint("manual");
    setPayeeRaw("");
    setAmount("");
    setType("expense");
    setCadence("monthly");
    setCategory("");
    setSection("");
    setAccount("");
    setNextDate("");
    setProfile(defaultProfileValue ?? defaultProfile(usage));
    setError("");
    setFindQ("");
    setFindCategory("");
    setFindStart("");
    setFindEnd("");
    setFindMin("");
    setFindMax("");
    setFindRows([]);
    setFindLoading(false);
    setFindErr("");
    setDidSearch(false);
  }

  function handleOpen() {
    // Reset form when opening so each add is a clean slate.
    resetAll();
    setOpen(true);
  }

  function handleClose() {
    setOpen(false);
    // Defer reset so any in-flight save still sees fresh state during close.
    resetAll();
  }

  async function handleSubmit() {
    if (saving) return;
    const trimmed = payeeRaw.trim();
    // Blank amount = unknown amount → save as $0 and let the user fill it in later.
    const parsed = amount.trim() === "" ? 0 : parseFloat(amount);
    if (!trimmed) { setError("Enter a payee name."); return; }
    if (isNaN(parsed)) { setError("Enter a number for the amount, or leave it blank."); return; }
    if (parsed < 0) { setError("Amount can't be negative — pick Expense above instead of a minus sign."); return; }

    const prefix = prefixForProfile(profile);
    const payeeKey = prefix + trimmed.toLowerCase().replace(/\s+/g, " ");
    const signedAmount = type === "income" ? parsed : -parsed;

    setError("");
    setSaving(true);
    try {
      const result = await addManualRecurring({
        payeeRaw: trimmed,
        payeeKey,
        cadence,
        amount: signedAmount,
        category: category.trim() || null,
        account: account.trim() || null,
        profile: profile || null,
      });
      if (result.ok) {
        // Section and next date both hang off the recurring-item key the page
        // builds for lookups — it only exists once the item itself is saved,
        // which is why these are written here rather than in addManualRecurring.
        const trimmedSection = section.trim();
        if (trimmedSection || nextDate) {
          const recurringKey = recurringKeyFor(profile, payeeKey, signedAmount, cadence);
          if (trimmedSection) {
            await saveRecurringGroup(recurringKey, trimmedSection, profile === "Business" ? "business" : "personal");
          }
          if (nextDate) {
            // Write both keys so the "Due" and "Next Payment Planned" columns
            // agree, matching what the edit drawer does.
            // On the side the item was filed under (lib/recurring-side.ts).
            const side = profile === "Business" ? "business" : "personal";
            await Promise.all([
              saveRecurringNextDate(recurringKey, nextDate, side),
              saveRecurringPlannedDate(recurringKey, nextDate, side),
            ]);
          }
        }
        handleClose();
        router.refresh();
      } else {
        setError(result.message ?? "Failed to save.");
      }
    } finally {
      setSaving(false);
    }
  }

  // Naming a section is one field — no payee/amount/frequency, because none of
  // that describes a section. A section is normally just a group_name attached
  // to an item, so an item-less one is stored against a placeholder key that no
  // recurring row can ever match: it never renders as a row, it only makes the
  // name available in every section picker. Deleting the section by name
  // removes this row along with the real ones.
  async function handleCreateSection() {
    if (saving) return;
    const trimmed = section.trim();
    if (!trimmed) { setError("Enter a section name."); return; }

    setError("");
    setSaving(true);
    try {
      const result = await saveRecurringGroup(
        `__section__:${trimmed.toLowerCase()}|-1|section`,
        trimmed,
        profile === "Business" ? "business" : "personal",
      );
      if (!result.ok) { setError(result.message ?? "Failed to create section."); return; }
      handleClose();
      router.refresh();
    } finally {
      setSaving(false);
    }
  }

  async function runSearch() {
    setFindErr("");
    setFindLoading(true);
    setDidSearch(true);
    const minN = findMin.trim() ? parseFloat(findMin) : null;
    const maxN = findMax.trim() ? parseFloat(findMax) : null;
    try {
      const result = await searchTransactionsForRecurring({
        usage,
        q: findQ.trim() || undefined,
        category: findCategory.trim() || undefined,
        startDate: findStart || undefined,
        endDate: findEnd || undefined,
        minAmount: minN != null && !isNaN(minN) ? minN : null,
        maxAmount: maxN != null && !isNaN(maxN) ? maxN : null,
        limit: 100,
      });
      if (!result.ok) {
        setFindErr(result.message ?? "Search failed.");
        setFindRows([]);
        return;
      }
      setFindRows(result.rows);
    } finally {
      setFindLoading(false);
    }
  }

  // auto-search the first time the user opens "find" so they see results
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (view === "find" && !didSearch) runSearch();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view]);

  async function handleDeleteSection(name: string) {
    // Hide it right away, clear it from the field if it was selected, then
    // delete server-side. deleteRecurringGroup removes the section from every
    // recurring item that used it (the items themselves stay).
    setDeletedSections((prev) => [...prev, name]);
    if (section === name) setSection("");
    const result = await deleteRecurringGroup(name, profile === "Business" ? "business" : "personal");
    if (!result.ok) {
      // Roll back the optimistic hide so the user can retry.
      setDeletedSections((prev) => prev.filter((s) => s !== name));
      setError(result.message ?? "Failed to delete section.");
      return;
    }
    router.refresh();
  }

  const visibleSections = [
    ...new Set(sections.map((s) => s.name)),
  ].filter((s) => !deletedSections.includes(s));

  function pickTransaction(tx: FoundTx) {
    setPayeeRaw(tx.payee || "");
    setAmount(Math.abs(tx.amount).toFixed(2));
    setType(tx.amount >= 0 ? "income" : "expense");
    setCategory(tx.category ?? "");
    setError("");
    setView("manual");
  }

  return (
    <>
      <button
        onClick={handleOpen}
        className="text-xs px-3 py-1 rounded-full bg-surface text-muted font-semibold hover:bg-surface transition-colors"
      >
        + Add
      </button>

      {open && (
        <div
          className="fixed inset-0 z-[70] flex items-center justify-center bg-black/30"
          // Close on mousedown (not click) and only when the press starts on the
          // backdrop itself. Dragging to select text in a field often ends with
          // the mouse released outside the card, and that click lands on this
          // overlay — which used to shut the whole form. Same guard as the edit
          // drawer in EditRecurringButton.
          onMouseDown={(e) => { if (e.target === e.currentTarget) handleClose(); }}
        >
          <div
            className={`bg-card rounded-2xl shadow-xl p-5 w-full mx-4 max-h-[90dvh] flex flex-col ${view === "find" ? "max-w-lg" : "max-w-sm"}`}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between mb-4 shrink-0">
              <div className="flex items-center gap-2">
                {view !== "chooser" && (
                  <button
                    onClick={() => setView("chooser")}
                    className="text-faint hover:text-muted text-sm leading-none"
                    aria-label="Back"
                  >
                    ←
                  </button>
                )}
                <h3 className="text-sm font-semibold text-foreground">
                  {view === "chooser" && "Add recurring item"}
                  {view === "manual" && (manualEntryPoint === "newSection" ? "New section" : "Add recurring item")}
                  {view === "find" && "Find existing transaction"}
                </h3>
              </div>
              <button onClick={handleClose} className="text-faint hover:text-muted text-lg leading-none">✕</button>
            </div>

            <div className="overflow-y-auto min-h-0 flex-1">
            {view === "chooser" && (
              <div className="space-y-2">
                <button
                  type="button"
                  onClick={() => { setManualEntryPoint("manual"); setView("manual"); }}
                  className="w-full text-left rounded-xl border border-border hover:border-accent/30 hover:bg-accent/10 px-4 py-3 transition-colors"
                >
                  <div className="text-sm font-semibold text-foreground">Add manually</div>
                  <div className="text-xs text-muted mt-0.5">Enter the payee, amount, and frequency yourself.</div>
                </button>
                <button
                  type="button"
                  onClick={() => { setManualEntryPoint("newSection"); setView("manual"); }}
                  className="w-full text-left rounded-xl border border-border hover:border-accent/30 hover:bg-accent/10 px-4 py-3 transition-colors"
                >
                  <div className="text-sm font-semibold text-foreground">New section</div>
                  <div className="text-xs text-muted mt-0.5">Just name it — then set it on any item from that item&rsquo;s Edit ✎.</div>
                </button>
                <button
                  type="button"
                  onClick={() => setView("find")}
                  className="w-full text-left rounded-xl border border-border hover:border-accent/30 hover:bg-accent/10 px-4 py-3 transition-colors"
                >
                  <div className="text-sm font-semibold text-foreground">Find existing transaction</div>
                  <div className="text-xs text-muted mt-0.5">Search your transactions and mark one as recurring.</div>
                </button>
              </div>
            )}

            {view === "manual" && manualEntryPoint === "newSection" && (
              <div className="space-y-3">
                <div>
                  <label className="text-xs font-medium text-muted mb-1 block">Section name</label>
                  <CategoryCombo
                    value={section}
                    onChange={setSection}
                    categories={visibleSections}
                    placeholder="e.g. Subscriptions"
                    onEnter={handleCreateSection}
                    onDelete={handleDeleteSection}
                    autoFocus
                  />
                  <p className="text-[11px] text-faint mt-1">
                    A sub-heading on the Recurring page. Create it here, then set it on any item from that item&rsquo;s Edit ✎. Tap ✕ to delete a section.
                  </p>
                </div>

                {error && (
                  <div className="flex items-start gap-2 text-xs font-medium text-neg bg-neg/10 border border-neg/30 rounded-lg px-3 py-2">
                    <span aria-hidden className="leading-none">⚠</span>
                    <span>{error}</span>
                  </div>
                )}

                <button
                  onClick={handleCreateSection}
                  disabled={saving}
                  className="w-full text-sm font-semibold bg-indigo-600 text-white rounded-xl py-2.5 hover:bg-indigo-700 disabled:opacity-50 transition-colors mt-1"
                >
                  {saving ? "Creating…" : "Create section"}
                </button>
              </div>
            )}

            {view === "manual" && manualEntryPoint !== "newSection" && (
              <div className="space-y-3">
                <div>
                  <label className="text-xs font-medium text-muted mb-1 block">Payee / Name</label>
                  <input
                    type="text"
                    value={payeeRaw}
                    onChange={(e) => setPayeeRaw(e.target.value)}
                    onKeyDown={(e) => { if (e.key === "Enter") handleSubmit(); }}
                    placeholder="e.g. Netflix"
                    autoFocus
                    className="w-full text-sm border border-border rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-indigo-300"
                  />
                </div>

                <div className="flex gap-2">
                  <div className="flex-1">
                    <label className="text-xs font-medium text-muted mb-1 block">Type</label>
                    <div className="flex rounded-lg border border-border overflow-hidden text-xs font-semibold">
                      <button
                        type="button"
                        onClick={() => setType("expense")}
                        className={`flex-1 py-2 transition-colors ${type === "expense" ? "bg-rose-500 text-white" : "bg-card text-muted hover:bg-surface"}`}
                      >
                        Expense
                      </button>
                      <button
                        type="button"
                        onClick={() => setType("income")}
                        className={`flex-1 py-2 transition-colors ${type === "income" ? "bg-emerald-500 text-white" : "bg-card text-muted hover:bg-surface"}`}
                      >
                        Income
                      </button>
                    </div>
                  </div>
                  <div className="flex-1">
                    <label className="text-xs font-medium text-muted mb-1 block">Amount</label>
                    <input
                      type="number"
                      min="0"
                      step="0.01"
                      value={amount}
                      onChange={(e) => setAmount(e.target.value)}
                      onKeyDown={(e) => { if (e.key === "Enter") handleSubmit(); }}
                      placeholder="0.00"
                      className="w-full text-sm border border-border rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-indigo-300"
                    />
                  </div>
                </div>

                <div>
                  <label className="text-xs font-medium text-muted mb-1 block">Frequency</label>
                  <select
                    value={cadence}
                    onChange={(e) => setCadence(e.target.value)}
                    className="w-full text-sm border border-border rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-indigo-300"
                  >
                    {CADENCES.map((c) => (
                      <option key={c.value} value={c.value}>{c.label}</option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="text-xs font-medium text-muted mb-1 block">
                    Next payment date <span className="text-faint font-normal">(optional)</span>
                    {nextDate && (
                      <button
                        type="button"
                        onClick={() => setNextDate("")}
                        className="ml-2 text-faint hover:text-muted font-normal"
                      >
                        (clear)
                      </button>
                    )}
                  </label>
                  <input
                    type="date"
                    value={nextDate}
                    onChange={(e) => setNextDate(e.target.value)}
                    onClick={(e) => {
                      // Open the calendar on a click anywhere in the field, not
                      // just the small icon — same behaviour as the edit drawer.
                      try { (e.currentTarget as HTMLInputElement).showPicker(); } catch {}
                    }}
                    onKeyDown={(e) => { if (e.key === "Enter") handleSubmit(); }}
                    className="w-full text-sm border border-border rounded-lg px-3 py-2 cursor-pointer focus:outline-none focus:ring-2 focus:ring-indigo-300 [&::-webkit-calendar-picker-indicator]:cursor-pointer [&::-webkit-calendar-picker-indicator]:opacity-70 [&::-webkit-calendar-picker-indicator]:hover:opacity-100"
                  />
                  <p className="text-[11px] text-faint mt-1">
                    When it&apos;s next due. Leave blank to work it out from the frequency.
                  </p>
                </div>

                <div>
                  <label className="text-xs font-medium text-muted mb-1 block">
                    Category <span className="text-faint font-normal">(optional)</span>
                  </label>
                  <CategoryCombo
                    value={category}
                    onChange={setCategory}
                    categories={categories}
                    placeholder="e.g. Entertainment"
                    onEnter={handleSubmit}
                  />
                </div>

                <div>
                  <label className="text-xs font-medium text-muted mb-1 block">
                    Account <span className="text-faint font-normal">(optional)</span>
                  </label>
                  <select
                    value={account}
                    onChange={(e) => setAccount(e.target.value)}
                    className="w-full text-sm border border-border rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-indigo-300"
                  >
                    <option value="">— Any account —</option>
                    {accounts.map((a) => (
                      <option key={a} value={a}>{a}</option>
                    ))}
                  </select>
                  <p className="text-[11px] text-faint mt-1">
                    Which bank or card this item is paid from.
                  </p>
                </div>

                <div>
                  <label className="text-xs font-medium text-muted mb-1 block">
                    Section <span className="text-faint font-normal">(optional)</span>
                  </label>
                  <CategoryCombo
                    value={section}
                    onChange={setSection}
                    categories={visibleSections}
                    placeholder="e.g. Subscriptions"
                    onEnter={handleSubmit}
                    onDelete={handleDeleteSection}
                  />
                  <p className="text-[11px] text-faint mt-1">
                    Optional sub-heading on the Recurring page. Pick an existing section, type a new one, or tap ✕ to delete a section.
                  </p>
                </div>

                {showProfilePicker && (
                  <div>
                    <label className="text-xs font-medium text-muted mb-1 block">Profile</label>
                    <select
                      value={profile}
                      onChange={(e) => setProfile(e.target.value)}
                      className="w-full text-sm border border-border rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-indigo-300"
                    >
                      {PROFILES.map((p) => (
                        <option key={p.value} value={p.value}>{p.label}</option>
                      ))}
                    </select>
                    <p className="text-[11px] text-faint mt-1">
                      Which tab this recurring item lives on.
                    </p>
                  </div>
                )}

                {error && (
                  <div className="flex items-start gap-2 text-xs font-medium text-neg bg-neg/10 border border-neg/30 rounded-lg px-3 py-2">
                    <span aria-hidden className="leading-none">⚠</span>
                    <span>{error}</span>
                  </div>
                )}

                <button
                  onClick={handleSubmit}
                  disabled={saving}
                  className="w-full text-sm font-semibold bg-indigo-600 text-white rounded-xl py-2.5 hover:bg-indigo-700 disabled:opacity-50 transition-colors mt-1"
                >
                  {saving ? "Saving…" : "Save"}
                </button>
              </div>
            )}

            {view === "find" && (
              <div className="space-y-3">
                <div>
                  <label className="text-xs font-medium text-muted mb-1 block">Search payee</label>
                  <input
                    type="text"
                    value={findQ}
                    onChange={(e) => setFindQ(e.target.value)}
                    onKeyDown={(e) => { if (e.key === "Enter") runSearch(); }}
                    placeholder="e.g. Netflix, Verizon…"
                    autoFocus
                    className="w-full text-sm border border-border rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-indigo-300"
                  />
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="text-xs font-medium text-muted mb-1 block">Category</label>
                    <CategoryCombo
                      value={findCategory}
                      onChange={setFindCategory}
                      categories={categories}
                      placeholder="Any category"
                      onEnter={runSearch}
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-1">
                    <div>
                      <label className="text-xs font-medium text-muted mb-1 block">Min $</label>
                      <input
                        type="number"
                        step="0.01"
                        value={findMin}
                        onChange={(e) => setFindMin(e.target.value)}
                        onKeyDown={(e) => { if (e.key === "Enter") runSearch(); }}
                        placeholder="-100"
                        className="w-full text-sm border border-border rounded-lg px-2 py-2 focus:outline-none focus:ring-2 focus:ring-indigo-300"
                      />
                    </div>
                    <div>
                      <label className="text-xs font-medium text-muted mb-1 block">Max $</label>
                      <input
                        type="number"
                        step="0.01"
                        value={findMax}
                        onChange={(e) => setFindMax(e.target.value)}
                        onKeyDown={(e) => { if (e.key === "Enter") runSearch(); }}
                        placeholder="100"
                        className="w-full text-sm border border-border rounded-lg px-2 py-2 focus:outline-none focus:ring-2 focus:ring-indigo-300"
                      />
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="text-xs font-medium text-muted mb-1 block">From</label>
                    <input
                      type="date"
                      value={findStart}
                      onChange={(e) => setFindStart(e.target.value)}
                      onKeyDown={(e) => { if (e.key === "Enter") runSearch(); }}
                      className="w-full text-sm border border-border rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-indigo-300"
                    />
                  </div>
                  <div>
                    <label className="text-xs font-medium text-muted mb-1 block">To</label>
                    <input
                      type="date"
                      value={findEnd}
                      onChange={(e) => setFindEnd(e.target.value)}
                      onKeyDown={(e) => { if (e.key === "Enter") runSearch(); }}
                      className="w-full text-sm border border-border rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-indigo-300"
                    />
                  </div>
                </div>

                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={runSearch}
                    disabled={findLoading}
                    className="flex-1 text-sm font-semibold bg-indigo-600 text-white rounded-xl py-2 hover:bg-indigo-700 disabled:opacity-50 transition-colors"
                  >
                    {findLoading ? "Searching…" : "Search"}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setFindQ(""); setFindCategory(""); setFindStart(""); setFindEnd(""); setFindMin(""); setFindMax("");
                      setFindRows([]); setDidSearch(false); setFindErr("");
                    }}
                    className="text-sm font-semibold text-muted px-3 py-2 rounded-xl hover:bg-surface"
                  >
                    Reset
                  </button>
                </div>

                {findErr && <p className="text-xs text-neg">{findErr}</p>}

                <div className="border border-border rounded-xl max-h-72 overflow-y-auto divide-y divide-border">
                  {findLoading && (
                    <p className="text-xs text-faint p-4 text-center">Loading…</p>
                  )}
                  {!findLoading && findRows.length === 0 && didSearch && (
                    <p className="text-xs text-faint p-4 text-center">No transactions match.</p>
                  )}
                  {!findLoading && findRows.map((tx) => (
                    <button
                      key={tx.id}
                      type="button"
                      onClick={() => pickTransaction(tx)}
                      className="w-full text-left px-3 py-2 hover:bg-accent/10 transition-colors"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-sm font-medium text-foreground truncate">{tx.payee || "—"}</span>
                        <span className={`text-sm font-semibold whitespace-nowrap ${tx.amount >= 0 ? "text-pos" : "text-neg"}`}>
                          {formatMoney(tx.amount)}
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-2 mt-0.5">
                        <span className="text-[11px] text-muted truncate">
                          {tx.date}
                          {tx.category ? ` · ${tx.category}` : ""}
                        </span>
                        <span className="text-[11px] text-faint truncate">{tx.account ?? ""}</span>
                      </div>
                    </button>
                  ))}
                </div>

                <p className="text-[11px] text-faint text-center">
                  Tap a transaction to pre-fill the recurring form. You&apos;ll pick the frequency before saving.
                </p>
              </div>
            )}
            </div>
          </div>
        </div>
      )}
    </>
  );
}