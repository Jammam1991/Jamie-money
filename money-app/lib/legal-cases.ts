// Shared types + labels for Projects › Lawyers & Cases (supabase/legal_cases.sql).

export type CaseStatus = "not_started" | "active" | "waiting" | "on_hold" | "closed";
export type LawyerStatus = "considering" | "consulted" | "hired" | "done" | "declined";
export type LogKind = "call_out" | "call_in" | "voicemail" | "email" | "text" | "meeting" | "court" | "document" | "payment" | "note";

export type CaseRow = {
  id: string;
  title: string;
  status: CaseStatus;
  case_number: string | null;
  court: string | null;
  other_side: string | null;
  next_date: string | null;
  next_what: string | null;
  notes: string | null;
  project_id: string | null;
  sort_order: number;
  created_at: string;
};

export type LawyerRow = {
  id: string;
  name: string;
  firm: string | null;
  specialty: string | null;
  status: LawyerStatus;
  phone: string | null;
  email: string | null;
  website: string | null;
  address: string | null;
  rate: string | null;
  retainer: number | null;
  notes: string | null;
  case_ids: string[];
  created_at: string;
};

export type LogRow = {
  id: string;
  case_id: string | null;
  lawyer_id: string | null;
  kind: LogKind;
  happened_on: string;
  happened_time: string | null;
  minutes: number | null;
  summary: string;
  details: string | null;
  amount: number | null;
  created_at: string;
};

export const CASE_COLUMNS = "id,title,status,case_number,court,other_side,next_date,next_what,notes,project_id,sort_order,created_at";
export const LAWYER_COLUMNS = "id,name,firm,specialty,status,phone,email,website,address,rate,retainer,notes,case_ids,created_at";
export const LOG_COLUMNS = "id,case_id,lawyer_id,kind,happened_on,happened_time,minutes,summary,details,amount,created_at";

export const CASE_STATUS_LABEL: Record<CaseStatus, string> = {
  not_started: "Not started yet",
  active: "Active",
  waiting: "Waiting on someone",
  on_hold: "On hold",
  closed: "Closed",
};

export const LAWYER_STATUS_LABEL: Record<LawyerStatus, string> = {
  considering: "Thinking about",
  consulted: "Talked to",
  hired: "Hired",
  done: "Finished with",
  declined: "Said no",
};

export const LOG_KIND_LABEL: Record<LogKind, string> = {
  call_out: "I called them",
  call_in: "They called me",
  voicemail: "Left a voicemail",
  email: "Email",
  text: "Text",
  meeting: "Meeting",
  court: "Court date",
  document: "Sent / got papers",
  payment: "Paid a bill",
  note: "Note",
};

/** The case a reminder lives under on the Projects page. */
export const caseProjectName = (title: string) => `Legal: ${title}`;

export const isCaseStatus = (v: unknown): v is CaseStatus => typeof v === "string" && v in CASE_STATUS_LABEL;
export const isLawyerStatus = (v: unknown): v is LawyerStatus => typeof v === "string" && v in LAWYER_STATUS_LABEL;
export const isLogKind = (v: unknown): v is LogKind => typeof v === "string" && v in LOG_KIND_LABEL;

/** "(310) 555-1212" → "tel:+13105551212" style link, or null when there's no number in it. */
export function telHref(phone: string | null): string | null {
  const digits = (phone ?? "").replace(/[^\d+]/g, "");
  return digits.replace(/\D/g, "").length >= 7 ? `tel:${digits}` : null;
}
