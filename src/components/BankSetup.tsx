"use client";

import Link from "next/link";
import { useActionState, useMemo, useState, useSyncExternalStore, type ReactNode } from "react";
import {
  Check,
  ChevronDown,
  ClipboardPaste,
  ExternalLink,
  Eye,
  EyeOff,
  Landmark,
  ShieldCheck,
} from "lucide-react";
import PlaidConnect from "@/components/PlaidConnect";
import { savePlaidKeysAction, type KeysState } from "@/app/bank-setup/actions";
import type { PlaidSetup } from "@/lib/plaid";
import type { LinkedBank } from "@/lib/store";

// ── Link your bank, step by step ──────────────────────────────────────────────
// Four steps, one open at a time, each with the button that takes Jamie to the
// right Plaid page and the few things to do there. Steps 1 and 2 happen on
// Plaid's site (nobody can make a Plaid account for him), so he ticks them off
// here; steps 3 and 4 are checked for real: the keys are tried against Plaid
// before they're saved, and step 4 is done once a bank is linked.

const PLAID_SIGNUP = "https://dashboard.plaid.com/signup";
const PLAID_HOME = "https://dashboard.plaid.com/";
const PLAID_KEYS = "https://dashboard.plaid.com/developers/keys";

// Ticks for the two steps that happen on Plaid's site. Kept on the phone: they
// only steer which step opens first.
const MARKS_KEY = "jm-bank-setup";
const MARKS_EVENT = "jm-bank-setup-change";
type Marks = { account?: boolean; trial?: boolean };

function subscribe(onChange: () => void) {
  window.addEventListener("storage", onChange);
  window.addEventListener(MARKS_EVENT, onChange);
  return () => {
    window.removeEventListener("storage", onChange);
    window.removeEventListener(MARKS_EVENT, onChange);
  };
}

function parseMarks(raw: string): Marks {
  try {
    const v = JSON.parse(raw) as Marks;
    return v && typeof v === "object" ? v : {};
  } catch {
    return {};
  }
}

function when(iso: string | null): string {
  if (!iso) return "not yet";
  return new Date(iso).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    timeZone: "America/Los_Angeles",
  });
}

export default function BankSetup({ setup, banks }: { setup: PlaidSetup; banks: LinkedBank[] }) {
  const raw = useSyncExternalStore(
    subscribe,
    () => localStorage.getItem(MARKS_KEY) ?? "{}",
    () => "{}",
  );
  const marks = useMemo(() => parseMarks(raw), [raw]);

  const keysIn = setup.from !== null;
  const bankIn = banks.length > 0;
  const done = [Boolean(marks.account) || keysIn, Boolean(marks.trial) || keysIn, keysIn, bankIn];
  const current = done.indexOf(false); // -1 once everything's done

  // Which step is open: the first one not done, unless Jamie tapped another.
  // -1 means he closed them all.
  const [chosen, setChosen] = useState<number | null>(null);
  const shown = chosen ?? current;
  const toggle = (i: number) => setChosen(shown === i ? -1 : i);

  const [editingKeys, setEditingKeys] = useState(false);
  const [round, setRound] = useState(0);

  function tick(key: keyof Marks) {
    localStorage.setItem(MARKS_KEY, JSON.stringify({ ...marks, [key]: true }));
    window.dispatchEvent(new Event(MARKS_EVENT));
    setChosen(null); // on to the next step
  }

  const doneCount = done.filter(Boolean).length;

  return (
    <div className="space-y-3">
      {current === -1 ? (
        <div className="rounded-[1.375rem] border border-border bg-good-bg p-4">
          <p className="flex items-center gap-2 text-[16px] font-semibold text-good">
            <Check size={18} strokeWidth={3} />
            All set
          </p>
          <p className="mt-1 text-[14px]">
            Your debts now come straight from your bank: balances, rates and minimums. Tap the
            refresh button on All the details any time to update them.
          </p>
          <Link
            href="/debt/details"
            className="mt-3 flex w-full items-center justify-center rounded-lg py-2.5 text-sm font-medium text-white"
            style={{ background: "var(--good)" }}
          >
            See your debts
          </Link>
        </div>
      ) : (
        <div className="rounded-[1.375rem] border border-border bg-card p-4 shadow-sm">
          <p className="text-[16px] font-semibold">Get your debts straight from your bank</p>
          <p className="mt-1 text-[14px] text-muted">
            About 10 minutes, once. After that your card and loan balances, rates and minimums
            fill in by themselves.
          </p>
          <div className="mt-3 flex gap-1.5" aria-label={`${doneCount} of 4 steps done`}>
            {done.map((d, i) => (
              <span
                key={i}
                className={`h-1.5 flex-1 rounded-full ${d ? "" : "bg-tint"}`}
                style={d ? { background: "var(--good)" } : undefined}
              />
            ))}
          </div>
          <p className="mt-1.5 text-[12px] text-muted">{doneCount} of 4 done</p>
        </div>
      )}

      <Step
        n={1}
        title="Make a free Plaid account"
        sub="On Plaid's website, about 2 minutes"
        done={done[0]}
        open={shown === 0}
        onToggle={() => toggle(0)}
      >
        <p className="text-[14px] text-muted">
          Plaid is the company most money apps use to read bank balances safely. You get your own
          free account, so your bank info goes from Plaid to this app and nowhere else.
        </p>
        <Tips
          items={[
            "Sign up with your own name and email.",
            "If it asks for a company name, your own name is fine.",
            "Plaid emails you a link. Tap it to confirm your email.",
          ]}
        />
        <OutLink href={PLAID_SIGNUP}>Open Plaid sign-up</OutLink>
        {!done[0] && <DoneButton onClick={() => tick("account")}>I&apos;ve made my account</DoneButton>}
      </Step>

      <Step
        n={2}
        title="Turn on the free Trial plan"
        sub="This lets Plaid read real banks, free"
        done={done[1]}
        open={shown === 1}
        onToggle={() => toggle(1)}
      >
        <p className="text-[14px] text-muted">
          A new Plaid account starts in test mode with pretend banks. The free Trial plan switches
          on real banks for up to 10 accounts, which is plenty.
        </p>
        <Tips
          items={[
            "Sign in to Plaid and look for the free Trial plan.",
            "Fill in what it asks and agree to Plaid's terms. If it asks what you're building: a personal app to track your own debts.",
            "When it's on, the Production secret on your Keys page unlocks.",
          ]}
        />
        <OutLink href={PLAID_HOME}>Open Plaid</OutLink>
        {!done[1] && <DoneButton onClick={() => tick("trial")}>The Trial plan is on</DoneButton>}
      </Step>

      <Step
        n={3}
        title="Paste your two keys"
        sub={
          keysIn
            ? `Saved, client_id ending ${setup.clientIdEnd}`
            : "Copy them from Plaid, paste them here"
        }
        done={done[2]}
        open={shown === 2}
        onToggle={() => toggle(2)}
      >
        {keysIn && !editingKeys ? (
          <>
            <p className="flex items-center gap-2 text-[14px] font-medium text-good">
              <Check size={16} strokeWidth={3} />
              Your keys work and are saved.
            </p>
            {setup.from === "vercel" && (
              <p className="text-[13px] text-muted">Chris added these in Vercel.</p>
            )}
            {setup.env === "sandbox" && (
              <p className="text-[13px] text-warn">
                These are test keys (pretend banks). Paste your Production secret to use real ones.
              </p>
            )}
            <button
              type="button"
              className="w-full rounded-lg border border-border py-2.5 text-sm font-medium"
              onClick={() => {
                setEditingKeys(true);
                setRound((r) => r + 1);
              }}
            >
              Use different keys
            </button>
          </>
        ) : (
          <>
            {setup.unreadable && (
              <p className="rounded-lg bg-warn-bg p-3 text-[13px] text-warn">
                The keys saved before can&apos;t be opened any more (the app&apos;s main password
                changed). Paste them again.
              </p>
            )}
            <KeysForm
              key={round}
              onSaved={() => {
                setEditingKeys(false);
                setChosen(null);
              }}
            />
          </>
        )}
      </Step>

      <Step
        n={4}
        title="Connect your bank"
        sub={bankIn ? `${banks.length} linked` : "Sign in to your bank through Plaid"}
        done={done[3]}
        open={shown === 3}
        onToggle={() => toggle(3)}
      >
        {!keysIn ? (
          <p className="text-[14px] text-muted">Do step 3 first, then come back here.</p>
        ) : (
          <>
            <p className="text-[14px] text-muted">
              Plaid opens its own window. Pick your bank and sign in there. Your bank password goes
              to your bank, never to this app.
            </p>
            <PlaidConnect hasBank={bankIn} />
            <p className="text-[13px] text-muted">
              Cards or loans at more than one bank? Do this once for each.
            </p>
          </>
        )}
        {bankIn && (
          <ul className="divide-y divide-border rounded-lg border border-border">
            {banks.map((b, i) => (
              <li key={i} className="flex items-center gap-2.5 px-3 py-2.5 text-[14px]">
                <Landmark size={16} className="shrink-0 text-muted" />
                <span className="min-w-0 flex-1 truncate font-medium">{b.name ?? "Bank"}</span>
                <span className="shrink-0 text-[12px] text-muted">Updated {when(b.lastSynced)}</span>
              </li>
            ))}
          </ul>
        )}
      </Step>
    </div>
  );
}

function Step({
  n,
  title,
  sub,
  done,
  open,
  onToggle,
  children,
}: {
  n: number;
  title: string;
  sub: string;
  done: boolean;
  open: boolean;
  onToggle: () => void;
  children: ReactNode;
}) {
  return (
    <div className="overflow-hidden rounded-[1.375rem] border border-border bg-card shadow-sm">
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        className="flex w-full items-center gap-3 p-4 text-left"
      >
        <span
          className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-[14px] font-semibold ${
            done ? "text-white" : "bg-tint text-muted"
          }`}
          style={done ? { background: "var(--good)" } : undefined}
        >
          {done ? <Check size={16} strokeWidth={3} /> : n}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-[15px] font-medium">{title}</span>
          <span className="block truncate text-[13px] text-muted">{sub}</span>
        </span>
        <ChevronDown
          size={18}
          className={`shrink-0 text-muted transition-transform ${open ? "rotate-180" : ""}`}
        />
      </button>
      {open && <div className="space-y-3 border-t border-border px-4 pb-4 pt-3">{children}</div>}
    </div>
  );
}

function Tips({ items }: { items: string[] }) {
  return (
    <ol className="space-y-2">
      {items.map((t, i) => (
        <li key={i} className="flex gap-2.5 text-[14px]">
          <span className="mt-px flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-tint text-[11px] font-semibold text-muted">
            {i + 1}
          </span>
          <span>{t}</span>
        </li>
      ))}
    </ol>
  );
}

function OutLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className="flex w-full items-center justify-center gap-2 rounded-lg py-2.5 text-sm font-medium text-white"
      style={{ background: "var(--good)" }}
    >
      {children}
      <ExternalLink size={15} />
    </a>
  );
}

function DoneButton({ onClick, children }: { onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex w-full items-center justify-center gap-2 rounded-lg border border-border py-2.5 text-sm font-medium"
    >
      <Check size={16} />
      {children}
    </button>
  );
}

function KeysForm({ onSaved }: { onSaved: () => void }) {
  const [clientId, setClientId] = useState("");
  const [secret, setSecret] = useState("");
  const [state, action, pending] = useActionState(async (prev: KeysState, form: FormData) => {
    const result = await savePlaidKeysAction(prev, form);
    if (result?.ok) onSaved();
    return result;
  }, null);

  return (
    <form action={action} className="space-y-3">
      <OutLink href={PLAID_KEYS}>Open my keys in Plaid</OutLink>
      <Tips
        items={[
          "Copy the client_id and paste it in the first box.",
          "Copy the Production secret (not the Sandbox one) into the second box.",
        ]}
      />
      <KeyField name="clientId" label="client_id" value={clientId} onChange={setClientId} />
      <KeyField name="secret" label="Production secret" value={secret} onChange={setSecret} hidden />
      {state?.error && <p className="text-[13px] text-warn">{state.error}</p>}
      <button
        type="submit"
        disabled={pending || !clientId.trim() || !secret.trim()}
        className="flex w-full items-center justify-center gap-2 rounded-lg py-2.5 text-sm font-medium text-white disabled:opacity-50"
        style={{ background: "var(--good)" }}
      >
        {pending ? "Checking with Plaid…" : "Check and save"}
      </button>
      <p className="flex gap-2 text-[12px] text-muted">
        <ShieldCheck size={15} className="mt-px shrink-0" />
        These keys work like a username and password for your Plaid account. They&apos;re saved
        locked, and only the app&apos;s server ever uses them.
      </p>
    </form>
  );
}

function KeyField({
  name,
  label,
  value,
  onChange,
  hidden = false,
}: {
  name: string;
  label: string;
  value: string;
  onChange: (v: string) => void;
  hidden?: boolean;
}) {
  const [show, setShow] = useState(false);

  async function paste() {
    try {
      const text = (await navigator.clipboard.readText()).trim();
      if (text) onChange(text);
    } catch {
      // No clipboard access (or Jamie said no): he can still long-press the box.
    }
  }

  return (
    <label className="block">
      <span className="mb-1 block text-[13px] font-medium">{label}</span>
      <span className="flex gap-2">
        <input
          name={name}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          type={hidden && !show ? "password" : "text"}
          autoComplete="off"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          className="min-w-0 flex-1 rounded-lg border border-border bg-card px-3 py-2.5 font-mono text-[14px] outline-none focus:border-[var(--muted)]"
        />
        {hidden && (
          <button
            type="button"
            onClick={() => setShow((s) => !s)}
            aria-label={show ? "Hide secret" : "Show secret"}
            className="rounded-lg border border-border px-3 text-muted"
          >
            {show ? <EyeOff size={16} /> : <Eye size={16} />}
          </button>
        )}
        <button
          type="button"
          onClick={paste}
          className="flex items-center gap-1 rounded-lg border border-border px-3 text-[13px] font-medium"
        >
          <ClipboardPaste size={15} />
          Paste
        </button>
      </span>
    </label>
  );
}
