// Maps a pathname to its counterpart page when switching between the
// Personal, Business and Global sides, so the switcher lands on the "same" page
// instead of 404ing or dumping the user on the overview.

export type ModeTarget = "personal" | "business" | "global";

// Sections that exist under both /personal/* and /business/* with the
// same segment name. Deep sub-paths (e.g. /reconcile/<id>) are NOT carried
// over — ids are side-specific — so we land on the section root instead.
const SHARED_SECTIONS = new Set([
  "transactions",
  "categories",
  "statement-analyzer",
  "reconcile",
  "accounts",
  "budget",
  "cashflow",
  "recurring",
  "debt",
  "tax",
  "reports",
  "upload",
]);

// Global carries fewer sections than the two sides do — there's no Global
// categories, reconcile, reports or upload — so it needs its own list rather
// than reusing SHARED_SECTIONS, which would route to pages that don't exist.
const GLOBAL_SECTIONS = new Set([
  "accounts",
  "real-estate",
  "vehicles",
  "bill-pay",
  "budget",
  "cashflow",
  "debt",
  "fico",
  "recurring",
  "refinance",
  "tax",
  "transactions",
]);

// Pages that belong to no side (Projects, Email, Legal, Career…). They show
// whatever side is picked in the header, so switching side there should stay
// on the page and only change the setting. Before, the Personal/Global rows
// and the profile list sent you to the Personal or Global overview.
const SIDELESS_PREFIXES = ["/projects", "/email", "/divorce", "/career", "/stock-watch", "/day", "/notifications", "/invoices"];

function isSideless(pathname: string): boolean {
  return SIDELESS_PREFIXES.some((p) => pathname === p || pathname.startsWith(p + "/"));
}

function firstSection(pathname: string, prefixes: string[]): { matched: boolean; section: string | null } {
  for (const p of prefixes) {
    if (pathname === p) return { matched: true, section: null };
    if (pathname.startsWith(p + "/")) {
      const rest = pathname.slice(p.length + 1);
      return { matched: true, section: rest.split("/")[0] || null };
    }
  }
  return { matched: false, section: null };
}

/**
 * Returns the path to navigate to when switching to `target` mode.
 * If the current pathname already belongs to the target side, returns
 * `pathname` unchanged (callers treat that as a no-op).
 */
export function counterpartPath(pathname: string, target: ModeTarget): string {
  // Business is a set of pages, not a setting, so it still goes to /business.
  if (target !== "business" && isSideless(pathname)) return pathname;
  const onBills = pathname === "/bills" || pathname.startsWith("/bills/");
  const onSettings = pathname === "/settings" || pathname.startsWith("/settings/");

  if (target === "personal") {
    // Already on the personal side (personal pages + the root-level bill pay
    // and settings pages).
    if (pathname.startsWith("/personal") || onBills || onSettings) return pathname;

    const { matched, section } = firstSection(pathname, ["/business", "/global"]);
    if (!matched || !section) return "/personal";
    if (section === "bill-pay") return "/bills"; // personal bill pay lives at /bills
    if (section === "settings") return "/settings"; // personal settings live at /settings
    if (section === "bank-feed") return "/personal/transactions"; // no personal bank feed
    if (section === "fico") return "/personal/fico"; // credit report: Personal + Global only
    if (section === "vehicles" || section === "real-estate") return "/personal/" + section; // Personal + Global only
    if (SHARED_SECTIONS.has(section)) return "/personal/" + section;
    return "/personal";
  }

  if (target === "global") {
    if (pathname.startsWith("/global")) return pathname;
    // Personal bill pay and settings live at the root, so they'd never match a
    // /personal prefix — check them before looking for a section.
    if (onBills) return "/global/bill-pay";
    if (onSettings) return "/global"; // no Global settings page

    const { matched, section } = firstSection(pathname, ["/personal", "/business"]);
    if (!matched || !section) return "/global";
    if (section === "bank-feed") return "/global/transactions"; // no Global bank feed
    if (GLOBAL_SECTIONS.has(section)) return "/global/" + section;
    return "/global";
  }

  // target === "business"
  if (pathname.startsWith("/business")) return pathname;
  if (onBills) return "/business/bill-pay";
  if (onSettings) return "/business/settings";

  const { matched, section } = firstSection(pathname, ["/personal", "/global"]);
  if (!matched || !section) return "/business";
  if (section === "bill-pay") return "/business/bill-pay"; // from /global/bill-pay
  if (SHARED_SECTIONS.has(section)) return "/business/" + section;
  return "/business";
}

// Filters that mean the same thing on both sides' copy of a page: the date
// period, a custom from/to range, the overview range and the search box.
// Reports is left out: each side has its own list of periods.
const SIDE_NEUTRAL_PARAMS = ["period", "from", "to", "range", "q"];

function sectionOf(pathname: string): string | null {
  if (pathname === "/bills" || pathname.startsWith("/bills/")) return "bill-pay";
  const m = pathname.match(/^\/(?:personal|business|global)\/([^/]+)/);
  return m ? m[1] : null;
}

/**
 * `target` plus the filters worth keeping from the page you're leaving, so
 * switching Personal Transactions on "Last Month" with a search to Business
 * lands on Business Transactions with the same month and search, not the
 * default period. Only carried to the same section (Transactions to
 * Transactions): an overview or another page would just ignore them.
 */
export function withSideNeutralParams(target: string, pathname: string, search: URLSearchParams | null): string {
  const section = sectionOf(pathname);
  if (!search || !section || section === "reports" || section !== sectionOf(target)) return target;
  const keep = new URLSearchParams();
  for (const k of SIDE_NEUTRAL_PARAMS) {
    const v = search.get(k);
    if (v) keep.set(k, v);
  }
  const qs = keep.toString();
  return qs ? `${target}?${qs}` : target;
}

/**
 * URL that switches to profile `p` (Chris / Rental / Personal / Jamie / Joint /
 * Total), keeping the page you're on and its filters (?range=, ?from=, ?to=).
 * proxy.ts turns ?person= into the profile cookie before the page renders, so
 * following this link switches profile with no client JavaScript involved.
 */
export function personHref(p: string, pathname: string, search: URLSearchParams): string {
  // From Global or Business, land on the matching personal page (Global Debt →
  // Personal Debt) instead of the personal overview, the same as the Business
  // and Global rows already do.
  const target = counterpartPath(pathname, "personal");
  const staysPut = target === pathname;
  const carried = staysPut ? `${target}?${search.toString()}` : withSideNeutralParams(target, pathname, search);
  const qAt = carried.indexOf("?");
  const params = new URLSearchParams(qAt >= 0 ? carried.slice(qAt + 1) : "");
  params.set("person", p);
  return `${target}?${params.toString()}`;
}
