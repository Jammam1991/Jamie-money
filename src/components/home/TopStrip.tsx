import { getMarkets, getWeather, type Quote } from "@/lib/topStrip";

// The pieces across the top of Home. Each one fetches its own feed and is
// wrapped in its own <Suspense> on the page, so a slow feed never holds up the
// rest — and a dead one just isn't drawn. (The headlines are a card on Home now,
// with their list in its pop-up — see app/page.tsx.)

// ── Stock ticker ─────────────────────────────────────────────────────────────

function price(q: Quote): string {
  if (q.kind === "rate") return `${q.price.toFixed(2)}%`;
  const digits = q.price >= 1000 ? 0 : 2;
  const n = q.price.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits });
  return q.kind === "money" ? `$${n}` : n;
}

function QuoteItem({ q }: { q: Quote }) {
  const up = q.changePct >= 0;
  const color = Math.abs(q.changePct) < 0.005 ? "var(--muted)" : up ? "var(--good)" : "var(--neg)";
  return (
    <span className="flex shrink-0 items-center gap-1.5 px-4 text-[13px]">
      <span className="font-semibold">{q.label}</span>
      <span className="tabular-nums text-muted">{price(q)}</span>
      <span className="flex items-center gap-0.5 font-medium tabular-nums" style={{ color }}>
        {up ? "▲" : "▼"}
        {Math.abs(q.changePct).toFixed(2)}%
      </span>
    </span>
  );
}

export async function Ticker() {
  const quotes = await getMarkets();
  if (!quotes) return null;
  // The row is drawn twice back to back and slid left by exactly one copy, so
  // it loops with no jump. Holding a finger on it (or hovering) pauses it.
  return (
    <div className="ticker overflow-hidden rounded-2xl border border-border bg-card py-2" aria-label="Markets">
      <div className="ticker-track flex w-max">
        {[0, 1].map((copy) => (
          <div key={copy} className="flex" aria-hidden={copy === 1}>
            {quotes.map((q) => (
              <QuoteItem key={q.symbol} q={q} />
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}

export function TickerSkeleton() {
  return <div className="h-[38px] animate-pulse rounded-2xl border border-border bg-card" />;
}

// ── Weather, inside the hello card ───────────────────────────────────────────

export async function WeatherChip() {
  const w = await getWeather();
  if (!w) return null;
  return (
    <div className="text-right">
      <div className="flex items-center justify-end gap-1.5">
        <span className="text-[26px] leading-none" aria-hidden="true">
          {w.emoji}
        </span>
        <span className="text-[26px] font-semibold leading-none tabular-nums">{w.temp}°</span>
      </div>
      <div className="mt-1 text-[12px] text-white/80">
        {w.label ? `${w.label} · ` : ""}H {w.high}° L {w.low}°
      </div>
      <div className="text-[11px] text-white/60">
        {w.place}
        {w.rainChance !== null && w.rainChance >= 20 ? ` · ${w.rainChance}% rain` : ""}
      </div>
    </div>
  );
}
