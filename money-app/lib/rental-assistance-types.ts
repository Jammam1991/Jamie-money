// Plain types + constants for the Rental Assistance page (no "use client" / "use server",
// so both server actions and client components can import it).
export const TRACKER_STATUSES = [
  "not_started", "researching", "applied", "waitlisted", "need_docs", "approved", "denied", "not_eligible",
] as const;
export type TrackerStatus = (typeof TRACKER_STATUSES)[number];

export const STATUS_LABEL: Record<TrackerStatus, string> = {
  not_started: "Not started",
  researching: "Looking into it",
  applied: "Applied",
  waitlisted: "On waitlist",
  need_docs: "Need more papers",
  approved: "Approved",
  denied: "Denied",
  not_eligible: "Not interested",
};

export type Fit = "strong" | "possible" | "long-shot";

export type Program = {
  id: string;
  name: string;
  level: "Federal" | "State" | "County" | "City" | "Nonprofit";
  category: string;
  summary: string;
  eligibility: string;
  fit: Fit;
  status: string;
  phone: string;
  website: string;
  applyHow: string;
  deadline: string;
  documents: string;
  notes?: string;
};

export type RightsTopic = {
  id: string;
  topic: string;
  plainEnglish: string;
  keyRules: string[];
  whatToDo: string;
  law: string;
  sourceUrl?: string;
  caution?: string;
};
