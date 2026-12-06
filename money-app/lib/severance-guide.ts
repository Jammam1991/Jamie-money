// Plain-English digest of the Comerica severance packet (13 PDFs in
// ~/Documents/Finances/Comerica Severance, read 10/06/2026). Everything here is
// a fixed fact from those papers; live numbers (401k loans, to-dos) are read
// from the database by the page.

export const SEVERANCE_PROJECT_NAME = "Comerica Severance";

export const SEPARATION_DATE = "2026-10-23";

export const KEY_NUMBERS = [
  { label: "Severance (before tax)", value: "$73,859.09", sub: "33 weeks of pay, one lump sum. Plus ~$4,364 for 78 hours of PTO" },
  { label: "Take-home, rough guess", value: "≈ $67,000", sub: "You're exempt, so only Social Security, Medicare and CA SDI come out (about 9%)" },
  { label: "Free health insurance", value: "3 months", sub: "COBRA medical, if you enroll" },
  { label: "Free career coaching", value: "3 months", sub: "Right Management" },
];

export type KeyDate = { date: string; title: string; note: string; big?: boolean };

export const KEY_DATES: KeyDate[] = [
  { date: "2026-09-08", title: "Decision window opened", note: "45 days to read and decide." },
  { date: "2026-10-23", title: "Last day + sign \"Accept\"", note: "Sign on this day, not before. Insurance ends tonight.", big: true },
  { date: "2026-10-24", title: "File for unemployment", note: "Earliest day California will take it." },
  { date: "2026-10-30", title: "Take-back window ends", note: "You have 7 days after signing to change your mind in writing." },
  { date: "2026-11-02", title: "COBRA sign-up opens online", note: "About a week after you leave, at cobra.ehr.com." },
  { date: "2026-11-13", title: "No COBRA packet yet? Call", note: "877-292-6272." },
  { date: "2026-11-22", title: "Portal closes · 401(k) moves allowed", note: "Download your signed copy before this." },
  { date: "2026-11-23", title: "Life insurance deadline", note: "Last day to convert it to your own policy." },
  { date: "2026-11-29", title: "Severance should have landed", note: "Within 30 days after the agreement takes effect." },
  { date: "2026-12-22", title: "COBRA sign-up deadline", note: "Miss it and you lose the free months for good.", big: true },
  { date: "2027-01-21", title: "90-day cutoffs", note: "FSA claims, free counseling (EAP) ends, last day to start career coaching. Pension letter arrives about now." },
  { date: "2027-01-31", title: "Covered California sign-up closes", note: "Your backup if COBRA gets too pricey." },
  { date: "2027-03-15", title: "Possible 2026 bonus", note: "Paid in 2027, only if you're eligible." },
];

export type Section = {
  key: string;
  title: string;
  oneLine: string;
  points: string[];
  source: string;
};

export const SECTIONS: Section[] = [
  {
    key: "money",
    title: "Money you'll get",
    oneLine: "One lump sum of $73,859.09 before tax, plus your normal pay through Oct 23 and any unused vacation time.",
    points: [
      "Severance = 33 weeks of your $116,384 salary ($2,238 a week). 8 years of service counted from your 06/17/2019 hire date.",
      "You're set to exempt from federal and California income-tax withholding, so only Social Security (6.2%), Medicare (1.45%) and CA SDI (about 1.3%) come out. Expect roughly $67,000 to land.",
      "Exempt means nothing is held back now — not that it's tax-free. The income tax is still owed when you file for 2026, so set some aside.",
      "Nothing else comes out of it: no 401(k), no health insurance, no FSA.",
      "It goes to your current direct deposit within 30 days after the agreement takes effect (around Nov 29, 2026). If any account is set to a percent, they mail a paper check instead.",
      "Your last paycheck includes pay through Oct 23 and unused vacation (PTO): 78 hours × $55.95 = about $4,364 before tax (about $3,970 after). Unused sick, floating holiday and volunteer hours are not paid.",
      "Severance + PTO together: about $78,224 before tax, about $71,200 after.",
      "If you're eligible: any unpaid retention bonus (within 30 days) and a partial 2026 bonus (paid in 2027).",
    ],
    source: "Severance Agreement, Employee Demographics, FAQs",
  },
  {
    key: "signing",
    title: "Signing — the rules",
    oneLine: "Sign \"Accept\" on Oct 23 exactly. Earlier ends your paycheck early; not signing means no severance.",
    points: [
      "Two steps in the portal: (1) agree to use an e-signature — any time; (2) Accept or Decline — do this on Oct 23.",
      "If you click Accept early, that day becomes your last day and your pay stops.",
      "You get 7 days after signing to change your mind (by Oct 30), in writing to Sara Hiipakka, HR.",
      "Start a job outside Fifth Third before Oct 23? You must sign early — that day becomes your last day.",
      "Take a job at Fifth Third and you lose the severance (or may have to pay some back if rehired later).",
      "No non-compete: you can work for any bank or competitor.",
      "What you give up: the right to sue Comerica/Fifth Third over your job. Any dispute goes to private arbitration, not a court. They recommend talking to a lawyer first.",
      "What you promise: give back their stuff, keep their customer info private, don't badmouth them to customers, help if they need you for a legal matter.",
    ],
    source: "Severance Agreement, Severance Summary Sheet, FAQs",
  },
  {
    key: "health",
    title: "Health insurance",
    oneLine: "Coverage ends Oct 23. Sign up for COBRA and Comerica pays your medical for 3 months.",
    points: [
      "Medical, dental and vision all end on Oct 23.",
      "COBRA lets you keep the same plan. Comerica pays the medical part for 3 months (about Nov 2026 – Jan 2027) — only if you enroll by the deadline.",
      "Enroll online at cobra.ehr.com about a week after you leave, or by the mailed packet. Deadline: Dec 22, 2026. Coverage is back-dated, so no gap once you enroll.",
      "After the free months, you pay full price: medical about $737–$814 a month just for you. Dental ($30–$37) and vision ($13) are never free.",
      "COBRA can last up to 18 months. Covered California may be cheaper once you have no job income — compare before Jan 31, 2027.",
      "HSA (HealthEquity): money stays yours, but monthly fees start after you leave.",
      "FSA: you have 90 days (to Jan 21, 2027) to send in receipts for things before Oct 23. Leftover money is lost.",
      "Free counseling line (EAP) keeps working for 90 days: 855-227-2269, web ID COMERICA.",
      "The Medi-Cal HIPP notice only matters if you qualify for Medi-Cal. Most people can ignore it.",
    ],
    source: "COBRA Quick Guide, Separation Packet, Post-Employment Timeline, HIPP notice",
  },
  {
    key: "retirement",
    title: "401(k), loans & pension",
    oneLine: "Your retirement money stays yours. The big risk is the 401(k) loans — payroll stops paying them.",
    points: [
      "401(k) loans: after Oct 23 you must pay them yourself (bank transfer or check), on the same schedule, or pay them off. Miss 3 payments and the whole balance counts as income — taxed, plus a 10% penalty.",
      "Don't roll the 401(k) to an IRA while a loan is open — that also turns the loan into taxable income.",
      "You can leave the 401(k) at Fidelity (balance is over $7,000) and keep choosing investments. No moves until 30 days after you leave (Nov 22).",
      "Cashing out = 20% tax held back plus a 10% penalty if you're under 59½. Usually a bad deal.",
      "Pension: you're vested (fully yours). It's an account-balance plan (about $26.7k on 07/31/2026). A letter comes about 90 days after you leave. Later you choose monthly payments or a lump sum.",
      "Register at comerica.com/hr with a personal email to see the pension after you leave.",
      "Stock purchase plan (ESPP): turns into a normal Fidelity brokerage account. Nothing you have to do.",
    ],
    source: "401(k) SPD, Pension SPD, Separation Packet, Post-Employment Timeline",
  },
  {
    key: "disability",
    title: "If you need disability before Oct 23",
    oneLine: "A leave that's still going on Oct 23 can cost you the severance. Sick days are safe; anything bigger, get HR's OK in writing first.",
    points: [
      "The rule (Severance Plan, Section III(A)(4)): if you're on a leave when your job ends, you only get severance if it's a sickness/disability leave under 6 months that qualifies for Comerica's short-term disability (Lincoln), your doctor releases you, AND you're back at work in time. A federal family/medical leave (FMLA) also counts only if you return.",
      "Still out on leave on Oct 23 = you never \"returned to work,\" so the rule says no severance — unless Comerica's head of HR approves it in writing BEFORE the leave starts.",
      "Missing work without approved time off can count as an attendance problem, which also ends severance.",
      "Safe: a few sick days (not a formal leave). Unused sick hours aren't paid out anyway, so use them first.",
      "If you must go on leave before Oct 23: file with Lincoln (the rule names Comerica's short-term disability), and get HR's written OK first. State disability alone may not meet the rule.",
      "On leave, 401(k) loan payments stop coming out of your pay — pay them yourself right away.",
      "Disability that starts after Oct 23 doesn't touch severance. File with California State Disability (SDI) then. You can't get SDI and unemployment for the same weeks.",
      "If HR won't put it in writing, talk to an employment lawyer before signing — the agreement gives up disability and FMLA claims.",
    ],
    source: "Severance Pay Plan §III(A)(4) and §III(A)(3)(b)(1), FAQs, 401(k) SPD",
  },
  {
    key: "insurance",
    title: "Life & disability insurance",
    oneLine: "Work life insurance and disability end Oct 23. You can turn life insurance into your own policy within 31 days.",
    points: [
      "Basic and optional life insurance end Oct 23. Lincoln mails forms in 7–14 business days. Deadline to convert: Nov 23, 2026. Lincoln: 800-423-2765, option 1 then 2.",
      "Short- and long-term disability coverage end Oct 23.",
      "Accident, critical illness and hospital plans can continue — you'll just pay Lincoln directly (877-305-3736).",
      "Group legal plan ends Oct 23.",
    ],
    source: "Separation Packet",
  },
  {
    key: "unemployment",
    title: "Unemployment",
    oneLine: "File with California EDD on or after Oct 24 — not before, or it gets rejected.",
    points: [
      "Employer to list: Comerica Management Company, FEIN 38-3317682.",
      "Keep the California Change Notice — it's the official paper saying you were laid off on Oct 23.",
      "California usually doesn't cut unemployment because of severance, but EDD makes the final call. Unemployment pay is taxable.",
    ],
    source: "FAQs, California Change Notice, Severance Summary Sheet",
  },
  {
    key: "career",
    title: "Job search help",
    oneLine: "3 months of free career coaching from Right Management, starting after you sign.",
    points: [
      "Includes a personal coach, resume review, LinkedIn help, interview practice and a job board.",
      "They contact you within 7 business days of signing, using your portal email and the phone number in ADP.",
      "Must start within 90 days of leaving (by Jan 21, 2027). You can pause it up to 90 days.",
      "Contact: 866-319-1690 · getstarted@right.com · right.com/get-started",
    ],
    source: "Outplacement Overview, FAQs",
  },
  {
    key: "other",
    title: "Odds and ends",
    oneLine: "Return their stuff, update your address, and know where to get your W-2.",
    points: [
      "Return by Oct 23: laptop, power cord, badge, keys, parking card, any company credit card. Severance isn't paid until they have it.",
      "Your work computer shuts off at the end of Oct 23.",
      "Update home address and personal email in MyADP now — COBRA, W-2, life insurance and pension letters all mail there.",
      "MyADP stays open after you leave (pay stubs, W-2). User ID: first initial + last name + @comerica.",
      "W-2 and 1095-C mail in late January 2027. California may want the 1095-C with your state return.",
      "Job verifications go through The Work Number (Comerica code 14369).",
      "Tuition payback is waived for you under the agreement.",
      "Your Comerica checking account keeps its no-fee perk.",
    ],
    source: "Separation Packet, Severance Agreement, Summary Sheet",
  },
];

export const CONTACTS: { who: string; what: string; how: string }[] = [
  { who: "Tanya Allen", what: "Your HR consultant", how: "EmployeeRelations_Mail@comerica.com" },
  { who: "Colleague Connect", what: "Pay, PTO, severance payment, pension", how: "855-371-8100 (option 2 = benefits/pension)" },
  { who: "BenefitConnect COBRA", what: "Health insurance after you leave", how: "877-292-6272 · cobra.ehr.com" },
  { who: "Fidelity", what: "401(k) and 401(k) loans", how: "800-835-5095 · netbenefits.com" },
  { who: "Fidelity Stock Plan", what: "ESPP shares", how: "800-544-9354" },
  { who: "Lincoln Financial", what: "Convert life insurance", how: "800-423-2765 (opt 1, then 2)" },
  { who: "Lincoln Financial", what: "Accident / critical illness / hospital", how: "877-305-3736" },
  { who: "ComPsych (EAP)", what: "Free counseling, 90 days", how: "855-227-2269 · web ID COMERICA" },
  { who: "Right Management", what: "Career coaching", how: "866-319-1690 · getstarted@right.com" },
  { who: "The Work Number", what: "Job / income verification", how: "866-604-6572 · employer code 14369" },
  { who: "Sara Hiipakka", what: "Where a take-back letter goes (only if you change your mind)", how: "36455 Corporate Dr, MC7522, Farmington Hills, MI 48331" },
];

export const DOCUMENTS: { name: string; what: string }[] = [
  { name: "General Release and Severance Agreement", what: "The contract you sign. Pay amount, what you give up, the 7-day take-back." },
  { name: "Severance Summary Sheet", what: "One page: the dates and what to sign when." },
  { name: "Employee Demographics", what: "Your numbers: salary, 33 weeks, 3 months COBRA, 3 months coaching." },
  { name: "Post-Employment Timeline", what: "Each benefit and its deadline after Oct 23." },
  { name: "View My Severance-Related Separation Packet", what: "The full rulebook for every benefit, with phone numbers." },
  { name: "Severance-Related Benefits FAQs", what: "Questions and answers — payment timing, unemployment, leave rules." },
  { name: "Comerica Severance Pay Plan (SPD)", what: "The official plan the agreement is based on." },
  { name: "COBRA Quick Guide", what: "How to enroll and the monthly prices." },
  { name: "401(k) Summary Plan Description", what: "401(k) and loan rules." },
  { name: "Pension Plan SPD", what: "How your pension account grows and pays out." },
  { name: "Outplacement Overview", what: "What Right Management's coaching includes." },
  { name: "California Change Notice", what: "State form saying you were laid off Oct 23. Keep for unemployment. Has your SSN — store safely." },
  { name: "HIPP Program notice", what: "Medi-Cal help with premiums. Only if you qualify for Medi-Cal." },
];

/** Which "when" bucket a to-do's due date falls in. */
export const PHASES = [
  { key: "before", title: "Before you sign", sub: "Now – Oct 22, 2026", until: "2026-10-22" },
  { key: "sign", title: "Sign day", sub: "Oct 23, 2026", until: "2026-10-23" },
  { key: "month", title: "First month after", sub: "Oct 24 – Nov 30, 2026", until: "2026-11-30" },
  { key: "later", title: "Later", sub: "Dec 2026 – 2027", until: "9999-12-31" },
] as const;

export function phaseOf(due: string | null): (typeof PHASES)[number]["key"] {
  if (!due) return "before";
  return PHASES.find((p) => due <= p.until)!.key;
}
