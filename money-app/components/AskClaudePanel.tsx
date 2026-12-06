"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import type { Person } from "@/lib/person";
import { splitAskStream, type AskAction } from "@/lib/ask-actions";

type Turn = { role: "user" | "assistant"; content: string; actions?: AskAction[] };

/** ProjectsCalendar's CALENDAR_REFRESH_EVENT — spelled out so this panel, which
 *  is on every page, doesn't pull the whole calendar into the app shell. */
const CALENDAR_REFRESH_EVENT = "projects:calendar-refresh";

type SR = {
  start: () => void;
  stop: () => void;
  abort: () => void;
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((e: SpeechRecognitionEvent) => void) | null;
  onerror: ((e: { error?: string }) => void) | null;
  onend: (() => void) | null;
};

type SpeechRecognitionEvent = {
  resultIndex: number;
  results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }>;
};

declare global {
  interface Window {
    SpeechRecognition?: new () => SR;
    webkitSpeechRecognition?: new () => SR;
  }
}

export function AskClaudePanel({
  open,
  onClose,
  profile,
}: {
  open: boolean;
  onClose: () => void;
  profile?: Person;
}) {
  const [turns, setTurns] = useState<Turn[]>([]);
  const [input, setInput] = useState("");
  const [streaming, setStreaming] = useState(false);
  const [listening, setListening] = useState(false);
  const [voiceSupported, setVoiceSupported] = useState(false);
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const router = useRouter();
  const pathname = usePathname();
  // What the last answer added, shown on the page after the panel closes itself.
  const [added, setAdded] = useState<AskAction[] | null>(null);
  const [toastBottom, setToastBottom] = useState(24);
  const recognitionRef = useRef<SR | null>(null);
  const finalTranscriptRef = useRef("");
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
  }, [turns]);

  useEffect(() => {
    const Ctor = window.SpeechRecognition || window.webkitSpeechRecognition;
    setVoiceSupported(!!Ctor);
  }, []);

  useEffect(() => {
    if (!open) {
      stopListening();
      return;
    }
    setError(null);
    setVoiceError(null);
    finalTranscriptRef.current = "";
    setTimeout(() => inputRef.current?.focus(), 50);

    const Ctor = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!Ctor) return;
    startListening(new Ctor());
    return () => { stopListening(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  function startListening(rec: SR) {
    rec.continuous = false;
    rec.interimResults = true;
    rec.lang = "en-US";

    rec.onresult = (event) => {
      let interim = "";
      let final = finalTranscriptRef.current;
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const r = event.results[i];
        const text = r[0].transcript;
        if (r.isFinal) final += text;
        else interim += text;
      }
      finalTranscriptRef.current = final;
      setInput((final + interim).trim());
    };

    rec.onerror = (e) => {
      const code = e.error || "voice-error";
      if (code === "not-allowed" || code === "service-not-allowed") {
        setVoiceError("Microphone blocked — allow access or just type.");
      } else if (code !== "no-speech" && code !== "aborted") {
        // "aborted" is our own stopListening() (tapping Ask, closing the
        // panel), not a failure — Safari reports it as an error anyway.
        setVoiceError(`Voice: ${code}`);
      }
      setListening(false);
    };

    rec.onend = () => { setListening(false); };

    try {
      rec.start();
      recognitionRef.current = rec;
      setListening(true);
    } catch {
      setListening(false);
    }
  }

  function stopListening() {
    try { recognitionRef.current?.abort(); } catch { /* noop */ }
    recognitionRef.current = null;
    setListening(false);
  }

  function toggleMic() {
    if (listening) { stopListening(); return; }
    const Ctor = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!Ctor) return;
    finalTranscriptRef.current = input;
    startListening(new Ctor());
  }

  async function ask() {
    const question = input.trim();
    if (!question || streaming) return;

    stopListening();
    setError(null);
    setInput("");
    finalTranscriptRef.current = "";
    const history = turns;
    setTurns([...turns, { role: "user", content: question }, { role: "assistant", content: "" }]);
    setStreaming(true);

    try {
      const res = await fetch("/api/ask", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        // history goes back as text only: the "Added" chips are this panel's, not Claude's
        body: JSON.stringify({
          history: history.map(({ role, content }) => ({ role, content })),
          question,
          profile,
          onBusiness: pathname.startsWith("/business"),
        }),
      });

      if (!res.ok || !res.body) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.error || `HTTP ${res.status}`);
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let acc = "";

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        acc += decoder.decode(value, { stream: true }).replace(/\x00/g, "");
        const { text, actions } = splitAskStream(acc);
        setTurns((prev) => {
          const next = prev.slice();
          if (next.length === 0) return prev;
          next[next.length - 1] = { role: "assistant", content: text, actions };
          return next;
        });
      }
      // It added a to-do or an event: the job's done. Close back to the page
      // you were on, bring it up to date, and say what was added down there.
      const { actions } = splitAskStream(acc);
      if (actions.length) {
        router.refresh();
        window.dispatchEvent(new Event(CALENDAR_REFRESH_EVENT));
        // clear the phone tab bar, as the undo toast does
        const tabs = document.querySelector("[data-bottom-tabs]");
        setToastBottom((tabs ? tabs.getBoundingClientRect().height : 0) + 12);
        setAdded(actions);
        setTurns([]);
        onClose();
      }
    } catch (e) {
      setError((e as Error).message);
      setTurns((prev) => prev.slice(0, -2));
    } finally {
      setStreaming(false);
    }
  }

  // The "added" toast stays a few seconds, then goes.
  useEffect(() => {
    if (!added) return;
    const t = setTimeout(() => setAdded(null), 4000);
    return () => clearTimeout(t);
  }, [added]);

  function reset() {
    if (streaming) return;
    setTurns([]);
    setError(null);
    setInput("");
    finalTranscriptRef.current = "";
  }

  function onKeyDown(e: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      ask();
    }
  }

  useEffect(() => {
    if (!open) return;
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
    }
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  return (
    <>
      {open && (
        <div className="fixed inset-0 z-[65] bg-black/40" onClick={onClose} />
      )}

      {added && !open && (
        <div
          role="status"
          className="fixed right-3 z-[75] space-y-1.5 rounded-xl p-1.5 shadow-2xl"
          style={{ bottom: toastBottom, maxWidth: "calc(100vw - 24px)", background: "var(--sidebar-bg)", border: "1px solid var(--sidebar-border)" }}
        >
          {added.map((a, j) => <AddedChip key={j} action={a} onOpen={() => setAdded(null)} />)}
        </div>
      )}

      <div
        className={`fixed top-0 right-0 h-full z-[70] flex flex-col transition-transform duration-200 ease-in-out w-full max-w-sm sm:max-w-md ${
          open ? "translate-x-0" : "translate-x-full"
        }`}
        style={{
          background: "var(--sidebar-bg)",
          borderLeft: "1px solid var(--sidebar-border)",
          boxShadow: "-4px 0 24px rgba(0,0,0,0.4)",
        }}
      >
        {/* Header */}
        <div
          className="flex items-center justify-between px-4 pb-3 shrink-0 pt-[max(0.75rem,env(safe-area-inset-top))]"
          style={{ borderBottom: "1px solid var(--sidebar-border)" }}
        >
          <div className="flex items-center gap-2">
            <SparkleIcon />
            <span className="text-sm font-bold" style={{ color: "var(--sidebar-text)" }}>
              Ask Claude
            </span>
            {listening ? (
              <span className="flex items-center gap-1.5 text-[0.65rem] uppercase tracking-wider font-bold text-neg">
                <span className="w-1.5 h-1.5 rounded-full bg-rose-400 animate-pulse" />
                Listening
              </span>
            ) : (
              <span className="text-xs" style={{ color: "var(--sidebar-muted)" }}>
                · your data, tasks &amp; calendar
              </span>
            )}
          </div>
          <div className="flex items-center gap-2">
            {turns.length > 0 && (
              <button
                type="button"
                onClick={reset}
                disabled={streaming}
                className="text-xs px-2.5 py-1 rounded-md border transition-colors disabled:opacity-50"
                style={{ color: "var(--sidebar-muted)", borderColor: "var(--sidebar-border)" }}
              >
                New chat
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-md transition-colors hover:bg-surface"
              style={{ color: "var(--sidebar-muted)" }}
              aria-label="Close"
            >
              <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
              </svg>
            </button>
          </div>
        </div>

        {/* Conversation */}
        <div ref={scrollRef} className="flex-1 overflow-y-auto px-4 py-3 space-y-3">
          {turns.length === 0 && (
            <div className="mt-6 space-y-2">
              {EXAMPLE_QUESTIONS.map((q) => (
                <button
                  key={q}
                  type="button"
                  onClick={() => { setInput(q); inputRef.current?.focus(); }}
                  className="w-full text-left text-xs px-3 py-2.5 rounded-lg transition-colors hover:bg-surface"
                  style={{ color: "var(--sidebar-muted)", border: "1px solid var(--sidebar-border)" }}
                >
                  {q}
                </button>
              ))}
            </div>
          )}
          {turns.map((t, i) => (
            <div key={i} className="space-y-1.5">
              {(t.content || !t.actions?.length) && <Bubble role={t.role} content={t.content} />}
              {t.actions?.map((a, j) => <AddedChip key={j} action={a} onOpen={onClose} />)}
            </div>
          ))}
          {streaming && turns[turns.length - 1]?.content === "" && (
            <div className="text-xs italic" style={{ color: "var(--sidebar-muted)" }}>thinking…</div>
          )}
          {error && <p className="text-xs text-neg">{error}</p>}
          {voiceError && <p className="text-xs text-warn">{voiceError}</p>}
        </div>

        {/* Input */}
        <div className="px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] shrink-0" style={{ borderTop: "1px solid var(--sidebar-border)" }}>
          <div className="flex items-end gap-2">
            <textarea
              ref={inputRef}
              value={input}
              onChange={(e) => {
                setInput(e.target.value);
                finalTranscriptRef.current = e.target.value;
              }}
              onKeyDown={onKeyDown}
              placeholder={
                listening
                  ? "Listening… speak your question"
                  : turns.length === 0
                  ? voiceSupported ? "Speak or type — ask, or add a task or event…" : "Ask anything, or add a task or event…"
                  : "Ask a follow-up…"
              }
              rows={2}
              disabled={streaming}
              className="flex-1 resize-none rounded-lg px-3 py-2 text-sm leading-relaxed focus:outline-none focus:ring-2 disabled:opacity-50"
              style={{
                background: "var(--card-border)",
                border: "1px solid var(--sidebar-border)",
                color: "var(--sidebar-text)",
              }}
            />
            <div className="flex flex-col gap-2">
              {voiceSupported && (
                <button
                  type="button"
                  onClick={toggleMic}
                  disabled={streaming}
                  aria-label={listening ? "Stop listening" : "Start voice input"}
                  title={listening ? "Stop listening" : "Start voice input"}
                  className={`flex items-center justify-center w-10 h-10 rounded-lg border transition-colors disabled:opacity-40 ${
                    listening
                      ? "bg-rose-500 border-rose-500 text-white"
                      : "hover:bg-surface"
                  }`}
                  style={
                    listening
                      ? undefined
                      : { borderColor: "var(--sidebar-border)", color: "var(--sidebar-muted)" }
                  }
                >
                  <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
                      d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3z" />
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
                      d="M19 10v2a7 7 0 0 1-14 0v-2" />
                    <line x1="12" y1="19" x2="12" y2="23" strokeWidth={2} strokeLinecap="round" />
                    <line x1="8" y1="23" x2="16" y2="23" strokeWidth={2} strokeLinecap="round" />
                  </svg>
                </button>
              )}
              <button
                type="button"
                onClick={ask}
                disabled={streaming || !input.trim()}
                className="rounded-lg px-3 h-10 text-sm font-medium transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
                style={{ background: "var(--sidebar-active)", color: "white" }}
              >
                {streaming ? "…" : "Ask"}
              </button>
            </div>
          </div>
        </div>
      </div>
    </>
  );
}

const EXAMPLE_QUESTIONS = [
  "Add a task: call the bank tomorrow at 3pm",
  "Put the dentist on my calendar Tuesday 2–3pm",
  "What did I spend the most on last month?",
  "How much do I owe across all my debts?",
  "What's my net worth right now?",
  "Which subscriptions am I paying for?",
];

function Bubble({ role, content }: { role: "user" | "assistant"; content: string }) {
  const isUser = role === "user";
  return (
    <div className={`flex ${isUser ? "justify-end" : "justify-start"}`}>
      <div
        className="max-w-[85%] rounded-lg px-3 py-2 text-sm leading-relaxed whitespace-pre-wrap"
        style={
          isUser
            ? { background: "var(--sidebar-active)", color: "white" }
            : { background: "var(--card-border)", color: "var(--sidebar-text)" }
        }
      >
        {renderInline(content)}
      </div>
    </div>
  );
}

/** "Task added · Call the bank · tomorrow at 3 PM" — taps through to it. */
function AddedChip({ action, onOpen }: { action: AskAction; onOpen: () => void }) {
  const isTask = action.kind === "task";
  const color = isTask ? "#2f6f4e" : "#b7791f";
  return (
    <div className="flex justify-start">
      <Link
        href={action.href}
        onClick={onOpen}
        className="max-w-full flex items-center gap-2 rounded-lg px-3 py-2 text-xs transition-colors hover:bg-surface"
        style={{ border: `1px solid color-mix(in srgb, ${color} 45%, transparent)`, color: "var(--sidebar-text)" }}
      >
        <span
          className="h-5 w-5 shrink-0 rounded-md flex items-center justify-center"
          style={{ background: `color-mix(in srgb, ${color} 18%, transparent)`, color }}
          aria-hidden="true"
        >
          <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" strokeWidth={2.5} strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24">
            <path d="M5 13l4 4L19 7" />
          </svg>
        </span>
        <span className="min-w-0">
          <span className="font-semibold" style={{ color }}>{isTask ? "Task added" : "Event added"}</span>
          {" · "}
          <span className="font-medium">{action.title}</span>
          {action.when && <span style={{ color: "var(--sidebar-muted)" }}>{" · "}{action.when}</span>}
        </span>
      </Link>
    </div>
  );
}

function renderInline(text: string): React.ReactNode {
  const parts = text.split(/(\*\*[^*]+\*\*)/g);
  return parts.map((part, i) => {
    const m = part.match(/^\*\*([^*]+)\*\*$/);
    if (m) return <strong key={i}>{m[1]}</strong>;
    return <span key={i}>{part}</span>;
  });
}

function SparkleIcon() {
  return (
    <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" style={{ color: "var(--sidebar-muted)" }}>
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
        d="M9.663 17h4.673M12 3v1m6.364 1.636l-.707.707M21 12h-1M4 12H3m3.343-5.657l-.707-.707m2.828 9.9a5 5 0 117.072 0l-.548.547A3.374 3.374 0 0014 18.469V19a2 2 0 11-4 0v-.531c0-.895-.356-1.754-.988-2.386l-.548-.547z" />
    </svg>
  );
}