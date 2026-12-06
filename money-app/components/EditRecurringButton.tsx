"use client";

import { useEffect, useState, useTransition } from "react";
import { createPortal } from "react-dom";
import { addManualRecurring, saveRecurringGroup, deleteRecurringGroup, saveRecurringNextDate, saveRecurringPlannedDate, removeManualRecurring } from "@/app/personal/recurring/actions";
import { normalizePayee } from "@/lib/cashflow";

const CADENCES = [
  { value: "monthly", label: "Monthly" },
  { value: "biweekly", label: "Biweekly" },
  { value: "weekly", label: "Weekly" },
  { value: "quarterly", label: "Quarterly" },
  { value: "yearly", label: "Yearly" },
];

type FixedSection = { value: string; label: string; isIncome: boolean; category: string | null };

// The Personal recurring page auto-routes expenses into six fixed buckets, so
// picking one of these means "clear the group and let it route". The Business
// page only auto-routes Income/Expenses (see app/business/recurring/page.tsx) —
// offering the Personal buckets there cleared the group with nothing to route
// into, so the item silently stayed in Expenses. Same bug as #2558, which fixed
// only the inline section cell.
const PERSONAL_SECTIONS: FixedSection[] = [
  { value: "income",         label: "Income",                 isIncome: true,  category: null },
  { value: "spending",       label: "Spending",               isIncome: false, category: null },
  { value: "credit-cards",   label: "Credit Cards",           isIncome: false, category: "Finance Charge" },
  { value: "loan-payments",  label: "Loan Payments",          isIncome: false, category: "Loan Payment" },
  { value: "business-cards", label: "Business Use Cards",     isIncome: false, category: "Business:General" },
  { value: "business-loans", label: "Business Loan Payments", isIncome: false, category: "Business Loan" },
];

const BUSINESS_SECTIONS: FixedSection[] = [
  { value: "income",   label: "Income",   isIncome: true,  category: null },
  { value: "expenses", label: "Expenses", isIncome: false, category: null },
];

// Business has no built-in Credit Cards / Loan Payments buckets, but those are
// still the sections people reach for. Offer them as one-click presets that
// save as real named sections, so picking one doesn't require "+ New".
const BUSINESS_SECTION_PRESETS = ["Credit Cards", "Loan Payments"];

const PROFILES: { value: string; label: string; prefix: string }[] = [
  { value: "CM",       label: "CM (Chris)",        prefix: "" },
  { value: "P",        label: "P (Personal)",      prefix: "" },
  { value: "LC",       label: "LC (Lennon Court)", prefix: "lc|" },
  { value: "JM",       label: "JM (Jamie)",        prefix: "jm|" },
  { value: "Joint",    label: "Joint",             prefix: "joint|" },
  { value: "Business", label: "Business",          prefix: "biz|" },
];

function profileFromUsage(usage: string): string {
  if (usage === "Lennon Court") return "LC";
  if (usage === "Joint") return "Joint";
  if (usage === "Business") return "Business";
  return "CM";
}

function prefixForProfile(value: string): string {
  return PROFILES.find((p) => p.value === value)?.prefix ?? "";
}

// The row id each page rebuilds after a manual save. Personal normalizes the
// payee key (app/personal/recurring/page.tsx); Business uses it raw
// (app/business/recurring/page.tsx). Sign comes from the stored amount.
function postSaveKey(baseKey: string, signedAmount: number, cadence: string, isBusiness: boolean): string {
  const key = isBusiness ? baseKey : normalizePayee(baseKey);
  return `${key}|${signedAmount >= 0 ? 1 : -1}|${cadence}`;
}

function deriveSection(
  amount: number,
  category: string | null,
  currentGroup: string | null,
  isBusiness: boolean,
): string {
  if (currentGroup) return currentGroup;
  if (amount > 0) return "income";
  // Business has no category-driven buckets — everything unpinned is Expenses.
  if (isBusiness) return "expenses";
  const cat = category ?? "";
  if (
    /\bbusiness\b.*\bloan\b|\bloan\b.*\bbusiness\b/i.test(cat) ||
    /\bsba\b/i.test(cat) ||
    /business.*line.*of.*credit/i.test(cat)
  ) return "business-loans";
  if (
    /^private\s+loans?:/i.test(cat) ||
    /\bloan\s*(payment|disbursement)/i.test(cat) ||
    /^loan\s+payments?$/i.test(cat) ||
    /\bmortgage\b/i.test(cat) ||
    /\bheloc\b/i.test(cat) ||
    /home\s+equity/i.test(cat) ||
    /(auto|car|vehicle|student|personal)\s+loan/i.test(cat) ||
    /\bline\s+of\s+credit\b/i.test(cat) ||
    /\bloc\b/i.test(cat) ||
    /\bloan\b/i.test(cat)
  ) return "loan-payments";
  if (
    /^transfer:/i.test(cat) ||
    /credit\s*card\s*payment/i.test(cat) ||
    /finance\s*charge/i.test(cat) ||
    /interest\s*charge/i.test(cat)
  ) {
    if (/business|corp|commercial/i.test(cat)) return "business-cards";
    return "credit-cards";
  }
  if (/^business[\s:]/i.test(cat) || /\bbusiness\b/i.test(cat)) return "business-cards";
  return "spending";
}

export function EditRecurringButton({
  recurringKey,
  payeeRaw,
  initialAmount,
  initialCadence,
  initialCategory,
  currentGroup,
  allGroups,
  usage,
  manualPayeeKey,
  allAccountNames,
  accountNameMap = {},
  initialAccount,
  initialProfile,
  dueDate,
  overrideDate,
  plannedOverride,
  sectionTitles = {},
}: {
  recurringKey: string;
  payeeRaw: string;
  initialAmount: number;
  initialCadence: string;
  initialCategory: string | null;
  currentGroup: string | null;
  allGroups: string[];
  usage: string;
  manualPayeeKey: string | undefined;
  allAccountNames: string[];
  accountNameMap?: Record<string, string>;
  initialAccount: string | null;
  initialProfile: string | null;
  dueDate: string;
  overrideDate: string | null;
  plannedOverride: string | null;
  /** Renamed built-in section titles, keyed by section id ("credit-cards" → "Loan & Cards").
      Without these the picker still offers the factory names, so a renamed
      bucket looks missing and there is no way to move an item into it. */
  sectionTitles?: Record<string, string>;
}) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState(payeeRaw);
  const [type, setType] = useState<"expense" | "income">(initialAmount > 0 ? "income" : "expense");
  const [amount, setAmount] = useState(String(Math.abs(initialAmount)));
  const [cadence, setCadence] = useState(initialCadence);
  const [category, setCategory] = useState(initialCategory ?? "");
  const [profile, setProfile] = useState<string>(initialProfile ?? profileFromUsage(usage));
  const [section, setSection] = useState<string>(() =>
    deriveSection(
      initialAmount,
      initialCategory,
      currentGroup,
      (initialProfile ?? profileFromUsage(usage)) === "Business",
    ),
  );
  const [newSectionName, setNewSectionName] = useState("");
  const [account, setAccount] = useState<string>(initialAccount ?? "");
  const [nextDate, setNextDate] = useState<string>(plannedOverride ?? overrideDate ?? dueDate);
  const [error, setError] = useState("");
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [pending, startTransition] = useTransition();
  // The Edit ✎ button lives in a `position: sticky` cell, and sticky always
  // creates its own stacking context — so a `fixed` modal rendered inside it
  // could never rise above the app header (z-40) and the top of the card was
  // hidden behind the Personal/Business + person tabs. That cell is also
  // `text-right whitespace-nowrap`, which inherited into every label. Rendering
  // through a portal to <body> escapes both.
  const [mounted, setMounted] = useState(false);
  useEffect(() => { setMounted(true); }, []);

  // Which page this row will live on after saving decides which sections are
  // built-in (auto-routed) versus a real saved group. It follows the Profile
  // picker because that is what moves the row between sides.
  const isBusiness = profile === "Business";
  const fixedSections = isBusiness ? BUSINESS_SECTIONS : PERSONAL_SECTIONS;
  const fixedKeys = new Set(fixedSections.map((s) => s.value));

  function handleOpen() {
    const p = initialProfile ?? profileFromUsage(usage);
    const s = deriveSection(initialAmount, initialCategory, currentGroup, p === "Business");
    setName(payeeRaw);
    setType(initialAmount > 0 ? "income" : "expense");
    setAmount(String(Math.abs(initialAmount)));
    setCadence(initialCadence);
    setCategory(initialCategory ?? "");
    setSection(s);
    setNewSectionName("");
    setAccount(initialAccount ?? "");
    setProfile(p);
    setNextDate(plannedOverride ?? overrideDate ?? dueDate);
    setError("");
    setConfirmDelete(false);
    setOpen(true);
  }

  function handleClose() {
    setOpen(false);
    setError("");
    setConfirmDelete(false);
  }

  function handleDeleteRecurring() {
    startTransition(async () => {
      const result = await removeManualRecurring(recurringKey);
      if (!result.ok) { setError(result.message ?? "Failed to delete."); return; }
      handleClose();
    });
  }

  function handleSectionChange(val: string) {
    setSection(val);
    const fixed = fixedSections.find((s) => s.value === val);
    if (fixed) {
      setType(fixed.isIncome ? "income" : "expense");
      setCategory(fixed.category ?? "");
    }
  }

  // Personal and Business have different built-in section vocabularies, so a
  // profile switch has to translate the picked section instead of leaving a
  // value the new dropdown can't show. Same label on both sides (Income) maps
  // across; anything else carries over by name as a custom section.
  function handleProfileChange(val: string) {
    const wasBiz = profile === "Business";
    const nowBiz = val === "Business";
    setProfile(val);
    if (wasBiz === nowBiz) return;
    const from = wasBiz ? BUSINESS_SECTIONS : PERSONAL_SECTIONS;
    const to = nowBiz ? BUSINESS_SECTIONS : PERSONAL_SECTIONS;
    const cur = from.find((s) => s.value === section);
    if (!cur) return;
    const match = to.find((s) => s.label === cur.label);
    setSection(match ? match.value : cur.label);
  }

  function handleDeleteSection() {
    const nameToDelete = section;
    startTransition(async () => {
      const result = await deleteRecurringGroup(nameToDelete, profile === "Business" ? "business" : "personal");
      if (!result.ok) { setError(result.message ?? "Failed to delete section."); return; }
      setSection(deriveSection(initialAmount, initialCategory, null, profile === "Business"));
    });
  }

  function handleSubmit() {
    const parsed = parseFloat(amount);
    if (isNaN(parsed) || parsed <= 0) { setError("Enter a positive amount."); return; }

    const trimmedName = name.trim();
    if (!trimmedName) { setError("Enter a name."); return; }

    const resolvedSection = section === "__new__" ? newSectionName.trim() : section;
    if (section === "__new__" && !resolvedSection) { setError("Enter a section name."); return; }

    const isCustom = !fixedKeys.has(resolvedSection);
    // Profile dropdown drives the payee_key prefix so the row routes to the
    // correct tab. Strip any old prefix off the existing key before adding
    // the new one. For existing manual rows we keep the stored key so a rename
    // updates the same row instead of creating a new one.
    const newPrefix = prefixForProfile(profile);
    const baseKey = (manualPayeeKey ?? payeeRaw.toLowerCase().replace(/\s+/g, " "))
      .replace(/^(?:lc|joint|biz|jm)\|/, "");
    const payeeKey = newPrefix + baseKey;
    const signedAmount = type === "income" ? parsed : -parsed;

    // For Plaid-detected items (no manual row yet), creating a manual row
    // triggers sign-correction on the business page which can flip the item
    // from Income to Expenses. Only create/update the manual row when the
    // user actually changed a recurring property — not when they only changed
    // the date override.
    const propertiesChanged =
      trimmedName !== payeeRaw.trim() ||
      signedAmount !== initialAmount ||
      cadence !== initialCadence ||
      (category.trim() || null) !== initialCategory ||
      (account.trim() || null) !== (initialAccount ?? null) ||
      profile !== (initialProfile ?? profileFromUsage(usage));
    const needsManualSave = manualPayeeKey !== undefined || propertiesChanged;

    startTransition(async () => {
      if (needsManualSave) {
        const result = await addManualRecurring({
          payeeRaw: trimmedName,
          payeeKey,
          cadence,
          amount: signedAmount,
          category: category.trim() || null,
          account: account.trim() || null,
          profile: profile || null,
          oldPayeeKey: manualPayeeKey ?? null,
        });
        if (!result.ok) { setError(result.message ?? "Failed to save."); return; }
      }

      const groupScope = profile === "Business" ? "business" : "personal";
      // Saving can re-key the item: both pages build the row id from the manual
      // row's payee_key + sign + cadence, so converting a Plaid-detected item
      // into a manual one (or changing its sign/cadence) lands it under a new
      // id. Writing the section only against the old id left the section row
      // orphaned and the item still sitting in Expenses. Write both ids when
      // they differ and let the stale one age out harmlessly.
      const keys = [...new Set([recurringKey, postSaveKey(baseKey, signedAmount, cadence, isBusiness)])];
      if (isCustom) {
        for (const key of keys) {
          const gr = await saveRecurringGroup(key, resolvedSection, groupScope);
          if (!gr.ok) { setError(gr.message ?? "Failed to save section."); return; }
        }
      } else if (currentGroup) {
        for (const key of keys) {
          const gr = await saveRecurringGroup(key, "", groupScope);
          if (!gr.ok) { setError(gr.message ?? "Failed to clear section."); return; }
        }
      }

      // Save next date override (null = revert to auto-calculated). The picker
      // drives BOTH the "Due" column (day-of-month) and the "Next Payment
      // Planned" column (the actual next occurrence) so they stay in sync —
      // otherwise the drawer only moved "Due" and users saw no change to the
      // planned date they actually care about.
      const newOverride = nextDate && nextDate !== dueDate ? nextDate : null;
      // Dates are kept per side, like sections (lib/recurring-side.ts).
      await Promise.all([
        saveRecurringNextDate(recurringKey, newOverride, groupScope),
        saveRecurringPlannedDate(recurringKey, newOverride, groupScope),
      ]);

      handleClose();
    });
  }

  // Keep the current section visible in the list even if it isn't a saved group
  // yet (e.g. carried over by a profile switch), otherwise the select renders
  // blank and a save would look like it dropped the choice.
  const customSections = [
    ...new Set([
      ...allGroups.filter((g) => !fixedKeys.has(g)),
      ...(isBusiness ? BUSINESS_SECTION_PRESETS : []),
      ...(section !== "__new__" && !fixedKeys.has(section) ? [section] : []),
    ]),
  ].sort();
  const isCustomSection = section !== "__new__" && !fixedKeys.has(section);

  return (
    <>
      <button
        onClick={handleOpen}
        className="inline-flex items-center justify-center w-6 h-6 rounded text-faint hover:text-foreground hover:bg-surface transition-colors"
        title="Edit"
      >
        <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
          <path strokeLinecap="round" strokeLinejoin="round" d="M15.232 5.232l3.536 3.536m-2.036-5.036a2.5 2.5 0 113.536 3.536L6.5 21.036H3v-3.572L16.732 3.732z" />
        </svg>
      </button>

      {open && mounted && createPortal(
        <div
          className="fixed inset-0 z-[70] flex items-center justify-center bg-black/50 text-left"
          onMouseDown={(e) => { if (e.target === e.currentTarget) handleClose(); }}
        >
          <div className="bg-card rounded-2xl shadow-xl w-full max-w-sm mx-4 max-h-[90dvh] flex flex-col" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between p-6 pb-0 mb-5 shrink-0">
              <div>
                <h3 className="text-sm font-semibold text-foreground">Edit recurring</h3>
                <p className="text-xs text-faint mt-0.5 truncate max-w-[220px]">{payeeRaw}</p>
              </div>
              <button onClick={handleClose} className="text-faint hover:text-muted text-lg leading-none ml-3 shrink-0">✕</button>
            </div>

            <div className="overflow-y-auto flex-1 min-h-0 px-6 space-y-5 pb-4">
              {/* Name */}
              <div>
                <label className="text-xs font-medium text-muted mb-1.5 block">Name</label>
                <input
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  onKeyDown={(e) => { if (e.key === "Enter") handleSubmit(); }}
                  placeholder="Transaction name"
                  className="w-full text-sm bg-surface text-foreground border border-border rounded-lg px-3 py-2.5 focus:outline-none focus:ring-2 focus:ring-indigo-400 focus:border-transparent placeholder:text-faint"
                />
              </div>

              {/* Section picker */}
              <div>
                <label className="text-xs font-medium text-muted mb-1.5 block">Section</label>
                {section === "__new__" ? (
                  <div className="flex gap-2">
                    <input
                      autoFocus
                      type="text"
                      value={newSectionName}
                      onChange={(e) => setNewSectionName(e.target.value)}
                      onKeyDown={(e) => { if (e.key === "Enter") handleSubmit(); }}
                      placeholder="New section name…"
                      className="flex-1 text-sm bg-surface text-foreground border border-accent/40 rounded-lg px-3 py-2.5 focus:outline-none focus:ring-2 focus:ring-indigo-400 focus:border-transparent placeholder:text-faint"
                    />
                    <button
                      type="button"
                      onClick={() => { setSection(deriveSection(initialAmount, initialCategory, currentGroup, isBusiness)); setNewSectionName(""); }}
                      className="text-xs text-muted hover:text-foreground border border-border rounded-lg px-3 py-2.5"
                    >
                      Cancel
                    </button>
                  </div>
                ) : (
                  <div className="flex gap-2">
                    <select
                      value={section}
                      onChange={(e) => handleSectionChange(e.target.value)}
                      className="flex-1 text-sm bg-surface text-foreground border border-border rounded-lg px-3 py-2.5 focus:outline-none focus:ring-2 focus:ring-indigo-400 focus:border-transparent"
                    >
                      <optgroup label="Built-in">
                        {fixedSections.map((s) => (
                          // Show the user's renamed title when they've renamed
                          // the bucket on the page — otherwise the section they
                          // are looking for appears to be missing from the list.
                          <option key={s.value} value={s.value}>{sectionTitles[s.value] ?? s.label}</option>
                        ))}
                      </optgroup>
                      {customSections.length > 0 && (
                        <optgroup label="Custom">
                          {customSections.map((g) => (
                            <option key={g} value={g}>{g}</option>
                          ))}
                        </optgroup>
                      )}
                    </select>
                    {isCustomSection ? (
                      <button
                        type="button"
                        onClick={handleDeleteSection}
                        disabled={pending}
                        title={`Delete "${section}" section`}
                        className="flex items-center justify-center border border-neg/30 hover:border-rose-400 text-neg hover:text-neg rounded-lg px-2.5 transition-colors disabled:opacity-40"
                      >
                        <svg className="w-4 h-4" fill="currentColor" viewBox="0 0 20 20">
                          <path fillRule="evenodd" d="M9 2a1 1 0 00-.894.553L7.382 4H4a1 1 0 000 2v10a2 2 0 002 2h8a2 2 0 002-2V6a1 1 0 100-2h-3.382l-.724-1.447A1 1 0 0011 2H9zM7 8a1 1 0 012 0v6a1 1 0 11-2 0V8zm5-1a1 1 0 00-1 1v6a1 1 0 102 0V8a1 1 0 00-1-1z" clipRule="evenodd" />
                        </svg>
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setSection("__new__")}
                        className="text-xs font-semibold text-accent hover:text-accent border border-accent/30 hover:border-indigo-400 rounded-lg px-3 py-2.5 whitespace-nowrap transition-colors"
                      >
                        + New
                      </button>
                    )}
                  </div>
                )}
              </div>

              {/* Type + Amount */}
              <div className="flex gap-3">
                <div className="flex-1">
                  <label className="text-xs font-medium text-muted mb-1.5 block">Type</label>
                  <div className="flex rounded-lg border border-border overflow-hidden text-xs font-semibold">
                    <button
                      type="button"
                      onClick={() => setType("expense")}
                      className={`flex-1 py-2.5 transition-colors ${type === "expense" ? "bg-rose-500 text-white" : "bg-surface text-muted hover:bg-surface/80"}`}
                    >
                      Expense
                    </button>
                    <button
                      type="button"
                      onClick={() => setType("income")}
                      className={`flex-1 py-2.5 transition-colors ${type === "income" ? "bg-emerald-500 text-white" : "bg-surface text-muted hover:bg-surface/80"}`}
                    >
                      Income
                    </button>
                  </div>
                </div>
                <div className="flex-1">
                  <label className="text-xs font-medium text-muted mb-1.5 block">Amount</label>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={amount}
                    onChange={(e) => setAmount(e.target.value)}
                    onKeyDown={(e) => { if (e.key === "Enter") handleSubmit(); }}
                    className="w-full text-sm bg-surface text-foreground border border-border rounded-lg px-3 py-2.5 focus:outline-none focus:ring-2 focus:ring-indigo-400 focus:border-transparent"
                  />
                </div>
              </div>

              {/* Frequency */}
              <div>
                <label className="text-xs font-medium text-muted mb-1.5 block">Frequency</label>
                <select
                  value={cadence}
                  onChange={(e) => setCadence(e.target.value)}
                  className="w-full text-sm bg-surface text-foreground border border-border rounded-lg px-3 py-2.5 focus:outline-none focus:ring-2 focus:ring-indigo-400 focus:border-transparent"
                >
                  {CADENCES.map((c) => (
                    <option key={c.value} value={c.value}>{c.label}</option>
                  ))}
                </select>
              </div>

              {/* Category override */}
              <div>
                <label className="text-xs font-medium text-muted mb-1.5 block">
                  Category <span className="text-faint font-normal">(optional override)</span>
                </label>
                <input
                  type="text"
                  value={category}
                  onChange={(e) => setCategory(e.target.value)}
                  placeholder="e.g. Entertainment"
                  className="w-full text-sm bg-surface text-foreground border border-border rounded-lg px-3 py-2.5 focus:outline-none focus:ring-2 focus:ring-indigo-400 focus:border-transparent placeholder:text-faint"
                />
              </div>

              {/* Account */}
              <div>
                <label className="text-xs font-medium text-muted mb-1.5 block">
                  Account <span className="text-faint font-normal">(optional)</span>
                </label>
                <select
                  value={account}
                  onChange={(e) => setAccount(e.target.value)}
                  className="w-full text-sm bg-surface text-foreground border border-border rounded-lg px-3 py-2.5 focus:outline-none focus:ring-2 focus:ring-indigo-400 focus:border-transparent"
                >
                  <option value="">— Any account —</option>
                  {/* Show the current account first even if it isn't in the
                      Plaid list (e.g. an old CSV name). */}
                  {account && !allAccountNames.includes(account) && (
                    <option value={account}>{accountNameMap[account] ?? account}</option>
                  )}
                  {allAccountNames.map((a) => (
                    <option key={a} value={a}>{accountNameMap[a] ?? a}</option>
                  ))}
                </select>
              </div>

              {/* Profile */}
              <div>
                <label className="text-xs font-medium text-muted mb-1.5 block">Profile</label>
                <select
                  value={profile}
                  onChange={(e) => handleProfileChange(e.target.value)}
                  className="w-full text-sm bg-surface text-foreground border border-border rounded-lg px-3 py-2.5 focus:outline-none focus:ring-2 focus:ring-indigo-400 focus:border-transparent"
                >
                  {PROFILES.map((p) => (
                    <option key={p.value} value={p.value}>{p.label}</option>
                  ))}
                </select>
                <p className="text-[11px] text-faint mt-1">
                  Moves this recurring item to the chosen profile&rsquo;s tab.
                </p>
              </div>

              {/* Override Due Date */}
              <div>
                <label className="text-xs font-medium text-muted mb-1.5 block">
                  Next payment date
                  {nextDate !== dueDate && (
                    <button
                      type="button"
                      onClick={() => setNextDate(dueDate)}
                      className="ml-2 text-faint hover:text-muted font-normal"
                    >
                      (reset to auto)
                    </button>
                  )}
                </label>
                <input
                  type="date"
                  value={nextDate}
                  onChange={(e) => setNextDate(e.target.value)}
                  onClick={(e) => {
                    // Open the calendar popup on a click anywhere in the field,
                    // not just on the small calendar icon.
                    try { (e.currentTarget as HTMLInputElement).showPicker(); } catch {}
                  }}
                  className="w-full text-sm bg-surface text-foreground border border-border rounded-lg px-3 py-2.5 cursor-pointer focus:outline-none focus:ring-2 focus:ring-indigo-400 focus:border-transparent [&::-webkit-calendar-picker-indicator]:cursor-pointer [&::-webkit-calendar-picker-indicator]:opacity-70 [&::-webkit-calendar-picker-indicator]:hover:opacity-100"
                />
              </div>

              {error && <p className="text-xs text-neg">{error}</p>}
            </div>

            <div className="border-t border-border px-6 pt-4 pb-6 space-y-2.5 shrink-0">
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={handleClose}
                    disabled={pending}
                  className="flex-1 text-sm font-medium text-muted hover:text-foreground border border-border hover:border-ring rounded-xl py-2.5 transition-colors disabled:opacity-50"
                >
                  Cancel
                </button>
                <button
                  onClick={handleSubmit}
                  disabled={pending}
                  className="flex-1 text-sm font-semibold bg-indigo-600 text-white rounded-xl py-2.5 hover:bg-indigo-700 disabled:opacity-50 transition-colors"
                >
                  {pending ? "Saving…" : "Save changes"}
                </button>
              </div>

              {!confirmDelete ? (
                <button
                  type="button"
                  onClick={() => setConfirmDelete(true)}
                  disabled={pending}
                  className="w-full text-sm font-medium text-rose-700 hover:text-rose-700 border border-rose-500/30 hover:border-rose-500/60 rounded-xl py-2.5 transition-colors disabled:opacity-50"
                >
                  Delete recurring
                </button>
              ) : (
                <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 p-3 space-y-2.5">
                  <p className="text-xs text-rose-700 text-center font-medium">Are you sure? This cannot be undone.</p>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => setConfirmDelete(false)}
                      disabled={pending}
                      className="flex-1 text-xs font-medium text-muted hover:text-foreground border border-border rounded-lg py-2 transition-colors disabled:opacity-50"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      onClick={handleDeleteRecurring}
                      disabled={pending}
                      className="flex-1 text-xs font-semibold bg-rose-600 hover:bg-rose-700 text-white rounded-lg py-2 transition-colors disabled:opacity-50"
                    >
                      {pending ? "Deleting…" : "Delete"}
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>,
        document.body,
      )}
    </>
  );
}