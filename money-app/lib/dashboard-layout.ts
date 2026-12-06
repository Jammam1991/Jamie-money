import { cookies } from "next/headers";

export type DashboardLayout = {
  /** Saved section order, or null when nothing is persisted yet. */
  order: string[] | null;
  /** Map of section id → collapsed. Empty means all expanded. */
  collapsed: Record<string, boolean>;
};

/**
 * Cookie name for a dashboard `storageKey`. The keys we use are alphanumeric +
 * hyphen + a uuid (all valid cookie-name characters); the `dl_` prefix
 * namespaces them.
 */
export function dashboardCookieName(storageKey: string): string {
  return `dl_${storageKey}`;
}

/**
 * Saved-order key for one overview's "Where the money went" chart rows
 * (components/CashFlowChart.tsx). Lives here, not in that client file, so the
 * server pages can call it.
 */
export function cashFlowChartOrderKey(page: "personal" | "business" | "global"): string {
  // "-v2" on Personal and Global (11/28/2026): their rows were regrouped into
  // Spending → Accrued Interest → Principal, each closed by a subtotal. An
  // order saved before that would pin the Accrued row back at the bottom, so
  // those two start fresh. Business kept its rows, so it keeps its saved order.
  return page === "business" ? "cashflow-chart-business" : `cashflow-chart-${page}-v2`;
}

/**
 * Server-side read of a dashboard's saved section order + collapsed map.
 *
 * This is what lets the SERVER render the user's actual layout. Previously the
 * layout lived only in localStorage, so every page rendered the default order
 * (all sections expanded) and then a post-hydration effect reshuffled/collapsed
 * sections — shifting content above the viewport and snapping the scroll
 * position back to the top mid-scroll. Reading it here means there's no
 * post-hydration change at all.
 */
export async function getDashboardLayout(storageKey: string): Promise<DashboardLayout> {
  const store = await cookies();
  const raw = store.get(dashboardCookieName(storageKey))?.value;
  if (!raw) return { order: null, collapsed: {} };
  try {
    const parsed = JSON.parse(decodeURIComponent(raw)) as { o?: unknown; c?: unknown };
    const order = Array.isArray(parsed.o)
      ? parsed.o.filter((x): x is string => typeof x === "string")
      : null;
    const collapsed =
      parsed.c && typeof parsed.c === "object" && !Array.isArray(parsed.c)
        ? (parsed.c as Record<string, boolean>)
        : {};
    return { order: order && order.length > 0 ? order : null, collapsed };
  } catch {
    return { order: null, collapsed: {} };
  }
}
