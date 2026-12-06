// Contracts (Projects › Contracts), Estate (Projects › Estate) and Health records
// (Projects › Health › Records) — shared by all three pages, their actions and the Claude
// routes. SQL: supabase/contracts.sql, supabase/estate.sql, supabase/health.sql.

export const CONTRACTS_BUCKET = "contracts";

/** Which page a document lives on. Estate and Health records reuse the Contracts tables, bucket and routes. */
export const CONTRACT_AREAS = ["contracts", "estate", "health"] as const;
export type ContractArea = (typeof CONTRACT_AREAS)[number];
export const isContractArea = (v: unknown): v is ContractArea => CONTRACT_AREAS.includes(v as ContractArea);
export const AREA_PATH: Record<ContractArea, string> = {
  contracts: "/projects/contracts", estate: "/projects/estate", health: "/projects/health/records",
};
/** What Claude calls one document on each page. */
export const AREA_NOUN: Record<ContractArea, string> = { contracts: "contract", estate: "estate document", health: "medical record" };

export const CONTRACT_SIDES = ["personal", "business", "jamie"] as const;
export type ContractSide = (typeof CONTRACT_SIDES)[number];
export const isContractSide = (v: unknown): v is ContractSide => CONTRACT_SIDES.includes(v as ContractSide);
export const SIDE_LABEL: Record<ContractSide, string> = { personal: "Personal", business: "Business", jamie: "Jamie" };

export const CONTRACT_KINDS = [
  "lease", "loan", "insurance", "employment", "service", "vendor", "purchase",
  "membership", "phone_internet", "legal", "partnership", "other",
] as const;
export const ESTATE_KINDS = [
  "estate_plan", "will", "trust", "power_of_attorney", "health_directive", "guardianship",
  "beneficiary", "life_insurance", "deed", "retirement", "lawyer_agreement", "other",
] as const;
export const HEALTH_KINDS = [
  "visit_summary", "lab_results", "imaging", "prescription", "medical_bill", "insurance_eob",
  "referral", "hospital", "vaccine", "health_history", "medical_form", "other",
] as const;
export type ContractKind = (typeof CONTRACT_KINDS)[number] | (typeof ESTATE_KINDS)[number] | (typeof HEALTH_KINDS)[number];
export const KINDS_FOR: Record<ContractArea, readonly ContractKind[]> = { contracts: CONTRACT_KINDS, estate: ESTATE_KINDS, health: HEALTH_KINDS };
export const isContractKind = (v: unknown, area: ContractArea = "contracts"): v is ContractKind =>
  KINDS_FOR[area].includes(v as ContractKind);
export const KIND_LABEL: Record<ContractKind, string> = {
  lease: "Lease / rental",
  loan: "Loan / credit",
  insurance: "Insurance",
  employment: "Job / contractor",
  service: "Service",
  vendor: "Vendor / supplier",
  purchase: "Purchase / sale",
  membership: "Membership / subscription",
  phone_internet: "Phone / internet / utilities",
  legal: "Legal / settlement",
  partnership: "Partnership / ownership",
  other: "Other",
  estate_plan: "Estate plan / overview",
  will: "Will",
  trust: "Trust",
  power_of_attorney: "Power of attorney (money)",
  health_directive: "Health care directive",
  guardianship: "Guardian for kids",
  beneficiary: "Beneficiary form",
  life_insurance: "Life insurance",
  deed: "Deed / title",
  retirement: "Retirement / 401(k)",
  lawyer_agreement: "Lawyer agreement",
  visit_summary: "Visit summary / notes",
  lab_results: "Lab / test results",
  imaging: "Scan / X-ray / MRI report",
  prescription: "Prescription / medicine list",
  medical_bill: "Medical bill / statement",
  insurance_eob: "Insurance card / statement (EOB)",
  referral: "Referral / letter",
  hospital: "Hospital / discharge papers",
  vaccine: "Vaccine record",
  health_history: "Health summary / history",
  medical_form: "Form",
};

export type ContractFile = { path: string; name: string; mime: string; size: number };

/** Claude's read of a contract. Every field is always present (empty when the contract doesn't say). */
export type ContractSummary = {
  title: string;
  kind: ContractKind;
  other_party: string;
  start_date: string;
  end_date: string;
  summary: string;
  key_points: string[];
  money: string[];
  important_dates: { date: string; what: string }[];
  you_must: string[];
  they_must: string[];
  how_to_get_out: string;
  auto_renews: string;
  watch_out: string[];
  /** Estate documents only: who's named for what (executor, trustee, guardian, agent...). */
  people?: { role: string; name: string }[];
  /** Estate documents only: who gets what. */
  who_gets_what?: string[];
};

export type SummaryStatus = "pending" | "working" | "done" | "failed";

export type ContractRow = {
  id: string;
  area: ContractArea;
  title: string;
  side: ContractSide;
  /** Health records only: whose record it is (free text, e.g. "Me" or a family member). */
  person: string | null;
  folder_id: string | null;
  kind: ContractKind;
  other_party: string | null;
  start_date: string | null;
  end_date: string | null;
  notes: string | null;
  files: ContractFile[];
  summary: ContractSummary | null;
  summary_status: SummaryStatus;
  summary_error: string | null;
  summarized_at: string | null;
  created_at: string;
  updated_at: string;
};
export const CONTRACT_COLUMNS =
  "id,area,title,side,person,folder_id,kind,other_party,start_date,end_date,notes,files,summary,summary_status,summary_error,summarized_at,created_at,updated_at";

/** A folder to organize contracts (supabase/contract-folders.sql). One level, no nesting. */
export type FolderRow = { id: string; name: string; created_at: string };
export const FOLDER_COLUMNS = "id,name,created_at";

export type QuestionRow = { id: string; contract_id: string; question: string; answer: string; created_at: string };
export const QUESTION_COLUMNS = "id,contract_id,question,answer,created_at";

/** Claude's side-by-side read of two contracts ("first" and "second" in the order picked). */
export type ContractComparison = {
  overview: string;
  rows: { topic: string; first: string; second: string; edge: "first" | "second" | "same" | "depends" }[];
  only_first: string[];
  only_second: string[];
  bottom_line: string;
  questions_to_ask: string[];
};

/** A question asked about several contracts at once, or a comparison of two (supabase/contract-chats.sql). */
export type ChatRow = {
  id: string;
  contract_ids: string[];
  kind: "ask" | "compare";
  question: string | null;
  answer: string | null;
  comparison: ContractComparison | null;
  created_at: string;
};
export const CHAT_COLUMNS = "id,contract_ids,kind,question,answer,comparison,created_at";
/** The same set of contracts, whatever order they were picked in. */
export const sameSet = (a: string[], b: string[]) =>
  a.length === b.length && [...a].sort().join() === [...b].sort().join();

// What Claude can read. Word files are turned into plain text on the server first.
export const DOCX_MIME = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
export const CONTRACT_MIMES = [
  "application/pdf", "image/jpeg", "image/png", "image/webp", "image/gif", "text/plain", DOCX_MIME,
] as const;
export const CONTRACT_ACCEPT = ".pdf,.jpg,.jpeg,.png,.webp,.gif,.txt,.docx,application/pdf,image/jpeg,image/png,image/webp,image/gif,text/plain";
/** Claude takes up to 32 MB per request; files travel base64 (one third bigger), so stay well under. */
export const MAX_TOTAL_BYTES = 20 * 1024 * 1024;
export const MAX_FILES = 20;
/** Asking about several contracts sends all their files in one request — keep under Claude's 32 MB. */
export const MAX_CHAT_BYTES = 22 * 1024 * 1024;
export const MAX_CHAT_CONTRACTS = 8;

/** The browser sometimes leaves `type` blank (e.g. .docx on some phones) — fall back to the extension. */
export function contractMime(name: string, type: string): string | null {
  if ((CONTRACT_MIMES as readonly string[]).includes(type)) return type;
  const ext = name.toLowerCase().split(".").pop() ?? "";
  const byExt: Record<string, string> = {
    pdf: "application/pdf", jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png",
    webp: "image/webp", gif: "image/gif", txt: "text/plain", docx: DOCX_MIME,
  };
  return byExt[ext] ?? null;
}

export const MIME_EXT: Record<string, string> = {
  "application/pdf": "pdf", "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp",
  "image/gif": "gif", "text/plain": "txt", [DOCX_MIME]: "docx",
};

// ── Reading marks on Claude's summary (supabase/contract-reading-marks.sql) ──
// Chris asked 11/29/2026: mark where he stopped reading, highlight lines, and tag lines
// with a question to follow up on. A line is found again by its section and exact text,
// so a fresh read that rewords a line leaves its mark behind (follow-ups still list it).

/** One line of Claude's summary: which section it's in and its exact words. */
export type MarkSpot = { section: string; text: string };
export type ReadingMark = MarkSpot & { highlight?: boolean; follow_up?: boolean; note?: string; at: string };
export type ReadingMarks = { stop: (MarkSpot & { at: string }) | null; marks: ReadingMark[] };
export const NO_MARKS: ReadingMarks = { stop: null, marks: [] };
export const MAX_MARK_TEXT = 4000;
const MAX_MARKS = 300;

/** The same line, as a lookup key. */
export const spotKey = (sp: MarkSpot) => `${sp.section}\u0000${sp.text.slice(0, MAX_MARK_TEXT)}`;

/** Whatever was stored (or sent from the page), as clean marks: bad entries dropped, sizes capped. */
export function cleanReadingMarks(raw: unknown): ReadingMarks {
  const obj = (v: unknown) => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
  const str = (v: unknown, max: number) => (typeof v === "string" ? v.slice(0, max) : "");
  const when = (v: unknown) => (typeof v === "string" && !Number.isNaN(Date.parse(v)) ? v : new Date().toISOString());
  const spot = (v: unknown): (MarkSpot & { at: string }) | null => {
    const o = obj(v);
    const section = str(o?.section, 40), text = str(o?.text, MAX_MARK_TEXT);
    return o && section && text ? { section, text, at: when(o.at) } : null;
  };
  const r = obj(raw);
  const seen = new Set<string>();
  const marks: ReadingMark[] = [];
  for (const v of Array.isArray(r?.marks) ? r.marks : []) {
    const sp = spot(v);
    const o = obj(v)!;
    if (!sp || seen.has(spotKey(sp))) continue;
    const m: ReadingMark = { ...sp };
    if (o.highlight === true) m.highlight = true;
    if (o.follow_up === true) {
      m.follow_up = true;
      const note = str(o.note, 1000).trim();
      if (note) m.note = note;
    }
    if (!m.highlight && !m.follow_up) continue;
    seen.add(spotKey(sp));
    marks.push(m);
    if (marks.length >= MAX_MARKS) break;
  }
  return { stop: spot(r?.stop), marks };
}

// ── Lines of a summary, for finding marks again (the page, its list and the Today card) ──

export const personText = (p: { role: string; name: string }) => `${p.role} — ${p.name}`;
export const dateText = (d: { date: string; what: string }) => `${d.date} — ${d.what}`;

// A period after these isn't the end of a sentence ("John H. Morkos", "Dr. Lee", "e.g. the house").
const NO_SPLIT_AFTER = /(?:^|[\s(])(?:[A-Z]|Mr|Mrs|Ms|Dr|Jr|Sr|St|No|Inc|Co|Corp|Ltd|LLC|vs|etc|e\.g|i\.e|U\.S|approx)\.$/i;
/** A paragraph cut into sentences, so each one can be bookmarked on its own. */
export function sentences(text: string): string[] {
  const out: string[] = [];
  const re = /[.!?]["'”’)\]]*\s+(?=["'“‘(\[]?[A-Z0-9])/g;
  let start = 0;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    if (NO_SPLIT_AFTER.test(text.slice(start, m.index + 1))) continue;
    out.push(text.slice(start, m.index + m[0].length).trim());
    start = m.index + m[0].length;
  }
  out.push(text.slice(start).trim());
  return out.filter(Boolean);
}

/** Every markable line of a summary, top to bottom, exactly as the page shows them. */
export function summaryLines(s: ContractSummary): MarkSpot[] {
  const out: MarkSpot[] = [];
  const list = <T,>(a: T[] | undefined) => (Array.isArray(a) ? a : []);
  const add = (section: string, texts: string[]) => texts.forEach((text) => { if (text) out.push({ section, text }); });
  add("summary", s.summary ? sentences(s.summary) : []);
  add("key_points", list(s.key_points));
  add("people", list(s.people).map(personText));
  add("who_gets_what", list(s.who_gets_what));
  add("money", list(s.money));
  add("important_dates", list(s.important_dates).map(dateText));
  add("you_must", list(s.you_must));
  add("they_must", list(s.they_must));
  add("how_to_get_out", s.how_to_get_out ? sentences(s.how_to_get_out) : []);
  add("auto_renews", s.auto_renews ? sentences(s.auto_renews) : []);
  add("watch_out", list(s.watch_out));
  return out;
}

type HasSummary = { summary: ContractSummary | null };

/** The bookmark, if its line is still in Claude's current read (a newer read can reword it away). */
export function liveStop(c: HasSummary, rm: ReadingMarks | null | undefined): MarkSpot | null {
  const st = rm?.stop;
  return st && c.summary && summaryLines(c.summary).some((sp) => spotKey(sp) === spotKey(st)) ? st : null;
}

/** The lines of a document's current read, top to bottom, whose marks pass `pick`. */
export function markedLines(c: HasSummary, rm: ReadingMarks | null | undefined, pick: (m: ReadingMark) => boolean): MarkSpot[] {
  const keys = new Set((rm?.marks ?? []).filter(pick).map(spotKey));
  if (!keys.size || !c.summary) return [];
  return summaryLines(c.summary).filter((sp) => keys.has(spotKey(sp)));
}

/** The first of those lines, or null. */
export const firstMarkedLine = (c: HasSummary, rm: ReadingMarks | null | undefined, pick: (m: ReadingMark) => boolean): MarkSpot | null =>
  markedLines(c, rm, pick)[0] ?? null;
