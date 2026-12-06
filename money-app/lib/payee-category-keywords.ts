// Keyword → personal category mapping for the swipe-picker suggestion engine.
// Entries are checked in order — put more-specific brand names before generic
// keywords so "CVS PHARMACY" wins over "PHARMACY" when both would match.
const MAP: [string, string][] = [
  // Coffee shops — specific brands first
  ["STARBUCKS", "Dining & Drinks:Coffee Shops"],
  ["DUTCH BROS", "Dining & Drinks:Coffee Shops"],
  ["PEET'S COFFEE", "Dining & Drinks:Coffee Shops"],
  ["PEETS COFFEE", "Dining & Drinks:Coffee Shops"],
  ["DUNKIN", "Dining & Drinks:Coffee Shops"],
  ["COFFEE BEAN", "Dining & Drinks:Coffee Shops"],
  ["CARIBOU COFFEE", "Dining & Drinks:Coffee Shops"],
  ["BIGGBY COFFEE", "Dining & Drinks:Coffee Shops"],

  // Fast food — before generic "RESTAURANT" keyword
  ["MCDONALD", "Dining & Drinks:Fast Food"],
  ["BURGER KING", "Dining & Drinks:Fast Food"],
  ["WENDY", "Dining & Drinks:Fast Food"],
  ["TACO BELL", "Dining & Drinks:Fast Food"],
  ["CHIPOTLE", "Dining & Drinks:Fast Food"],
  ["CHICK-FIL-A", "Dining & Drinks:Fast Food"],
  ["CHICK FIL A", "Dining & Drinks:Fast Food"],
  ["DOMINO'S", "Dining & Drinks:Fast Food"],
  ["DOMINOES", "Dining & Drinks:Fast Food"],
  ["PIZZA HUT", "Dining & Drinks:Fast Food"],
  ["SONIC DRIVE", "Dining & Drinks:Fast Food"],
  ["IN-N-OUT", "Dining & Drinks:Fast Food"],
  ["FIVE GUYS", "Dining & Drinks:Fast Food"],
  ["POPEYES", "Dining & Drinks:Fast Food"],
  ["WINGSTOP", "Dining & Drinks:Fast Food"],
  ["JACK IN THE BOX", "Dining & Drinks:Fast Food"],
  ["SHAKE SHACK", "Dining & Drinks:Fast Food"],
  ["FAST FOOD", "Dining & Drinks:Fast Food"],

  // Restaurants (generic keyword after brand names above)
  ["RESTAURANT", "Dining & Drinks:Restaurants"],
  ["DINER", "Dining & Drinks:Restaurants"],
  ["GRILL", "Dining & Drinks:Restaurants"],
  ["BISTRO", "Dining & Drinks:Restaurants"],
  ["STEAKHOUSE", "Dining & Drinks:Restaurants"],
  ["SUSHI", "Dining & Drinks:Restaurants"],

  // Bars
  ["BREWERY", "Dining & Drinks:Bars"],
  ["WINERY", "Dining & Drinks:Bars"],
  ["SPIRITS", "Dining & Drinks:Bars"],
  ["LIQUOR", "Dining & Drinks:Bars"],

  // Groceries — specific stores first
  ["WHOLE FOODS", "Groceries"],
  ["TRADER JOE", "Groceries"],
  ["SAFEWAY", "Groceries"],
  ["KROGER", "Groceries"],
  ["ALBERTSONS", "Groceries"],
  ["SPROUTS", "Groceries"],
  ["RALPHS", "Groceries"],
  ["RALPH'S", "Groceries"],
  ["VONS", "Groceries"],
  ["PUBLIX", "Groceries"],
  ["ALDI", "Groceries"],
  ["SMART FINAL", "Groceries"],
  ["FOOD4LESS", "Groceries"],
  ["STATER BROS", "Groceries"],
  ["GROCERY", "Groceries"],
  ["SUPERMARKET", "Groceries"],

  // Pharmacy — specific chains before keyword
  ["CVS PHARMACY", "Health & Medical:Pharmacy"],
  ["CVS/PHARMACY", "Health & Medical:Pharmacy"],
  ["WALGREENS", "Health & Medical:Pharmacy"],
  ["RITE AID", "Health & Medical:Pharmacy"],
  ["DUANE READE", "Health & Medical:Pharmacy"],
  ["PHARMACY", "Health & Medical:Pharmacy"],
  ["DRUG STORE", "Health & Medical:Pharmacy"],

  // Dental
  ["DENTAL", "Health & Medical:Dental"],
  ["DENTIST", "Health & Medical:Dental"],
  ["ORTHODONT", "Health & Medical:Dental"],

  // Eye care
  ["LENSCRAFTERS", "Health & Medical:Eye Care"],
  ["OPTOMETRY", "Health & Medical:Eye Care"],
  ["VISION CENTER", "Health & Medical:Eye Care"],
  ["EYE CARE", "Health & Medical:Eye Care"],
  ["PEARLE VISION", "Health & Medical:Eye Care"],

  // General medical
  ["URGENT CARE", "Health & Medical:Primary Care"],
  ["MEDICAL CENTER", "Health & Medical:Primary Care"],
  ["MEDICAL GROUP", "Health & Medical:Primary Care"],
  ["MEDICAL CLINIC", "Health & Medical:Primary Care"],
  ["HOSPITAL", "Health & Medical:Primary Care"],
  ["HEALTH SYSTEM", "Health & Medical:Primary Care"],

  // Vet
  ["VETERINARY", "Health & Medical:Vet"],
  ["ANIMAL HOSPITAL", "Health & Medical:Vet"],
  ["VET CLINIC", "Health & Medical:Vet"],
  ["PET HOSPITAL", "Health & Medical:Vet"],

  // Gym & fitness
  ["PLANET FITNESS", "Personal Care:Gym"],
  ["LA FITNESS", "Personal Care:Gym"],
  ["EQUINOX", "Personal Care:Gym"],
  ["ORANGETHEORY", "Personal Care:Gym"],
  ["ORANGE THEORY", "Personal Care:Gym"],
  ["CROSSFIT", "Personal Care:Gym"],
  ["24 HOUR FITNESS", "Personal Care:Gym"],
  ["24HR FITNESS", "Personal Care:Gym"],
  ["YMCA", "Personal Care:Gym"],
  ["FITNESS CENTER", "Personal Care:Gym"],
  ["FITNESS CLUB", "Personal Care:Gym"],
  ["GYM", "Personal Care:Gym"],

  // Hair & beauty
  ["SUPERCUTS", "Personal Care:Hair & Beauty"],
  ["GREAT CLIPS", "Personal Care:Hair & Beauty"],
  ["SPORT CLIPS", "Personal Care:Hair & Beauty"],
  ["HAIR SALON", "Personal Care:Hair & Beauty"],
  ["NAIL SALON", "Personal Care:Hair & Beauty"],
  ["BEAUTY SALON", "Personal Care:Hair & Beauty"],
  ["BARBER", "Personal Care:Hair & Beauty"],

  // Gas — specific brands before keyword
  ["CHEVRON", "Auto & Transport:Gas & Fuel"],
  ["SHELL OIL", "Auto & Transport:Gas & Fuel"],
  ["EXXON", "Auto & Transport:Gas & Fuel"],
  ["MOBIL", "Auto & Transport:Gas & Fuel"],
  ["VALERO", "Auto & Transport:Gas & Fuel"],
  ["ARCO", "Auto & Transport:Gas & Fuel"],
  ["BP#", "Auto & Transport:Gas & Fuel"],
  ["SINCLAIR OIL", "Auto & Transport:Gas & Fuel"],
  ["COSTCO GAS", "Auto & Transport:Gas & Fuel"],
  ["GAS STATION", "Auto & Transport:Gas & Fuel"],
  ["FUEL", "Auto & Transport:Gas & Fuel"],

  // Auto service
  ["JIFFY LUBE", "Auto & Transport:Service & Parts"],
  ["AUTOZONE", "Auto & Transport:Service & Parts"],
  ["O'REILLY AUTO", "Auto & Transport:Service & Parts"],
  ["FIRESTONE", "Auto & Transport:Service & Parts"],
  ["GOODYEAR", "Auto & Transport:Service & Parts"],
  ["PEPBOYS", "Auto & Transport:Service & Parts"],
  ["PEP BOYS", "Auto & Transport:Service & Parts"],
  ["ADVANCE AUTO", "Auto & Transport:Service & Parts"],
  ["MIDAS", "Auto & Transport:Service & Parts"],
  ["MAVIS TIRE", "Auto & Transport:Service & Parts"],

  // Parking
  ["PARKING", "Auto & Transport:Parking"],
  ["LAZ PARK", "Auto & Transport:Parking"],
  ["PARK SMART", "Auto & Transport:Parking"],
  ["SPOTHERO", "Auto & Transport:Parking"],
  ["PARKWHIZ", "Auto & Transport:Parking"],

  // Citations & tickets
  ["CITATION", "Auto & Transport:Citations & Tickets"],
  ["TICKET", "Auto & Transport:Citations & Tickets"],
  ["VIOLATION", "Auto & Transport:Citations & Tickets"],
  ["PARKING AUTHORITY", "Auto & Transport:Citations & Tickets"],
  ["MUNICIPAL COURT", "Auto & Transport:Citations & Tickets"],

  // Rideshare
  ["UBER", "Auto & Transport:Taxi & Ride Share"],
  ["LYFT", "Auto & Transport:Taxi & Ride Share"],

  // Flights
  ["DELTA AIR", "Travel:Flights"],
  ["UNITED AIRLINES", "Travel:Flights"],
  ["SOUTHWEST AIRLINES", "Travel:Flights"],
  ["AMERICAN AIRLINES", "Travel:Flights"],
  ["ALASKA AIRLINES", "Travel:Flights"],
  ["FRONTIER AIRLINES", "Travel:Flights"],
  ["SPIRIT AIRLINES", "Travel:Flights"],
  ["JETBLUE", "Travel:Flights"],
  ["HAWAIIAN AIRLINES", "Travel:Flights"],

  // Hotels / lodging
  ["MARRIOTT", "Travel:Hotel"],
  ["HILTON", "Travel:Hotel"],
  ["HYATT", "Travel:Hotel"],
  ["HOLIDAY INN", "Travel:Hotel"],
  ["AIRBNB", "Travel:Hotel"],
  ["WYNDHAM", "Travel:Hotel"],
  ["BEST WESTERN", "Travel:Hotel"],
  ["IHG", "Travel:Hotel"],
  ["MOTEL", "Travel:Hotel"],

  // Car rental
  ["HERTZ", "Travel:Rental Cars"],
  ["ENTERPRISE RENT", "Travel:Rental Cars"],
  ["AVIS RENT", "Travel:Rental Cars"],
  ["BUDGET RENT", "Travel:Rental Cars"],
  ["NATIONAL CAR", "Travel:Rental Cars"],
  ["ALAMO RENT", "Travel:Rental Cars"],
  ["TURO", "Travel:Rental Cars"],

  // Phone
  ["VERIZON WIRELESS", "Bills & Utilities:Phone"],
  ["T-MOBILE", "Bills & Utilities:Phone"],
  ["AT&T WIRELESS", "Bills & Utilities:Phone"],
  ["SPRINT", "Bills & Utilities:Phone"],
  ["CRICKET WIRELESS", "Bills & Utilities:Phone"],
  ["BOOST MOBILE", "Bills & Utilities:Phone"],
  ["VISIBLE", "Bills & Utilities:Phone"],

  // Internet & cable
  ["COMCAST", "Bills & Utilities:Internet & Cable"],
  ["XFINITY", "Bills & Utilities:Internet & Cable"],
  ["SPECTRUM", "Bills & Utilities:Internet & Cable"],
  ["COX COMMUNICATIONS", "Bills & Utilities:Internet & Cable"],
  ["AT&T INTERNET", "Bills & Utilities:Internet & Cable"],

  // Insurance
  ["GEICO", "Bills & Utilities:Insurance"],
  ["ALLSTATE", "Bills & Utilities:Insurance"],
  ["STATE FARM", "Bills & Utilities:Insurance"],
  ["PROGRESSIVE INS", "Bills & Utilities:Insurance"],
  ["FARMERS INSURANCE", "Bills & Utilities:Insurance"],
  ["LIBERTY MUTUAL", "Bills & Utilities:Insurance"],
  ["TRAVELERS INS", "Bills & Utilities:Insurance"],

  // Online shopping / general shopping
  ["AMAZON.COM", "Shopping:Online"],
  ["AMAZON MKTPL", "Shopping:Online"],
  ["AMAZON MKTP", "Shopping:Online"],
  ["EBAY", "Shopping:Online"],
  ["ETSY.COM", "Shopping:Online"],

  // Electronics
  ["BEST BUY", "Shopping:Electronics"],
  ["APPLE STORE", "Shopping:Electronics"],
  ["BESTBUY.COM", "Shopping:Electronics"],
  ["MICRO CENTER", "Shopping:Electronics"],

  // Clothing
  ["NORDSTROM", "Shopping:Clothing"],
  ["MACY'S", "Shopping:Clothing"],
  ["MACYS", "Shopping:Clothing"],
  ["BLOOMINGDALE", "Shopping:Clothing"],

  // Home improvement
  ["HOME DEPOT", "Home:Home Improvement"],
  ["LOWE'S", "Home:Home Improvement"],
  ["LOWES", "Home:Home Improvement"],

  // TV & movies
  ["NETFLIX", "Entertainment:TV & Movies"],
  ["HULU", "Entertainment:TV & Movies"],
  ["DISNEY+", "Entertainment:TV & Movies"],
  ["DISNEY PLUS", "Entertainment:TV & Movies"],
  ["HBO MAX", "Entertainment:TV & Movies"],
  ["PEACOCK TV", "Entertainment:TV & Movies"],
  ["PARAMOUNT+", "Entertainment:TV & Movies"],
  ["APPLE TV", "Entertainment:TV & Movies"],

  // Music
  ["SPOTIFY", "Entertainment:Music"],
  ["APPLE MUSIC", "Entertainment:Music"],
  ["TIDAL", "Entertainment:Music"],

  // ATM
  ["ATM WITHDRAWAL", "Cash & ATM"],
  ["ATM CASH", "Cash & ATM"],

  // Taxes
  ["IRS USATAXPYMT", "Taxes"],
  ["FRANCHISE TAX", "Taxes"],
];

const UPPER_MAP: [string, string][] = MAP.map(([k, v]) => [k.toUpperCase(), v]);

/**
 * Given a payee name, returns an ordered list of suggested categories based on
 * keyword matching. Returns at most 3 distinct categories.
 */
export function suggestFromPayee(payee: string): string[] {
  const upper = payee.toUpperCase();
  const seen = new Set<string>();
  const result: string[] = [];
  for (const [keyword, category] of UPPER_MAP) {
    if (upper.includes(keyword) && !seen.has(category)) {
      seen.add(category);
      result.push(category);
      if (result.length >= 3) break;
    }
  }
  return result;
}
