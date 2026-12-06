"use client";

import { useState } from "react";
import { postPaycheck } from "./actions";
import { parsePaystubTokens, toTokens, type ParsedPaystub } from "@/lib/paystub/parse";
import { categoryForLine, GROSS_CATEGORY } from "@/lib/paystub/mapping";

type Line = { code: string; label: string; amount: number; category: string };
type Parsed = ParsedPaystub;
type ParseResponse = {
  parsed: Parsed;
  proposed: { grossCategory: string; taxes: Line[]; deductions: Line[] };
};

/**
 * Read one paystub PDF entirely in the browser. pdfjs is dynamically imported
 * so it stays out of the main bundle, and the worker is served from /public
 * (next.config copies it at build time) — same setup the statement readers use.
 *
 * Parsing here rather than on the server is deliberate: pdfjs v5 can't load in
 * a Vercel function without the `@napi-rs/canvas` native package (see the note
 * in lib/paystub/parse.ts), and the PDF never leaving the machine is a bonus.
 */
async function parsePdfInBrowser(file: File): Promise<ParseResponse> {
  const pdfjsLib = await import("pdfjs-dist");
  pdfjsLib.GlobalWorkerOptions.workerSrc = "/pdf.worker.min.mjs";

  const data = new Uint8Array(await file.arrayBuffer());
  const doc = await pdfjsLib.getDocument({ data }).promise;
  const page = await doc.getPage(1);
  const content = await page.getTextContent();
  const viewportHeight = page.getViewport({ scale: 1 }).height;

  const parsed = parsePaystubTokens(
    toTokens(content.items as Array<{ str?: string; transform?: number[] }>, viewportHeight),
  );
  if (parsed.gross == null || parsed.net == null) {
    throw new Error("Couldn't read this paystub — it may be a scanned image or a non-ADP layout.");
  }
  return {
    parsed,
    proposed: {
      grossCategory: GROSS_CATEGORY,
      taxes: parsed.taxes.map((l) => ({ ...l, category: categoryForLine(l.label) })),
      deductions: parsed.deductions.map((l) => ({ ...l, category: categoryForLine(l.label) })),
    },
  };
}

type Stub = {
  id: string;
  fileName: string;
  status: "parsing" | "ready" | "error" | "posting" | "posted";
  error?: string;
  res?: ParseResponse;
  taxes: Line[];
  deductions: Line[];
  postMsg?: { ok: boolean; text: string };
  expanded?: boolean;
};

const money = (n: number) => n.toLocaleString("en-US", { style: "currency", currency: "USD" });
let SEQ = 0;

export function PaycheckUploader() {
  const [stubs, setStubs] = useState<Stub[]>([]);
  const [postingAll, setPostingAll] = useState(false);

  const patch = (id: string, u: Partial<Stub>) =>
    setStubs((prev) => prev.map((s) => (s.id === id ? { ...s, ...u } : s)));

  async function onFiles(e: React.ChangeEvent<HTMLInputElement>) {
    const files = Array.from(e.target.files ?? []);
    e.target.value = ""; // allow re-selecting the same files
    if (!files.length) return;

    const fresh: Stub[] = files.map((f) => ({
      id: `s${++SEQ}`,
      fileName: f.name,
      status: "parsing",
      taxes: [],
      deductions: [],
    }));
    setStubs((prev) => [...prev, ...fresh]);

    // Parse in parallel; each row flips to ready/error on its own.
    await Promise.all(
      files.map(async (file, i) => {
        const id = fresh[i].id;
        try {
          const res = await parsePdfInBrowser(file);
          patch(id, {
            status: "ready",
            res,
            taxes: res.proposed.taxes,
            deductions: res.proposed.deductions,
          });
        } catch (err) {
          patch(id, { status: "error", error: err instanceof Error ? err.message : "Failed to parse" });
        }
      }),
    );
  }

  async function postOne(s: Stub): Promise<boolean> {
    if (!s.res?.parsed.payDate || s.res.parsed.gross == null || !s.res.parsed.reconciles) return false;
    patch(s.id, { status: "posting", postMsg: undefined });
    try {
      const out = await postPaycheck({
        payDate: s.res.parsed.payDate,
        gross: s.res.parsed.gross,
        grossCategory: s.res.proposed.grossCategory,
        lines: [...s.taxes, ...s.deductions].map((l) => ({ label: l.label, amount: l.amount, category: l.category })),
        netDistribution: s.res.parsed.netDistribution.map((d) => d.amount),
      });
      patch(s.id, {
        status: out.error ? "ready" : "posted",
        postMsg: out.error ? { ok: false, text: out.error } : { ok: true, text: out.info ?? "Posted." },
      });
      return !out.error;
    } catch (err) {
      patch(s.id, { status: "ready", postMsg: { ok: false, text: err instanceof Error ? err.message : "Failed to post" } });
      return false;
    }
  }

  async function postAll() {
    setPostingAll(true);
    // Sequential — each post reads live deposits; don't race the matcher.
    // `stubs` here is the latest render's snapshot, so category edits are included.
    for (const s of stubs) {
      if (s.status === "ready" && s.res?.parsed.reconciles) await postOne(s);
    }
    setPostingAll(false);
  }

  const setCat = (id: string, which: "tax" | "ded", i: number, v: string) =>
    setStubs((prev) =>
      prev.map((s) => {
        if (s.id !== id) return s;
        const upd = (arr: Line[]) => arr.map((l, idx) => (idx === i ? { ...l, category: v } : l));
        return which === "tax" ? { ...s, taxes: upd(s.taxes) } : { ...s, deductions: upd(s.deductions) };
      }),
    );

  const sorted = [...stubs].sort((a, b) => (a.res?.parsed.payDate ?? "").localeCompare(b.res?.parsed.payDate ?? ""));
  const readyCount = stubs.filter((s) => s.status === "ready" && s.res?.parsed.reconciles).length;
  const postedCount = stubs.filter((s) => s.status === "posted").length;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg bg-surface px-4 py-2.5 text-sm font-semibold text-foreground hover:opacity-90 transition">
          <input type="file" accept="application/pdf,.pdf" multiple className="hidden" onChange={onFiles} />
          Upload paystub PDFs
        </label>
        {stubs.length > 0 && (
          <>
            <button
              type="button"
              onClick={postAll}
              disabled={postingAll || readyCount === 0}
              className="rounded-lg bg-pos/90 px-4 py-2.5 text-sm font-semibold text-background hover:bg-pos disabled:opacity-40 transition"
            >
              {postingAll ? "Posting…" : `Post all ready (${readyCount})`}
            </button>
            <button
              type="button"
              onClick={() => setStubs([])}
              disabled={postingAll}
              className="rounded-lg px-3 py-2.5 text-sm font-semibold text-muted hover:text-foreground transition"
            >
              Clear
            </button>
            <span className="text-xs text-faint">
              {stubs.length} loaded · {postedCount} posted
            </span>
          </>
        )}
      </div>

      {stubs.length === 0 && (
        <p className="rounded-lg border border-border/60 bg-surface/40 px-4 py-3 text-xs text-muted">
          Select one or many ADP statements at once. Each is parsed and checked to the penny; post them
          individually or all together. The matching bank deposit must already be in the app.
        </p>
      )}

      <div className="space-y-3">
        {sorted.map((s) => (
          <StubCard
            key={s.id}
            stub={s}
            onToggle={() => patch(s.id, { expanded: !s.expanded })}
            onPost={() => postOne(s)}
            onCat={(which, i, v) => setCat(s.id, which, i, v)}
          />
        ))}
      </div>
    </div>
  );
}

function StatusPill({ s }: { s: Stub }) {
  const map: Record<Stub["status"], { text: string; cls: string }> = {
    parsing: { text: "Reading…", cls: "bg-surface text-muted" },
    error: { text: "Error", cls: "bg-neg/15 text-neg" },
    ready: s.res?.parsed.reconciles
      ? { text: "✓ Balances", cls: "bg-pos/15 text-pos" }
      : { text: "⚠ Off — review", cls: "bg-neg/15 text-neg" },
    posting: { text: "Posting…", cls: "bg-surface text-muted" },
    posted: { text: "✓ Posted", cls: "bg-pos/20 text-pos" },
  };
  const { text, cls } = map[s.status];
  return <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${cls}`}>{text}</span>;
}

function StubCard({
  stub: s,
  onToggle,
  onPost,
  onCat,
}: {
  stub: Stub;
  onToggle: () => void;
  onPost: () => void;
  onCat: (which: "tax" | "ded", i: number, v: string) => void;
}) {
  const p = s.res?.parsed;
  const canPost = s.status === "ready" && !!p?.reconciles;
  const sumTax = s.taxes.reduce((a, b) => a + b.amount, 0);
  const sumDed = s.deductions.reduce((a, b) => a + b.amount, 0);

  return (
    <div className="rounded-lg bg-card">
      {/* Summary row */}
      <div className="flex items-center gap-3 px-4 py-3">
        <button type="button" onClick={onToggle} className="min-w-0 flex-1 text-left" disabled={!p}>
          <div className="flex items-center gap-2 text-sm">
            <span className="font-semibold text-foreground">{p?.payDate ?? s.fileName}</span>
            <StatusPill s={s} />
          </div>
          {p && (
            <div className="mt-0.5 text-xs text-faint">
              Gross {money(p.gross ?? 0)} → Net {money(p.net ?? 0)} · {s.taxes.length + s.deductions.length} deductions
              {s.expanded ? " · tap to collapse" : " · tap for detail"}
            </div>
          )}
          {s.status === "error" && <div className="mt-0.5 text-xs text-neg">{s.error}</div>}
        </button>
        {(canPost || s.status === "posting") && (
          <button
            type="button"
            onClick={onPost}
            disabled={s.status === "posting"}
            className="shrink-0 rounded-lg bg-pos/90 px-3 py-1.5 text-xs font-semibold text-background hover:bg-pos disabled:opacity-40 transition"
          >
            {s.status === "posting" ? "…" : "Post"}
          </button>
        )}
      </div>

      {s.postMsg && (
        <div className={`mx-4 mb-3 rounded-lg px-3 py-2 text-xs ${s.postMsg.ok ? "bg-pos/10 text-pos" : "bg-neg/10 text-neg"}`}>
          {s.postMsg.text}
        </div>
      )}

      {/* Detail */}
      {s.expanded && p && (
        <div className="space-y-3 border-t border-border/40 px-4 py-3">
          <TotalRow label="Gross pay" amount={p.gross ?? 0} tone="pos" />
          <Group title="Taxes" total={-sumTax}>
            {s.taxes.map((l, i) => (
              <EditRow key={`t${i}`} label={l.label} amount={-l.amount} category={l.category} onCat={(v) => onCat("tax", i, v)} />
            ))}
          </Group>
          <Group title="Deductions" total={-sumDed}>
            {s.deductions.map((l, i) => (
              <EditRow key={`d${i}`} label={l.label} amount={-l.amount} category={l.category} onCat={(v) => onCat("ded", i, v)} />
            ))}
          </Group>
          <TotalRow label="Net pay" amount={p.net ?? 0} tone="pos" />
        </div>
      )}
    </div>
  );
}

function Group({ title, total, children }: { title: string; total: number; children: React.ReactNode }) {
  return (
    <div className="rounded-lg bg-surface/40">
      <div className="flex items-center justify-between border-b border-border/40 px-3 py-1.5">
        <span className="text-xs font-semibold uppercase tracking-wide text-faint">{title}</span>
        <span className="tabular-nums text-xs font-semibold text-neg">{money(total)}</span>
      </div>
      <div className="divide-y divide-border/30">{children}</div>
    </div>
  );
}

function EditRow({ label, amount, category, onCat }: { label: string; amount: number; category: string; onCat: (v: string) => void }) {
  return (
    <div className="flex items-center gap-3 px-3 py-1.5 text-sm">
      <span className="w-36 shrink-0 text-foreground">{label}</span>
      <input
        value={category}
        onChange={(e) => onCat(e.target.value)}
        className="min-w-0 flex-1 rounded-md border border-border/60 bg-background px-2 py-1 text-xs text-foreground"
      />
      <span className="w-20 shrink-0 text-right tabular-nums text-neg">{money(amount)}</span>
    </div>
  );
}

function TotalRow({ label, amount, tone }: { label: string; amount: number; tone?: "pos" | "neg" }) {
  return (
    <div className="flex items-center justify-between px-1 text-sm">
      <span className="font-bold text-foreground">{label}</span>
      <span className={`tabular-nums font-bold ${tone === "pos" ? "text-pos" : "text-foreground"}`}>{money(amount)}</span>
    </div>
  );
}
