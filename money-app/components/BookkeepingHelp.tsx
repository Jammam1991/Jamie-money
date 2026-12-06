"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  getBookkeepingGuidance,
  type GuidanceInput,
  type Guidance,
} from "@/lib/bookkeeping-guidance";

// A small "?" help icon that sits next to a transaction. On hover (desktop) or
// tap (mobile) it opens a popup explaining how to book-keep that transaction —
// an instant built-in suggestion plus an "Ask AI" button for the confusing ones.
//
// The popup is rendered through a portal with fixed positioning so it escapes
// the swipe-row's `overflow-hidden` clipping. We deliberately do NOT use the
// native `title` attribute — it's unreliable in Chrome (see project notes).

type Props = GuidanceInput & {
  // Real category names to hand the AI so its suggestion matches the user's setup.
  categories?: string[];
  // Optional custom trigger (e.g. the dollar amount). When provided it REPLACES
  // the default round "?" icon and opens the same popup on click.
  children?: React.ReactNode;
  triggerClassName?: string;
  // Stable per-transaction key (e.g. "business:<txid>"). When provided, the AI
  // conversation is saved/loaded so reopening "?" shows what was discussed.
  convoKey?: string;
};

// One message in the AI back-and-forth. The first AI answer carries a
// suggestion chip + optional note; follow-up answers are usually just text.
type Turn = { role: "user" | "ai"; text: string; suggestion?: string | null; note?: string | null };

const POPUP_W = 300;
const INITIAL_Q = "How should I record this transaction in my books?";

// Rebuild the conversation we send to the API. The opening question is implied
// (it's not shown as a bubble), so seed it as the first user turn, then replay
// the visible turns, then add the new question.
function buildApiMessages(turns: Turn[], nextQuestion: string) {
  const msgs: { role: "user" | "assistant"; content: string }[] = [
    { role: "user", content: INITIAL_Q },
  ];
  for (const t of turns) {
    if (t.role === "user") {
      msgs.push({ role: "user", content: t.text });
    } else {
      const parts = [t.suggestion ? `Suggestion: ${t.suggestion}` : "", t.text, t.note ? `Watch out: ${t.note}` : ""];
      msgs.push({ role: "assistant", content: parts.filter(Boolean).join("\n") });
    }
  }
  msgs.push({ role: "user", content: nextQuestion });
  return msgs;
}

export function BookkeepingHelp(props: Props) {
  const { categories, children, triggerClassName, convoKey, ...input } = props;
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ left: number; top?: number; bottom?: number; maxH: number } | null>(null);
  const [aiStarted, setAiStarted] = useState(false);
  const [turns, setTurns] = useState<Turn[]>([]);
  const [aiLoading, setAiLoading] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);
  // The follow-up question currently in flight (shown as a pending bubble, kept
  // visible if the request fails so "Try again" can resend it).
  const [inflightQ, setInflightQ] = useState<string | null>(null);
  const [followQ, setFollowQ] = useState("");
  // Once the user starts an AI conversation, stop the hover-out auto-close so
  // the popup behaves like a pinned dialog (closes via X, Escape, or outside
  // click) — otherwise the thread vanishes the moment the cursor drifts off.
  const [pinned, setPinned] = useState(false);
  const btnRef = useRef<HTMLButtonElement>(null);
  const popupRef = useRef<HTMLDivElement>(null);
  const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Which convoKey we've already loaded a saved conversation for (avoids
  // re-fetching on every hover-open and clobbering fresh local turns).
  const loadedFor = useRef<string | null>(null);

  // Save the conversation for this transaction (best-effort, fire-and-forget).
  const persist = useCallback(
    (next: Turn[]) => {
      if (!convoKey) return;
      loadedFor.current = convoKey;
      fetch("/api/bookkeeping-chat", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ key: convoKey, messages: next }),
      }).catch(() => {});
    },
    [convoKey],
  );

  const guidance: Guidance = getBookkeepingGuidance(input);

  const place = useCallback(() => {
    const el = btnRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    let left = Math.min(r.left, vw - POPUP_W - 8);
    left = Math.max(8, left);
    const belowSpace = vh - r.bottom;
    const aboveSpace = r.top;
    const placeBelow = belowSpace > 240 || belowSpace >= aboveSpace;
    if (placeBelow) {
      setPos({ left, top: r.bottom + 6, maxH: Math.max(160, belowSpace - 16) });
    } else {
      setPos({ left, bottom: vh - r.top + 6, maxH: Math.max(160, aboveSpace - 16) });
    }
  }, []);

  const doOpen = useCallback(() => {
    if (closeTimer.current) {
      clearTimeout(closeTimer.current);
      closeTimer.current = null;
    }
    place();
    setOpen(true);
  }, [place]);

  const doClose = useCallback(() => {
    setOpen(false);
  }, []);

  // Close on scroll / resize (positions go stale) and on Escape.
  useEffect(() => {
    if (!open) return;
    // Close when the page behind the popup scrolls (the anchor moves), but NOT
    // when the user scrolls inside the popup itself to read a long answer.
    // When pinned (an AI conversation is open) we never close on scroll —
    // tapping the follow-up box on mobile scrolls the page to reveal the input.
    const onScroll = (e: Event) => {
      if (pinned) return;
      const t = e.target;
      if (popupRef.current && t instanceof Node && popupRef.current.contains(t)) return;
      setOpen(false);
    };
    // When pinned (an AI conversation is open) the mobile keyboard fires a
    // burst of resize events as it animates. Do NOT reposition on those — the
    // repeated re-renders blur the follow-up input and kill iOS dictation mid-
    // question. Just leave the popup where it is; close only when not pinned.
    const onResize = () => {
      if (!pinned) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", onResize);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", onResize);
      window.removeEventListener("keydown", onKey);
    };
  }, [open, pinned]);

  // While pinned (an AI conversation is open), close only on an outside click.
  useEffect(() => {
    if (!open || !pinned) return;
    const onDown = (e: MouseEvent | TouchEvent) => {
      const t = e.target;
      if (!(t instanceof Node)) return;
      if (popupRef.current?.contains(t) || btnRef.current?.contains(t)) return;
      setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("touchstart", onDown);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("touchstart", onDown);
    };
  }, [open, pinned]);

  // Load any saved conversation for this transaction when the popup opens, so
  // reopening "?" lets the user look back at what was discussed.
  useEffect(() => {
    if (!open || !convoKey || loadedFor.current === convoKey) return;
    loadedFor.current = convoKey;
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(`/api/bookkeeping-chat?key=${encodeURIComponent(convoKey)}`);
        if (!res.ok) return;
        const data = await res.json();
        const saved = Array.isArray(data?.messages) ? (data.messages as Turn[]) : [];
        if (!cancelled && saved.length > 0) {
          setTurns(saved);
          setAiStarted(true);
          setPinned(true);
        }
      } catch {
        // Best-effort — a load failure just means no saved history shown.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [open, convoKey]);

  function clearChat() {
    setTurns([]);
    setAiStarted(false);
    setAiError(null);
    setInflightQ(null);
    if (convoKey) {
      fetch(`/api/bookkeeping-chat?key=${encodeURIComponent(convoKey)}`, { method: "DELETE" }).catch(() => {});
    }
  }

  // Hover intent: open on enter, close shortly after leave (so the cursor can
  // travel from the icon into the popup without it snapping shut). Disabled once
  // pinned so an in-progress AI conversation isn't lost on mouse-out.
  function scheduleClose() {
    if (pinned) return;
    if (closeTimer.current) clearTimeout(closeTimer.current);
    closeTimer.current = setTimeout(() => setOpen(false), 160);
  }
  function cancelClose() {
    if (closeTimer.current) {
      clearTimeout(closeTimer.current);
      closeTimer.current = null;
    }
  }

  async function callAi(messages: { role: "user" | "assistant"; content: string }[]) {
    const res = await fetch("/api/bookkeeping-help", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        payee: input.payee,
        amount: input.amount,
        direction: input.direction,
        category: input.category,
        account: input.account,
        scope: input.scope,
        categories,
        messages,
      }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data?.error || "Request failed");
    return data as { suggestion: string | null; explanation: string; note: string | null };
  }

  // First "Ask AI" click — no visible question bubble, just the answer.
  async function askInitial() {
    setAiStarted(true);
    setPinned(true);
    setAiLoading(true);
    setAiError(null);
    try {
      const data = await callAi([{ role: "user", content: INITIAL_Q }]);
      const next: Turn[] = [{ role: "ai", text: data.explanation ?? "", suggestion: data.suggestion ?? null, note: data.note ?? null }];
      setTurns(next);
      persist(next);
    } catch (err) {
      setAiError(err instanceof Error ? err.message : "Something went wrong");
    } finally {
      setAiLoading(false);
    }
  }

  // A follow-up question — show it as a bubble, then append the AI's reply.
  async function askFollow(question: string) {
    const q = question.trim();
    if (!q || aiLoading) return;
    setPinned(true);
    setAiLoading(true);
    setAiError(null);
    setInflightQ(q);
    setFollowQ("");
    try {
      const data = await callAi(buildApiMessages(turns, q));
      const next: Turn[] = [
        ...turns,
        { role: "user", text: q },
        { role: "ai", text: data.explanation ?? "", suggestion: data.suggestion ?? null, note: data.note ?? null },
      ];
      setTurns(next);
      persist(next);
      setInflightQ(null);
    } catch (err) {
      // Keep inflightQ so the user can retry the same question.
      setAiError(err instanceof Error ? err.message : "Something went wrong");
    } finally {
      setAiLoading(false);
    }
  }

  function retryAi() {
    if (inflightQ) askFollow(inflightQ);
    else askInitial();
  }

  function toggle(e: React.MouseEvent) {
    // Never let the row tap/navigation fire from a click on the help icon.
    e.preventDefault();
    e.stopPropagation();
    if (open) doClose();
    else doOpen();
  }

  return (
    <>
      {children ? (
        // Custom trigger (e.g. the dollar amount). Click-only — no hover-open, so
        // the larger target doesn't flash the popup on incidental mouse-over.
        <button
          ref={btnRef}
          type="button"
          aria-label="How should I book-keep this?"
          onClick={toggle}
          onTouchStart={(e) => e.stopPropagation()}
          className={`inline-flex items-center bg-transparent p-0 border-0 cursor-pointer ${triggerClassName ?? ""}`}
        >
          {children}
        </button>
      ) : (
        <button
          ref={btnRef}
          type="button"
          aria-label="How should I book-keep this?"
          onClick={toggle}
          onMouseEnter={doOpen}
          onMouseLeave={scheduleClose}
          // Stop touch gestures from being read as a row swipe/tap.
          onTouchStart={(e) => e.stopPropagation()}
          className="shrink-0 inline-flex items-center justify-center w-[18px] h-[18px] rounded-full bg-accent/20 text-accent text-[12px] font-bold leading-none hover:bg-accent/35 transition-colors"
        >
          ?
        </button>
      )}

      {open && pos && typeof document !== "undefined" &&
        createPortal(
          <div
            ref={popupRef}
            role="dialog"
            onMouseEnter={cancelClose}
            onMouseLeave={scheduleClose}
            onClick={(e) => e.stopPropagation()}
            style={{
              position: "fixed",
              left: pos.left,
              top: pos.top,
              bottom: pos.bottom,
              width: POPUP_W,
              maxHeight: pos.maxH,
              zIndex: 70,
            }}
            className="bg-card border border-border rounded-xl shadow-2xl overflow-y-auto overscroll-contain p-3 text-left"
          >
            <div className="flex items-start justify-between gap-2 mb-1.5">
              <p className="text-[13px] font-semibold text-foreground leading-snug">{guidance.title}</p>
              <button
                type="button"
                aria-label="Close"
                onClick={(e) => {
                  e.stopPropagation();
                  doClose();
                }}
                className="shrink-0 -mt-0.5 -mr-1 p-1 text-faint hover:text-foreground"
              >
                <svg className="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M6 6l12 12M18 6L6 18" />
                </svg>
              </button>
            </div>

            <div className="inline-flex items-center gap-1.5 mb-2 px-2 py-1 rounded-full bg-accent/10 text-accent text-[12px] font-medium">
              <svg className="w-3 h-3 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
              </svg>
              {guidance.suggestion}
            </div>

            <p className="text-[12px] text-muted leading-relaxed">{guidance.explanation}</p>
            {guidance.note && (
              <p className="text-[11px] text-faint italic leading-relaxed mt-1.5">{guidance.note}</p>
            )}

            {/* Ask AI */}
            <div className="mt-2.5 pt-2.5 border-t border-border">
              {!aiStarted ? (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    askInitial();
                  }}
                  className="inline-flex items-center gap-1.5 text-[12px] font-medium text-accent hover:underline"
                >
                  <svg className="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}>
                    <path strokeLinecap="round" strokeLinejoin="round" d="M5 3v4M3 5h4M6 17v4m-2-2h4M13 3l2.5 6.5L22 12l-6.5 2.5L13 21l-2.5-6.5L4 12l6.5-2.5z" />
                  </svg>
                  Still not sure? Ask AI
                </button>
              ) : (
                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <p className="text-[10px] font-semibold uppercase tracking-wide text-faint">AI help</p>
                    {convoKey && turns.length > 0 && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          clearChat();
                        }}
                        className="text-[10px] font-medium text-faint hover:text-neg"
                      >
                        Clear
                      </button>
                    )}
                  </div>
                  <div className="space-y-2">
                    {turns.map((t, i) =>
                      t.role === "user" ? (
                        <div key={i} className="ml-auto w-fit max-w-[85%] px-2 py-1 rounded-lg bg-accent/15 text-foreground text-[12px] leading-relaxed">
                          {t.text}
                        </div>
                      ) : (
                        <div key={i}>
                          {t.suggestion && (
                            <div className="inline-flex items-center gap-1.5 mb-1 px-2 py-1 rounded-full bg-violet-500/10 text-violet-700 text-[12px] font-medium">
                              {t.suggestion}
                            </div>
                          )}
                          <p className="text-[12px] text-muted leading-relaxed whitespace-pre-wrap">{t.text}</p>
                          {t.note && (
                            <p className="text-[11px] text-faint italic leading-relaxed mt-1">⚠ {t.note}</p>
                          )}
                        </div>
                      ),
                    )}

                    {/* Pending follow-up bubble (stays if the request errors) */}
                    {inflightQ && (
                      <div className="ml-auto w-fit max-w-[85%] px-2 py-1 rounded-lg bg-accent/15 text-foreground text-[12px] leading-relaxed opacity-70">
                        {inflightQ}
                      </div>
                    )}

                    {aiLoading && (
                      <p className="text-[12px] text-faint flex items-center gap-1.5">
                        <span className="inline-block w-3 h-3 border-2 border-faint border-t-transparent rounded-full animate-spin" />
                        Thinking…
                      </p>
                    )}

                    {aiError && (
                      <div className="text-[12px] text-neg leading-relaxed">
                        {aiError}{" "}
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            retryAi();
                          }}
                          className="underline text-accent"
                        >
                          Try again
                        </button>
                      </div>
                    )}
                  </div>

                  {/* Follow-up question box */}
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      askFollow(followQ);
                    }}
                    className="mt-2.5 flex items-center gap-1.5"
                  >
                    <input
                      // Stable key so React keeps the SAME input element as the
                      // conversation grows — remounting it drops focus and kills
                      // the iOS keyboard's dictation (mic) button.
                      key="bk-followup-input"
                      type="text"
                      inputMode="text"
                      enterKeyHint="send"
                      autoCapitalize="sentences"
                      autoCorrect="on"
                      autoComplete="off"
                      value={followQ}
                      onChange={(e) => setFollowQ(e.target.value)}
                      onClick={(e) => e.stopPropagation()}
                      placeholder="Ask a follow-up…"
                      className="flex-1 min-w-0 text-[12px] bg-surface border border-border rounded-lg px-2 py-1.5 text-foreground placeholder:text-faint focus:outline-none focus:ring-1 focus:ring-accent"
                    />
                    <button
                      type="submit"
                      disabled={aiLoading || !followQ.trim()}
                      aria-label="Send follow-up"
                      className="shrink-0 inline-flex items-center justify-center w-7 h-7 rounded-lg bg-accent/15 text-accent hover:bg-accent/25 disabled:opacity-40 transition-colors"
                    >
                      <svg className="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}>
                        <path strokeLinecap="round" strokeLinejoin="round" d="M5 12h14M13 6l6 6-6 6" />
                      </svg>
                    </button>
                  </form>
                </div>
              )}
            </div>
          </div>,
          document.body,
        )}
    </>
  );
}
