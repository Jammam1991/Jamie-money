// iPhone Duo stock watch — reads Apple's own store pages plus the news.
//
// Three sources, all public and keyless:
//
//   1. Store pickup   apple.com/shop/retail/pickup-message — the same lookup the
//                     "Check availability" link on the buy page makes. One call
//                     covers every model at the ~12 Apple Stores nearest a zip.
//   2. Ship date      apple.com/shop/delivery-message — the "Delivers Mon, Jan 25"
//                     line on the buy page. An earlier date means Apple got stock.
//   3. News           Google News search + Apple Newsroom. Apple News (the app)
//                     has no feed anyone can read, but its stories come from the
//                     same outlets Google News indexes.
//
// Model numbers are the US unlocked parts on apple.com/shop/buy-iphone/iphone-duo
// (read 2026-11-08). If Apple adds a colour, add its part here.

export const DUO_MODELS = [
  { part: "MK1E4LL/A", name: "256GB Star White", price: 1999 },
  { part: "MK1F4LL/A", name: "256GB Night Sky", price: 1999 },
  { part: "MK1G4LL/A", name: "512GB Star White", price: 2199 },
  { part: "MK1H4LL/A", name: "512GB Night Sky", price: 2199 },
  { part: "MK1J4LL/A", name: "1TB Star White", price: 2599 },
  { part: "MK1L4LL/A", name: "1TB Night Sky", price: 2599 },
  { part: "MK1Q4LL/A", name: "2TB Star White", price: 3199 },
  { part: "MK1R4LL/A", name: "2TB Night Sky", price: 3199 },
] as const;

export const BUY_URL = "https://www.apple.com/shop/buy-iphone/iphone-duo";
/** The gym's zip (Glendale). Override with STOCK_WATCH_ZIP or ?zip= on the page. */
export const DEFAULT_ZIP = "91201";
/** Stores further than this don't trigger an alert (they still show on the page). */
export const ALERT_MAX_MILES = 30;
/** The ship date when the watch was set up. An alert fires only when Apple beats it. */
export const BASELINE_SHIP_DATE = "20270125";

// Apple answers a bare server request with a 541 "Page Not Found"; a normal
// browser identity gets the real JSON.
const HEADERS = {
  "User-Agent":
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15",
  Accept: "application/json, text/plain, */*",
};

export type StoreStock = {
  storeNumber: string;
  storeName: string;
  city: string;
  miles: number;
  /** part → true when Apple says it can be picked up today. */
  available: Record<string, boolean>;
  /** part → Apple's own words, e.g. "Today" or "Currently unavailable". */
  quote: Record<string, string>;
};

export type ShipDate = { part: string; date: string | null; label: string | null };

export type NewsItem = { title: string; link: string; source: string; published: string | null };

function partsQuery(): string {
  return DUO_MODELS.map((m, i) => `parts.${i}=${encodeURIComponent(m.part)}`).join("&");
}

async function getJson(url: string): Promise<unknown> {
  const res = await fetch(url, { headers: HEADERS, cache: "no-store", signal: AbortSignal.timeout(15000) });
  if (!res.ok) throw new Error(`${new URL(url).pathname} answered ${res.status}`);
  return res.json();
}

export async function fetchStoreStock(zip: string): Promise<StoreStock[]> {
  const url = `https://www.apple.com/shop/retail/pickup-message?pl=true&${partsQuery()}&location=${encodeURIComponent(zip)}`;
  const data = (await getJson(url)) as {
    body?: { stores?: Array<Record<string, unknown>> };
  };
  const stores = data.body?.stores ?? [];
  return stores.map((s) => {
    const parts = (s.partsAvailability ?? {}) as Record<
      string,
      { pickupDisplay?: string; pickupSearchQuote?: string }
    >;
    const available: Record<string, boolean> = {};
    const quote: Record<string, string> = {};
    for (const m of DUO_MODELS) {
      const p = parts[m.part];
      available[m.part] = p?.pickupDisplay === "available";
      quote[m.part] = stripTags(p?.pickupSearchQuote ?? "—");
    }
    return {
      storeNumber: String(s.storeNumber ?? ""),
      storeName: String(s.storeName ?? ""),
      city: String(s.city ?? ""),
      miles: Number(s.storedistance ?? 0),
      available,
      quote,
    };
  });
}

export async function fetchShipDates(): Promise<ShipDate[]> {
  const url = `https://www.apple.com/shop/delivery-message?${partsQuery()}&mt=regular`;
  const data = (await getJson(url)) as {
    body?: { content?: { deliveryMessage?: Record<string, unknown> } };
  };
  const msg = data.body?.content?.deliveryMessage ?? {};
  return DUO_MODELS.map((m) => {
    const entry = msg[m.part] as
      | { regular?: { deliveryOptionMessages?: Array<{ displayName?: string; encodedUpperDateString?: string }> } }
      | undefined;
    const first = entry?.regular?.deliveryOptionMessages?.[0];
    return {
      part: m.part,
      date: first?.encodedUpperDateString ?? null,
      label: first?.displayName ? stripTags(first.displayName) : null,
    };
  });
}

const NEWS_FEEDS = [
  {
    source: "Google News",
    url: "https://news.google.com/rss/search?q=%22iPhone+Duo%22+when:3d&hl=en-US&gl=US&ceid=US:en",
    filter: null as RegExp | null,
  },
  { source: "Apple Newsroom", url: "https://www.apple.com/newsroom/rss-feed.rss", filter: /iphone duo/i },
];

/** Headlines that are about getting one — not reviews or rumours. */
export const STOCK_NEWS =
  /\b(restocks?|restocked|back in stock|in stock|availability|shipping|ship dates?|ships|shipments?|delivery|delivers|supply|pickup|inventory|sold out|wait times?|lead times?|pre-?orders?)\b/i;

export async function fetchNews(): Promise<NewsItem[]> {
  const results = await Promise.allSettled(
    NEWS_FEEDS.map(async (feed) => {
      const res = await fetch(feed.url, { headers: HEADERS, cache: "no-store", signal: AbortSignal.timeout(15000) });
      if (!res.ok) throw new Error(`${feed.source} answered ${res.status}`);
      const xml = await res.text();
      return parseFeed(xml, feed.source).filter((i) => !feed.filter || feed.filter.test(i.title));
    }),
  );
  const items = results.flatMap((r) => (r.status === "fulfilled" ? r.value : []));
  return items.sort((a, b) => (b.published ?? "").localeCompare(a.published ?? ""));
}

// RSS and Atom both, without a parser dependency: the feeds are small and flat.
function parseFeed(xml: string, fallbackSource: string): NewsItem[] {
  const blocks = xml.match(/<item[\s>][\s\S]*?<\/item>|<entry[\s>][\s\S]*?<\/entry>/g) ?? [];
  return blocks.map((b) => {
    const title = decode(tag(b, "title") ?? "");
    const link = decode(tag(b, "link") ?? b.match(/<link[^>]*href="([^"]+)"/)?.[1] ?? "");
    const source = decode(tag(b, "source") ?? fallbackSource);
    const when = tag(b, "pubDate") ?? tag(b, "updated") ?? tag(b, "published");
    const t = when ? new Date(decode(when)) : null;
    return { title, link, source, published: t && !isNaN(t.getTime()) ? t.toISOString() : null };
  });
}

function tag(xml: string, name: string): string | null {
  const m = xml.match(new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`));
  return m ? m[1].replace(/^<!\[CDATA\[|\]\]>$/g, "").trim() : null;
}

function decode(s: string): string {
  return s
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&amp;/g, "&");
}

function stripTags(s: string): string {
  return decode(s.replace(/<[^>]+>/g, "")).replace(/\s+/g, " ").trim();
}

export function modelName(part: string): string {
  return DUO_MODELS.find((m) => m.part === part)?.name ?? part;
}

/** "20270125" → "Mon, Jan 25" (UTC-safe: the string is already a calendar day). */
export function formatShipDate(d: string): string {
  const date = new Date(Date.UTC(+d.slice(0, 4), +d.slice(4, 6) - 1, +d.slice(6, 8)));
  return date.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });
}

export type DuoSnapshot = {
  zip: string;
  checkedAt: string;
  stores: StoreStock[] | null;
  shipDates: ShipDate[] | null;
  news: NewsItem[] | null;
  errors: string[];
};

/** Every source at once; one failing source never hides the others. */
export async function checkDuo(zip: string): Promise<DuoSnapshot> {
  const [stores, ships, news] = await Promise.allSettled([fetchStoreStock(zip), fetchShipDates(), fetchNews()]);
  const errors: string[] = [];
  const pick = <T,>(r: PromiseSettledResult<T>, label: string): T | null => {
    if (r.status === "fulfilled") return r.value;
    errors.push(`${label}: ${r.reason instanceof Error ? r.reason.message : String(r.reason)}`);
    return null;
  };
  return {
    zip,
    checkedAt: new Date().toISOString(),
    stores: pick(stores, "Apple Store pickup"),
    shipDates: pick(ships, "Apple ship date"),
    news: pick(news, "News"),
    errors,
  };
}
