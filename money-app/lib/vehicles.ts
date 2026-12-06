/**
 * Shared vehicle pieces — types, card colours, stock photos, the selling
 * checklist and the "due soon" rule. Plain module (no "use server" / "use
 * client") so the pages, the server actions and the money-alerts cron can all
 * import it.
 */

export type VehiclePerson = "chris" | "jamie" | "joint" | "lennon";

export type SaleStatus = "not_selling" | "getting_ready" | "listed" | "offer" | "sold";

export interface Vehicle {
  id: string;
  person: VehiclePerson;
  name: string;
  year: number | null;
  make: string | null;
  model: string | null;
  trim: string | null;
  purchase_price: number | null;
  purchase_date: string | null;
  current_value: number | null;
  loan_balance: number;
  monthly_payment: number;
  interest_rate: number;
  odometer: number | null;
  notes: string | null;
  color: string | null;
  /** A pasted link, or "vehicle-doc:<id>" for a picture from the car's Photos tab. */
  photo_url: string | null;
  /** photo_url made viewable (Photos-tab pictures need a signed link) — set by the server loader. */
  photo_src?: string | null;
  /** The bank-synced loan (debt_accounts) this car's loan follows; its balance, payment and APR win. */
  debt_account_id: string | null;
  /** Set by the server loader when the loan numbers come from that linked account. */
  loan_source?: { name: string; updated_at: string | null; closed: boolean } | null;
  vin: string | null;
  sale_status: SaleStatus;
  sale_price_low: number | null;
  sale_price_mid: number | null;
  sale_price_high: number | null;
  sale_notes: string | null;
  sale_details: SaleDetails;
  purchase_details: PurchaseDetails;
}

/**
 * What the loan paid for on the day the car was bought — set by
 * supabase/vehicle_purchase_details.sql. Lets the Cost tab keep an old car's
 * debt, rolled in at trade-in, out of this car's cost.
 */
export interface PurchaseDetails {
  /** The loan's starting amount. */
  loan_amount?: number;
  /** Sales tax, registration, dealer fees and shipping. */
  taxes_fees?: number;
  /** Old-car debt folded into this loan: the trade-in's payoff minus what the dealer gave for it. */
  rolled_in_debt?: number;
  /** Which car that debt came from, e.g. "2021 Tesla Model 3". */
  rolled_in_from?: string;
  /** Where the numbers came from. */
  note?: string;
}

/** The listing facts from the eBay Motors "Sell your vehicle" checklist. */
export interface SaleDetails {
  transmission?: string;
  fuel?: string;
  drive?: string;
  cylinders?: string;
  under_warranty?: string;
  features?: string[];
  equipment?: string;
  maintenance?: string;
  warranty?: string;
  condition?: string;
}

export interface VehicleTask { id: string; title: string; section: string | null; done: boolean; sort: number }
export interface VehicleListing {
  id: string; site: string; url: string | null; price: number | null;
  status: string; listed_on: string | null; notes: string | null;
}
export interface VehicleService {
  id: string; service_date: string | null; mileage: number | null; title: string;
  shop: string | null; cost: number | null; notes: string | null;
}
export interface VehicleDocument {
  id: string; service_id: string | null; category: string; title: string;
  file_name: string; mime_type: string | null; size_bytes: number | null;
  expires_on: string | null; created_at: string;
}
/** A loan from Debt the car's loan can follow (Edit → "Loan from"). */
/** closed = a paid-off loan, offered only because a car is linked to it. */
export interface LoanOption { id: string; name: string; balance: number; closed?: boolean }

/** A picture on the car's Photos tab (a vehicle_documents row with category "photo"). */
export interface VehiclePhoto extends VehicleDocument { url: string | null }
export interface VehicleReminder {
  id: string; vehicle_id: string; title: string; kind: string; due_date: string | null;
  due_miles: number | null; remind_days: number; done: boolean; notes: string | null;
}

export const VEHICLE_COLUMNS =
  "id, person, name, year, make, model, trim, purchase_price, purchase_date, current_value, loan_balance, monthly_payment, interest_rate, odometer, notes";
/** Added by supabase/vehicle_details.sql — the page still works before it's pasted. */
export const VEHICLE_EXTRA_COLUMNS =
  "color, photo_url, vin, sale_status, sale_price_low, sale_price_mid, sale_price_high, sale_notes, sale_details";

const VALID_PERSONS: VehiclePerson[] = ["chris", "jamie", "joint", "lennon"];
const SALE_STATUSES: SaleStatus[] = ["not_selling", "getting_ready", "listed", "offer", "sold"];
const num = (v: unknown) => (v != null ? Number(v) : null);

export function toVehicle(r: Record<string, unknown>): Vehicle | null {
  const p = String(r.person ?? "") as VehiclePerson;
  if (!VALID_PERSONS.includes(p)) return null;
  const status = String(r.sale_status ?? "not_selling") as SaleStatus;
  return {
    id: String(r.id),
    person: p,
    name: String(r.name ?? ""),
    year: num(r.year),
    make: (r.make as string | null) ?? null,
    model: (r.model as string | null) ?? null,
    trim: (r.trim as string | null) ?? null,
    purchase_price: num(r.purchase_price),
    purchase_date: (r.purchase_date as string | null) ?? null,
    current_value: num(r.current_value),
    loan_balance: Number(r.loan_balance ?? 0),
    monthly_payment: Number(r.monthly_payment ?? 0),
    interest_rate: Number(r.interest_rate ?? 0),
    odometer: num(r.odometer),
    notes: (r.notes as string | null) ?? null,
    color: (r.color as string | null) ?? null,
    photo_url: (r.photo_url as string | null) ?? null,
    vin: (r.vin as string | null) ?? null,
    sale_status: SALE_STATUSES.includes(status) ? status : "not_selling",
    sale_price_low: num(r.sale_price_low),
    sale_price_mid: num(r.sale_price_mid),
    sale_price_high: num(r.sale_price_high),
    sale_notes: (r.sale_notes as string | null) ?? null,
    sale_details: (r.sale_details as SaleDetails | null) ?? {},
    purchase_details: toPurchaseDetails(r.purchase_details),
    debt_account_id: (r.debt_account_id as string | null) ?? null,
  };
}

function toPurchaseDetails(raw: unknown): PurchaseDetails {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const amt = (v: unknown) => (v != null && v !== "" && Number.isFinite(Number(v)) ? Number(v) : undefined);
  const txt = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : undefined);
  return {
    loan_amount: amt(r.loan_amount),
    taxes_fees: amt(r.taxes_fees),
    rolled_in_debt: amt(r.rolled_in_debt),
    rolled_in_from: txt(r.rolled_in_from),
    note: txt(r.note),
  };
}

// ── Card colours ────────────────────────────────────────────────────────────

export const VEHICLE_COLORS: { key: string; label: string; hex: string; dark: boolean }[] = [
  { key: "white", label: "White", hex: "#eef0f2", dark: false },
  { key: "silver", label: "Silver", hex: "#c3c8ce", dark: false },
  { key: "grey", label: "Grey", hex: "#6b7280", dark: true },
  { key: "black", label: "Black", hex: "#1f2328", dark: true },
  { key: "blue", label: "Blue", hex: "#1e4fa8", dark: true },
  { key: "red", label: "Red", hex: "#b42318", dark: true },
  { key: "green", label: "Green", hex: "#2f6b45", dark: true },
  { key: "gold", label: "Gold", hex: "#b8913a", dark: true },
];

export function vehicleColor(key: string | null) {
  return VEHICLE_COLORS.find((c) => c.key === key) ?? VEHICLE_COLORS[1];
}

// ── Stock photos ────────────────────────────────────────────────────────────
// Free Wikimedia Commons photos with the background cut out (macOS Vision
// subject lift), so each card shows just the one car on its colour. Kept in
// public/vehicles/. Chris's own photos (2026-11-16):
//   bmw-4-convertible-black        BMW 4 Series convertible, black
//   tesla-model3-grey              Tesla Model 3, grey (Tesla 2021)
//   porsche-911-convertible-silver Porsche 911 convertible, silver
//   chevy-volt-black               Chevrolet Volt, black
//   porsche-taycan-gts-white       Porsche Taycan GTS, white
//   range-rover-evoque-white       Range Rover Evoque, white
//   subaru-impreza-black           Subaru Impreza sedan, black
// Stock (Wikimedia Commons), Chris 2026-11-16 "the tesla 2024 should be a stock
// photo of a blue tesla model 3":
//   tesla-model3-blue              Tesla Model 3 (Highland) at Tesla Osaka Ibaraki

/** Cut-out pictures (one car, no background) — shown whole, not cropped. */
export const CUTOUT_PREFIX = "/vehicles/";

const STOCK = {
  porsche911: "/vehicles/porsche-911-convertible-silver.png",
  taycan: "/vehicles/porsche-taycan-gts-white.png",
  subaru: "/vehicles/subaru-impreza-black.png",
  tesla: "/vehicles/tesla-model3-grey.png",
  teslaBlue: "/vehicles/tesla-model3-blue.png",
  rangeRover: "/vehicles/range-rover-evoque-white.png",
  bmw: "/vehicles/bmw-4-convertible-black.png",
  chevyVolt: "/vehicles/chevy-volt-black.png",
};

/** Make/model → photos by colour; the first entry is used when the colour has none. */
const STOCK_BY_CAR: { match: (make: string, model: string) => boolean; photos: Record<string, string> }[] = [
  { match: (mk, md) => mk === "porsche" && md.includes("taycan"), photos: { white: STOCK.taycan } },
  { match: (mk) => mk === "porsche", photos: { silver: STOCK.porsche911 } },
  { match: (mk) => mk === "tesla", photos: { grey: STOCK.tesla, blue: STOCK.teslaBlue } },
  { match: (mk) => mk === "subaru", photos: { black: STOCK.subaru } },
  { match: (mk) => mk === "land rover" || mk === "range rover", photos: { white: STOCK.rangeRover } },
  { match: (mk) => mk === "bmw", photos: { black: STOCK.bmw } },
  { match: (mk, md) => mk === "chevrolet" || mk === "chevy" || md.includes("volt"), photos: { black: STOCK.chevyVolt } },
];

/** photo_url value that points at one of the car's own uploaded photos. */
export const PHOTO_REF = "vehicle-doc:";

export function vehiclePhoto(v: Pick<Vehicle, "photo_url" | "photo_src" | "make" | "model" | "name" | "color">): string | null {
  if (v.photo_src) return v.photo_src;
  if (v.photo_url && !v.photo_url.startsWith(PHOTO_REF)) return v.photo_url;
  const make = (v.make ?? v.name ?? "").toLowerCase().trim();
  const model = (v.model ?? v.name ?? "").toLowerCase();
  const car = STOCK_BY_CAR.find((c) => c.match(make, model));
  if (!car) return null;
  return car.photos[v.color ?? ""] ?? Object.values(car.photos)[0];
}

// ── Labels ──────────────────────────────────────────────────────────────────

export const SALE_STATUS_LABEL: Record<SaleStatus, string> = {
  not_selling: "Not selling",
  getting_ready: "Getting ready",
  listed: "Listed",
  offer: "Offer pending",
  sold: "Sold",
};

export const DOC_CATEGORIES = [
  { value: "warranty", label: "Warranty" },
  { value: "sale", label: "Sale papers" },
  { value: "service", label: "Service record" },
  { value: "title", label: "Title / registration" },
  { value: "insurance", label: "Insurance" },
  { value: "other", label: "Other" },
] as const;

export const REMINDER_KINDS = [
  { value: "service", label: "Service" },
  { value: "warranty", label: "Warranty ends" },
  { value: "registration", label: "Registration" },
  { value: "insurance", label: "Insurance" },
  { value: "other", label: "Other" },
] as const;

export const LISTING_STATUS = [
  { value: "draft", label: "Draft" },
  { value: "live", label: "Live" },
  { value: "offer", label: "Offer in" },
  { value: "ended", label: "Ended" },
] as const;

export const LISTING_SITES = [
  "eBay Motors", "Carvana", "CarMax", "Cars & Bids", "Autotrader", "Cars.com",
  "Facebook Marketplace", "Craigslist", "Porsche dealer", "Tesla trade-in",
];

// ── Selling checklist (eBay Motors "Sell your vehicle checklist" + paperwork a sale needs) ──

export const SELL_CHECKLIST: { section: string; items: string[] }[] = [
  {
    section: "Paperwork",
    items: [
      "Find the title (pink slip)",
      "Find the registration card",
      "Find the insurance card",
      "Write down the VIN (driver's door jamb or dashboard)",
      "Write down the exact mileage",
      "Get a loan payoff letter from the lender (if there's a loan)",
      "Check every owner on the title can sign",
      "Gather service records and warranty papers",
    ],
  },
  {
    section: "Photos",
    items: [
      "Outside: left side", "Outside: right side", "Outside: front", "Outside: rear",
      "Inside: front seats", "Inside: back seats", "Trunk / frunk", "Dashboard",
      "Odometer (mileage)", "Wheels and tires", "Any wear or damage up close", "Extras / upgrades",
    ],
  },
  {
    section: "Write the description",
    items: [
      "Extra equipment and upgrades",
      "Maintenance history (recent work, new tires…)",
      "Warranty details (what's covered, is it transferable)",
      "Honest condition (scratches, wear, problems)",
    ],
  },
  {
    section: "Price it",
    items: [
      "Check Kelley Blue Book / Edmunds value",
      "Look up similar cars sold on eBay Motors and Cars & Bids",
      "Get instant offers (Carvana, CarMax, dealer)",
      "Set low / middle / high price",
    ],
  },
  {
    section: "List and sell",
    items: [
      "Clean and detail the car",
      "Post the listing(s)",
      "Sign the title over and file the release of liability with the DMV",
      "Cancel insurance and registration once it's gone",
    ],
  },
];

export const FEATURE_GROUPS: { label: string; items: string[] }[] = [
  { label: "Options", items: ["Sunroof", "Leather seats", "Convertible", "Third-row seating", "Tow hitch"] },
  { label: "Power", items: ["Heated seats", "Cooled seats", "Air conditioning", "Cruise control", "Power windows", "Power locks", "Power seats"] },
  { label: "Technology", items: ["GPS navigation", "Keyless ignition", "Keyless entry", "WiFi hotspot"] },
  { label: "Entertainment", items: ["Satellite radio", "Smartphone (CarPlay / Android Auto)", "Premium sound system"] },
  { label: "Safety", items: ["Blind-spot sensors", "Rear-view camera", "Park assist", "Lane-departure warning", "Automatic emergency braking", "Forward-collision warning", "Anti-lock brakes", "Side airbags"] },
];

export const DETAIL_CHOICES: { key: keyof SaleDetails; label: string; options: string[] }[] = [
  { key: "transmission", label: "Transmission", options: ["Automatic", "Manual"] },
  { key: "fuel", label: "Fuel", options: ["Gas", "Hybrid", "Electric", "Other"] },
  { key: "drive", label: "Drive", options: ["Front wheel", "Rear wheel", "All wheel", "4x4"] },
  { key: "cylinders", label: "Cylinders", options: ["None (electric)", "3", "4", "5", "6", "8", "10", "12"] },
  { key: "under_warranty", label: "Under warranty", options: ["Yes", "No"] },
];

// ── Due soon ────────────────────────────────────────────────────────────────

export type DueLevel = "overdue" | "soon" | "later" | "none";

/** Days from `today` (YYYY-MM-DD) to `date`; negative = past. */
export function daysUntil(date: string, today: string): number {
  return Math.round((Date.parse(`${date}T12:00:00Z`) - Date.parse(`${today}T12:00:00Z`)) / 86_400_000);
}

export function reminderDue(r: Pick<VehicleReminder, "due_date" | "remind_days" | "done">, today: string): { level: DueLevel; days: number | null } {
  if (r.done || !r.due_date) return { level: "none", days: null };
  const days = daysUntil(r.due_date, today);
  if (days < 0) return { level: "overdue", days };
  if (days <= (r.remind_days ?? 30)) return { level: "soon", days };
  return { level: "later", days };
}

export function dueText(days: number | null): string {
  if (days == null) return "";
  if (days < 0) return `${-days} day${days === -1 ? "" : "s"} overdue`;
  if (days === 0) return "due today";
  return `in ${days} day${days === 1 ? "" : "s"}`;
}

export function fmtMoney(n: number | null | undefined) {
  if (n == null) return "—";
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 }).format(n);
}

// ── Total cost of ownership ─────────────────────────────────────────────────

export const COST_KINDS = [
  { value: "fees", label: "Loan fees" },
  { value: "insurance", label: "Insurance" },
  { value: "service", label: "Service & repairs" },
  { value: "tires", label: "Tires" },
  { value: "charging", label: "Charging / fuel" },
  { value: "registration", label: "Registration & taxes" },
  { value: "parking", label: "Parking & tolls" },
  { value: "other", label: "Other" },
] as const;
export type CostKind = (typeof COST_KINDS)[number]["value"];

export function isCostKind(v: string): v is CostKind {
  return COST_KINDS.some((k) => k.value === v);
}

/** One cost counted toward a car — picked from a transaction, or typed in. Amount is positive. */
export interface VehicleCost {
  id: string;
  kind: CostKind;
  date: string | null;
  amount: number;
  note: string | null;
  transaction_id: string | null;
}

/** A transaction that looks like a car cost, offered on the Total cost tab's "Find costs". */
export interface CostCandidate {
  id: string;
  date: string;
  payee: string;
  account: string | null;
  category: string | null;
  amount: number;
  kind: CostKind;
  /** Name of the car it's already counted on, if any. */
  onCar: string | null;
}

/**
 * Which kind of car cost a transaction is, from its category (and payee for
 * tires / loan fees). null = not a car cost, or one the page already counts
 * another way: car payments are principal + interest (principal is in the lost
 * value, interest comes from the loan's statements), so they're never offered.
 */
export function costKindFor(category: string | null, payee: string | null, lender: string | null): CostKind | null {
  const c = (category ?? "").toLowerCase();
  const p = (payee ?? "").toLowerCase();
  if (/car payment|auto loan|loan interest|loan principal|public transportation|taxi|ride share|rental car/.test(c)) return null;
  if (/late fee|finance charge/.test(c)) {
    const l = (lender ?? "").toLowerCase().split(/[\s(]/)[0];
    return l && (p.includes(l) || c.includes(l)) ? "fees" : null;
  }
  if (/auto insurance|car insurance/.test(c)) return "insurance";
  // Whole words: "retirement" contains "tire", so 401k rows were filed as Tires.
  if (/\btires?\b/.test(c) || /\btire|discount tire|tire rack|big o\b/.test(p)) return "tires";
  if (/service & parts|auto service|repair|maintenance|car wash/.test(c) && /auto|car|vehicle/.test(c)) return "service";
  if (/gas & fuel|ev charging|charging/.test(c)) return "charging";
  if (/registration|vehicle property tax|dmv/.test(c)) return "registration";
  if (/parking|tolls/.test(c)) return "parking";
  if (/citations|tickets|tesla fsd/.test(c) || c === "auto & transport") return "other";
  return null;
}
