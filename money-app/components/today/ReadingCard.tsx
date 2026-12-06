import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import {
  AREA_PATH, cleanReadingMarks, isContractArea, liveStop, markedLines, spotKey,
  type ContractArea, type ContractSide, type ContractSummary,
} from "@/lib/contracts";
import type { TodayPage } from "@/lib/today";
import { CountPill, SectionCard } from "./SectionCard";

type Row = { id: string; area: string; title: string; side: ContractSide; summary: ContractSummary | null; reading_marks: unknown };
export type ReadingItem = Item;
type Item = { key: string; href: string; kind: "stop" | "followup" | "highlight"; title: string; area: ContractArea; line: string; count: number };

const AREA_NAME: Record<ContractArea, string> = { estate: "Estate", contracts: "Contracts", health: "Health" };
/** Which documents each Today page shows: everything on Global, its own side elsewhere. */
const ON_PAGE: Record<TodayPage, (side: ContractSide) => boolean> = {
  global: () => true,
  personal: (side) => side !== "business",
  business: (side) => side === "business",
};

/**
 * Where you stopped reading, what you tagged to follow up and what you highlighted, in your Estate and Contracts
 * documents. Each row opens the document right at that line. Hidden when there's
 * nothing (or before supabase/contract-reading-marks.sql), so it never clutters Today.
 */
export async function ReadingCard({ page }: { page: TodayPage }) {
  const items = await loadReadingItems(page);
  if (!items.length) return null;
  return (
    // Half width on a wide screen, like the cards above it.
    <div className="grid gap-4 lg:grid-cols-2">
      <ReadingList items={items} />
    </div>
  );
}

/** The reading marks for a Today page, stops first. Empty when there are none. */
export async function loadReadingItems(page: TodayPage): Promise<ReadingItem[]> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return [];
  const { data, error } = await supabase.from("contracts")
    .select("id,area,title,side,summary,reading_marks")
    .eq("user_id", user.id).not("reading_marks", "is", null)
    .order("updated_at", { ascending: false });
  if (error || !data) return [];

  const stops: Item[] = [], followUps: Item[] = [], highlights: Item[] = [];
  for (const r of data as Row[]) {
    if (!isContractArea(r.area) || !ON_PAGE[page](r.side)) continue;
    const rm = cleanReadingMarks(r.reading_marks);
    const href = (at: string) => `${AREA_PATH[r.area as ContractArea]}?c=${encodeURIComponent(r.id)}&at=${at}`;
    const stop = liveStop(r, rm);
    if (stop) stops.push({ key: `s-${r.id}`, href: href("stop"), kind: "stop", title: r.title, area: r.area, line: stop.text, count: 1 });
    // Every follow-up counts, even one whose line a newer read dropped (the page still lists it).
    // The row shows your question for the first one in reading order, or else its line.
    const fu = rm.marks.filter((m) => m.follow_up);
    if (fu.length) {
      const firstLine = markedLines(r, rm, (m) => !!m.follow_up)[0];
      const first = (firstLine && fu.find((m) => spotKey(m) === spotKey(firstLine))) ?? fu[0];
      followUps.push({ key: `f-${r.id}`, href: href("followup"), kind: "followup", title: r.title, area: r.area, line: first.note || first.text, count: fu.length });
    }
    const hl = markedLines(r, rm, (m) => !!m.highlight);
    if (hl.length) highlights.push({ key: `h-${r.id}`, href: href("highlight"), kind: "highlight", title: r.title, area: r.area, line: hl[0].text, count: hl.length });
  }
  return [...stops, ...followUps, ...highlights];
}

/** The Reading card itself: one row per document, each opening it at that line. */
export function ReadingList({ items }: { items: ReadingItem[] }) {
  return (
    <SectionCard tone="reading" title="Reading" meta={<CountPill n={items.length} />} defaultCollapsed>
      <ul className="[&>li:first-child]:border-t-0">
        {items.map((it) => (
          <li key={it.key} className="border-t border-border">
            <Link href={it.href} className="flex items-center gap-3 px-4 py-2.5 hover:bg-surface transition-colors">
              {it.kind === "stop" ? (
                <span className="w-7 h-7 rounded-full flex items-center justify-center shrink-0 bg-accent text-white" aria-hidden>
                  <svg viewBox="0 0 24 24" width="13" height="13" fill="currentColor"><path d="M6 2h12a1 1 0 0 1 1 1v19l-7-4.5L5 22V3a1 1 0 0 1 1-1z" /></svg>
                </span>
              ) : it.kind === "followup" ? (
                <span className="w-7 h-7 rounded-full flex items-center justify-center shrink-0 bg-[#3b6ea5] text-white text-sm font-extrabold" aria-hidden>?</span>
              ) : (
                <span className="w-7 h-7 rounded-full flex items-center justify-center shrink-0 bg-[#fde047] text-[#713f12] text-[11px] font-extrabold" aria-hidden>
                  {it.count}
                </span>
              )}
              <div className="min-w-0 flex-1">
                <p className="text-[15px] text-foreground truncate">
                  {it.kind === "stop" ? "Pick up: " : ""}{it.title}
                </p>
                <p className="text-xs text-muted mt-0.5 truncate">
                  {AREA_NAME[it.area]} · {it.kind === "stop" ? "stopped at" : it.kind === "followup" ? `${it.count} to follow up:` : `${it.count} highlighted, starting`} “{it.line}”
                </p>
              </div>
              <span className="text-muted shrink-0" aria-hidden>›</span>
            </Link>
          </li>
        ))}
      </ul>
    </SectionCard>
  );
}

/** "Pick up: Lease", "3 to follow up in Will"… — the first mark, in a few words. */
export function readingSummary(it: ReadingItem): string {
  return it.kind === "stop" ? `Pick up: ${it.title}` : it.kind === "followup" ? `${it.count} to follow up in ${it.title}` : `${it.count} highlighted in ${it.title}`;
}
