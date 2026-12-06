"use client";
import { useRef, useState, useEffect, useMemo, useTransition } from "react";
import { useRouter, useSearchParams, usePathname } from "next/navigation";
import { searchTokens, scoreTokenMatch, parseSearchQuery } from "@/lib/search";

type Suggestion = {
  kind: "amount" | "payee" | "category";
  /** The text put into the box when this row is picked. */
  value: string;
  /** Shown instead of `value` — amount rows read as money, not as raw input. */
  label?: string;
  count?: number;
};

const money = (n: number) =>
  n.toLocaleString("en-US", { style: "currency", currency: "USD" });

const MIN_CHARS = 2;
const DEBOUNCE_MS = 180;
// How long to wait after the last keystroke before the search actually applies.
// Longer than the suggestion debounce: this one navigates, so it should fire
// once when you stop typing rather than chase every letter.
const APPLY_MS = 600;
const MAX_CATEGORIES = 5;

// Embolden every typed token wherever it lands — per token, not on the whole
// string, because the tokens routinely appear out of order ("jamie pri" against
// "Private Loans:Jamie"). It's the fastest way to see *why* a row is in the list.
function highlight(value: string, tokens: string[]) {
  if (tokens.length === 0) return value;
  const lower = value.toLowerCase();
  // Mark which characters belong to a token hit, then emit runs.
  const hit = new Array<boolean>(value.length).fill(false);
  for (const t of tokens) {
    for (let from = 0; ; ) {
      const at = lower.indexOf(t, from);
      if (at < 0) break;
      for (let i = at; i < at + t.length; i++) hit[i] = true;
      from = at + t.length;
    }
  }
  const runs: { text: string; on: boolean }[] = [];
  for (let i = 0; i < value.length; i++) {
    if (runs.length > 0 && runs[runs.length - 1].on === hit[i]) {
      runs[runs.length - 1].text += value[i];
    } else {
      runs.push({ text: value[i], on: hit[i] });
    }
  }
  return (
    <>
      {runs.map((r, i) =>
        r.on ? (
          <mark key={i} className="bg-transparent font-semibold text-foreground">
            {r.text}
          </mark>
        ) : (
          <span key={i}>{r.text}</span>
        ),
      )}
    </>
  );
}

export default function SearchInput({
  scope = "personal",
  categories = [],
  basePath,
}: {
  /** Which ledger to ask for payee suggestions. */
  scope?: "personal" | "business";
  /** Category list the page already loaded — filtered locally, no round trip. */
  categories?: string[];
  /**
   * Where the owning form posts. Category picks navigate here rather than to
   * the current path, so they still land on a page that reads the filter when
   * this box is rendered inside the stacked Global view.
   */
  basePath?: string;
}) {
  // The box holds a DRAFT, not a copy of the filter. `q` in the URL is the
  // filter, and it changes from outside this box as well as from typing — the
  // "Search: …" pill's ✕, the drawer, the Back button. While the box kept its
  // own copy, nothing reconciled the two: the auto-apply effect below read an
  // external clear as "this text was never applied" and pushed the stale term
  // straight back, so the ✕ emptied the pill and the list refilled itself
  // 600ms later.
  //
  // null means "no unapplied edit" — show whatever the URL says.
  const [draft, setDraft] = useState<string | null>(null);
  const [payees, setPayees] = useState<Suggestion[]>([]);
  const [open, setOpen] = useState(false);
  // The highlight carries the term it was chosen under, so it falls back to
  // "nothing highlighted" on the next keystroke without an effect resetting it.
  const [highlighted, setHighlighted] = useState<{ term: string; index: number }>({
    term: "",
    index: -1,
  });
  const ref = useRef<HTMLInputElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const router = useRouter();
  const searchParams = useSearchParams();
  const pathname = usePathname();
  const [, startTransition] = useTransition();

  const urlQ = searchParams.get("q") ?? "";
  const value = draft ?? urlQ;
  // Once the URL has caught up to the draft, the draft has nothing left to say
  // and is dropped, which is what hands the box back to the URL. Done during
  // render rather than in an effect, so no extra commit paints the same text.
  //
  // Two reasons the comparison is exact rather than trimmed. The draft is kept
  // while the URL says anything ELSE, because that is a round-trip still in
  // flight (or an older one landing) and following it would rewind the box over
  // letters typed while it travelled. And dropping a draft that differs only in
  // whitespace would swallow the character just typed: after "facebook" applies,
  // the space starting " 632" makes the draft "facebook ", and handing the box
  // back to a URL reading "facebook" would put the caret back before the space.
  if (draft != null && draft === urlQ) setDraft(null);

  const term = value.trim();

  // With a category filter already applied, an empty box reads as "search
  // everything" when in fact whatever you type narrows *within* that category.
  // Saying so is what makes "click the category, then add the amount"
  // discoverable — the filter pill alone did not convey it.
  const placeholder = searchParams.get("category")
    ? "Add an amount or name to this category…"
    : "Search payee, category, or amount…";
  // An amount typed alongside a name ("Hector 126") is a filter, not something
  // to match names against — matching on it would empty the list.
  const parsed = useMemo(() => parseSearchQuery(term), [term]);
  const tokens = useMemo(
    () => searchTokens(parsed.split ? parsed.text : term),
    [parsed, term],
  );
  const enoughTyped = tokens.join("").length >= MIN_CHARS;

  // Every path that changes the filter goes through here: typing (debounced),
  // Enter, picking a suggestion, and clearing. One function, so they cannot
  // drift apart, and `router.push` rather than submitting the form — a soft
  // navigation keeps this input mounted and focused, where the form's native
  // GET was a full document load.
  const applyParams = (mutate: (p: URLSearchParams) => void) => {
    const params = new URLSearchParams(searchParams.toString());
    mutate(params);
    // `page` is meaningless once the filter changes, and `limit` would make the
    // new list re-render every row the infinite scroll had grown to.
    params.delete("page");
    params.delete("limit");
    const qs = params.toString();
    startTransition(() => {
      router.push(qs ? `${basePath ?? pathname}?${qs}` : (basePath ?? pathname), {
        scroll: false,
      });
    });
  };

  const applySearch = (next: string) => {
    const trimmed = next.trim();
    applyParams((p) => {
      if (trimmed) p.set("q", trimmed);
      else p.delete("q");
    });
  };

  function clearSearch() {
    setDraft("");
    setOpen(false);
    applySearch("");
    ref.current?.focus();
  }

  // Categories come from a prop, so they filter instantly while the payee
  // request is still in flight. Word-start hits sort above mid-word ones —
  // typing "rent" should lead with Rent, not Current Assets.
  const categoryHits = useMemo<Suggestion[]>(() => {
    if (!enoughTyped) return [];
    return categories
      .map((c) => ({ c, score: scoreTokenMatch(c, tokens) }))
      .filter((x): x is { c: string; score: number } => x.score != null)
      .sort((a, b) => b.score - a.score || a.c.length - b.c.length)
      .slice(0, MAX_CATEGORIES)
      .map(({ c }) => ({ kind: "category" as const, value: c }));
  }, [categories, tokens, enoughTyped]);

  // A query that is only a number filters on the amount alone, so the dropdown
  // offers the two readings of that number outright. Before this, it offered
  // *payee names containing the digits* — click one and your amount search
  // silently became a name search, which is how looking for $100 ended up
  // showing a $3,100 row.
  const amountHits = useMemo<Suggestion[]>(() => {
    const a = parsed.amount;
    if (!parsed.amountOnly || !a) return [];
    const exact: Suggestion = {
      kind: "amount",
      value: `=${a.value}`,
      label: `Exactly ${money(a.value)}`,
    };
    // The loose reading is always the whole-dollar one. Offering
    // "$126.35 – $127.34" for a typed 126.35 would be nonsense, and its value
    // would re-parse as exact anyway, so the row would do nothing.
    const dollars = Math.floor(a.value);
    const anyCents: Suggestion = {
      kind: "amount",
      value: `${dollars}`,
      label: `${money(dollars)} – ${money(dollars + 0.99)}`,
    };
    // Whichever one Enter already does is listed first.
    return a.exact ? [exact, anyCents] : [anyCents, exact];
  }, [parsed]);

  // Debounced payee lookup. The abort controller matters more than the debounce:
  // without it a slow early keystroke can land after a fast later one and
  // repopulate the list with stale rows.
  useEffect(() => {
    // No clearing here: the list is hidden below MIN_CHARS anyway, and stale
    // rows are pruned on the way out by the filter below — so this effect never
    // has to set state synchronously to keep the display honest.
    if (!enoughTyped || parsed.amountOnly) return;
    const ctl = new AbortController();
    const t = setTimeout(async () => {
      try {
        const res = await fetch(
          `/api/transactions/payee-suggest?scope=${scope}&q=${encodeURIComponent(term)}`,
          { signal: ctl.signal },
        );
        if (!res.ok) return;
        const json = (await res.json()) as { payees?: { value: string; count: number }[] };
        setPayees(
          (json.payees ?? []).map((p) => ({
            kind: "payee" as const,
            value: p.value,
            count: p.count,
          })),
        );
      } catch {
        // Aborted or offline — leave whatever is on screen alone.
      }
    }, DEBOUNCE_MS);
    return () => {
      clearTimeout(t);
      ctl.abort();
    };
  }, [term, scope, enoughTyped, parsed.amountOnly]);

  // While a keystroke's request is in flight the previous response is still on
  // screen — better than collapsing the list on every letter — but anything
  // that no longer contains what's typed is dropped, so the rows never lie.
  const payeeHits = useMemo(
    () =>
      parsed.amountOnly
        ? []
        : payees.filter((p) => scoreTokenMatch(p.value, tokens) != null),
    [payees, tokens, parsed.amountOnly],
  );

  // Categories lead. They are the more common target here, and they come from a
  // prop rather than a request — so the top of the list is filled immediately
  // and stays put while the payee lookup lands underneath, instead of payees
  // arriving at the top and shoving everything down mid-read.
  // The search applies itself once typing stops — no Enter, no confirm button.
  // Compared against the URL so a re-render (or landing on the page with ?q=)
  // never re-navigates to where it already is.
  useEffect(() => {
    if (term === urlQ.trim()) return;
    const t = setTimeout(() => applySearch(term), APPLY_MS);
    return () => clearTimeout(t);
    // applySearch is rebuilt every render; depending on it would reset the
    // timer on each keystroke's re-render and the search would never fire.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [term, urlQ]);

  const items = useMemo(
    () => [...amountHits, ...categoryHits, ...payeeHits],
    [amountHits, categoryHits, payeeHits],
  );
  const showList = open && enoughTyped;

  // A highlight from an earlier term, or one left pointing past the end of a
  // list that shrank, reads as "none" rather than selecting the wrong row.
  const active =
    highlighted.term === term && highlighted.index < items.length ? highlighted.index : -1;
  const activeItem = active >= 0 ? items[active] : null;

  useEffect(() => {
    if (!showList) return;
    function onDown(e: MouseEvent | TouchEvent) {
      if (!boxRef.current?.contains(e.target as Node)) setOpen(false);
    }
    document.addEventListener("mousedown", onDown);
    document.addEventListener("touchstart", onDown);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("touchstart", onDown);
    };
  }, [showList]);

  // Picking a row submits the owning form rather than pushing a URL of our own,
  // so a click lands in exactly the same place as pressing Enter — same action
  // path, same preserved filters — instead of drifting from it over time. The
  // form comes from the event target, since the row and the input both sit
  // inside it.
  function pick(s: Suggestion) {
    setOpen(false);

    if (s.kind === "category") {
      // Categories route through the page's own `category` filter, which is an
      // exact match, instead of being dropped into the free-text box. Two
      // reasons: `q` sanitizing strips parentheses, so a pick like
      // "Private Loans:Jamie (Joint Account)" would search for text no row
      // contains and silently return nothing; and `q` also matches payee and
      // notes, so an exact category is the narrower, truer answer.
      // `q` must be cleared — it ANDs with the category filter, and the words
      // just typed ("jamie pri") appear in no single field of those rows.
      setDraft("");
      applyParams((p) => {
        p.set("category", s.value);
        p.delete("q");
      });
      return;
    }

    // Carry a typed amount over: they asked for "Hector 126", so picking the
    // Hector payee must not silently drop the $126 half of the question.
    const next =
      parsed.split && parsed.amountToken ? `${s.value} ${parsed.amountToken}` : s.value;
    setDraft(next);
    applySearch(next);
  }

  function onKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === "Escape") {
      e.preventDefault();
      setOpen(false);
      return;
    }
    if (!showList || items.length === 0) {
      if (e.key === "Enter") {
        e.preventDefault();
        applySearch(term);
      }
      return;
    }
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setHighlighted({ term, index: active < 0 ? 0 : (active + 1) % items.length });
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setHighlighted({ term, index: active <= 0 ? items.length - 1 : active - 1 });
    } else if (e.key === "Enter") {
      // Enter is now a shortcut past the debounce, not a requirement: it picks
      // the highlighted row, or applies what has been typed right away.
      e.preventDefault();
      if (activeItem) pick(activeItem);
      else applySearch(term);
    } else if (e.key === "Tab") {
      setOpen(false);
    }
  }

  return (
    <div ref={boxRef} className="relative w-full">
      {/* Magnifier — purely decorative, the input owns the label */}
      <svg
        aria-hidden="true"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-faint"
      >
        <circle cx="11" cy="11" r="7" />
        <path d="m20 20-3.5-3.5" />
      </svg>
      {/* text-[16px] on phones: anything smaller makes iOS zoom the page on focus. */}
      <input
        ref={ref}
        type="text"
        name="q"
        value={value}
        onChange={(e) => {
          setDraft(e.target.value);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        onKeyDown={onKeyDown}
        placeholder={placeholder}
        aria-label="Search transactions"
        autoComplete="off"
        autoCapitalize="off"
        spellCheck={false}
        inputMode="search"
        enterKeyHint="search"
        role="combobox"
        aria-expanded={showList}
        aria-controls="tx-search-suggestions"
        aria-autocomplete="list"
        aria-activedescendant={activeItem ? `tx-search-opt-${active}` : undefined}
        className={`h-9 w-full rounded-lg border border-border bg-[var(--background-base)] pl-9 ${value ? "pr-10" : "pr-3"} text-[16px] sm:text-sm text-foreground placeholder:text-faint outline-none transition-colors focus:border-accent focus:ring-2 focus:ring-accent/25`}
      />
      {value && (
        <button
          type="button"
          onClick={clearSearch}
          className="absolute right-1 top-1/2 grid h-7 w-7 -translate-y-1/2 place-items-center rounded-lg text-faint transition-colors hover:bg-surface hover:text-foreground"
          aria-label="Clear search"
        >
          <svg
            aria-hidden="true"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            className="h-4 w-4"
          >
            <path d="M18 6 6 18M6 6l12 12" />
          </svg>
        </button>
      )}

      {showList && (
        <div
          id="tx-search-suggestions"
          role="listbox"
          aria-label="Search suggestions"
          // z-50 clears the sortable column header (z-20) inside the same
          // sticky toolbar stacking context.
          className="absolute left-0 right-0 top-full z-50 mt-1 max-h-[min(60vh,20rem)] overflow-y-auto overscroll-contain rounded-lg border border-border bg-card py-1 shadow-lg"
        >
          {items.length === 0 ? (
            <p className="px-3 py-2 text-xs text-faint">
              {parsed.amountOnly
                ? "No amount to match."
                : "No payee or category matches. Enter still searches notes and amounts."}
            </p>
          ) : (
            items.map((s, i) => {
              const firstOfKind = i === 0 || items[i - 1].kind !== s.kind;
              return (
                // role=presentation so the section label does not break the
                // listbox→option relationship a screen reader walks.
                <div key={`${s.kind}-${s.value}`} role="presentation">
                  {firstOfKind && (
                    <p className="px-3 pb-0.5 pt-1.5 text-[10px] font-semibold uppercase tracking-wider text-faint">
                      {s.kind === "amount"
                        ? "Amount"
                        : s.kind === "payee"
                          ? "Payees"
                          : "Categories"}
                    </p>
                  )}
                  <button
                    id={`tx-search-opt-${i}`}
                    role="option"
                    aria-selected={i === active}
                    type="button"
                    onMouseEnter={() => setHighlighted({ term, index: i })}
                    onClick={() => pick(s)}
                    className={`flex w-full items-center justify-between gap-3 px-3 py-3 text-left text-sm transition-colors sm:py-2 ${
                      i === active ? "bg-surface text-foreground" : "text-muted hover:bg-surface"
                    }`}
                  >
                    <span className="truncate">
                      {s.label ?? highlight(s.value, tokens)}
                    </span>
                    {s.count != null && (
                      <span className="shrink-0 text-[11px] text-faint">{s.count}</span>
                    )}
                  </button>
                </div>
              );
            })
          )}
        </div>
      )}
    </div>
  );
}
