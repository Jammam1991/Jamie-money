// Synonym-aware category search.
//
// The category pickers used to match the typed text against the category name
// and nothing else, so searching a perfectly reasonable everyday word came up
// empty whenever the catalog happened to use a different one — typing "hotel"
// found nothing because the category was named "Travel:Lodging", typing
// "plane" missed "Travel:Flights", "doctor" missed "Health & Medical".
//
// SYNONYMS maps a typed word to extra text to try matching against the
// category. It is intentionally one-directional and generous: entries only
// widen what a search finds, they never hide a literal match.
const SYNONYMS: Record<string, string[]> = {
  // Travel
  // "hotel" itself must point at lodging — the reverse entries below only
  // help someone who types "lodging"/"motel"/etc. (typing "hotel" used to
  // find nothing in a "Travel:Lodging" category).
  hotel: ["lodging"],
  hotels: ["hotel", "lodging"],
  lodging: ["hotel"],
  motel: ["hotel", "lodging"],
  inn: ["hotel", "lodging"],
  hostel: ["hotel", "lodging"],
  resort: ["hotel", "lodging"],
  airbnb: ["hotel", "lodging"],
  vrbo: ["hotel", "lodging"],
  plane: ["flights", "airfare"],
  airplane: ["flights", "airfare"],
  airfare: ["flights"],
  airline: ["flights", "airfare"],
  fly: ["flights", "airfare"],
  flight: ["flights", "airfare"],
  flights: ["airfare"],
  vacation: ["travel"],
  trip: ["travel"],
  "rental car": ["rental cars"],

  // Food
  // "meals" covers business charts of accounts ("Meals & Entertainment").
  food: ["dining", "groceries", "restaurants", "meals"],
  eat: ["dining", "restaurants", "meals"],
  eating: ["dining", "restaurants", "meals"],
  restaurant: ["restaurants", "dining", "meals"],
  dining: ["restaurants", "meals"],
  lunch: ["dining", "restaurants", "meals"],
  dinner: ["dining", "restaurants", "meals"],
  breakfast: ["dining", "restaurants", "meals"],
  takeout: ["dining", "fast food"],
  fastfood: ["fast food"],
  coffee: ["coffee shops"],
  drinks: ["dining", "bars"],
  alcohol: ["bars"],
  beer: ["bars"],
  wine: ["bars"],
  liquor: ["bars"],
  grocery: ["groceries"],
  groceries: ["groceries"],
  supermarket: ["groceries"],

  // Auto & transport
  car: ["auto", "transport"],
  vehicle: ["auto", "transport"],
  automobile: ["auto"],
  gas: ["gas & fuel", "fuel"],
  gasoline: ["gas & fuel", "fuel"],
  fuel: ["gas & fuel"],
  petrol: ["gas & fuel"],
  charging: ["gas & fuel"],
  uber: ["taxi & ride share"],
  lyft: ["taxi & ride share"],
  taxi: ["taxi & ride share"],
  cab: ["taxi & ride share"],
  rideshare: ["taxi & ride share"],
  transit: ["public transportation"],
  bus: ["public transportation"],
  train: ["public transportation"],
  subway: ["public transportation"],
  toll: ["tolls"],
  ticket: ["citations & tickets"],
  repair: ["service & parts"],
  mechanic: ["service & parts"],

  // Health
  doctor: ["health", "medical", "primary care"],
  medical: ["health"],
  health: ["medical"],
  hospital: ["health", "medical"],
  dentist: ["dental"],
  teeth: ["dental"],
  eye: ["eye care"],
  glasses: ["eye care"],
  optometrist: ["eye care"],
  drugstore: ["pharmacy"],
  prescription: ["pharmacy"],
  meds: ["pharmacy"],
  vet: ["vet", "pet supplies"],
  veterinarian: ["vet"],
  therapy: ["health", "medical"],

  // Bills & utilities
  utility: ["utilities"],
  power: ["gas & electric"],
  electric: ["gas & electric"],
  electricity: ["gas & electric"],
  wifi: ["internet & cable"],
  internet: ["internet & cable"],
  cable: ["internet & cable"],
  phone: ["phone"],
  cell: ["phone"],
  cellphone: ["phone"],
  mobile: ["phone"],
  trash: ["sewage & waste"],
  garbage: ["sewage & waste"],
  sewer: ["sewage & waste"],

  // Home & personal
  gym: ["gym", "fitness"],
  fitness: ["gym"],
  workout: ["gym"],
  haircut: ["hair & beauty"],
  barber: ["hair & beauty"],
  salon: ["hair & beauty"],
  hair: ["hair & beauty"],
  nails: ["hair & beauty"],
  laundry: ["laundry"],
  drycleaning: ["laundry"],
  clothes: ["clothing"],
  clothing: ["clothing"],
  apparel: ["clothing"],
  shoes: ["clothing"],
  gift: ["gifts"],
  donation: ["charity"],
  donate: ["charity"],
  church: ["charity"],
  pet: ["pet supplies", "vet"],
  dog: ["pet supplies", "vet"],
  cat: ["pet supplies", "vet"],

  // Money
  atm: ["cash & atm"],
  cash: ["cash & atm"],
  withdrawal: ["cash & atm"],
  paycheck: ["income"],
  salary: ["income"],
  wages: ["income"],
  payroll: ["income"],
  loan: ["debt & interest", "loans"],
  interest: ["debt & interest"],
  fee: ["fees & charges"],
  fees: ["fees & charges"],
  tax: ["taxes"],
  irs: ["taxes"],

  // Shopping / entertainment
  amazon: ["online", "shopping"],
  streaming: ["tv & movies", "entertainment"],
  netflix: ["tv & movies"],
  movies: ["tv & movies"],
  tv: ["tv & movies"],
  music: ["music"],
  games: ["video games"],
  gaming: ["video games"],
  gambling: ["gambling"],
  casino: ["gambling"],
  books: ["books"],
  computer: ["electronics"],
  tech: ["electronics"],
  software: ["software", "subscriptions"],
  subscription: ["subscriptions", "software"],
};

// Every string a search box should try for the typed query: the query itself
// plus anything it's a synonym for. Multi-word queries are expanded word by
// word so "hotel bill" still reaches lodging-named categories. A partly typed
// word (3+ letters) also expands through every synonym key it starts, so
// "rest" reaches restaurants/dining before "restaurant" is fully typed.
export function expandSearchTerms(query: string): string[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const terms = new Set<string>([q]);
  const words = q.split(/\s+/).filter(Boolean);
  for (const w of words.length > 1 ? [q, ...words] : [q]) {
    for (const extra of SYNONYMS[w] ?? []) terms.add(extra);
  }
  const last = words[words.length - 1] ?? "";
  if (last.length >= 3) {
    for (const key of Object.keys(SYNONYMS)) {
      if (key !== last && key.startsWith(last)) {
        for (const extra of SYNONYMS[key]) terms.add(extra);
      }
    }
  }
  return [...terms];
}

// True when `needle` begins a word in `hay` (start of text, or right after a
// non-letter/digit such as a space, "&" or the ":" between path segments).
function startsWord(hay: string, needle: string): boolean {
  let i = hay.indexOf(needle);
  while (i !== -1) {
    if (i === 0 || !/[a-z0-9]/.test(hay[i - 1])) return true;
    i = hay.indexOf(needle, i + 1);
  }
  return false;
}

// How well `text` matches the query — lower is better, null means no match.
//   0  the typed text starts a word ("rest" → "...:Restaurants")
//   1  a synonym starts a word ("lunch" → "Dining & Drinks")
//   2  the typed text appears mid-word ("rest" → "Interest")
//   3  a synonym appears mid-word
// Ranking by this is what keeps "Debt & Interest:…" from burying
// "Dining & Drinks:Restaurants" when someone types "rest".
export function categorySearchScore(text: string, query: string): number | null {
  const q = query.trim().toLowerCase();
  if (!q) return 0;
  const lower = text.toLowerCase();
  const syns = expandSearchTerms(q).filter((t) => t !== q);
  if (startsWord(lower, q)) return 0;
  if (syns.some((t) => startsWord(lower, t))) return 1;
  if (lower.includes(q)) return 2;
  if (syns.some((t) => lower.includes(t))) return 3;
  return null;
}

// True when `text` matches the query directly or via any of its synonyms.
// An empty query matches everything, which is what every picker wants for
// its unfiltered "just opened" state.
export function matchesCategorySearch(text: string, query: string): boolean {
  return categorySearchScore(text, query) !== null;
}

// Filter `items` to the matches and order best match first; ties keep their
// original (usually alphabetical) order. `texts` returns every string an item
// can be matched on (e.g. full path and leaf name) — the best one counts.
export function rankCategorySearch<T>(
  items: readonly T[],
  query: string,
  texts: (item: T) => string | string[],
): T[] {
  if (!query.trim()) return [...items];
  const scored: { item: T; score: number; i: number }[] = [];
  items.forEach((item, i) => {
    const t = texts(item);
    let best: number | null = null;
    for (const s of Array.isArray(t) ? t : [t]) {
      const sc = categorySearchScore(s, query);
      if (sc !== null && (best === null || sc < best)) best = sc;
    }
    if (best !== null) scored.push({ item, score: best, i });
  });
  scored.sort((a, b) => a.score - b.score || a.i - b.i);
  return scored.map((x) => x.item);
}
