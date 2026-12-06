// Plain types + constants for the Free Legal Help page (no "use client" / "use server",
// so both server actions and client components can import it).

/** Whose list a tracker row belongs to. Chris tracks his own search and helps Jamie with Jamie's. */
export const LEGAL_PEOPLE = ["chris", "jamie"] as const;
export type LegalPerson = (typeof LEGAL_PEOPLE)[number];
export const PERSON_LABEL: Record<LegalPerson, string> = { chris: "Chris", jamie: "Jamie" };

export const LEGAL_STATUSES = [
  "not_started", "researching", "called", "appointment", "waitlisted", "need_docs", "helping", "turned_down", "not_interested",
] as const;
export type LegalStatus = (typeof LEGAL_STATUSES)[number];

export const LEGAL_STATUS_LABEL: Record<LegalStatus, string> = {
  not_started: "Not started",
  researching: "Looking into it",
  called: "Called / left message",
  appointment: "Appointment set",
  waitlisted: "On waitlist",
  need_docs: "Need more papers",
  helping: "They're helping",
  turned_down: "Turned down",
  not_interested: "Not interested",
};

/** Statuses where nothing is left to follow up on. */
export const LEGAL_CLOSED: LegalStatus[] = ["helping", "turned_down", "not_interested"];

export type Fit = "strong" | "possible" | "long-shot";

export type LegalKind = "Legal aid" | "Court help" | "Law school" | "Lawyer referral" | "Mediation" | "Online" | "Safety";

/** A free or low-cost place to get help. */
export type LegalProgram = {
  id: string;
  name: string;
  kind: LegalKind;
  summary: string;
  whoQualifies: string;
  whatTheyDo: string;
  fit: Fit;
  phone: string;
  website: string;
  applyHow: string;
  bring: string;
  notes?: string;
};

/** A legal plan or paid service you can buy. */
export type LegalPlan = {
  id: string;
  name: string;
  kind: "Legal plan" | "Online divorce service" | "Lawyer discount";
  cost: string;
  howToGet: string;
  waitPeriod: string;
  uncontested: string;
  contested: string;
  alsoCovers: string;
  excluded: string;
  bothSpouses: string;
  verdict: string;
  verdictTone: "good" | "maybe" | "skip";
  phone: string;
  website: string;
};

/** A "Get ready" section. Checkable sections save a tick per item per person. */
export type PrepSection = { id: string; title: string; intro?: string; items: string[]; checkable?: boolean };

/** Side-by-side facts for the "uncontested vs contested" explainer. */
export type DivorceRoute = { id: string; name: string; what: string; cost: string; time: string; goodWhen: string };

export type KeyFact = { label: string; value: string; link?: string };
