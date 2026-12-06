// Maps Plaid's Personal Finance Category (PFC) codes to friendly category
// names that match the "Parent" or "Parent:Child" shape MoneyApp already
// uses elsewhere (e.g. "Dining & Drinks:Fast Food", "Auto & Transport:Gas
// & Fuel"). The Plaid taxonomy is documented at
// https://plaid.com/documents/transactions-personal-finance-category-taxonomy.csv.
//
// Strategy: prefer the `detailed` code when we know it (it carries the
// subcategory like FOOD_AND_DRINK_FAST_FOOD → "Dining & Drinks:Fast Food").
// Fall back to the `primary` code for everything else, which keeps the
// mapping table compact without leaving common detailed codes unmapped.

const PRIMARY: Record<string, string> = {
  // "Personal Income" and "Home" are the parents the rest of the books use;
  // Plaid's own names ("Income", "Home & Garden") used to arrive beside them
  // as look-alike parents. Merged 10/03/2026.
  INCOME: "Personal Income",
  TRANSFER_IN: "Transfer",
  TRANSFER_OUT: "Transfer",
  LOAN_PAYMENTS: "Debt & Interest",
  // Loan disbursements are borrowed money landing in your account — not
  // income, just debt creation. The personal-overview transfer regex
  // (`loan[\s_-]*(payment|disbursement)`) already filters this label out
  // of income/spending totals, so the user sees one consistent treatment
  // whether the row came from a Plaid sync or a CSV import.
  LOAN_DISBURSEMENTS: "Loan Disbursements",
  BANK_FEES: "Fees & Charges",
  ENTERTAINMENT: "Entertainment",
  FOOD_AND_DRINK: "Dining & Drinks",
  GENERAL_MERCHANDISE: "Shopping",
  HOME_IMPROVEMENT: "Home",
  MEDICAL: "Health & Medical",
  PERSONAL_CARE: "Personal Care",
  GENERAL_SERVICES: "Services",
  GOVERNMENT_AND_NON_PROFIT: "Charity & Donations",
  TRANSPORTATION: "Auto & Transport",
  TRAVEL: "Travel",
  RENT_AND_UTILITIES: "Bills & Utilities",
};

const DETAILED: Record<string, string> = {
  // FOOD_AND_DRINK
  FOOD_AND_DRINK_ALCOHOL_AND_BARS: "Dining & Drinks:Bars",
  FOOD_AND_DRINK_BEER_WINE_AND_LIQUOR: "Dining & Drinks:Bars",
  FOOD_AND_DRINK_COFFEE: "Dining & Drinks:Coffee Shops",
  FOOD_AND_DRINK_FAST_FOOD: "Dining & Drinks:Fast Food",
  FOOD_AND_DRINK_GROCERIES: "Groceries",
  FOOD_AND_DRINK_RESTAURANT: "Dining & Drinks:Restaurants",
  FOOD_AND_DRINK_VENDING_MACHINES: "Dining & Drinks",
  FOOD_AND_DRINK_OTHER_FOOD_AND_DRINK: "Dining & Drinks",

  // TRANSPORTATION
  TRANSPORTATION_BIKES_AND_SCOOTERS: "Auto & Transport:Bikes & Scooters",
  TRANSPORTATION_CITATIONS: "Auto & Transport:Citations & Tickets",
  TRANSPORTATION_GAS: "Auto & Transport:Gas & Fuel",
  TRANSPORTATION_PARKING: "Auto & Transport:Parking",
  TRANSPORTATION_PUBLIC_TRANSIT: "Auto & Transport:Public Transportation",
  TRANSPORTATION_TAXIS_AND_RIDE_SHARES: "Auto & Transport:Taxi & Ride Share",
  TRANSPORTATION_TOLLS: "Auto & Transport:Tolls",
  TRANSPORTATION_OTHER_TRANSPORTATION: "Auto & Transport",

  // GENERAL_MERCHANDISE
  GENERAL_MERCHANDISE_BOOKSTORES_AND_NEWSSTANDS: "Shopping:Books",
  GENERAL_MERCHANDISE_CLOTHING_AND_ACCESSORIES: "Shopping:Clothing",
  GENERAL_MERCHANDISE_CONVENIENCE_STORES: "Shopping",
  GENERAL_MERCHANDISE_DEPARTMENT_STORES: "Shopping",
  GENERAL_MERCHANDISE_DISCOUNT_STORES: "Shopping",
  GENERAL_MERCHANDISE_ELECTRONICS: "Shopping:Electronics",
  GENERAL_MERCHANDISE_GIFTS_AND_NOVELTIES: "Shopping:Gifts",
  GENERAL_MERCHANDISE_OFFICE_SUPPLIES: "Shopping:Office Supplies",
  GENERAL_MERCHANDISE_ONLINE_MARKETPLACES: "Shopping:Online",
  GENERAL_MERCHANDISE_PET_SUPPLIES: "Pets:Pet Supplies",
  GENERAL_MERCHANDISE_SPORTING_GOODS: "Shopping:Sports",
  GENERAL_MERCHANDISE_SUPERSTORES: "Shopping",
  GENERAL_MERCHANDISE_TOBACCO_AND_VAPE: "Shopping",
  GENERAL_MERCHANDISE_OTHER_GENERAL_MERCHANDISE: "Shopping",

  // ENTERTAINMENT
  ENTERTAINMENT_CASINOS_AND_GAMBLING: "Entertainment:Gambling",
  ENTERTAINMENT_MUSIC_AND_AUDIO: "Entertainment:Music",
  ENTERTAINMENT_SPORTING_EVENTS_AMUSEMENT_PARKS_AND_MUSEUMS: "Entertainment:Events",
  ENTERTAINMENT_TV_AND_MOVIES: "Entertainment:TV & Movies",
  ENTERTAINMENT_VIDEO_GAMES: "Entertainment:Video Games",
  ENTERTAINMENT_OTHER_ENTERTAINMENT: "Entertainment",

  // MEDICAL
  MEDICAL_DENTAL_CARE: "Health & Medical:Dental",
  MEDICAL_EYE_CARE: "Health & Medical:Eye Care",
  MEDICAL_NURSING_CARE: "Health & Medical:Nursing",
  MEDICAL_PHARMACIES_AND_SUPPLEMENTS: "Health & Medical:Pharmacy",
  MEDICAL_PRIMARY_CARE: "Health & Medical:Primary Care",
  MEDICAL_VETERINARY_SERVICES: "Health & Medical:Vet",
  MEDICAL_OTHER_MEDICAL: "Health & Medical",

  // PERSONAL_CARE
  PERSONAL_CARE_GYMS_AND_FITNESS_CENTERS: "Personal Care:Gym",
  PERSONAL_CARE_HAIR_AND_BEAUTY: "Personal Care:Hair & Beauty",
  PERSONAL_CARE_LAUNDRY_AND_DRY_CLEANING: "Personal Care:Laundry",
  PERSONAL_CARE_OTHER_PERSONAL_CARE: "Personal Care",

  // RENT_AND_UTILITIES
  RENT_AND_UTILITIES_GAS_AND_ELECTRICITY: "Bills & Utilities:Gas & Electric",
  RENT_AND_UTILITIES_INTERNET_AND_CABLE: "Bills & Utilities:Internet & Cable",
  RENT_AND_UTILITIES_RENT: "Bills & Utilities:Rent",
  RENT_AND_UTILITIES_SEWAGE_AND_WASTE_MANAGEMENT: "Bills & Utilities:Sewage & Waste",
  RENT_AND_UTILITIES_TELEPHONE: "Bills & Utilities:Phone",
  RENT_AND_UTILITIES_WATER: "Bills & Utilities:Water",
  RENT_AND_UTILITIES_OTHER_UTILITIES: "Bills & Utilities",

  // TRAVEL
  TRAVEL_FLIGHTS: "Travel:Flights",
  TRAVEL_LODGING: "Travel:Hotel",
  TRAVEL_RENTAL_CARS: "Travel:Rental Cars",
  TRAVEL_OTHER_TRAVEL: "Travel",

  // TRANSFER_IN / TRANSFER_OUT
  TRANSFER_IN_CASH_ADVANCES_AND_LOANS: "Transfer",
  TRANSFER_IN_DEPOSIT: "Transfer",
  TRANSFER_IN_INVESTMENT_AND_RETIREMENT_FUNDS: "Investment",
  TRANSFER_IN_SAVINGS: "Transfer:Savings",
  TRANSFER_IN_ACCOUNT_TRANSFER: "Transfer",
  TRANSFER_IN_OTHER_TRANSFER_IN: "Transfer",
  TRANSFER_OUT_INVESTMENT_AND_RETIREMENT_FUNDS: "Investment",
  TRANSFER_OUT_SAVINGS: "Transfer:Savings",
  TRANSFER_OUT_WITHDRAWAL: "Cash & ATM",
  TRANSFER_OUT_ACCOUNT_TRANSFER: "Transfer",
  TRANSFER_OUT_OTHER_TRANSFER_OUT: "Transfer",

  // BANK_FEES
  BANK_FEES_ATM_FEES: "Fees & Charges:ATM",
  BANK_FEES_FOREIGN_TRANSACTION_FEES: "Fees & Charges:Foreign Transaction",
  BANK_FEES_INSUFFICIENT_FUNDS: "Fees & Charges:NSF",
  BANK_FEES_INTEREST_CHARGE: "Fees & Charges:Finance Charge",
  BANK_FEES_OVERDRAFT_FEES: "Fees & Charges:Overdraft",
  BANK_FEES_OTHER_BANK_FEES: "Fees & Charges",

  // LOAN_PAYMENTS
  LOAN_PAYMENTS_CAR_PAYMENT: "Auto & Transport:Car Payment",
  LOAN_PAYMENTS_CREDIT_CARD_PAYMENT: "Credit Card Payment",
  LOAN_PAYMENTS_MORTGAGE_PAYMENT: "Bills & Utilities:Mortgage",
  LOAN_PAYMENTS_PERSONAL_LOAN_PAYMENT: "Debt & Interest",
  LOAN_PAYMENTS_STUDENT_LOAN_PAYMENT: "Debt & Interest:Student Loan",
  LOAN_PAYMENTS_OTHER_PAYMENT: "Debt & Interest",

  // INCOME
  INCOME_DIVIDENDS: "Personal Income:Dividends",
  INCOME_INTEREST_EARNED: "Personal Income:Interest Earned",
  INCOME_RETIREMENT_PENSION: "Personal Income:Retirement",
  INCOME_TAX_REFUND: "Personal Income:Tax Refund",
  INCOME_UNEMPLOYMENT: "Personal Income:Unemployment",
  INCOME_WAGES: "Personal Income:Paycheck",
  INCOME_OTHER_INCOME: "Personal Income:Other Income",

  // GOVERNMENT_AND_NON_PROFIT
  GOVERNMENT_AND_NON_PROFIT_DONATIONS: "Charity & Donations",
  GOVERNMENT_AND_NON_PROFIT_GOVERNMENT_DEPARTMENTS_AND_AGENCIES: "Government",
  GOVERNMENT_AND_NON_PROFIT_TAX_PAYMENT: "Taxes",
  GOVERNMENT_AND_NON_PROFIT_OTHER_GOVERNMENT_AND_NON_PROFIT: "Charity & Donations",

  // GENERAL_SERVICES
  GENERAL_SERVICES_ACCOUNTING_AND_FINANCIAL_PLANNING: "Services:Accounting & Financial",
  GENERAL_SERVICES_AUTOMOTIVE: "Auto & Transport:Service & Parts",
  GENERAL_SERVICES_CHILDCARE: "Services:Childcare",
  GENERAL_SERVICES_CONSULTING_AND_LEGAL: "Services:Legal",
  GENERAL_SERVICES_EDUCATION: "Education",
  GENERAL_SERVICES_INSURANCE: "Bills & Utilities:Insurance",
  GENERAL_SERVICES_POSTAGE_AND_SHIPPING: "Services:Shipping",
  GENERAL_SERVICES_STORAGE: "Services:Storage",
  GENERAL_SERVICES_OTHER_GENERAL_SERVICES: "Services",

  // HOME_IMPROVEMENT
  HOME_IMPROVEMENT_FURNITURE: "Home:Furnishings",
  HOME_IMPROVEMENT_HARDWARE: "Home:Hardware",
  HOME_IMPROVEMENT_REPAIR_AND_MAINTENANCE: "Home:Repair & Maintenance",
  HOME_IMPROVEMENT_SECURITY: "Home:Security",
  HOME_IMPROVEMENT_OTHER_HOME_IMPROVEMENT: "Home",
};

// The canonical set of category names the app knows about, derived from the
// Plaid → MoneyApp mapping tables above. Exposed so category pickers can offer
// the full catalog (e.g. "Dining & Drinks:Restaurants", "Groceries") even for
// categories the user hasn't assigned to any transaction yet — otherwise a
// picker only lists previously-used names and common categories look "missing".
export const CATEGORY_CATALOG: string[] = [
  ...new Set([...Object.values(PRIMARY), ...Object.values(DETAILED)]),
].sort();

// Map a Plaid Personal Finance Category to a MoneyApp-style category name.
// Returns null when neither code is recognized — the caller can decide
// whether to store null or fall back to the raw code.
//
// `payee` is optional and enables merchant-specific overrides that Plaid's
// taxonomy gets wrong. Tesla Supercharger charges are the motivating case:
// Plaid tags EV charging as GENERAL_SERVICES_AUTOMOTIVE → "Service & Parts",
// but a Supercharge is fuel, not a repair. See TESLA override below.
export function mapPlaidCategory(
  primary: string | null | undefined,
  detailed?: string | null | undefined,
  payee?: string | null | undefined,
): string | null {
  const base =
    detailed && DETAILED[detailed]
      ? DETAILED[detailed]
      : primary && PRIMARY[primary]
      ? PRIMARY[primary]
      : null;

  // Merchant override: Tesla Supercharger charges arrive tagged as
  // GENERAL_SERVICES_AUTOMOTIVE ("Auto & Transport:Service & Parts") — EV
  // charging is fuel, so re-route to Gas & Fuel. A literal "Supercharger"
  // payee is fuel regardless of Plaid's code. For a bare "Tesla" payee we
  // only override the auto-service / generic-auto / generic-services buckets,
  // so a Tesla car payment ("Car Payment") or vehicle purchase ("Shopping")
  // is left untouched.
  if (payee) {
    const p = payee.toLowerCase();
    if (/superchar/.test(p)) return "Auto & Transport:Gas & Fuel";
    if (
      /\btesla\b/.test(p) &&
      (base === "Auto & Transport:Service & Parts" ||
        base === "Auto & Transport" ||
        base === "Services")
    ) {
      return "Auto & Transport:Gas & Fuel";
    }
  }

  return base;
}

// True when a stored category string still looks like Plaid's raw PFC
// primary format (all-caps with optional underscores), e.g. FOOD_AND_DRINK.
// Used by dedup/backfill code to tell "user-set" from "unmapped raw".
export function isRawPlaidCategory(s: string | null | undefined): boolean {
  if (!s) return false;
  return /^[A-Z][A-Z_]*$/.test(s);
}
