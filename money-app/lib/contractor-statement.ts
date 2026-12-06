import type { SupabaseClient } from "@supabase/supabase-js";
import { isContractLaborPath, isPayrollPath } from "./contractor-totals";
import { fetchAllRows } from "./supabase/fetch-all";

// Transaction ids per `in(...)` filter. Each payment carries 2-4 journal lines,
// so 200 ids stays comfortably inside one page of lines.
const TX_CHUNK = 200;

export type PaymentKind = "contract" | "payroll" | "other";

export type StatementPayment = {
  id: string;
  /** Plain YYYY-MM-DD. Never parsed with new Date() — that shifts Jan 1 back a year. */
  date: string;
  type: string | null;
  num: string | null;
  payee: string | null;
  memo: string | null;
  /** Parent transaction amount, positive when money went out. */
  amount: number;
  kind: PaymentKind;
  /** Expense accounts the money landed in, e.g. "Contract labor:Haik Sarkis". */
  categories: string[];
  /** Bank or card the money left from. */
  paidFrom: string | null;
  /** 1099-NEC Box 1 eligible share of this payment (lines under Contract labor). */
  contractLabor: number;
  /** W-2 wage share of this payment (lines under Payroll expenses). */
  payroll: number;
};

export type ContractorStatement = {
  id: string;
  name: string;
  businessName: string | null;
  email: string | null;
  phone: string | null;
  address: string | null;
  taxIdLast4: string | null;
  taxIdType: string | null;
  w9OnFile: boolean;
  paymentMethod: string | null;
  isActive: boolean;
  payments: StatementPayment[];
  contractLabor: number;
  payroll: number;
  /** Everything paid to this person in the window, whatever account it hit. */
  total: number;
};

export type StatementData = {
  contractors: ContractorStatement[];
  /**
   * Contract-labor and payroll money that is NOT tagged to anyone — mostly
   * `Contract labor:Admin` (Mario Castro / Gym Reinforcements). Surfaced rather
   * than dropped so the year's contractor cost on this page reconciles to the
   * P&L, and so a missing tag is visible instead of silent.
   */
  untagged: {
    payments: StatementPayment[];
    contractLabor: number;
    payroll: number;
    total: number;
  };
  /** Every year with contractor activity, newest first — drives the year picker. */
  years: number[];
};

type TxRow = {
  id: string;
  date: string;
  type: string | null;
  num: string | null;
  name: string | null;
  memo: string | null;
  amount: number;
  contractor_id: string | null;
};

type ContactRow = {
  name: string | null;
  email: string | null;
  phone: string | null;
  address: string | null;
};

type LineRow = {
  transaction_id: string;
  account_path: string | null;
  classification: string | null;
  debit: number;
  credit: number;
};

function chunk<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

function num(v: unknown): number {
  const n = Number(v ?? 0);
  return Number.isFinite(n) ? n : 0;
}

/** Year of a plain date string. Read off the string, never via new Date(). */
export function yearOf(ymd: string): number {
  return Number(ymd.slice(0, 4));
}

const TX_SELECT = "id, date, type, num, name, memo, amount, contractor_id";

/** Pages a transaction read that filters one column against a list of ids. */
async function fetchTransactionsIn(
  supabase: SupabaseClient,
  userId: string,
  column: "contractor_id" | "id",
  values: string[],
): Promise<TxRow[]> {
  const chunks = await Promise.all(
    chunk(values, TX_CHUNK).map((ids) =>
      fetchAllRows<TxRow>((from, to) =>
        supabase
          .from("business_transactions")
          .select(TX_SELECT)
          .eq("user_id", userId)
          .in(column, ids)
          .order("date", { ascending: false })
          .order("id")
          .range(from, to),
      ),
    ),
  );
  return chunks.flatMap((c) => c.data);
}

async function fetchLines(
  supabase: SupabaseClient,
  userId: string,
  txIds: string[],
): Promise<LineRow[]> {
  const chunks = await Promise.all(
    chunk(txIds, TX_CHUNK).map((ids) =>
      fetchAllRows<LineRow>((from, to) =>
        supabase
          .from("business_transaction_lines")
          .select("transaction_id, account_path, classification, debit, credit")
          .eq("user_id", userId)
          .in("transaction_id", ids)
          .order("line_order")
          .order("id")
          .range(from, to),
      ),
    ),
  );
  return chunks.flatMap((c) => c.data);
}

/** Every journal line that sits under Contract labor or Payroll expenses. */
async function fetchLaborLines(supabase: SupabaseClient, userId: string): Promise<LineRow[]> {
  const { data } = await fetchAllRows<LineRow>((from, to) =>
    supabase
      .from("business_transaction_lines")
      .select("transaction_id, account_path, classification, debit, credit")
      .eq("user_id", userId)
      .or("account_path.like.Contract labor%,account_path.like.Payroll expenses%")
      .order("id")
      .range(from, to),
  );
  return data;
}

/**
 * Turns one transaction's journal lines into the payment detail a CPA reads:
 * which expense account the money landed in, which bank or card it left from,
 * and how much of it is 1099-reportable.
 *
 * The contract/payroll split sums LINES (debit − credit), not the parent
 * amount, so a split entry contributes only its contract-labor leg and a
 * refund nets down instead of adding.
 */
function describe(tx: TxRow, lines: LineRow[]): StatementPayment {
  let contractLabor = 0;
  let payroll = 0;
  const categories: string[] = [];
  let paidFrom: string | null = null;
  let paidFromWeight = 0;

  for (const l of lines) {
    const path = l.account_path;
    const net = num(l.debit) - num(l.credit);
    if (isContractLaborPath(path)) {
      contractLabor += net;
      if (path && !categories.includes(path)) categories.push(path);
    } else if (isPayrollPath(path)) {
      payroll += net;
      if (path && !categories.includes(path)) categories.push(path);
    } else if (l.classification === "asset" || l.classification === "liability") {
      // The funding side of the entry. Biggest leg wins when a payment is
      // split across two accounts.
      if (path && Math.abs(net) >= paidFromWeight) {
        paidFrom = path;
        paidFromWeight = Math.abs(net);
      }
    } else if (path && !categories.includes(path)) {
      categories.push(path);
    }
  }

  const kind: PaymentKind = contractLabor !== 0 ? "contract" : payroll !== 0 ? "payroll" : "other";

  return {
    id: tx.id,
    date: tx.date,
    type: tx.type,
    num: tx.num,
    payee: tx.name,
    memo: tx.memo,
    amount: num(tx.amount),
    kind,
    categories,
    paidFrom,
    contractLabor,
    payroll,
  };
}

function sortPayments(a: StatementPayment, b: StatementPayment): number {
  if (a.date !== b.date) return a.date < b.date ? 1 : -1;
  return a.id < b.id ? 1 : -1;
}

/**
 * Everything the Contractors page, the printable statement and the CSV export
 * need for one year (or all years, when `year` is null).
 *
 * One loader for all three so the paper a CPA gets can never disagree with the
 * screen it was exported from.
 */
export async function getContractorStatements(
  supabase: SupabaseClient,
  userId: string,
  year: number | null,
): Promise<StatementData> {
  const inYear = (ymd: string) => year === null || yearOf(ymd) === year;

  const [{ data: contractorRows }, { data: employeeRows }] = await Promise.all([
    supabase
      .from("business_contractors")
      .select(
        "id, name, business_name, email, phone, address, tax_id_last4, tax_id_type, w9_on_file, payment_method, is_active",
      )
      .eq("user_id", userId)
      .order("name"),
    // The QBO import wrote everyone's email/phone/address to business_employees
    // and nothing to business_contractors, so contact details are read from
    // there by name when the contractor record has none of its own. A 1099-NEC
    // needs the recipient's address, so a blank here is not cosmetic.
    supabase.from("business_employees").select("name, email, phone, address").eq("user_id", userId),
  ]);
  const contractors = contractorRows ?? [];
  const ids = contractors.map((c) => c.id as string);

  const contactByName = new Map<string, ContactRow>();
  for (const e of (employeeRows ?? []) as ContactRow[]) {
    contactByName.set(String(e.name ?? "").trim().toLowerCase(), e);
  }

  // Tagged payments (any account) + every contract-labor / payroll line in the
  // books, so untagged labor money is still accounted for.
  const [taggedTx, laborLines] = await Promise.all([
    fetchTransactionsIn(supabase, userId, "contractor_id", ids),
    fetchLaborLines(supabase, userId),
  ]);

  const taggedIds = new Set(taggedTx.map((t) => t.id));
  const laborTxIds = [...new Set(laborLines.map((l) => l.transaction_id))].filter(
    (id) => !taggedIds.has(id),
  );
  const extraTx = await fetchTransactionsIn(supabase, userId, "id", laborTxIds);

  const allTx = [...taggedTx, ...extraTx];
  const yearsSeen = new Set<number>(allTx.map((t) => yearOf(t.date)));

  const windowTx = allTx.filter((t) => inYear(t.date));
  const linesByTx = new Map<string, LineRow[]>();
  for (const l of await fetchLines(supabase, userId, windowTx.map((t) => t.id))) {
    const bucket = linesByTx.get(l.transaction_id);
    if (bucket) bucket.push(l);
    else linesByTx.set(l.transaction_id, [l]);
  }

  const paymentsByContractor = new Map<string, StatementPayment[]>();
  const untaggedPayments: StatementPayment[] = [];

  for (const tx of windowTx) {
    const payment = describe(tx, linesByTx.get(tx.id) ?? []);
    if (tx.contractor_id) {
      const bucket = paymentsByContractor.get(tx.contractor_id);
      if (bucket) bucket.push(payment);
      else paymentsByContractor.set(tx.contractor_id, [payment]);
    } else {
      untaggedPayments.push(payment);
    }
  }

  const statements: ContractorStatement[] = contractors.map((c) => {
    const payments = (paymentsByContractor.get(c.id as string) ?? []).sort(sortPayments);
    const fallback = contactByName.get(String(c.name ?? "").trim().toLowerCase());
    const pick = (own: unknown, other: string | null | undefined): string | null => {
      const v = typeof own === "string" ? own.trim() : "";
      if (v) return v;
      const alt = (other ?? "").trim();
      return alt || null;
    };
    return {
      id: c.id as string,
      name: c.name as string,
      businessName: (c.business_name as string | null) ?? null,
      email: pick(c.email, fallback?.email),
      phone: pick(c.phone, fallback?.phone),
      address: pick(c.address, fallback?.address),
      taxIdLast4: (c.tax_id_last4 as string | null) ?? null,
      taxIdType: (c.tax_id_type as string | null) ?? null,
      w9OnFile: Boolean(c.w9_on_file),
      paymentMethod: (c.payment_method as string | null) ?? null,
      isActive: c.is_active !== false,
      payments,
      contractLabor: payments.reduce((s, p) => s + p.contractLabor, 0),
      payroll: payments.reduce((s, p) => s + p.payroll, 0),
      total: payments.reduce((s, p) => s + p.amount, 0),
    };
  });

  untaggedPayments.sort(sortPayments);

  return {
    contractors: statements,
    untagged: {
      payments: untaggedPayments,
      contractLabor: untaggedPayments.reduce((s, p) => s + p.contractLabor, 0),
      payroll: untaggedPayments.reduce((s, p) => s + p.payroll, 0),
      total: untaggedPayments.reduce((s, p) => s + p.amount, 0),
    },
    years: [...yearsSeen].sort((a, b) => b - a),
  };
}

function csvCell(v: string): string {
  // A leading =/+/-/@ makes Excel treat the cell as a formula, so those get a
  // quote prefix. Everything else only needs quoting when it holds a delimiter.
  const risky = /^[=+\-@]/.test(v);
  const body = risky ? `'${v}` : v;
  return /[",\r\n]/.test(body) ? `"${body.replace(/"/g, '""')}"` : body;
}

function money2(n: number): string {
  return n.toFixed(2);
}

/** "SSN ****1234" / "EIN ****1234" / "" — full TINs are never stored in plaintext. */
export function tinCell(last4: string | null, type: string | null): string {
  if (!last4) return "";
  const label = type === "ein" ? "EIN" : type === "ssn" ? "SSN" : "TIN";
  return `${label} ****${last4}`;
}

/**
 * One CSV row per payment — the shape a CPA can pivot. Untagged contract-labor
 * money rides along under "(not tagged to a person)" so the file totals to the
 * same number the P&L shows.
 */
export function statementToCsv(data: StatementData, year: number | null): string {
  const headers = [
    "Year",
    "Date",
    "Contractor",
    "Business name",
    "Tax ID",
    "W-9 on file",
    "Payment type",
    "Ref #",
    "Payee on statement",
    "Memo",
    "Category",
    "Paid from",
    "Amount",
    "1099 contract labor",
    "W-2 payroll",
  ];

  const rows: string[][] = [];
  const push = (label: string, s: ContractorStatement | null, p: StatementPayment) => {
    rows.push([
      String(yearOf(p.date)),
      p.date,
      label,
      s?.businessName ?? "",
      s ? tinCell(s.taxIdLast4, s.taxIdType) : "",
      s ? (s.w9OnFile ? "Yes" : "No") : "",
      p.type ?? "",
      p.num ?? "",
      p.payee ?? "",
      p.memo ?? "",
      p.categories.join(" + "),
      p.paidFrom ?? "",
      money2(p.amount),
      money2(p.contractLabor),
      money2(p.payroll),
    ]);
  };

  for (const s of data.contractors) {
    for (const p of s.payments) push(s.name, s, p);
  }
  for (const p of data.untagged.payments) push("(not tagged to a person)", null, p);

  rows.sort((a, b) => (a[1] === b[1] ? a[2].localeCompare(b[2]) : a[1].localeCompare(b[1])));

  const paid = data.contractors.reduce((s, c) => s + c.total, 0) + data.untagged.total;
  const contract =
    data.contractors.reduce((s, c) => s + c.contractLabor, 0) + data.untagged.contractLabor;
  const payroll = data.contractors.reduce((s, c) => s + c.payroll, 0) + data.untagged.payroll;

  rows.push([]);
  rows.push([
    year === null ? "All years" : String(year),
    "",
    "TOTAL",
    "",
    "",
    "",
    "",
    "",
    "",
    "",
    "",
    "",
    money2(paid),
    money2(contract),
    money2(payroll),
  ]);

  return [headers, ...rows].map((r) => r.map(csvCell).join(",")).join("\r\n");
}
