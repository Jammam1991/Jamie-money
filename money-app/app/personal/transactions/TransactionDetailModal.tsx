"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { useState, useTransition, useRef, useEffect } from "react";
import { updateTransaction, deleteTransactionWithUndo, restoreTransactions, setTransactionRecurring, saveQuickCategoryRule, deleteQuickCategoryRule, deleteCategoryRuleByMatch, addCustomCategory, upsertRefundTracker, markRefundReceived, deleteRefundTracker, upsertAutoExcludeRule, unsplitTransaction, undoMoveToPersonal, type TxUpdate, type Tag, type RefundTracker, type BusinessCategoryOpt } from "./actions";
import { SendToBusinessButton, SendToBusinessIconButton } from "./SendToBusinessButton";
import { ReceiptSection } from "./ReceiptSection";
import { TagPicker } from "./TagPicker";
import { TagRuleLine } from "./TagRuleLine";
import { SplitEditor } from "./SplitEditor";
import { NewPersonalCategoryForm } from "./NewPersonalCategoryForm";
import { NewCategoryRow, AddUnderButton } from "@/components/NewCategoryParts";
import { useUndo } from "@/lib/undo-context";
import { dispatchTxRowPatch, type TxRowPatch } from "./tx-row-patch";
import { keepListHeldUntilSaved } from "@/lib/use-scroll-anchor";
import { popupHistorySettled } from "@/lib/popup-history";
import { actionErrorMessage } from "@/lib/action-error";
import type { Cadence } from "@/lib/cashflow";
import { parseBankTransferHint } from "@/lib/transfer-detect";
import { expandSearchTerms } from "@/lib/category-search";
import { isDepositoryKind, isTransferToOwnAccount, type TransferTarget } from "@/lib/account-classify";
import { BookkeepingHelp } from "@/components/BookkeepingHelp";

export type ModalTx = {
  id: string;
  date: string;
  account: string;
  payee: string | null;
  statement_name?: string | null;
  usage: string | null;
  category: string | null;
  exclusion: boolean;
  amount: number;
  status: string | null;
  reviewed: boolean | null;
  flagged?: boolean | null;
  notes?: string | null;
  is_split?: boolean;
  is_split_parent?: boolean;
  plaid_account_id?: string | null;
  account_label?: string | null;
  account_scope?: string | null;
  is_recurring?: boolean;
  recurring_cadence?: Cadence | null;
  distribution_override?: "chris" | "jamie" | "exclude" | null;
  created_via?: string | null;
  refund_tracker?: RefundTracker | null;
  confidence?: "high" | "medium" | "low" | null;
  // Set when this row is only one slice of a larger business-card charge that
  // was split when moved to personal. Lets the banner show the parent amount.
  moved_split_parent_amount?: number | null;
  moved_split_parent_payee?: string | null;
  // Full breakdown of how the business charge was divided, from the business
  // journal lines: each non-card portion (expense = stayed on business,
  // equity = moved to personal) plus the business entry to link to.
  moved_split_biz_tx_id?: string | null;
  moved_split_portions?: {
    account_path: string;
    classification: string;
    amount: number;
    memo: string | null;
  }[];
};

function fmt(n: number) {
  return n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

// Confirm before opening the split editor on a row that's already part of a
// split family. Returns true if the user wants to proceed. Splitting a parent
// replaces the existing split; splitting a child turns it into a sub-parent
// (a nested split), which is rarely intended.
function confirmReSplit(tx: { is_split?: boolean; is_split_parent?: boolean }): boolean {
  if (tx.is_split_parent) {
    return confirm("This transaction is already split. Replace the existing split?");
  }
  if (tx.is_split) {
    return confirm("This row is one portion of an existing split. Split it further anyway?");
  }
  return true;
}

// Split a stored category string ("Parent:Child" or "Parent: Child") into
// its parent/sub parts. Returns [parent, sub|null]. Used to render the
// hierarchy clearly in the category dropdown so searching "Boxing" can
// surface "Private Loans > Boxing RX".
function splitCategory(c: string): [string, string | null] {
  const idx = c.indexOf(":");
  if (idx < 0) return [c, null];
  return [c.slice(0, idx).trim(), c.slice(idx + 1).trim() || null];
}

function renderCategoryParts(c: string): { parent: string; sub: string | null } {
  const [parent, sub] = splitCategory(c);
  return { parent, sub };
}

const BANK_LINKS: [RegExp, string, string][] = [
  [/amex|american express|platinum card|gold card|blue cash|delta skymiles/i, "American Express", "https://online.americanexpress.com"],
  [/chase/i, "Chase", "https://secure.chase.com"],
  [/wells fargo/i, "Wells Fargo", "https://wellsfargo.com"],
  [/bank of america|bofa/i, "Bank of America", "https://bankofamerica.com"],
  [/citi(bank)?/i, "Citi", "https://online.citi.com"],
  [/capital one|quicksilver|quick silver|venture/i, "Capital One", "https://capitalone.com"],
  [/discover/i, "Discover", "https://discover.com"],
  [/us ?bank/i, "U.S. Bank", "https://usbank.com"],
  [/td bank/i, "TD Bank", "https://tdbank.com"],
  [/pnc/i, "PNC", "https://pnc.com"],
  [/ally/i, "Ally", "https://ally.com"],
  [/fidelity/i, "Fidelity", "https://fidelity.com"],
  [/schwab/i, "Charles Schwab", "https://schwab.com"],
  [/vanguard/i, "Vanguard", "https://vanguard.com"],
  [/navy federal/i, "Navy Federal", "https://navyfederal.org"],
  [/usaa/i, "USAA", "https://usaa.com"],
  [/penfed|pentagon federal/i, "PenFed Credit Union", "https://penfed.org"],
  [/kinecta/i, "Kinecta Federal Credit Union", "https://kinecta.org"],
  [/sofi/i, "SoFi", "https://sofi.com"],
];

function getBankLink(account: string): { name: string; url: string } | null {
  for (const [pattern, name, url] of BANK_LINKS) {
    if (pattern.test(account)) return { name, url };
  }
  return null;
}

export function TransactionDetailModal({
  tx,
  categories,
  allTags,
  txTags,
  onClose,
  suggestedCategory: suggestedCategoryProp,
  accountNames = [],
  transferTargets,
  plaidAccountOptions,
  hasTransferWarning = false,
  splitParts = [],
  businessCategories = [],
  alreadySentToBusiness = false,
  sentToBusinessCategory = null,
  onRefetch,
}: {
  tx: ModalTx;
  categories: string[];
  allTags: Tag[];
  txTags: Tag[];
  onClose?: () => void;
  suggestedCategory?: string;
  accountNames?: string[];
  transferTargets?: TransferTarget[];
  plaidAccountOptions?: { id: string; name: string; label: string }[];
  hasTransferWarning?: boolean;
  splitParts?: { id: string; amount: number; category: string | null }[];
  businessCategories?: BusinessCategoryOpt[];
  alreadySentToBusiness?: boolean;
  sentToBusinessCategory?: string | null;
  // Re-pull this modal's detail data from the server. Needed on pages where the
  // modal is fed by a client fetch (personal transactions) — router.refresh()
  // alone won't update that data, so a saved split wouldn't show.
  onRefetch?: () => void;
}) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { recordUndo } = useUndo();

  // Every spelling of this row's own account. A transfer can't name it, so it's
  // never offered — not in the list, not as the transfer target, not as the
  // Suggested pick (payee history comes from every account, so a card
  // payment's "Transfer:BOA Personal 5788" was suggested on BOA's own rows).
  const ownAccountNames = [tx.account_label, tx.account];
  const suggestedCategory = isTransferToOwnAccount(suggestedCategoryProp, ownAccountNames)
    ? undefined
    : suggestedCategoryProp;

  // Build close URL — if a 'from' param exists, return there; otherwise strip txId and stay on transactions
  const fromParam = searchParams.get("from");
  const safeFrom = fromParam && fromParam.startsWith("/") ? fromParam : null;
  const closeParams = new URLSearchParams(searchParams.toString());
  closeParams.delete("txId");
  const closeHref = safeFrom ?? `/personal/transactions?${closeParams.toString()}`;

  const [payee, setPayee] = useState(tx.payee ?? "");
  const [date, setDate] = useState(tx.date);
  // Pre-fill an uncategorized row with its payee-history suggestion so the user
  // can just Save to confirm it — matching the inline "swipe to accept" gesture.
  // The row still shows the "Suggested" badge until this is actually saved.
  const [category, setCategory] = useState(
    tx.category && tx.category !== "NA" ? tx.category : (suggestedCategory ?? ""),
  );
  const [status, setStatus] = useState(tx.status ?? "");
  const [reviewed, setReviewed] = useState(tx.reviewed ?? false);
  const [flagged, setFlaggedState] = useState(tx.flagged ?? false);
  const [exclusion, setExclusion] = useState(tx.exclusion);
  const [autoExcludePayee, setAutoExcludePayee] = useState(false);
  const [notes, setNotes] = useState(tx.notes ?? "");
  const [amountStr, setAmountStr] = useState(String(tx.amount));
  const [amountFocused, setAmountFocused] = useState(false);
  const [usage, setUsage] = useState(tx.usage ?? "");
  const [isRecurring, setIsRecurring] = useState(!!tx.is_recurring);
  const [cadence, setCadence] = useState<Cadence>((tx.recurring_cadence ?? "monthly") as Cadence);
  const [distOverride, setDistOverride] = useState<"chris" | "jamie" | "exclude" | null>(tx.distribution_override ?? null);
  const [confidence, setConfidenceState] = useState<"high" | "medium" | "low" | null>(tx.confidence ?? null);
  const [selectedAccountId, setSelectedAccountId] = useState<string | null>(tx.plaid_account_id ?? null);
  const [selectedAccountName, setSelectedAccountName] = useState<string>(tx.account);
  const [ruleSaved, setRuleSaved] = useState(false);
  const [savedRuleId, setSavedRuleId] = useState<string | null>(null);
  // Captured at save time so the inline Remove button can fall back to a
  // payee+category lookup if the rule id round-trip failed.
  const [savedRuleMatch, setSavedRuleMatch] = useState<{ payee: string; category: string } | null>(null);
  const [ruleError, setRuleError] = useState<string | null>(null);
  // The Tags chips' live set, for the "Always tag … as …" line under them.
  const [currentTags, setCurrentTags] = useState<Tag[]>(txTags);
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();
  const [undoMoveErr, setUndoMoveErr] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [closed, setClosed] = useState(false);
  const [splitOpen, setSplitOpen] = useState(false);
  // When set, the SplitEditor opens with these lines pre-filled instead
  // of two blank rows. Used by the "½" half-split shortcut.
  const [splitInitialLines, setSplitInitialLines] = useState<{ amount: string; category: string }[] | undefined>(undefined);
  const [sendToBusinessOpen, setSendToBusinessOpen] = useState(false);
  // What Send to Business (or its undo) just wrote to this row. The fields
  // below were seeded from the row BEFORE that, so without adopting it a later
  // Save wrote the old personal category (and "not reviewed") back over the
  // "Boxing RX:" tag — the charge then counted on the business books AND in
  // the personal budget.
  const [businessSync, setBusinessSync] = useState<{ category: string | null; reviewed: boolean } | null>(null);
  function adoptBusinessSync(applied?: { category: string | null; reviewed: boolean }) {
    if (!applied) return;
    setBusinessSync(applied);
    setCategory(applied.category ?? "");
    setReviewed(applied.reviewed);
    dispatchTxRowPatch(tx.id, { category: applied.category, reviewed: applied.reviewed });
  }
  // The row as it stands in the database right now — Save's undo and a failed
  // save's revert both put THIS back, not the pre-send values.
  const baseCategory = businessSync ? businessSync.category : (tx.category && tx.category !== "NA" ? tx.category : null);
  const baseReviewed = businessSync ? businessSync.reviewed : (tx.reviewed ?? false);
  const splitBtnRef = useRef<HTMLButtonElement>(null);
  const scrollBodyRef = useRef<HTMLDivElement>(null);
  const payeeRef = useRef<HTMLTextAreaElement>(null);

  // Auto-grow the payee textarea so long payees like "Zelle Transfer
  // Confirmation 1234567890" wrap and show fully instead of truncating.
  useEffect(() => {
    const el = payeeRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  }, [payee]);

  // On /personal/transactions the suggestion arrives on its own request, a beat
  // after the modal is already open, so the pre-fill above can't rely on having
  // it at mount. Adjust during render (React's documented prop-change pattern)
  // rather than in an effect, so the box never paints empty for a frame first.
  // Taken only while the box is still empty — never over a saved category, and
  // never over something the user has started picking.
  const [lastSuggestion, setLastSuggestion] = useState(suggestedCategory);
  if (suggestedCategory !== lastSuggestion) {
    setLastSuggestion(suggestedCategory);
    if (suggestedCategory && category === "") setCategory(suggestedCategory);
  }
  // The pre-filled guess looks exactly like a saved category, so say plainly
  // that it isn't one yet — otherwise the row reads as categorized here while
  // every report still files it under Uncategorized.
  const savedCategory = tx.category && tx.category !== "NA" ? tx.category : "";
  const showingUnsavedSuggestion = !savedCategory && !!category && category === suggestedCategory;

  // Refund tracker state
  const [refundTracker, setRefundTracker] = useState<RefundTracker | null>(tx.refund_tracker ?? null);
  const [showRefundForm, setShowRefundForm] = useState(false);
  const [refundDate, setRefundDate] = useState("");
  const [refundAmount, setRefundAmount] = useState("");
  const [refundNotes, setRefundNotes] = useState("");
  const [refundError, setRefundError] = useState<string | null>(null);
  const [refundPending, setRefundPending] = useState(false);

  // Category combobox — catSearch is the live search text; category is the saved value
  const [catOpen, setCatOpen] = useState(false);
  const [catSearch, setCatSearch] = useState("");
  const [catHighlight, setCatHighlight] = useState(-1);
  // null while the list is showing; otherwise the "New category" form is open
  // and this is what it goes under ("" = a main category).
  const [catDraftParent, setCatDraftParent] = useState<string | null>(null);
  const catRef = useRef<HTMLDivElement>(null);
  const catInputRef = useRef<HTMLInputElement>(null);
  // Fixed-position coords for the category dropdown. The menu is rendered with
  // `position: fixed` (anchored to the input) so it escapes the modal body's
  // `overflow-y-auto` clip — an `absolute` menu was being cut off / hidden
  // depending on scroll position (and behind the keyboard on mobile).
  const [catMenuPos, setCatMenuPos] = useState<
    { left: number; width: number; top: number; upBottom: number; openUp: boolean; maxHeight: number } | null
  >(null);
  const accountNamesSet = new Set(accountNames);
  const catSearchLower = catSearch.toLowerCase();
  // Every string worth matching for the typed text — the text itself plus its
  // synonyms, so "hotel" reaches "Travel:Hotel" AND "plane" reaches
  // "Travel:Flights". Empty when nothing is typed.
  const catSearchTerms = expandSearchTerms(catSearch);
  const anyTerm = (s: string) => catSearchTerms.some((t) => s.includes(t));
  // Match against the full string AND each part of "Parent:Sub" so typing
  // "Boxing" surfaces "Private Loans:Boxing RX". Rank subcategory matches
  // above parent-only matches when the query is in the sub.
  const filteredCats = (() => {
    const base = categories.filter(
      (c) => !accountNamesSet.has(c) && !isTransferToOwnAccount(c, ownAccountNames),
    );
    if (!catSearch.trim()) return base;
    type Hit = { c: string; rank: number };
    const hits: Hit[] = [];
    for (const c of base) {
      const [parent, sub] = splitCategory(c);
      const parentLower = parent.toLowerCase();
      const subLower = (sub ?? "").toLowerCase();
      const inFull = anyTerm(c.toLowerCase());
      const inSub = !!subLower && anyTerm(subLower);
      const inParent = anyTerm(parentLower);
      if (!inFull && !inSub && !inParent) continue;
      // Lower rank sorts first. Subcategory hits first (most specific),
      // then parent hits, then anywhere-in-string.
      const rank = inSub ? 0 : inParent ? 1 : 2;
      hits.push({ c, rank });
    }
    hits.sort((a, b) => a.rank - b.rank || a.c.localeCompare(b.c));
    return hits.map((h) => h.c);
  })();
  // Transfer account targets (exclude own account). When the payee explicitly
  // names a checking/savings account — e.g. "Online Banking transfer to CHK
  // 6138" — use the structured account metadata to (a) hide credit cards and
  // loans entirely and (b) rank the account whose mask matches (6138) first.
  const bankHint = parseBankTransferHint(tx.statement_name ?? tx.payee);
  const matchesSearch = (label: string) =>
    !catSearch.trim() ||
    label.toLowerCase().includes(catSearchLower) ||
    "transfer".startsWith(catSearchLower) ||
    catSearchLower.startsWith("transfer");
  const filteredTransferAccts = (() => {
    // Structured metadata (real Plaid type + mask) available → smart suggestions.
    if (transferTargets && transferTargets.length) {
      // `tx.account` is the raw Plaid name ("Personal 5788"); the target
      // label is the display one ("BOA Personal 5788"), so compare both.
      let targets = transferTargets.filter(
        (t) => !isTransferToOwnAccount(t.label, ownAccountNames) && matchesSearch(t.label),
      );
      if (bankHint) {
        // Payee names a bank account → never suggest a card or loan…
        targets = targets.filter((t) => isDepositoryKind(t.kind));
        // …and float the account ending in the named mask to the top.
        targets = [...targets].sort((a, b) => {
          const am = a.mask === bankHint.last4 ? 0 : 1;
          const bm = b.mask === bankHint.last4 ? 0 : 1;
          return am - bm || a.label.localeCompare(b.label);
        });
      }
      const seen = new Set<string>();
      return targets
        .map((t) => t.label)
        .filter((l) => (seen.has(l) ? false : (seen.add(l), true)));
    }
    // Fallback: label-only list (no metadata plumbed through this entry point).
    return accountNames.filter((a) => !isTransferToOwnAccount(a, ownAccountNames) && matchesSearch(a));
  })();
  const isCurrentlyTransfer = accountNamesSet.has(category) && category !== tx.account;
  // True when the typed search exactly matches an existing category (case-insensitive).
  // Used to suppress the "+ Create" row when the user is just typing the full name
  // of a category that already exists.
  const hasExactCategoryMatch = !!catSearch.trim() && categories.some(
    (c) => c.toLowerCase() === catSearchLower.trim(),
  );
  // Persist a new category to custom_categories and select it on this tx.
  // The insert is fire-and-forget — if it fails (e.g. duplicate), the local
  // category is still set on this transaction and gets saved on Save.
  function createAndSelectCategory(name: string) {
    const trimmed = name.trim();
    if (!trimmed) return;
    setCategory(trimmed);
    setCatSearch("");
    setCatOpen(false);
    setCatDraftParent(null);
    void addCustomCategory(trimmed);
  }
  useEffect(() => {
    if (!catOpen) return;
    function handler(e: MouseEvent) {
      if (catRef.current && !catRef.current.contains(e.target as Node)) {
        setCatOpen(false);
        setCatDraftParent(null);
      }
    }
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, [catOpen]);
  // Keep the fixed-position category menu anchored to its input. Recompute on
  // open, and on any scroll/resize while open. Flip above the input when there
  // isn't enough room below (e.g. field near the bottom, or keyboard up).
  useEffect(() => {
    if (!catOpen) return;
    function place() {
      const el = catInputRef.current;
      if (!el) return;
      const r = el.getBoundingClientRect();
      const MENU_MAX = 360; // taller on mobile so more categories visible
      const spaceBelow = window.innerHeight - r.bottom;
      const openUp = spaceBelow < Math.min(MENU_MAX, r.top - 8);
      // On mobile, constrain the menu height to fit in the visible viewport
      // (accounting for the keyboard that may be up). Leave 60px margin at bottom.
      // Opening up, the render also subtracts the safe-area inset so the top
      // of the list doesn't hide under the iPhone status bar.
      const maxHeight = openUp
        ? r.top - 8
        : Math.min(MENU_MAX, spaceBelow - 60);
      setCatMenuPos({
        left: r.left,
        width: r.width,
        top: r.bottom + 4,
        upBottom: window.innerHeight - r.top + 4,
        openUp,
        maxHeight: Math.max(100, maxHeight), // min 100px so at least a few items show
      });
    }
    const raf = requestAnimationFrame(place);
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
  }, [catOpen]);

  // Lock background scroll while the modal is open. iOS Safari otherwise
  // lets the page underneath the fixed overlay drift when you touch-scroll,
  // which makes the modal appear to jump. Pinning <body> alone isn't enough
  // on iOS — the <html> element can still rubber-band, so we lock both and
  // disable overscroll. Scroll offset is saved on body.top so we can restore
  // it on close.
  useEffect(() => {
    const scrollY = window.scrollY;
    const body = document.body;
    const html = document.documentElement;
    const prevBody = {
      position: body.style.position,
      top: body.style.top,
      left: body.style.left,
      right: body.style.right,
      width: body.style.width,
      overflow: body.style.overflow,
      overscrollBehavior: body.style.overscrollBehavior,
    };
    const prevHtml = {
      overflow: html.style.overflow,
      overscrollBehavior: html.style.overscrollBehavior,
    };
    body.style.position = "fixed";
    body.style.top = `-${scrollY}px`;
    body.style.left = "0";
    body.style.right = "0";
    body.style.width = "100%";
    body.style.overflow = "hidden";
    body.style.overscrollBehavior = "none";
    html.style.overflow = "hidden";
    html.style.overscrollBehavior = "none";

    // CSS alone doesn't fully kill the iOS rubber-band: when a touchmove
    // happens outside the modal's scroll body — or inside it but past the
    // top/bottom edge — Safari still tries to scroll the viewport. We
    // suppress those touches at the document level. The scrollable body
    // gets to scroll normally as long as it has room in the touch
    // direction.
    let lastTouchY = 0;
    function onTouchStart(e: TouchEvent) {
      lastTouchY = e.touches[0]?.clientY ?? 0;
    }
    function onTouchMove(e: TouchEvent) {
      const target = e.target as Node | null;
      const root = scrollBodyRef.current;
      if (!target || !root || !root.contains(target)) {
        e.preventDefault();
        return;
      }
      const y = e.touches[0]?.clientY ?? 0;
      const dy = y - lastTouchY;
      lastTouchY = y;
      // Judge the edges against the list the finger is actually on, not always
      // the modal body. Lists nested inside it (the Send to Business category
      // picker) have their own scrollbar, and measuring the outer body instead
      // froze them whenever the body was already scrolled to the bottom —
      // which it always is, because the picker sits at the very bottom.
      let scrollable: HTMLElement = root;
      let el: HTMLElement | null =
        target instanceof HTMLElement ? target : target.parentElement;
      while (el && el !== root) {
        const overflowY = getComputedStyle(el).overflowY;
        if (
          (overflowY === "auto" || overflowY === "scroll") &&
          el.scrollHeight > el.clientHeight + 1
        ) {
          scrollable = el;
          break;
        }
        el = el.parentElement;
      }
      const atTop = scrollable.scrollTop <= 0;
      const atBottom =
        scrollable.scrollTop + scrollable.clientHeight >= scrollable.scrollHeight - 1;
      // dy > 0 means finger moved down (content would scroll up = pull at top)
      if (atTop && dy > 0) e.preventDefault();
      if (atBottom && dy < 0) e.preventDefault();
    }
    document.addEventListener("touchstart", onTouchStart, { passive: true });
    document.addEventListener("touchmove", onTouchMove, { passive: false });

    return () => {
      document.removeEventListener("touchstart", onTouchStart);
      document.removeEventListener("touchmove", onTouchMove);
      body.style.position = prevBody.position;
      body.style.top = prevBody.top;
      body.style.left = prevBody.left;
      body.style.right = prevBody.right;
      body.style.width = prevBody.width;
      body.style.overflow = prevBody.overflow;
      body.style.overscrollBehavior = prevBody.overscrollBehavior;
      html.style.overflow = prevHtml.overflow;
      html.style.overscrollBehavior = prevHtml.overscrollBehavior;
      window.scrollTo(0, scrollY);
    };
  }, []);

  function close() {
    setClosed(true);
    if (onClose) {
      onClose();
    } else {
      router.push(closeHref, { scroll: false });
    }
  }

  function handleUpdate() {
    setError(null);
    const parsedAmount = parseFloat(amountStr);
    const accountChanged = selectedAccountName !== tx.account || selectedAccountId !== (tx.plaid_account_id ?? null);
    const updates: TxUpdate = {
      payee: payee.trim() || undefined,
      category: category.trim() || null,
      status: status || null,
      exclusion,
      reviewed,
      flagged,
      confidence,
      distribution_override: distOverride,
      date,
      usage: usage || null,
      ...(!isNaN(parsedAmount) && parsedAmount !== tx.amount ? { amount: parsedAmount } : {}),
      ...(accountChanged ? { account: selectedAccountName, plaid_account_id: selectedAccountId } : {}),
    };
    // Only include notes in the payload when it differs from the original,
    // so saves work even if the notes column migration hasn't been run yet.
    const trimmedNotes = notes.trim();
    const originalNotes = (tx.notes ?? "").trim();
    if (trimmedNotes !== originalNotes) {
      updates.notes = trimmedNotes || null;
    }
    const initialRecurring = !!tx.is_recurring;
    const initialCadence = (tx.recurring_cadence ?? "monthly") as Cadence;
    const recurringChanged =
      isRecurring !== initialRecurring || (isRecurring && cadence !== initialCadence);
    // Snapshot of the prior row so the undo toast can restore exactly what
    // the Save button just overwrote. Captured before the server call so
    // the closure doesn't see post-save state.
    const priorUpdates: TxUpdate = {
      payee: tx.payee ?? undefined,
      category: baseCategory,
      status: tx.status ?? null,
      exclusion: tx.exclusion,
      reviewed: baseReviewed,
      flagged: tx.flagged ?? false,
      confidence: tx.confidence ?? null,
      distribution_override: tx.distribution_override ?? null,
      date: tx.date,
      usage: tx.usage ?? null,
      ...(!isNaN(parsedAmount) && parsedAmount !== tx.amount ? { amount: tx.amount } : {}),
      ...(accountChanged ? { account: tx.account, plaid_account_id: tx.plaid_account_id ?? null } : {}),
    };
    if (updates.notes !== undefined) {
      priorUpdates.notes = tx.notes ?? null;
    }
    // What the list row should show right away — only the fields a row renders.
    const rowPatch: TxRowPatch = {
      payee: updates.payee ?? tx.payee ?? null,
      category: updates.category ?? null,
      status: updates.status ?? null,
      reviewed,
      flagged,
      isExcluded: exclusion,
      confidence,
      date,
      ...(updates.amount !== undefined ? { amount: updates.amount } : {}),
      ...(updates.notes !== undefined ? { notes: updates.notes } : {}),
    };
    // …and what to put back if the save fails.
    const rowRevert: TxRowPatch = {
      payee: tx.payee ?? null,
      category: baseCategory,
      status: tx.status ?? null,
      reviewed: baseReviewed,
      flagged: tx.flagged ?? false,
      isExcluded: tx.exclusion,
      confidence: tx.confidence ?? null,
      date: tx.date,
      amount: tx.amount,
      notes: tx.notes ?? null,
    };

    // Close first, save second. The row paints the new values from the patch
    // at once, so nobody waits on the server; the save's response then
    // re-renders the list with those same values (the server action calls
    // revalidatePath, so its response carries the fresh page). Closing pops
    // the popup's history entry, and the save waits for that Back to land:
    // Next discards the response of an action that is still in flight when a
    // Back comes in and re-fetches instead, which would cost a second full
    // render.
    dispatchTxRowPatch(tx.id, rowPatch);
    close();
    // Closing started holding the list in place; the save's response is what
    // redraws it, so keep holding until that has come back — a fixed few
    // seconds wasn't always long enough.
    const saveLanded = keepListHeldUntilSaved();
    startTransition(async () => {
      try {
        await popupHistorySettled();
        await saveAndFollowUp();
      } finally {
        saveLanded();
      }
    });
    async function saveAndFollowUp() {
      // The popup is gone by now, so errors go through alert() — the same
      // channel the inline row actions use — and the row is put back.
      const failed = (message: string) => {
        dispatchTxRowPatch(tx.id, rowRevert);
        alert(`Couldn't save — change reverted.\n${message}`);
      };
      let result: Awaited<ReturnType<typeof updateTransaction>>;
      try {
        result = await updateTransaction(tx.id, updates);
      } catch (e: unknown) {
        failed(actionErrorMessage(e));
        return;
      }
      if (result?.error) {
        failed(result.error);
        return;
      }
      if (recurringChanged) {
        const r = await setTransactionRecurring({ txId: tx.id, isRecurring, cadence });
        if (r?.error) {
          // The row itself saved; only the recurring flag didn't. Say so
          // rather than reverting values that are already in the books.
          alert(`Saved, but the recurring setting didn't stick.\n${r.error}`);
          return;
        }
      }
      if (exclusion && autoExcludePayee && (payee.trim() || tx.payee)) {
        await upsertAutoExcludeRule((payee.trim() || tx.payee) as string, "personal");
      }
      recordUndo("Transaction saved", async () => {
        dispatchTxRowPatch(tx.id, rowRevert);
        await updateTransaction(tx.id, priorUpdates);
        if (recurringChanged) {
          await setTransactionRecurring({ txId: tx.id, isRecurring: initialRecurring, cadence: initialCadence });
        }
        // Re-open a transition around just this call — it runs after the
        // awaits above, so it's no longer covered by the transition this
        // callback started in, and an unguarded refresh here can flash the
        // route's loading.tsx skeleton and reset the list's scroll position.
        startTransition(() => router.refresh());
      });
    }
  }

  function handleDelete() {
    if (!confirmDelete) {
      setConfirmDelete(true);
      return;
    }
    startTransition(async () => {
      const result = await deleteTransactionWithUndo(tx.id);
      if (result?.error) {
        setError(result.error);
      } else {
        // Offer an Undo that re-inserts the exact row we just deleted.
        const snapshot = result.snapshot;
        if (snapshot) {
          recordUndo("Transaction deleted", async () => {
            await restoreTransactions([snapshot]);
            // See the note in handleSave's own recordUndo above.
            startTransition(() => router.refresh());
          });
        }
        close();
      }
    });
  }

  const bankLink = getBankLink(tx.account_label ?? tx.account);
  const accountHref = tx.plaid_account_id
    ? `/personal/accounts?account=${tx.plaid_account_id}&from=${encodeURIComponent(`/personal/transactions?${searchParams.toString()}`)}`
    : null;

  if (closed) return null;

  return (
    <div
      data-tx-detail-modal
      className="fixed inset-0 z-[70] flex items-end sm:items-center justify-center sm:px-4 overscroll-none"
    >
      {/* Backdrop */}
      <button
        type="button"
        onClick={close}
        className="absolute inset-0 bg-black/60 backdrop-blur-sm"
        aria-label="Close"
      />

      {/* Modal card */}
      <div className="relative z-10 w-full max-w-lg bg-card rounded-t-3xl sm:rounded-3xl shadow-2xl ring-1 ring-border/70 flex flex-col max-h-[92vh] overflow-hidden">
        {/* Top bar */}
        <div className="relative z-10 flex items-center justify-between px-4 pt-4 pb-1 shrink-0">
          <button
            type="button"
            onClick={close}
            disabled={isPending}
            aria-label="Close"
            className="flex items-center justify-center w-9 h-9 rounded-full bg-surface/80 text-muted hover:text-foreground hover:bg-surface transition-colors disabled:opacity-50"
          >
            <svg className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth={2.5} viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
          <div className="flex items-center gap-2">
            {!tx.is_split_parent && businessCategories.length > 0 && tx.created_via !== "biz-personal" && tx.account_scope !== "business" && (
              <SendToBusinessIconButton
                alreadySent={alreadySentToBusiness}
                onClick={() => setSendToBusinessOpen(!sendToBusinessOpen)}
                disabled={isPending}
              />
            )}
            <BookkeepingHelp
              payee={tx.payee}
              amount={tx.amount}
              category={category || null}
              account={tx.account_label ?? tx.account}
              scope="personal"
              categories={categories}
              convoKey={`personal:${tx.id}`}
              triggerClassName="flex items-center justify-center w-9 h-9 rounded-full bg-surface/80 hover:bg-surface transition-colors"
            >
              <svg className="w-4 h-4 text-accent" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M13 3l2.5 6.5L22 12l-6.5 2.5L13 21l-2.5-6.5L4 12l6.5-2.5z" />
              </svg>
            </BookkeepingHelp>
            <button
              type="button"
              onClick={handleUpdate}
              disabled={isPending}
              className="text-sm font-semibold text-white bg-accent hover:bg-accent-hover disabled:opacity-50 px-6 py-2 rounded-full shadow-lg shadow-accent/20 transition-colors"
            >
              {isPending ? "Saving…" : "Save"}
            </button>
          </div>
        </div>

        {/* Body */}
        <div ref={scrollBodyRef} className="relative flex-1 overflow-y-auto overflow-x-hidden overscroll-contain px-4 pb-24">
          {/* ── Hero: who, how much, when ── */}
          <div className="pt-1 pb-3">
            {/* Amount first and large, then who. Both stay editable — the
                amount is still an input and the payee still the auto-growing
                textarea; only their size and order changed. */}
            <input
              type="text"
              inputMode="decimal"
              value={
                amountFocused || amountStr.trim() === "" || isNaN(parseFloat(amountStr))
                  ? amountStr
                  : `$${fmt(parseFloat(amountStr))}`
              }
              onFocus={() => setAmountFocused(true)}
              onBlur={() => setAmountFocused(false)}
              onChange={(e) => setAmountStr(e.target.value.replace(/[^0-9.-]/g, ""))}
              aria-label="Amount"
              className={`w-full text-left text-4xl font-extrabold tracking-[-0.03em] tabular-nums bg-transparent rounded-lg -ml-1 px-1 py-0.5 focus:outline-none focus:ring-2 focus:ring-accent/40 ${
                parseFloat(amountStr) > 0 ? "text-pos" : "text-foreground"
              }`}
            />
            <div className="flex items-start gap-2.5 mt-2">
              <div className="w-8 h-8 rounded-xl flex items-center justify-center text-[11px] font-extrabold text-accent bg-accent/10 shrink-0 select-none mt-0.5">
                {(payee.trim() || tx.payee || "?").charAt(0).toUpperCase()}
              </div>
              <textarea
                ref={payeeRef}
                value={payee}
                onChange={(e) => setPayee(e.target.value)}
                rows={1}
                aria-label="Payee"
                className="flex-1 min-w-0 text-[15px] font-bold text-foreground bg-transparent rounded-lg px-1.5 py-1 focus:outline-none focus:ring-2 focus:ring-accent/40 resize-none overflow-hidden break-words"
              />
            </div>
            {tx.statement_name && tx.statement_name.trim() !== payee.trim() && (
              <p className="text-[11px] text-faint leading-snug break-words max-w-full pl-[2.85rem]">
                {tx.statement_name}
              </p>
            )}

            {/* Meta pills: date · status · source */}
            <div className="flex items-center flex-wrap gap-1.5 mt-3">
              <label className="flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-surface cursor-pointer">
                <svg className="w-3.5 h-3.5 text-muted shrink-0" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z" />
                </svg>
                <input
                  type="date"
                  value={date}
                  onChange={(e) => setDate(e.target.value)}
                  className="bg-transparent text-xs font-medium text-foreground focus:outline-none"
                />
              </label>
              <div className="flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-surface">
                <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${status?.toLowerCase() === "pending" ? "bg-warn" : "bg-pos"}`} />
                <select
                  value={status}
                  onChange={(e) => setStatus(e.target.value)}
                  className="bg-transparent text-xs font-medium text-foreground focus:outline-none appearance-none cursor-pointer"
                >
                  <option value="">Cleared</option>
                  <option value="Pending">Pending</option>
                  <option value="Reconciled">Reconciled</option>
                </select>
                <svg className="w-3 h-3 text-faint shrink-0" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M19 9l-7 7-7-7" />
                </svg>
              </div>
              {tx.created_via && tx.created_via !== "biz-personal" && (
                <span className="px-3 py-1.5 rounded-full bg-surface text-xs font-medium text-muted">
                  {tx.created_via === "plaid" ? "Plaid" : tx.created_via === "csv" ? "CSV" : tx.created_via === "split" ? "Split" : tx.created_via === "mint-import" ? "Mint" : tx.created_via}
                </span>
              )}
            </div>
          </div>

          <div className="space-y-1.5">
            {/* Split transaction banner */}
            {(tx.is_split || tx.is_split_parent) && (
              <div className="flex items-center gap-2 px-3.5 py-2.5 bg-violet-500/10 rounded-xl">
                <svg className="w-4 h-4 text-violet-700 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 7h12m0 0l-4-4m4 4l-4 4m0 6H4m0 0l4 4m-4-4l4-4" />
                </svg>
                <p className="text-xs font-semibold text-violet-700">
                  {tx.is_split
                    ? "Split transaction — this is one portion of a larger purchase split across categories."
                    : "This transaction has been split into the portions below."}
                </p>
              </div>
            )}

            {/* Moved-from-business banner (personal copy of a business-card charge) */}
            {(tx.created_via === "biz-personal" || tx.account_scope === "business") && (
              <div className="flex items-start gap-2 px-3.5 py-2.5 rounded-xl bg-blue-500/10">
                <svg className="w-4 h-4 mt-0.5 text-blue-700 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M11 17l-4-4m0 0l4-4m-4 4h14" />
                </svg>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <p className="text-xs font-semibold text-blue-700 flex-1 min-w-0">
                      {(() => {
                        const src = (tx.account_label ?? tx.account ?? "").replace(/\s*\(personal\)\s*$/i, "").trim();
                        return `Moved from Business${src ? ` — ${src}` : ""}`;
                      })()}
                    </p>
                    <button
                      type="button"
                      disabled={isPending}
                      onClick={() => {
                        if (!confirm("Undo this move? This removes the personal copy and puts the charge back on the business books." + (tx.moved_split_portions && tx.moved_split_portions.length > 0 ? " The whole split will be reversed." : ""))) return;
                        setUndoMoveErr(null);
                        startTransition(async () => {
                          const res = await undoMoveToPersonal(tx.id);
                          if (res.error) { setUndoMoveErr(res.error); return; }
                          onClose?.();
                          // See the note in handleSave's recordUndo above.
                          startTransition(() => router.refresh());
                        });
                      }}
                      className="px-2.5 py-1 rounded-md text-xs font-semibold text-blue-700 hover:bg-blue-500/20 disabled:opacity-50 transition-colors shrink-0"
                    >
                      {isPending ? "Undoing…" : "Undo"}
                    </button>
                  </div>
                  {undoMoveErr && <p className="mt-1 text-[11px] font-medium text-red-700">{undoMoveErr}</p>}
                  {typeof tx.moved_split_parent_amount === "number" &&
                    tx.moved_split_parent_amount > Math.abs(tx.amount) + 0.005 && (
                      <p className="mt-0.5 text-[11px] font-medium text-blue-700/80">
                        Personal portion of a ${fmt(tx.moved_split_parent_amount)}
                        {tx.moved_split_parent_payee ? ` ${tx.moved_split_parent_payee}` : ""} charge — the
                        rest stayed on the business card, so the bank shows one ${fmt(tx.moved_split_parent_amount)} charge, not this ${fmt(Math.abs(tx.amount))}.
                      </p>
                    )}
                  {tx.moved_split_portions && tx.moved_split_portions.length > 0 && (
                    <div className="mt-2 space-y-1 border-t border-blue-500/20 pt-2">
                      {typeof tx.moved_split_parent_amount === "number" && (
                        <div className="flex items-baseline justify-between gap-3 text-[11px] font-semibold text-blue-700">
                          <span>Total charge on business card</span>
                          <span className="tabular-nums">${fmt(tx.moved_split_parent_amount)}</span>
                        </div>
                      )}
                      {tx.moved_split_portions.map((p, i) => {
                        const isPersonal = p.classification === "equity";
                        const isThisRow = isPersonal && Math.abs(p.amount - Math.abs(tx.amount)) < 0.005;
                        const leaf = p.account_path.split(":").slice(-1)[0] ?? p.account_path;
                        return (
                          <div key={i} className="flex items-baseline justify-between gap-3 text-[11px] font-medium text-blue-700/80">
                            <span className="min-w-0 truncate">
                              {isPersonal
                                ? isThisRow
                                  ? "Personal — this transaction"
                                  : "Personal"
                                : `Business expense — ${leaf}`}
                            </span>
                            <span className="tabular-nums shrink-0">${fmt(p.amount)}</span>
                          </div>
                        );
                      })}
                      {tx.moved_split_biz_tx_id && (
                        <a
                          href={`/business/transactions/${tx.moved_split_biz_tx_id}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 pt-0.5 text-[11px] font-semibold text-blue-700 hover:text-blue-700 transition-colors"
                        >
                          View business entry
                          <svg className="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M10 6H6a2 2 0 00-2 2v10a2 2 0 002 2h10a2 2 0 002-2v-4M14 4h6m0 0v6m0-6L10 14" />
                          </svg>
                        </a>
                      )}
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* Quick toggles: Reviewed / Flagged / Excluded */}
            <div className="grid grid-cols-3 gap-1.5">
              <button
                type="button"
                disabled={isPending}
                onClick={() => setReviewed(!reviewed)}
                className={`flex items-center justify-center gap-1 py-2 rounded-lg text-[12px] font-semibold ring-1 transition-colors ${
                  reviewed
                    ? "bg-pos/15 text-pos ring-pos/40"
                    : "bg-surface text-muted ring-border/60 hover:text-foreground"
                }`}
              >
                <svg className="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M5 13l4 4L19 7" />
                </svg>
                Reviewed
              </button>
              <button
                type="button"
                disabled={isPending}
                onClick={() => setFlaggedState(!flagged)}
                className={`flex items-center justify-center gap-1 py-2 rounded-lg text-[12px] font-semibold ring-1 transition-colors ${
                  flagged
                    ? "bg-warn/15 text-warn ring-warn/40"
                    : "bg-surface text-muted ring-border/60 hover:text-foreground"
                }`}
              >
                <svg className="w-3 h-3" viewBox="0 0 14 14" fill="none" aria-hidden="true">
                  <line x1="2.5" y1="1" x2="2.5" y2="13" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
                  <polygon points="2.5,1 12,4.5 2.5,8" fill={flagged ? "currentColor" : "none"} stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" />
                </svg>
                Flagged
              </button>
              <button
                type="button"
                disabled={isPending}
                onClick={() => {
                  setExclusion(!exclusion);
                  if (exclusion) setAutoExcludePayee(false);
                }}
                className={`flex items-center justify-center gap-1 py-2 rounded-lg text-[12px] font-semibold ring-1 transition-colors ${
                  exclusion
                    ? "bg-neg/15 text-neg ring-neg/40"
                    : "bg-surface text-muted ring-border/60 hover:text-foreground"
                }`}
              >
                <svg className="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <circle cx="12" cy="12" r="9" strokeWidth={2} />
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6" />
                </svg>
                Excluded
              </button>
            </div>

            {/* Auto-exclude follow-up — only when Excluded is on */}
            {exclusion && (tx.payee || payee.trim()) && (
              <label className="flex items-start gap-2 px-3 py-2.5 rounded-lg bg-surface cursor-pointer">
                <input
                  type="checkbox"
                  checked={autoExcludePayee}
                  onChange={(e) => setAutoExcludePayee(e.target.checked)}
                  className="mt-0.5 w-4 h-4 accent-amber-500"
                />
                <span className="text-xs text-muted leading-snug">
                  <span className="font-semibold text-foreground">Auto-exclude &ldquo;{payee.trim() || tx.payee}&rdquo; next time</span>
                  <span className="block text-faint mt-0.5">Future synced transactions from this payee will be excluded automatically. Excluding affects Spending Plan calculations.</span>
                </span>
              </label>
            )}

            {/* ── Account (TOP) ── */}
            <div className="rounded-2xl bg-surface px-3 py-2">
              <div className="flex items-center justify-between gap-2 mb-1.5">
                <span className="text-xs font-medium text-muted shrink-0">Account</span>
                {plaidAccountOptions && plaidAccountOptions.length > 1 ? (
                  <select
                    value={selectedAccountId ?? ""}
                    onChange={(e) => {
                      const opt = plaidAccountOptions.find((o) => o.id === e.target.value);
                      if (opt) {
                        setSelectedAccountId(opt.id);
                        setSelectedAccountName(opt.name);
                      }
                    }}
                    className="min-w-0 bg-transparent text-sm font-medium text-foreground text-right focus:outline-none cursor-pointer"
                  >
                    {/* Keep current account in list even if not in plaidAccountOptions (e.g. hidden/excluded) */}
                    {!plaidAccountOptions.find((o) => o.id === selectedAccountId) && (
                      <option value={selectedAccountId ?? ""}>{tx.account_label ?? tx.account}</option>
                    )}
                    {plaidAccountOptions.map((opt) => (
                      <option key={opt.id} value={opt.id}>{opt.label}</option>
                    ))}
                  </select>
                ) : accountHref ? (
                  <a
                    href={accountHref}
                    className="min-w-0 text-sm font-medium text-accent hover:underline text-right"
                  >
                    {tx.account_label ?? tx.account}
                  </a>
                ) : (
                  <span className="min-w-0 text-sm font-medium text-foreground text-right">
                    {tx.account_label ?? tx.account}
                  </span>
                )}
              </div>
              {bankLink && (
                <a
                  href={bankLink.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 text-xs text-accent hover:underline transition-colors"
                >
                  <svg className="w-3.5 h-3.5 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M10 6H6a2 2 0 00-2 2v10a2 2 0 002 2h10a2 2 0 002-2v-4M14 4h6m0 0v6m0-6L10 14" />
                  </svg>
                  Sign in to {bankLink.name}
                </a>
              )}
            </div>

            {/* ── Category (NEXT) ── */}
            <div ref={catRef} className="relative rounded-2xl bg-surface px-3 py-2">
              <div className="flex items-center justify-between mb-1.5">
                <span className="text-xs font-medium text-muted">Category</span>
                <div className="flex items-center gap-2">
                  {suggestedCategory && category !== suggestedCategory && (
                    <button
                      type="button"
                      onClick={() => { setCategory(suggestedCategory); setCatOpen(false); }}
                      className="flex items-center gap-1 text-[11px] font-medium text-pos bg-pos/10 rounded-full px-2 py-0.5 hover:bg-pos/20 transition-colors"
                    >
                      <svg className="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9.663 17h4.673M12 3v1m6.364 1.636l-.707.707M21 12h-1M4 12H3m3.343-5.657l-.707-.707m2.828 9.9a5 5 0 117.072 0l-.344.346a3.001 3.001 0 00-.927 2.21v.044a2 2 0 01-2 2h-1a2 2 0 01-2-2v-.044a3 3 0 00-.927-2.21l-.344-.346z" />
                      </svg>
                      {suggestedCategory}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      if (!confirmReSplit(tx)) return;
                      // Half-split shortcut: divide the absolute amount into
                      // two equal-cent halves with any odd penny going to the
                      // first line ($10.51 → 5.26 + 5.25).
                      const cents = Math.round(Math.abs(tx.amount) * 100);
                      const first = Math.ceil(cents / 2);
                      const second = cents - first;
                      setSplitInitialLines([
                        { amount: (first / 100).toFixed(2), category: "" },
                        { amount: (second / 100).toFixed(2), category: "" },
                      ]);
                      setSplitOpen(true);
                    }}
                    className="text-[11px] font-semibold w-6 h-6 inline-flex items-center justify-center rounded-lg text-violet-700 bg-violet-500/15 hover:bg-violet-500/25 transition-colors"
                    aria-label="Split in half"
                  >
                    ½
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      if (!confirmReSplit(tx)) return;
                      // Hector-meal shortcut: same 50/50 half-split as the ½
                      // button, but the first half is pre-categorized as the
                      // Hector private-loan portion and the second half as the
                      // restaurant expense. Odd penny goes to the first line.
                      const cents = Math.round(Math.abs(tx.amount) * 100);
                      const first = Math.ceil(cents / 2);
                      const second = cents - first;
                      setSplitInitialLines([
                        { amount: (first / 100).toFixed(2), category: "Private Loans:Hector" },
                        { amount: (second / 100).toFixed(2), category: "Dining & Drinks:Restaurants" },
                      ]);
                      setSplitOpen(true);
                    }}
                    className="text-[11px] font-semibold w-6 h-6 inline-flex items-center justify-center rounded-lg text-violet-700 bg-violet-500/15 hover:bg-violet-500/25 transition-colors"
                    aria-label="Split 50/50 with Hector"
                  >
                    H
                  </button>
                  <button
                    ref={splitBtnRef}
                    type="button"
                    onClick={() => {
                      // When the editor is already open, the toggle just closes
                      // it — no need to re-confirm.
                      if (!splitOpen && !confirmReSplit(tx)) return;
                      setSplitInitialLines(undefined);
                      setSplitOpen((v) => !v);
                    }}
                    className="text-[11px] font-semibold px-2 h-6 inline-flex items-center justify-center rounded-lg text-violet-700 bg-violet-500/15 hover:bg-violet-500/25 transition-colors"
                  >
                    Split
                  </button>
                </div>
              </div>
              <div className="relative">
                <input
                  ref={catInputRef}
                  type="text"
                  value={catOpen ? catSearch : category}
                  onChange={(e) => {
                    setCatSearch(e.target.value);
                    setCategory(e.target.value); // allow custom category
                    setCatOpen(true);
                    setCatHighlight(-1);
                  }}
                  onFocus={() => { setCatSearch(""); setCatOpen(true); setCatHighlight(-1); setCatDraftParent(null); }}
                  onKeyDown={(e) => {
                    if (e.key === "ArrowDown") { e.preventDefault(); setCatHighlight((h) => Math.min(h + 1, filteredCats.length - 1)); }
                    if (e.key === "ArrowUp") { e.preventDefault(); setCatHighlight((h) => Math.max(h - 1, -1)); }
                    if (e.key === "Enter" && catHighlight >= 0) { e.preventDefault(); setCategory(filteredCats[catHighlight]); setCatSearch(""); setCatOpen(false); }
                    if (e.key === "Enter" && catHighlight < 0 && catSearch.trim() && !hasExactCategoryMatch) { e.preventDefault(); createAndSelectCategory(catSearch.trim()); }
                    if (e.key === "Escape") { setCatSearch(""); setCatOpen(false); }
                  }}
                  placeholder="Search or pick a category…"
                  className={`w-full text-sm rounded-xl px-3.5 py-2.5 pr-9 bg-card ring-1 focus:outline-none focus:ring-2 focus:ring-accent/50 transition-shadow ${
                    isCurrentlyTransfer
                      ? "ring-accent/40 bg-accent/10"
                      : showingUnsavedSuggestion
                      ? "ring-amber-500/50"
                      : "ring-border/60"
                  }`}
                />
                <button
                  type="button"
                  tabIndex={-1}
                  onClick={() => { setCatSearch(""); setCatOpen((o) => !o); setCatHighlight(-1); setCatDraftParent(null); }}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-faint hover:text-muted transition-colors"
                >
                  <svg className={`w-4 h-4 transition-transform duration-150 ${catOpen ? "rotate-180" : ""}`} fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
                  </svg>
                </button>
              </div>
              {showingUnsavedSuggestion && !catOpen && (
                <p className="mt-1.5 text-[11px] font-medium text-amber-700">
                  Suggested — not saved yet. Tap Save to keep it.
                </p>
              )}
              {/* Transfer indicator + warning */}
              {isCurrentlyTransfer && (
                <div className="flex items-center gap-1.5 mt-1.5 flex-wrap">
                  <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-semibold bg-accent/10 text-accent leading-none">
                    Transfer
                  </span>
                  <span className="text-[11px] text-accent">{tx.amount > 0 ? "from" : "to"} {category}</span>
                  {hasTransferWarning && (
                    <span className="flex items-center gap-1 text-[11px] text-warn font-medium">
                      <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M12 9v4m0 4h.01M10.29 3.86L1.82 18a2 2 0 001.71 3h16.94a2 2 0 001.71-3L13.71 3.86a2 2 0 00-3.42 0z" />
                      </svg>
                      No matching transfer found on the other side
                    </span>
                  )}
                </div>
              )}
              {/* Sent-to-Business category banner — shown so the detail matches the
                  list (which displays the business category for → B rows). */}
              {alreadySentToBusiness && sentToBusinessCategory && (
                <div className="flex items-center gap-1.5 mt-2 px-2.5 py-1.5 rounded-lg bg-blue-500/10">
                  <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-semibold bg-blue-600/20 text-blue-700 leading-none shrink-0">→ B</span>
                  <span className="text-[11px] text-blue-700">
                    On Business: <span className="font-medium text-blue-700">{sentToBusinessCategory.split(":").pop()}</span>
                  </span>
                </div>
              )}
              {catOpen && catMenuPos && (
                <div
                  style={{
                    ...(catMenuPos.openUp
                      ? { position: "fixed" as const, bottom: catMenuPos.upBottom, left: catMenuPos.left, width: catMenuPos.width, maxHeight: `calc(${catMenuPos.maxHeight}px - env(safe-area-inset-top, 0px))` }
                      : { position: "fixed" as const, top: catMenuPos.top, left: catMenuPos.left, width: catMenuPos.width, maxHeight: `${catMenuPos.maxHeight}px` }),
                    WebkitOverflowScrolling: "touch" as never,
                    touchAction: "pan-y",
                  }}
                  className="z-[60] bg-card ring-1 ring-border rounded-xl shadow-xl overflow-y-auto overscroll-contain"
                >
                  {catDraftParent !== null ? (
                    <NewPersonalCategoryForm
                      categories={categories.filter((c) => !accountNamesSet.has(c))}
                      initialParent={catDraftParent}
                      onCreate={createAndSelectCategory}
                      onCancel={() => setCatDraftParent(null)}
                    />
                  ) : (<>
                  {/* Pinned suggestion at top */}
                  {suggestedCategory && category !== suggestedCategory && !catSearch.trim() && (
                    <>
                      <div className="px-3 pt-2 pb-1">
                        <p className="text-[10px] font-semibold uppercase tracking-wide text-faint">Suggested</p>
                      </div>
                      <button
                        type="button"
                        onMouseDown={(e) => { e.preventDefault(); setCategory(suggestedCategory); setCatSearch(""); setCatOpen(false); }}
                        className="w-full text-left px-3 py-2 text-sm text-pos font-medium bg-pos/10 hover:bg-pos/20 transition-colors flex items-center gap-1.5"
                      >
                        <svg className="w-3.5 h-3.5 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9.663 17h4.673M12 3v1m6.364 1.636l-.707.707M21 12h-1M4 12H3m3.343-5.657l-.707-.707m2.828 9.9a5 5 0 117.072 0l-.344.346a3.001 3.001 0 00-.927 2.21v.044a2 2 0 01-2 2h-1a2 2 0 01-2-2v-.044a3 3 0 00-.927-2.21l-.344-.346z" />
                        </svg>
                        {suggestedCategory}
                      </button>
                      {(filteredCats.length > 0 || filteredTransferAccts.length > 0) && <div className="border-t border-border mx-3 my-1" />}
                    </>
                  )}
                  {/* Transfer section */}
                  {filteredTransferAccts.length > 0 && (
                    <div className={filteredCats.length > 0 ? "border-b border-border" : ""}>
                      <div className="px-3 py-1 text-[10px] font-semibold text-accent uppercase tracking-wide">Transfer to…</div>
                      {filteredTransferAccts.map((a) => (
                        <button
                          key={a}
                          type="button"
                          onMouseDown={(e) => { e.preventDefault(); setCategory(a); setCatSearch(""); setCatOpen(false); }}
                          className="w-full text-left px-3 py-2 text-sm text-accent hover:bg-accent/10 transition-colors flex items-center gap-1.5"
                        >
                          <span className="inline-flex items-center px-1 py-0.5 rounded text-[10px] font-semibold bg-accent/10 text-accent leading-none shrink-0">⇄</span>
                          {a}
                        </button>
                      ))}
                    </div>
                  )}
                  {filteredCats.length === 0 && filteredTransferAccts.length === 0 && !catSearch.trim() && (
                    <p className="text-xs text-faint px-3 py-3 italic">Start typing to search or create a category</p>
                  )}
                  {filteredCats.map((c, i) => {
                    const { parent, sub } = renderCategoryParts(c);
                    const highlighted = i === catHighlight;
                    return (
                      <div
                        key={c}
                        className={`group flex items-center pr-2 transition-colors border-b border-border last:border-b-0 ${
                          highlighted ? "bg-pos/10 text-pos font-medium" : "text-foreground hover:bg-surface"
                        }`}
                      >
                      <button
                        type="button"
                        onMouseDown={(e) => { e.preventDefault(); setCategory(c); setCatSearch(""); setCatOpen(false); }}
                        className="flex-1 min-w-0 text-left px-3 py-2 text-sm"
                      >
                        {sub ? (
                          <span className="flex items-baseline gap-1.5">
                            <span className={highlighted ? "" : "text-faint"}>{parent}</span>
                            <svg className="w-3 h-3 inline shrink-0 text-faint" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
                            </svg>
                            <span className="font-medium">{sub}</span>
                          </span>
                        ) : (
                          <span>{parent}</span>
                        )}
                      </button>
                      <AddUnderButton parentPath={c} onStart={() => setCatDraftParent(c)} />
                      </div>
                    );
                  })}
                  {/* + Create "<search>" — pinned at the bottom whenever the typed
                      search doesn't exactly match an existing category. Shown
                      even when partial matches exist, so "Rental in" can still
                      create a brand-new category alongside "Rental Income". */}
                  {catSearch.trim() && !hasExactCategoryMatch && (
                    <>
                      {(filteredCats.length > 0 || filteredTransferAccts.length > 0) && (
                        <div className="border-t border-border" />
                      )}
                      <button
                        type="button"
                        onMouseDown={(e) => { e.preventDefault(); createAndSelectCategory(catSearch.trim()); }}
                        className="w-full text-left px-3 py-2.5 text-sm text-pos font-medium hover:bg-pos/10 transition-colors flex items-center gap-1.5"
                      >
                        <svg className="w-3.5 h-3.5 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" />
                        </svg>
                        Create &ldquo;{catSearch.trim()}&rdquo;
                      </button>
                    </>
                  )}
                  {/* Always-there way in when the typed "Create" line above isn't showing. */}
                  {!(catSearch.trim() && !hasExactCategoryMatch) && (
                    <NewCategoryRow onStart={() => setCatDraftParent("")} />
                  )}
                  </>)}
                </div>
              )}

              {/* Auto-categorize rule — compact, lives with the category it saves */}
              {category ? (
                <div className="mt-3 pt-3 border-t border-border/40">
                  {ruleError && <p className="text-xs text-neg mb-1.5">{ruleError}</p>}
                  <div className="flex items-center justify-between gap-3">
                    <p className="text-[11px] text-faint leading-snug min-w-0">
                      Always file <span className="font-medium text-muted">{payee || tx.payee}</span> as{" "}
                      <span className="font-medium text-muted">{category}</span>
                    </p>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        disabled={isPending || ruleSaved}
                        onClick={() => {
                          setRuleError(null);
                          const matchPayee = (payee.trim() || tx.payee || "").trim();
                          const matchCategory = category.trim();
                          startTransition(async () => {
                            const res = await saveQuickCategoryRule(tx.id);
                            if (res.error) {
                              setRuleError(res.error);
                              return;
                            }
                            const newRuleId = res.ruleId ?? null;
                            setRuleSaved(true);
                            setSavedRuleId(newRuleId);
                            setSavedRuleMatch({ payee: matchPayee, category: matchCategory });
                            // Record an undo entry so the global toast can also
                            // back this rule out. The callback uses the id when
                            // available; otherwise it falls back to a payee+
                            // category match so undo works even if the id
                            // round-trip failed.
                            recordUndo("Auto-categorize rule saved", async () => {
                              if (newRuleId) {
                                await deleteQuickCategoryRule(newRuleId);
                              } else if (matchPayee && matchCategory) {
                                await deleteCategoryRuleByMatch(matchPayee, matchCategory);
                              }
                              setRuleSaved(false);
                              setSavedRuleId(null);
                              setSavedRuleMatch(null);
                              // See the note in handleSave's recordUndo above.
                              startTransition(() => router.refresh());
                            });
                          });
                        }}
                        className={`px-2.5 py-1 rounded-full text-xs font-semibold transition-colors ${
                          ruleSaved
                            ? "bg-pos/15 text-pos cursor-default"
                            : " text-muted hover:text-foreground hover:bg-card"
                        }`}
                      >
                        {ruleSaved ? "✓ Rule saved" : "Save rule"}
                      </button>
                      {ruleSaved && (
                        <button
                          type="button"
                          disabled={isPending}
                          onClick={() => {
                            setRuleError(null);
                            const idToDelete = savedRuleId;
                            const matchToDelete = savedRuleMatch;
                            startTransition(async () => {
                              let res: { error: string | null };
                              if (idToDelete) {
                                res = await deleteQuickCategoryRule(idToDelete);
                              } else if (matchToDelete?.payee && matchToDelete?.category) {
                                const r = await deleteCategoryRuleByMatch(matchToDelete.payee, matchToDelete.category);
                                res = { error: r.error };
                              } else {
                                res = { error: "Could not find the rule to remove." };
                              }
                              if (res.error) {
                                setRuleError(res.error);
                                return;
                              }
                              setRuleSaved(false);
                              setSavedRuleId(null);
                              setSavedRuleMatch(null);
                              // See the note in handleSave's recordUndo above.
                              startTransition(() => router.refresh());
                            });
                          }}
                          className="px-2 py-1 rounded-full text-xs font-medium text-neg hover:bg-neg/10 transition-colors disabled:opacity-50"
                          aria-label="Remove rule"
                        >
                          Remove
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              ) : null}
            </div>

            {/* Split breakdown — journal-style table */}
            {(tx.is_split || tx.is_split_parent) && splitParts.length > 0 && (
              <div className="rounded-2xl bg-violet-500/5 overflow-hidden">
                <div className="flex items-center justify-between px-3 py-2 border-b border-violet-500/20">
                  <p className="text-xs font-semibold text-violet-700 uppercase tracking-wide">Split breakdown</p>
                  <span className="text-[11px] text-faint">
                    Original: ${fmt(Math.abs(splitParts.reduce((s, p) => s + p.amount, 0)))}
                  </span>
                </div>
                <div className="grid grid-cols-[1fr_auto] gap-x-3 px-3 pt-1.5 pb-0.5">
                  <span className="text-[10px] font-semibold text-faint uppercase tracking-wide">Category</span>
                  <span className="text-[10px] font-semibold text-faint uppercase tracking-wide text-right">Amount</span>
                </div>
                <div className="pb-1">
                  {splitParts.map((part) => {
                    const isThis = part.id === tx.id;
                    const { parent, sub } = renderCategoryParts(part.category ?? "Uncategorized");
                    return (
                      <div
                        key={part.id}
                        className={`grid grid-cols-[1fr_auto] gap-x-3 px-3 py-1.5 mx-1.5 rounded-lg ${
                          isThis ? "bg-violet-500/15" : ""
                        }`}
                      >
                        <div className="min-w-0">
                          {sub ? (
                            <p className="text-xs leading-tight">
                              <span className="text-faint text-[10px]">{parent} ›</span>{" "}
                              <span className={`font-medium ${isThis ? "text-violet-700" : "text-foreground"}`}>{sub}</span>
                            </p>
                          ) : (
                            <p className={`text-xs font-medium leading-tight ${isThis ? "text-violet-700" : "text-foreground"}`}>{parent}</p>
                          )}
                          {isThis && (
                            <p className="text-[9px] text-violet-700 font-medium mt-0.5">← this row</p>
                          )}
                        </div>
                        <span className={`text-xs tabular-nums font-semibold self-center ${isThis ? "text-violet-700" : "text-foreground"}`}>
                          {part.amount < 0 ? "-" : "+"}${fmt(Math.abs(part.amount))}
                        </span>
                      </div>
                    );
                  })}
                </div>
                <div className="px-4 pb-3 pt-1 border-t border-violet-500/20 flex items-center justify-between">
                  <span className="text-[11px] text-faint">{splitParts.length} portions</span>
                  <button
                    type="button"
                    disabled={isPending}
                    onClick={() => {
                      if (!confirm("Remove the split and restore the original transaction?")) return;
                      startTransition(async () => {
                        const res = await unsplitTransaction(tx.id);
                        if (res.error) { setError(res.error); return; }
                        close();
                      });
                    }}
                    className="text-[11px] font-medium text-neg hover:text-neg transition-colors disabled:opacity-50"
                  >
                    Unsplit
                  </button>
                </div>
              </div>
            )}

            {/* Tags */}
            <div className="rounded-2xl bg-surface px-3 py-2">
              <TagPicker
                transactionId={tx.id}
                initialTxTags={txTags}
                allTags={allTags}
                onTagsChange={setCurrentTags}
              />
              <TagRuleLine transactionId={tx.id} payee={payee || tx.payee || ""} tags={currentTags} />
            </div>

            {/* Notes */}
            <div className="rounded-2xl bg-surface px-3 py-2">
              <label className="block text-xs font-medium text-muted mb-0.5">Notes</label>
              <textarea
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                rows={2}
                placeholder="Add a note…"
                className="w-full text-sm bg-transparent focus:outline-none resize-none placeholder:text-faint"
              />
            </div>

            {/* Recurring — collapsed unless you need it */}
            <details className="group rounded-2xl bg-surface overflow-hidden">
              <summary className="flex items-center justify-between px-3 py-2.5 cursor-pointer select-none list-none [&::-webkit-details-marker]:hidden">
                <span className="text-sm font-medium text-foreground">Recurring</span>
                <span className="flex items-center gap-1.5">
                  {isRecurring && (
                    <span className="px-2 py-0.5 rounded-full bg-accent/10 text-accent text-[11px] font-semibold capitalize">{cadence}</span>
                  )}
                  <svg className="w-4 h-4 text-faint transition-transform group-open:rotate-180" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" d="M19 9l-7 7-7-7" />
                  </svg>
                </span>
              </summary>
              <div className="px-3 pb-3 pt-1 space-y-1.5">
                <label className="flex items-start gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={isRecurring}
                    onChange={(e) => setIsRecurring(e.target.checked)}
                    className="mt-0.5 w-4 h-4 accent-green-600"
                  />
                  <span className="text-sm flex-1">
                    <span className="font-medium text-foreground">Mark as recurring</span>
                    <span className="block text-xs text-faint mt-0.5">
                      Adds this payee to your recurring list and feeds the monthly projection.
                    </span>
                  </span>
                </label>
                {isRecurring && (
                  <div className="pl-6 flex items-center gap-1.5">
                    <label className="text-xs font-medium text-muted">Cadence</label>
                    <select
                      value={cadence}
                      onChange={(e) => setCadence(e.target.value as Cadence)}
                      className="text-sm rounded-lg px-2 py-1 bg-card focus:outline-none focus:ring-2 focus:ring-accent/50"
                    >
                      <option value="weekly">Weekly</option>
                      <option value="biweekly">Biweekly</option>
                      <option value="monthly">Monthly</option>
                      <option value="quarterly">Quarterly</option>
                      <option value="yearly">Yearly</option>
                    </select>
                  </div>
                )}
              </div>
            </details>

            {/* Refund tracker — collapsed unless one exists */}
            <details className="group rounded-2xl bg-surface overflow-hidden">
              <summary className="flex items-center justify-between px-3 py-2.5 cursor-pointer select-none list-none [&::-webkit-details-marker]:hidden">
                <span className="text-sm font-medium text-foreground">Refund tracker</span>
                <span className="flex items-center gap-1.5">
                  {refundTracker && (
                    <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold ${
                      refundTracker.status === "received"
                        ? "bg-pos/10 text-pos"
                        : "bg-warn/10 text-warn"
                    }`}>
                      {refundTracker.status === "received" ? "Received" : "Pending"}
                    </span>
                  )}
                  <svg className="w-4 h-4 text-faint transition-transform group-open:rotate-180" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" d="M19 9l-7 7-7-7" />
                  </svg>
                </span>
              </summary>
              <div className="px-3 pb-3 pt-1 space-y-2">
                {/* No tracker yet — show prompt button */}
                {!refundTracker && !showRefundForm && (
                  <button
                    type="button"
                    onClick={() => {
                      setRefundDate("");
                      setRefundAmount(Math.abs(tx.amount).toFixed(2));
                      setRefundNotes("");
                      setRefundError(null);
                      setShowRefundForm(true);
                    }}
                    className="flex items-center gap-1 text-sm text-pos hover:text-pos font-medium transition-colors"
                  >
                    <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" />
                    </svg>
                    Track a refund
                  </button>
                )}

                {/* Tracker exists — show details */}
                {refundTracker && !showRefundForm && (
                  <div className="space-y-1.5">
                    <div className="flex items-center gap-3 text-sm text-foreground">
                      <div>
                        <span className="text-xs text-faint block">Expected date</span>
                        <span className="font-medium text-sm">{refundTracker.expected_date}</span>
                      </div>
                      {refundTracker.expected_amount != null && (
                        <div>
                          <span className="text-xs text-faint block">Amount</span>
                          <span className="font-medium text-sm">${fmt(refundTracker.expected_amount)}</span>
                        </div>
                      )}
                    </div>
                    {refundTracker.notes && (
                      <p className="text-xs text-muted bg-card rounded-lg px-2 py-1.5">{refundTracker.notes}</p>
                    )}
                    {refundTracker.status === "received" && refundTracker.received_at && (
                      <p className="text-xs text-pos">
                        Marked received {new Date(refundTracker.received_at).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}
                      </p>
                    )}
                    {refundError && <p className="text-xs text-neg">{refundError}</p>}
                    <div className="flex items-center gap-1.5 pt-1">
                      {refundTracker.status === "pending" && (
                        <button
                          type="button"
                          disabled={refundPending}
                          onClick={async () => {
                            setRefundError(null);
                            setRefundPending(true);
                            const r = await markRefundReceived(refundTracker.id);
                            setRefundPending(false);
                            if (r.error) { setRefundError(r.error); return; }
                            setRefundTracker({ ...refundTracker, status: "received", received_at: new Date().toISOString() });
                          }}
                          className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-sm font-medium bg-pos/10 text-pos hover:bg-pos/20 transition-colors disabled:opacity-50"
                        >
                          <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M5 13l4 4L19 7" />
                          </svg>
                          Mark received
                        </button>
                      )}
                      {refundTracker.status === "pending" && (
                        <button
                          type="button"
                          disabled={refundPending}
                          onClick={() => {
                            setRefundDate(refundTracker.expected_date);
                            setRefundAmount(refundTracker.expected_amount != null ? String(refundTracker.expected_amount) : "");
                            setRefundNotes(refundTracker.notes ?? "");
                            setRefundError(null);
                            setShowRefundForm(true);
                          }}
                          className="px-3 py-1.5 rounded-lg text-sm font-medium bg-card text-muted hover:bg-surface transition-colors"
                        >
                          Edit
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={refundPending}
                        onClick={async () => {
                          setRefundError(null);
                          setRefundPending(true);
                          const r = await deleteRefundTracker(refundTracker.id);
                          setRefundPending(false);
                          if (r.error) { setRefundError(r.error); return; }
                          setRefundTracker(null);
                        }}
                        className="px-3 py-1.5 rounded-lg text-sm font-medium text-neg hover:text-neg hover:bg-neg/10 transition-colors disabled:opacity-50"
                      >
                        Remove
                      </button>
                    </div>
                  </div>
                )}

                {/* Form — new or editing */}
                {showRefundForm && (
                  <div className="space-y-2">
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label className="block text-xs font-medium text-muted mb-0.5">Expected date <span className="text-neg">*</span></label>
                        <input
                          type="date"
                          value={refundDate}
                          onChange={(e) => setRefundDate(e.target.value)}
                          className="w-full min-w-0 text-sm rounded-lg px-2 py-1.5 bg-card focus:outline-none focus:ring-2 focus:ring-accent/50"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-muted mb-0.5">Amount (optional)</label>
                        <input
                          type="number"
                          value={refundAmount}
                          onChange={(e) => setRefundAmount(e.target.value)}
                          step="0.01"
                          min="0"
                          placeholder="0.00"
                          className="w-full text-sm rounded-lg px-2 py-1.5 bg-card focus:outline-none focus:ring-2 focus:ring-accent/50"
                        />
                      </div>
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-muted mb-0.5">Notes (optional)</label>
                      <textarea
                        value={refundNotes}
                        onChange={(e) => setRefundNotes(e.target.value)}
                        rows={2}
                        placeholder="e.g. Returned item on May 5, waiting on Amazon…"
                        className="w-full text-sm rounded-lg px-3 py-2 bg-card focus:outline-none focus:ring-2 focus:ring-accent/50 resize-none"
                      />
                    </div>
                    {refundError && <p className="text-xs text-neg">{refundError}</p>}
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={refundPending || !refundDate}
                        onClick={async () => {
                          setRefundError(null);
                          setRefundPending(true);
                          const amt = refundAmount ? parseFloat(refundAmount) : null;
                          const r = await upsertRefundTracker(tx.id, {
                            expectedDate: refundDate,
                            expectedAmount: amt && !isNaN(amt) ? amt : null,
                            notes: refundNotes || null,
                          });
                          setRefundPending(false);
                          if (r.error) { setRefundError(r.error); return; }
                          setRefundTracker(r.tracker);
                          setShowRefundForm(false);
                        }}
                        className="flex-1 text-sm font-semibold text-white bg-accent hover:bg-accent-hover disabled:opacity-50 px-4 py-1.5 rounded-lg transition-colors"
                      >
                        {refundPending ? "Saving…" : "Save"}
                      </button>
                      <button
                        type="button"
                        onClick={() => { setShowRefundForm(false); setRefundError(null); }}
                        className="px-4 py-1.5 text-sm font-medium text-muted hover:text-foreground rounded-lg hover:bg-card transition-colors"
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </details>

            {/* ── Usage Details (BOTTOM) ── */}
            <div className="rounded-2xl bg-surface divide-y divide-border/40">
              {/* Usage */}
              <div className="flex items-center justify-between gap-2 px-3 py-1.5">
                <span className="text-xs font-medium text-muted shrink-0">Usage</span>
                <select
                  value={usage}
                  onChange={(e) => setUsage(e.target.value)}
                  className="bg-transparent text-sm font-medium text-foreground text-right focus:outline-none cursor-pointer"
                >
                  <option value="">None</option>
                  <option value="Personal">Personal</option>
                  <option value="Split">Split</option>
                </select>
              </div>

              {/* Personal-only copy: no "Belongs to" (Chris / Jamie) picker — one person. */}
              {/* Confidence */}
              <div className="flex items-center justify-between gap-2 px-3 py-1.5">
                <span className="text-xs font-medium text-muted shrink-0">Confidence</span>
                <div className="flex gap-1">
                  {(["high", "medium", "low"] as const).map((level) => {
                    const active = confidence === level;
                    const colors = {
                      high: active ? "bg-emerald-500/15 text-emerald-700 ring-emerald-500/40" : "text-faint ring-border/60 hover:text-muted",
                      medium: active ? "bg-amber-500/15 text-amber-800 ring-amber-500/40" : "text-faint ring-border/60 hover:text-muted",
                      low: active ? "bg-rose-500/15 text-rose-700 ring-rose-500/40" : "text-faint ring-border/60 hover:text-muted",
                    };
                    const dots = { high: "bg-emerald-400", medium: "bg-amber-400", low: "bg-rose-400" };
                    return (
                      <button
                        key={level}
                        type="button"
                        disabled={isPending}
                        onClick={() => {
                          setConfidenceState(confidence === level ? null : level);
                        }}
                        className={`flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium ring-1 transition-colors ${colors[level]}`}
                      >
                        <span className={`w-1 h-1 rounded-full shrink-0 ${active ? dots[level] : "bg-border"}`} />
                        {level.charAt(0).toUpperCase() + level.slice(1)}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            {/* Send a business expense paid on a personal card to the business P&L */}
            {!tx.is_split_parent && businessCategories.length > 0 && tx.created_via !== "biz-personal" && tx.account_scope !== "business" && (
              <div className="pt-1">
                <SendToBusinessButton
                  txId={tx.id}
                  amount={tx.amount}
                  categories={businessCategories}
                  alreadySent={alreadySentToBusiness}
                  sentCategory={sentToBusinessCategory}
                  open={sendToBusinessOpen}
                  onOpenChange={setSendToBusinessOpen}
                  onSent={adoptBusinessSync}
                />
              </div>
            )}

            {/* Receipts & Invoices */}
            <ReceiptSection txId={tx.id} txSide="personal" />

            {error && (
              <p className="text-sm text-neg bg-neg/10 px-3 py-2 rounded-xl">{error}</p>
            )}
          </div>
        </div>

        {/* Footer */}
        <div className="relative flex items-center justify-between gap-2 px-4 py-2 border-t border-border/60 shrink-0">
          <div className="flex items-center gap-1.5 min-w-0">
            <button
              type="button"
              onClick={handleDelete}
              disabled={isPending}
              aria-label={confirmDelete ? "Confirm delete" : "Delete transaction"}
              className={`inline-flex items-center justify-center rounded-full p-2 transition-colors shrink-0 ${
                confirmDelete
                  ? "text-white bg-red-500 hover:bg-red-600 animate-pulse"
                  : "text-neg hover:bg-neg/10"
              }`}
            >
              <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6M1 7h22M9 7V4a1 1 0 011-1h4a1 1 0 011 1v3" />
              </svg>
            </button>
            {confirmDelete && !error && (
              <div className="flex items-center gap-2 min-w-0">
                <span className="text-xs font-semibold text-neg whitespace-nowrap">
                  {isPending ? "Deleting…" : "Click again to confirm"}
                </span>
                <button
                  type="button"
                  onClick={() => setConfirmDelete(false)}
                  disabled={isPending}
                  className="text-xs font-medium text-faint hover:text-muted underline"
                >
                  cancel
                </button>
              </div>
            )}
            {error && (
              <span className="text-xs text-neg truncate">{error}</span>
            )}
          </div>

          <button
            type="button"
            onClick={close}
            className="text-sm font-medium text-muted hover:text-foreground px-3 py-1.5 rounded-full hover:bg-surface transition-colors shrink-0"
          >
            {safeFrom ? "← Back" : "Cancel"}
          </button>
        </div>
      </div>
      {splitOpen && (
        <SplitEditor
          txId={tx.id}
          totalAmount={tx.amount}
          categories={categories}
          currentCategory={category}
          initialLines={splitInitialLines}
          payee={tx.payee}
          onSaved={() => {
            // Re-render the list against fresh server data. Wrapped in a
            // transition so React keeps the already-rendered list mounted
            // while the refresh resolves instead of swapping in the route's
            // loading.tsx skeleton — this app scrolls inside <main> (not
            // window), so a skeleton swap collapses that container and
            // clamps its scrollTop to 0, throwing the user back to the top
            // (see the same fix in InfiniteScrollTrigger.tsx). This callback
            // runs after SplitEditor's own save transition has already
            // settled, so it needs its own wrap rather than inheriting one.
            startTransition(() => {
              router.refresh();
            });
            // ...and re-pull this modal's own detail data. On the personal
            // transactions page the modal is fed by a client fetch that
            // router.refresh() doesn't touch, so without this the split
            // (parent banner + child rows) wouldn't show until reopened.
            onRefetch?.();
          }}
          onClose={() => {
            setSplitOpen(false);
            setSplitInitialLines(undefined);
          }}
        />
      )}
    </div>
  );
}
