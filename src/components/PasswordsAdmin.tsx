"use client";

import { useState, useTransition } from "react";
import { Eye, EyeOff, Shuffle, Plus } from "lucide-react";
import { Card } from "@/components/ui";
import VaultUnlock from "@/components/VaultUnlock";
import {
  addPasswordEntry,
  deletePasswordEntry,
  revealPassword,
  updatePasswordEntry,
} from "@/lib/actions";
import type { PasswordEntry } from "@/lib/passwords";
import { KIND_INFO, VAULT_KINDS, type VaultKind } from "@/lib/vaultKinds";

// Where Chris types the logins, PINs and codes in. Jamie reads them on
// /passwords and can't change anything — every write below is refused on the
// server for his password, not just hidden from his screen.

interface Draft {
  kind: VaultKind;
  label: string;
  category: string;
  url: string;
  username: string;
  password: string;
  notes: string;
}

const EMPTY: Draft = {
  kind: "login",
  label: "",
  category: "",
  url: "",
  username: "",
  password: "",
  notes: "",
};

const FIELD =
  "w-full rounded-lg border border-border bg-card px-2.5 py-2 text-[14px] outline-none focus:border-[var(--muted)]";

// A made-up password: 20 characters from the browser's own randomness. The
// look-alikes (O/0, l/1) are left out so it can still be read off a screen.
const ALPHABET = "abcdefghijkmnopqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789!@#$%^&*-_=+";

function makePassword(): string {
  const bytes = new Uint32Array(20);
  crypto.getRandomValues(bytes);
  return [...bytes].map((n) => ALPHABET[n % ALPHABET.length]).join("");
}

export default function PasswordsAdmin({
  initialEntries,
  unlocked,
  configured,
  minutes,
}: {
  initialEntries: PasswordEntry[];
  unlocked: boolean;
  configured: boolean;
  minutes: number;
}) {
  const [rows, setRows] = useState(initialEntries);
  const [draft, setDraft] = useState<Draft>(EMPTY);
  const [adding, setAdding] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState<Draft>(EMPTY);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const heading = (
    <div>
      <h2 className="text-[13px] font-medium text-muted">Passwords &amp; codes</h2>
      <p className="mt-1 text-[13px] text-muted">
        Logins, PINs, door and alarm codes, Wi-Fi and account numbers Jamie can look up
        from the <span className="font-medium">Passwords</span> link at the top of every
        screen. He can read them; only you can change them.
      </p>
    </div>
  );

  if (!configured) {
    return (
      <div className="space-y-3">
        {heading}
        <Card>
          <p className="text-[14px]">
            Add <code>PASSWORDS_KEY</code> in Vercel and redeploy to switch this on.
            It&apos;s the key that locks everything saved here, and it never goes
            into the database.
          </p>
        </Card>
      </div>
    );
  }

  if (!unlocked) {
    return (
      <div className="space-y-3">
        {heading}
        <VaultUnlock minutes={minutes} />
      </div>
    );
  }

  function check(d: Draft, needSecret: boolean): string | null {
    const info = KIND_INFO[d.kind];
    if (!d.label.trim()) return `Give it a name, like "${info.example}".`;
    if (needSecret && !d.password) return `There's no ${info.secret.toLowerCase()} to save.`;
    return null;
  }

  // What the list keeps about a row: never the secret, only what's on screen.
  function summary(id: string, d: Draft, updatedAt: string | null): PasswordEntry {
    const info = KIND_INFO[d.kind];
    return {
      id,
      kind: d.kind,
      label: d.label.trim(),
      url: info.url ? d.url.trim() || null : null,
      category: d.category.trim() || null,
      hasUsername: Boolean(info.username && d.username),
      hasNotes: Boolean(d.notes.trim()),
      updatedAt,
    };
  }

  function add() {
    const problem = check(draft, true);
    if (problem) {
      setError(problem);
      return;
    }
    setError(null);
    setNotice(null);
    startTransition(async () => {
      const res = await addPasswordEntry({
        kind: draft.kind,
        label: draft.label,
        url: draft.url,
        category: draft.category,
        username: draft.username,
        password: draft.password,
        notes: draft.notes,
      });
      if (!res.ok) {
        setError(res.error ?? "Couldn't save that.");
        return;
      }
      if (res.warning) setNotice(res.warning);
      setRows((prev) =>
        [...prev, summary(res.id!, draft, null)].sort((a, b) => a.label.localeCompare(b.label))
      );
      // Keep the kind picked, so typing in five codes in a row is five quick saves.
      setDraft({ ...EMPTY, kind: draft.kind, category: draft.category });
      setAdding(false);
    });
  }

  // Opening the editor fetches the entry's current username and notes so a
  // small change to the name can't quietly wipe them. The secret itself is
  // left blank — typing one replaces it, leaving it alone keeps it.
  function startEdit(row: PasswordEntry) {
    setError(null);
    setNotice(null);
    setEditingId(row.id);
    setEditDraft({
      kind: row.kind,
      label: row.label,
      category: row.category ?? "",
      url: row.url ?? "",
      username: "",
      password: "",
      notes: "",
    });
    startTransition(async () => {
      const res = await revealPassword(row.id);
      if (!res.ok) {
        setError(res.error);
        return;
      }
      // A locked note is edited, not retyped, so its text comes back too.
      setEditDraft((d) => ({
        ...d,
        username: res.username,
        notes: res.notes,
        password: d.kind === "note" ? res.password : "",
      }));
    });
  }

  function saveEdit(id: string) {
    const problem = check(editDraft, false);
    if (problem) {
      setError(problem);
      return;
    }
    setError(null);
    setNotice(null);
    startTransition(async () => {
      const res = await updatePasswordEntry(id, {
        kind: editDraft.kind,
        label: editDraft.label,
        url: editDraft.url,
        category: editDraft.category,
        username: editDraft.username,
        password: editDraft.password || undefined,
        notes: editDraft.notes,
      });
      if (!res.ok) {
        setError(res.error ?? "Couldn't save that.");
        return;
      }
      if (res.warning) setNotice(res.warning);
      setRows((prev) =>
        prev
          .map((r) => (r.id === id ? summary(id, editDraft, r.updatedAt) : r))
          .sort((a, b) => a.label.localeCompare(b.label))
      );
      setEditingId(null);
      setEditDraft(EMPTY);
    });
  }

  function remove(row: PasswordEntry) {
    if (!confirm(`Delete "${row.label}"? This can't be undone.`)) return;
    const before = rows;
    setRows((prev) => prev.filter((r) => r.id !== row.id));
    setError(null);
    startTransition(async () => {
      const res = await deletePasswordEntry(row.id);
      if (!res.ok) {
        setRows(before);
        setError(res.error ?? "Couldn't delete that.");
      }
    });
  }

  return (
    <div className="space-y-3">
      {heading}

      {error && (
        <div className="rounded-xl bg-red-50 p-3 text-[13px] text-red-700">{error}</div>
      )}
      {notice && (
        <div className="rounded-xl bg-amber-50 p-3 text-[13px] text-amber-800">{notice}</div>
      )}

      <Card className="space-y-2">
        {rows.length === 0 ? (
          <p className="text-[14px] text-muted">Nothing saved yet.</p>
        ) : (
          <div className="divide-y divide-border">
            {rows.map((r) => (
              <div key={r.id} className="py-2.5 first:pt-0 last:pb-0">
                {editingId === r.id ? (
                  <div className="space-y-2">
                    <EntryFields draft={editDraft} onChange={setEditDraft} editing />
                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={() => saveEdit(r.id)}
                        disabled={pending}
                        className="rounded-lg px-3 py-1.5 text-[13px] font-medium text-white disabled:opacity-50"
                        style={{ background: "var(--good)" }}
                      >
                        {pending ? "Saving…" : "Save"}
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditingId(null)}
                        className="rounded-lg border border-border px-3 py-1.5 text-[13px]"
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className="truncate text-[14px] font-medium">{r.label}</div>
                      <div className="truncate text-[12px] text-muted">
                        {[KIND_INFO[r.kind].label, r.category, r.url].filter(Boolean).join(" · ")}
                      </div>
                    </div>
                    <div className="flex shrink-0 gap-3">
                      <button
                        type="button"
                        onClick={() => startEdit(r)}
                        disabled={pending}
                        className="text-[13px] font-medium text-muted hover:text-[var(--text)] disabled:opacity-50"
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        onClick={() => remove(r)}
                        disabled={pending}
                        className="text-[13px] font-medium text-muted hover:text-red-600 disabled:opacity-50"
                      >
                        Delete
                      </button>
                    </div>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </Card>

      {adding ? (
        <Card className="space-y-2">
          <EntryFields draft={draft} onChange={setDraft} />
          <div className="flex gap-2">
            <button
              type="button"
              onClick={add}
              disabled={pending}
              className="rounded-lg px-3 py-1.5 text-[13px] font-medium text-white disabled:opacity-50"
              style={{ background: "var(--good)" }}
            >
              {pending ? "Saving…" : "Save"}
            </button>
            <button
              type="button"
              onClick={() => {
                setAdding(false);
                setDraft(EMPTY);
              }}
              className="rounded-lg border border-border px-3 py-1.5 text-[13px]"
            >
              Cancel
            </button>
          </div>
        </Card>
      ) : (
        <button
          type="button"
          onClick={() => setAdding(true)}
          className="flex items-center gap-1.5 rounded-lg border border-border px-3 py-2 text-[13px] font-medium hover:bg-tint"
        >
          <Plus size={15} />
          Add a login, PIN or code
        </button>
      )}
    </div>
  );
}

// The boxes for one entry, shared by Add and Edit. Picking a kind changes the
// words and hides the boxes that don't apply — a garage code has no website.
function EntryFields({
  draft,
  onChange,
  editing = false,
}: {
  draft: Draft;
  onChange: (d: Draft) => void;
  editing?: boolean;
}) {
  const [visible, setVisible] = useState(false);
  const info = KIND_INFO[draft.kind];
  const set = (patch: Partial<Draft>) => onChange({ ...draft, ...patch });
  const secretHint = editing
    ? `New ${info.secret.toLowerCase()} — leave blank to keep the old one`
    : info.secret;

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-1.5">
        {VAULT_KINDS.map((k) => (
          <button
            key={k}
            type="button"
            onClick={() => set({ kind: k })}
            className={`rounded-full border px-2.5 py-1 text-[12px] font-medium ${
              draft.kind === k ? "border-transparent text-white" : "border-border hover:bg-tint"
            }`}
            style={draft.kind === k ? { background: "var(--good)" } : undefined}
          >
            {KIND_INFO[k].label}
          </button>
        ))}
      </div>
      <input
        className={FIELD}
        value={draft.label}
        onChange={(e) => set({ label: e.target.value })}
        placeholder={`Name — e.g. ${info.example}`}
        autoFocus={!editing}
      />
      <div className="flex gap-2">
        <input
          className={FIELD}
          value={draft.category}
          onChange={(e) => set({ category: e.target.value })}
          placeholder="Folder (optional)"
        />
        {info.url && (
          <input
            className={FIELD}
            value={draft.url}
            onChange={(e) => set({ url: e.target.value })}
            placeholder="https://…"
          />
        )}
      </div>
      {info.username && (
        <input
          className={FIELD}
          value={draft.username}
          onChange={(e) => set({ username: e.target.value })}
          placeholder={info.username}
          autoComplete="off"
        />
      )}
      {info.multiline ? (
        <textarea
          className={FIELD}
          rows={3}
          value={draft.password}
          onChange={(e) => set({ password: e.target.value })}
          placeholder={secretHint}
        />
      ) : (
        <div className="flex gap-2">
          <input
            className={FIELD}
            type={visible || editing ? "text" : "password"}
            inputMode={info.numeric ? "numeric" : "text"}
            value={draft.password}
            onChange={(e) => set({ password: e.target.value })}
            placeholder={secretHint}
            autoComplete="off"
          />
          {!editing && (
            <button
              type="button"
              onClick={() => setVisible((v) => !v)}
              aria-label={visible ? "Hide" : "Show"}
              className="shrink-0 rounded-lg border border-border px-2.5"
            >
              {visible ? <EyeOff size={15} /> : <Eye size={15} />}
            </button>
          )}
          {info.generate && (
            <button
              type="button"
              onClick={() => {
                set({ password: makePassword() });
                setVisible(true);
              }}
              title="Make one up"
              className="flex shrink-0 items-center gap-1 rounded-lg border border-border px-2.5 text-[13px]"
            >
              <Shuffle size={14} />
              Make one
            </button>
          )}
        </div>
      )}
      {!info.multiline && (
        <textarea
          className={FIELD}
          rows={2}
          value={draft.notes}
          onChange={(e) => set({ notes: e.target.value })}
          placeholder="Notes (optional) — security questions, where it's used, anything else"
        />
      )}
    </div>
  );
}
