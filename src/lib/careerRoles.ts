// ── Investigator careers: the library behind the Career page ─────────────────
// Chris, 2026-12-05: "for the career page, let's make this very thorough… His
// main focus is for an investigator type role, and I think there should be a
// toggle that gives him an option to put priority one, priority two, priority
// three etc."
//
// Every kind of investigator job worth weighing from Glendale, written for
// California: what the day is, who hires, rough LA-area pay, what it takes, the
// license or certificate that matters, and a step-by-step way in. Plus the
// certificates, skills, interview questions and job boards those roles share.
//
// Pay is a rough LA-area range from public postings, not a promise — the page
// says so wherever it shows one. Licensing rules are California's (BSIS for
// private investigators and guard cards); the page links to the source.
//
// Import-free, so the server page and the browser share it.

export type RoleTrack = "private" | "company" | "government" | "police";
/** How soon he could be doing the job, roughly. */
export type RoleSpeed = "now" | "months" | "year" | "years";

export type BoardId =
  | "indeed"
  | "linkedin"
  | "google"
  | "ziprecruiter"
  | "usajobs"
  | "calcareers"
  | "lacounty"
  | "clearancejobs";

export type RoleStep = { id: string; text: string; detail?: string };

export type InvestigatorRole = {
  id: string;
  name: string;
  /** Fits a header line. */
  short: string;
  emoji: string;
  track: RoleTrack;
  /** What it is, in one sentence. */
  oneLine: string;
  /** A day in the job, in order. */
  day: string[];
  /** Who hires for it around LA. */
  employers: string[];
  /** Rough LA-area yearly pay. */
  pay: { low: number; high: number; note?: string };
  speed: RoleSpeed;
  /** The one line on how fast he could start, and why. */
  startNote: string;
  /** What a posting usually asks for. */
  needs: string[];
  /** The license question, answered for California. */
  license: string;
  /** Certificate ids (CERTS) that help most. */
  certs: string[];
  /** Skill ids (SKILLS) that matter most. */
  skills: string[];
  /** The way in, oldest step first. Ids are stable — progress is saved by id. */
  steps: RoleStep[];
  /** Job titles to search for. The first is the main one. */
  searchTerms: string[];
  boards: BoardId[];
  /** Words to get onto a resume aimed at this role. */
  resumeWords: string[];
  /** Questions this kind of interview tends to ask, on top of the shared ones. */
  interview: string[];
  /** Where it leads. */
  ladder: string[];
  goodFit: string[];
  watchOut: string[];
};

export const TRACKS: Record<RoleTrack, { label: string; emoji: string }> = {
  private: { label: "Private", emoji: "🔎" },
  company: { label: "Company", emoji: "🏢" },
  government: { label: "Government", emoji: "🏛️" },
  police: { label: "Law enforcement", emoji: "🚔" },
};

export const SPEEDS: Record<RoleSpeed, { label: string; short: string; order: number }> = {
  now: { label: "Could start now", short: "Start now", order: 0 },
  months: { label: "A few months away", short: "Months", order: 1 },
  year: { label: "About a year away", short: "~1 year", order: 2 },
  years: { label: "A few years away", short: "Years", order: 3 },
};

const s = (role: string, texts: ([string] | [string, string])[]): RoleStep[] =>
  texts.map(([text, detail], i) => ({ id: `${role}:${i + 1}`, text, ...(detail ? { detail } : {}) }));

export const ROLES: InvestigatorRole[] = [
  {
    id: "insurance-siu",
    short: "Insurance SIU",
    name: "Insurance fraud investigator (SIU)",
    emoji: "🕵️",
    track: "company",
    oneLine:
      "Works in an insurance company's Special Investigations Unit, digging into claims that look staged, padded or false.",
    day: [
      "Pick up claims the adjusters flagged — a car crash that doesn't add up, an injury that looks exaggerated.",
      "Pull records: the claim file, medical bills, prior claims, social media, public records.",
      "Take recorded statements from the people involved, sometimes in person.",
      "Send out surveillance when it's needed and review what comes back.",
      "Write the case up and decide: pay it, deny it, or refer it to the California Department of Insurance.",
    ],
    employers: [
      "Big insurers with LA offices: State Farm, Allstate, Farmers, Mercury, GEICO, Progressive, Travelers, Liberty Mutual",
      "Workers' comp insurers, including State Fund (California's own)",
      "Third-party claims companies that handle claims for insurers",
    ],
    pay: { low: 65000, high: 110000, note: "Senior and field SIU roles pay at the top end, often with a company car" },
    speed: "year",
    startNote:
      "Most postings want 1–3 years of claims or investigation work first. Claims trainee or surveillance jobs are the usual way in.",
    needs: [
      "Experience in claims, investigations, law enforcement or a PI agency (often 2+ years)",
      "Strong written reports and recorded statements",
      "Valid driver's license and a clean driving record (field roles)",
      "Comfort with databases, Excel and case-management software",
      "A bachelor's degree is preferred by some, but experience often stands in",
    ],
    license:
      "Not needed when you investigate claims for your own employer. California requires every insurer to run a fraud unit, which is why there are so many of these jobs.",
    certs: ["cifi", "cfe", "pi-license"],
    skills: ["report-writing", "interviewing", "records", "osint", "money", "law"],
    steps: s("insurance-siu", [
      ["Learn the common fraud schemes", "Staged crashes, padded medical bills, fake injuries, inflated theft claims. Free articles from IASIU and the Coalition Against Insurance Fraud are a good start."],
      ["Get in the door: claims trainee or surveillance investigator", "Both teach you how claims work and put SIU people in your network."],
      ["Build 1–2 years of claims or investigation experience", "Volunteer for any fraud referral that comes across your desk."],
      ["Take free or low-cost fraud training", "IASIU and ACFE both run webinars; put them on your resume."],
      ["Apply for SIU investigator roles at the big insurers", "Search 'SIU investigator' and 'special investigator' — insurers use both."],
      ["Once you're in, work toward CIFI or CFE"],
    ]),
    searchTerms: ["SIU investigator", "insurance fraud investigator", "special investigator insurance", "claims investigator"],
    boards: ["indeed", "linkedin", "google", "ziprecruiter"],
    resumeWords: [
      "claims investigation",
      "fraud indicators",
      "recorded statements",
      "case management",
      "report writing",
      "public records research",
      "referrals",
    ],
    interview: [
      "What red flags would make you look harder at an auto claim?",
      "How would you take a recorded statement from someone who seems nervous?",
      "How do you treat a claimant fairly while you're investigating them?",
    ],
    ladder: ["Claims adjuster or surveillance investigator", "SIU investigator", "Senior / major-case investigator", "SIU manager"],
    goodFit: ["You like puzzles that end in a clear answer", "You want a steady salary and benefits", "A mix of desk work and field work suits you"],
    watchOut: ["Hard to get without some claims or investigation background", "Lots of report writing and deadlines"],
  },
  {
    id: "surveillance",
    short: "Surveillance",
    name: "Surveillance investigator",
    emoji: "📹",
    track: "private",
    oneLine:
      "Field work for a private investigation agency: watch, follow and film people whose insurance or legal claims are in question.",
    day: [
      "Get the case: who the person is, where they live, what they claim they can't do.",
      "Set up near their home early, often before sunrise.",
      "Follow them through the day by car, staying unseen and within traffic laws.",
      "Film anything that matters — lifting, the gym, a second job — from public places only.",
      "Write a timed report that night and upload the video.",
    ],
    employers: [
      "Claims-investigation agencies working for insurance companies",
      "Local LA PI agencies doing workers' comp and liability cases",
      "Agencies working for law firms",
    ],
    pay: { low: 42000, high: 65000, note: "Often $20–$30 an hour plus mileage" },
    speed: "now",
    startNote: "Agencies hire trainees with no license — you work under theirs, and every paid hour counts toward your own.",
    needs: [
      "18 or older and a clean background",
      "A reliable, low-key car and a clean driving record",
      "Flexible hours — early starts, weekends, long sits",
      "A smartphone; most agencies supply a camera or say which to buy",
    ],
    license:
      "None to start. As an employee of a licensed agency you don't need your own, and the paid hours count toward a California PI license.",
    certs: ["pi-license", "guard-card"],
    skills: ["surveillance", "video", "report-writing", "driving", "law"],
    steps: s("surveillance", [
      ["Get your car ready", "Reliable, a common color, clean inside, tinted windows if legal. You'll live in it."],
      ["Practice a timed observation report", "Sit somewhere public for 30 minutes and write it up: times, what you saw, no opinions."],
      ["Make a one-page resume aimed at field work", "Lead with reliability, driving record, discretion and any report writing."],
      ["Apply to 10 agencies hiring surveillance investigators"],
      ["Start logging your paid hours on the Prep tab", "California needs 6,000 for a PI license — start counting from day one."],
      ["After 6 months, ask for senior or SIU-facing cases"],
    ]),
    searchTerms: ["surveillance investigator", "field investigator", "investigator trainee", "insurance investigator surveillance"],
    boards: ["indeed", "linkedin", "google", "ziprecruiter"],
    resumeWords: ["surveillance", "field investigation", "video documentation", "time-stamped reports", "discretion", "clean driving record"],
    interview: [
      "The person you're watching looks right at your car. What do you do?",
      "How would you film someone without breaking any law?",
      "How do you stay sharp on a 10-hour sit with nothing happening?",
    ],
    ladder: ["Surveillance investigator", "Senior / lead investigator", "Licensed PI, or insurance SIU"],
    goodFit: ["You'd rather be out and about than at a desk", "You're patient and notice small things", "You want to start this month"],
    watchOut: ["Long hours sitting in a car", "Ask how mileage and gas are paid before you take it"],
  },
  {
    id: "pi",
    short: "Licensed PI",
    name: "Licensed private investigator",
    emoji: "🔎",
    track: "private",
    oneLine:
      "Holds a California PI license: takes cases directly — for lawyers, insurers, businesses and the public — or runs an agency.",
    day: [
      "Talk to a client about what they need found out.",
      "Run database and public-record searches; find and interview witnesses.",
      "Do surveillance, serve papers, or locate people.",
      "Write a report a lawyer or court can rely on.",
      "If it's your own agency: quote jobs, bill clients, manage staff.",
    ],
    employers: [
      "Your own agency",
      "Established PI agencies (as a licensed investigator or manager)",
      "Law firms and insurers who hire PIs directly",
    ],
    pay: { low: 50000, high: 100000, note: "Agency owners can earn more; it depends on the clients you build" },
    speed: "years",
    startNote: "Needs 6,000 hours (about 3 years) of paid investigative work first — 5,000 or 4,000 with a criminal justice degree.",
    needs: [
      "18 or older; a criminal history check (Live Scan fingerprints)",
      "6,000 hours of paid investigative experience — 5,000 with an associate degree in police science, criminal law or justice; 4,000 with a bachelor's in one of those or a law degree",
      "Pass the BSIS exam (laws, evidence, surveillance, liability)",
      "Business skills if you go out on your own",
    ],
    license:
      "Required to take cases yourself. California's Bureau of Security and Investigative Services (BSIS) issues it after the hours, background check and exam.",
    certs: ["pi-license", "degree"],
    skills: ["surveillance", "interviewing", "records", "osint", "report-writing", "law"],
    steps: s("pi", [
      ["Work for a licensed agency", "Surveillance is the usual start; the agency's license covers you."],
      ["Log every paid investigative hour", "Track them on the Prep tab. Keep pay stubs."],
      ["Get each employer to confirm your hours in writing", "BSIS asks employers to verify the experience you claim."],
      ["Do Live Scan fingerprints and send the BSIS application"],
      ["Study for and pass the BSIS exam", "Covers laws and regulations, terminology, civil and criminal liability, evidence handling, undercover work and surveillance."],
      ["Decide: stay employed, or open your own agency", "Your own agency means insurance, a business license and finding clients."],
    ]),
    searchTerms: ["licensed private investigator", "private investigator", "PI investigator"],
    boards: ["indeed", "linkedin", "google"],
    resumeWords: ["licensed private investigator", "case management", "witness interviews", "skip tracing", "court-ready reports", "surveillance"],
    interview: ["How would you find a witness who has moved and changed their number?", "What would you do if a client asked for something illegal?"],
    ladder: ["Investigator under an agency's license", "Licensed PI", "Agency owner or manager"],
    goodFit: ["You want to be your own boss one day", "You like variety — every case is different"],
    watchOut: ["Takes years of hours first", "Owning an agency means selling, not just investigating"],
  },
  {
    id: "claims-adjuster",
    short: "Claims adjuster",
    name: "Claims adjuster (the way into SIU)",
    emoji: "📋",
    track: "company",
    oneLine:
      "Handles insurance claims start to finish — the most common stepping stone into insurance fraud investigation.",
    day: [
      "Take new claims: car accidents, property damage, injuries.",
      "Call the people involved, gather photos, estimates and reports.",
      "Work out what's covered and what it's worth.",
      "Spot claims that don't add up and refer them to SIU.",
    ],
    employers: [
      "Insurers with trainee programs: State Farm, GEICO, Progressive, Allstate, Farmers, Mercury",
      "Workers' comp insurers and claims administrators",
    ],
    pay: { low: 55000, high: 85000 },
    speed: "now",
    startNote: "Big insurers hire trainees with no claims experience and pay you while they train you.",
    needs: [
      "Good on the phone and in writing",
      "Organized — you'll juggle lots of claims at once",
      "Comfortable with computers and typing",
      "Often a bachelor's degree OR customer-facing experience",
    ],
    license:
      "Staff adjusters employed by an insurer usually work under the company. Independent adjusters need a license from the California Department of Insurance.",
    certs: ["cifi"],
    skills: ["interviewing", "report-writing", "computer", "money"],
    steps: s("claims-adjuster", [
      ["Search for 'claims trainee' and 'claims representative' programs"],
      ["Brush up typing, phone manner and Excel"],
      ["Apply to 5 insurer trainee programs"],
      ["In the job, volunteer for fraud referrals", "That's how you meet the SIU team."],
      ["After 1–2 years, apply for SIU roles"],
    ]),
    searchTerms: ["claims adjuster trainee", "claims representative", "auto claims adjuster", "workers compensation claims"],
    boards: ["indeed", "linkedin", "google", "ziprecruiter"],
    resumeWords: ["claims handling", "customer service", "investigation", "documentation", "negotiation", "deadlines"],
    interview: ["How would you handle an upset customer whose claim you have to deny?", "How do you keep track of 100+ open files?"],
    ladder: ["Claims trainee", "Claims adjuster", "SIU investigator"],
    goodFit: ["You want a salary and training while you get into investigations", "You're good with people on the phone"],
    watchOut: ["Heavy workload and phone time", "It's a stepping stone — keep SIU as the goal"],
  },
  {
    id: "loss-prevention",
    short: "Loss prevention",
    name: "Loss prevention / asset protection investigator",
    emoji: "🛍️",
    track: "company",
    oneLine: "Investigates theft and fraud for a retailer — shoplifting, employee theft, and organized retail crime rings.",
    day: [
      "Watch the floor and the cameras for theft.",
      "Review footage and transaction data for employee theft or refund fraud.",
      "Interview employees and write up cases.",
      "Work with police on bigger cases and organized crime rings.",
      "Train store staff on how to prevent loss.",
    ],
    employers: [
      "Big retailers: Target, Home Depot, Lowe's, Walmart, Costco, Nordstrom, Macy's, TJX, Apple",
      "Grocery chains and drugstores",
      "Distribution centers",
    ],
    pay: { low: 38000, high: 80000, note: "Entry roles are hourly (~$18–$25); investigators and ORC roles pay more" },
    speed: "now",
    startNote: "Entry LP and asset protection jobs hire without experience — and lead to investigator roles in 1–2 years.",
    needs: [
      "18 or older, clean background",
      "Calm under pressure; good at spotting behavior",
      "Some retailers ask for a guard card",
      "Willing to work evenings, weekends and holidays",
    ],
    license:
      "In-house LP work for a store doesn't need a PI license. Some retailers want a California guard card — cheap and quick to get.",
    certs: ["guard-card", "lpq", "cfi"],
    skills: ["video", "interviewing", "report-writing", "calm", "money"],
    steps: s("loss-prevention", [
      ["Get your guard card", "Some retailers require it, all like it. About a week of classes."],
      ["Do LPQualified online", "Entry-level loss prevention certificate; no experience needed."],
      ["Apply for LP / asset protection specialist roles at 5 big retailers"],
      ["Learn non-confrontational interviewing", "Wicklander-Zulawski's free articles are the industry standard."],
      ["After 1–2 years, aim for investigator or ORC roles"],
    ]),
    searchTerms: ["asset protection specialist", "loss prevention investigator", "loss prevention detective", "organized retail crime investigator"],
    boards: ["indeed", "linkedin", "google", "ziprecruiter"],
    resumeWords: ["loss prevention", "CCTV review", "incident reports", "internal investigations", "shrink reduction", "de-escalation"],
    interview: ["You see an employee you like put cash in their pocket. What do you do?", "How would you stop a shoplifter safely?"],
    ladder: ["LP / AP specialist", "AP investigator", "ORC investigator or AP manager", "Corporate investigations"],
    goodFit: ["You want to start soon and grow fast", "You're good at reading people"],
    watchOut: ["Retail hours", "Entry pay is low — the money comes with promotion"],
  },
  {
    id: "background",
    short: "Background checks",
    name: "Background investigator",
    emoji: "🛡️",
    track: "government",
    oneLine:
      "Checks out people applying for security clearances — interviews them, their references, neighbors and employers, then writes it up.",
    day: [
      "Drive to interviews around LA: the applicant, references, old bosses, neighbors.",
      "Check records: police, court, school, employment.",
      "Write a detailed, neutral report of everything found.",
      "Manage your own caseload and schedule, often from home.",
    ],
    employers: [
      "DCSA (the Defense Counterintelligence and Security Agency) — hires federal investigators directly",
      "Federal contractors that run background checks for the government",
      "Some state and local agencies for their own hiring",
    ],
    pay: { low: 55000, high: 85000 },
    speed: "months",
    startNote: "Contractors train new investigators for several weeks. The clearance itself takes months.",
    needs: [
      "US citizen, able to get a security clearance",
      "A car and valid driver's license — lots of driving",
      "Very strong writing",
      "Often a bachelor's degree OR equivalent experience",
    ],
    license: "No PI license needed — you work under federal authority. You'll need to pass a clearance yourself.",
    certs: ["degree"],
    skills: ["interviewing", "report-writing", "records", "driving"],
    steps: s("background", [
      ["Check you can get a clearance", "US citizen, honest history. Finances are looked at: debts being paid on a plan are usually fine — hiding them isn't. Be upfront."],
      ["Sharpen your report writing", "This job is mostly interviews and write-ups."],
      ["Save searches for 'background investigator' on ClearanceJobs and USAJOBS"],
      ["Apply to contractors and to DCSA"],
      ["Get through training and your own clearance"],
    ]),
    searchTerms: ["background investigator", "field background investigator", "security clearance investigator"],
    boards: ["clearancejobs", "usajobs", "indeed", "linkedin"],
    resumeWords: ["background investigations", "subject interviews", "record checks", "report writing", "caseload management", "confidentiality"],
    interview: ["How do you keep a report neutral when you have an opinion?", "How would you manage 15 cases with different deadlines?"],
    ladder: ["Background investigator", "Senior / quality reviewer", "Federal investigator or adjudicator"],
    goodFit: ["You like working on your own schedule", "You want a way into federal work"],
    watchOut: ["A lot of driving and writing", "Caseload quotas can be tough"],
  },
  {
    id: "federal-agent",
    short: "Federal agent",
    name: "Federal special agent (criminal investigator)",
    emoji: "⭐",
    track: "police",
    oneLine:
      "A federal criminal investigator (job series 1811): builds cases on fraud, drugs, smuggling, cybercrime and more, and makes arrests.",
    day: [
      "Work a case for months: subpoenas, records, interviews, surveillance.",
      "Write affidavits and search warrants.",
      "Plan and carry out arrests and searches with a team.",
      "Work with prosecutors and testify in court.",
    ],
    employers: [
      "FBI, Homeland Security Investigations, Secret Service, DEA, ATF, IRS Criminal Investigation",
      "Offices of Inspector General (OIG) at federal agencies — less known, same 1811 job",
      "Investigative arms of other agencies (Postal Inspection, Diplomatic Security, etc.)",
    ],
    pay: { low: 75000, high: 160000, note: "Includes LA locality pay and the 25% law-enforcement availability pay" },
    speed: "years",
    startNote: "Most agencies must hire you before 37, usually want a degree, and the hiring process takes 6–18 months.",
    needs: [
      "US citizen; most agencies require hiring before age 37",
      "Usually a bachelor's degree (the FBI also wants 2 years of work experience)",
      "Pass a fitness test, interviews, polygraph (some agencies) and a deep background check",
      "Willing to relocate and carry a firearm",
    ],
    license: "None — you're sworn as a federal agent after the federal academy.",
    certs: ["degree"],
    skills: ["interviewing", "report-writing", "records", "money", "law", "calm"],
    steps: s("federal-agent", [
      ["Check the age cut-off", "Most 1811 jobs require you to start before 37; the FBI's window is 23–36."],
      ["Check the degree requirement", "Most want a bachelor's. Some take experience instead."],
      ["Start fitness training for the agency's PT test"],
      ["Save a USAJOBS search for 'criminal investigator 1811'"],
      ["Look at Inspector General offices too", "OIG agents do the same job and the openings are less crowded."],
      ["Prepare for a long process", "Tests, panel interviews, polygraph, background — often 6–18 months."],
    ]),
    searchTerms: ["criminal investigator 1811", "special agent", "OIG special agent"],
    boards: ["usajobs", "google"],
    resumeWords: ["investigations", "case development", "interviews", "evidence", "report writing", "federal resume format"],
    interview: ["Tell us about a time you showed integrity when no one was watching.", "Describe a time you led a team through something difficult."],
    ladder: ["Special agent", "Senior special agent", "Supervisory special agent"],
    goodFit: ["You want the biggest cases and a federal pension", "You're physically fit and can move for the job"],
    watchOut: ["Strict age and degree limits", "Very competitive; long hiring process"],
  },
  {
    id: "state-investigator",
    short: "State / county",
    name: "State or county investigator",
    emoji: "🏛️",
    track: "government",
    oneLine:
      "Investigates for California or LA County: license fraud, benefits fraud, labor violations, consumer complaints and more.",
    day: [
      "Take complaints and referrals assigned to you.",
      "Interview complainants, witnesses and the people accused.",
      "Gather records and evidence; sometimes do undercover buys or site visits.",
      "Write reports for administrative action or the DA.",
    ],
    employers: [
      "State: Department of Consumer Affairs (Division of Investigation), DMV Investigations, EDD, Department of Insurance, Labor Commissioner",
      "LA County: District Attorney, Public Defender, Department of Children and Family Services and others",
      "Cities around Glendale for code enforcement and city investigations",
    ],
    pay: { low: 60000, high: 115000, note: "Plus a CalPERS pension and strong benefits" },
    speed: "year",
    startNote: "State jobs need you to pass an online exam for the job class first. Government hiring is slow — apply widely.",
    needs: [
      "Experience or education that matches the class (often 2 years of investigation or a degree)",
      "Pass the state exam / county assessment for the job class",
      "Some classes are sworn peace officers — those need the police academy",
      "Clean background",
    ],
    license: "No PI license needed. Peace-officer investigator classes need POST training; 'Special Investigator' classes don't.",
    certs: ["degree", "post"],
    skills: ["interviewing", "report-writing", "records", "law"],
    steps: s("state-investigator", [
      ["Make a CalCareers account", "Look up the 'Special Investigator' (non-sworn) and 'Investigator' classes."],
      ["Take the online exam for the class", "You can't apply for a state job until you're on that class's list."],
      ["Set up LA County job alerts for 'investigator'"],
      ["Write your state application (STD 678) and a statement of qualifications"],
      ["Apply to every posting you qualify for", "Government hiring takes months — keep applying."],
    ]),
    searchTerms: ["special investigator", "investigator", "fraud investigator county", "code enforcement officer"],
    boards: ["calcareers", "lacounty", "google", "indeed"],
    resumeWords: ["investigations", "interviews", "evidence gathering", "regulatory compliance", "report writing", "case files"],
    interview: ["Why public service?", "Tell us about a time you followed a rule you disagreed with."],
    ladder: ["Special investigator", "Senior investigator", "Supervising investigator"],
    goodFit: ["You want stability, a pension and regular hours", "You're patient with slow hiring"],
    watchOut: ["Slow, form-heavy hiring", "Exams and lists before you can even apply"],
  },
  {
    id: "defense-investigator",
    short: "Legal investigator",
    name: "Legal / defense investigator",
    emoji: "⚖️",
    track: "private",
    oneLine:
      "Investigates for lawyers — defense, civil and injury cases: finds and interviews witnesses, gathers records, photographs scenes.",
    day: [
      "Meet the attorney about what the case needs.",
      "Find and interview witnesses; take statements.",
      "Photograph and measure scenes; collect records and video.",
      "Serve subpoenas; write reports and sometimes testify.",
    ],
    employers: [
      "LA County Public Defender and Alternate Public Defender",
      "Federal Public Defender",
      "Law firms (defense, personal injury, employment) and the PI agencies that serve them",
    ],
    pay: { low: 55000, high: 100000 },
    speed: "year",
    startNote: "Public defender jobs usually want investigation experience or a degree; PI agencies that work for lawyers can be the way in.",
    needs: [
      "Good with people from every walk of life",
      "Investigation experience or related degree",
      "Reliable car; flexible hours",
      "A PI license if you freelance for attorneys",
    ],
    license:
      "Working in-house for a public defender or law office doesn't need your own PI license. Freelancing for lawyers does.",
    certs: ["pi-license", "degree"],
    skills: ["interviewing", "records", "report-writing", "osint", "spanish"],
    steps: s("defense-investigator", [
      ["Learn people-finding and serving papers", "Skip tracing and process serving are the bread and butter."],
      ["Get experience at a PI agency that works for law firms"],
      ["Watch for LA County Public Defender investigator postings"],
      ["Network with defense attorneys", "Bar association events and courthouse coffee shops."],
      ["Get your PI license if you'll freelance"],
    ]),
    searchTerms: ["defense investigator", "legal investigator", "public defender investigator", "litigation investigator"],
    boards: ["lacounty", "indeed", "linkedin", "google"],
    resumeWords: ["witness interviews", "statements", "scene documentation", "subpoenas", "skip tracing", "litigation support"],
    interview: ["How would you get a reluctant witness to talk to you?", "How do you stay objective working for one side?"],
    ladder: ["Investigator", "Senior investigator", "Chief investigator, or your own agency"],
    goodFit: ["You care about fairness and people getting a fair shot", "You're easy to talk to"],
    watchOut: ["Some cases are hard to hear about", "Public jobs are competitive"],
  },
  {
    id: "fraud-aml",
    short: "Bank fraud / AML",
    name: "Bank fraud / AML investigator",
    emoji: "💳",
    track: "company",
    oneLine:
      "Investigates suspicious money activity for a bank or payments company — fraud, scams, and money laundering. Mostly desk work, often remote.",
    day: [
      "Work alerts flagged by the bank's systems.",
      "Go through transactions, accounts and customer history.",
      "Decide if it's fraud or money laundering and document why.",
      "Write Suspicious Activity Reports (SARs) when it is.",
    ],
    employers: [
      "Banks: Chase, Wells Fargo, Bank of America, City National, US Bank",
      "Payment and fintech companies: PayPal, Block, Coinbase and others",
      "Credit unions",
    ],
    pay: { low: 55000, high: 100000 },
    speed: "months",
    startNote: "Fraud analyst and fraud specialist jobs are often entry level — and many are remote.",
    needs: [
      "Careful with numbers and detail",
      "Comfortable in Excel and with lots of data",
      "Clear writing",
      "Customer service or banking experience helps",
    ],
    license: "None. CAMS (anti-money-laundering) is the certificate banks look for once you're in.",
    certs: ["cams", "cfe"],
    skills: ["money", "computer", "report-writing", "osint"],
    steps: s("fraud-aml", [
      ["Start as a fraud analyst or fraud specialist", "Often entry level, sometimes remote."],
      ["Learn the basics", "Chargebacks, account takeover, scams, money-laundering red flags."],
      ["Get good at Excel", "Filters, pivot tables, lookups."],
      ["Apply to banks, credit unions and payment companies"],
      ["After a year or two, go for CAMS or CFE"],
    ]),
    searchTerms: ["fraud investigator", "AML investigator", "fraud analyst", "financial crimes investigator"],
    boards: ["indeed", "linkedin", "google", "ziprecruiter"],
    resumeWords: ["fraud detection", "transaction review", "AML", "SAR", "chargebacks", "Excel", "risk"],
    interview: ["A customer sends 9 transfers of $9,500 in a week. What do you think is happening?", "How do you decide when to close an alert?"],
    ladder: ["Fraud analyst", "Fraud / AML investigator", "Senior investigator", "Financial crimes manager"],
    goodFit: ["You like numbers and patterns", "You want remote or office work, not the field"],
    watchOut: ["Mostly screen time", "Alert quotas"],
  },
  {
    id: "corporate",
    short: "Corporate",
    name: "Corporate / workplace investigator",
    emoji: "🏢",
    track: "company",
    oneLine:
      "Investigates misconduct inside a company — harassment complaints, employee theft, fraud, policy breaches.",
    day: [
      "Get a complaint from HR, legal or the ethics hotline.",
      "Plan the investigation; gather emails, records and footage.",
      "Interview the person who complained, witnesses and the person accused.",
      "Write a neutral findings report for HR and legal.",
    ],
    employers: [
      "Big employers near Glendale: the studios in Burbank and Glendale, hospitals, utilities, tech",
      "Investigation and risk consulting firms",
      "Law firms that do workplace investigations",
    ],
    pay: { low: 80000, high: 140000 },
    speed: "years",
    startNote: "A senior role — usually needs 3+ years in investigations, HR or loss prevention first.",
    needs: [
      "Several years of investigations, HR or LP experience",
      "Excellent interviewing and neutral writing",
      "Discretion with sensitive matters",
      "Often a bachelor's degree",
    ],
    license: "None for in-house roles. Outside firms doing workplace investigations may need a PI license (or be lawyers).",
    certs: ["awi", "cfe", "cfi"],
    skills: ["interviewing", "report-writing", "law", "calm"],
    steps: s("corporate", [
      ["Build 3+ years in an investigations job", "LP, SIU, background or PI work all count."],
      ["Learn workplace-investigation basics", "AWI's training is the standard."],
      ["Practice neutral findings reports"],
      ["Target big LA-area employers", "Studios in Burbank and Glendale, hospitals, tech."],
      ["Go for CFE as you grow"],
    ]),
    searchTerms: ["corporate investigator", "workplace investigator", "employee relations investigator", "ethics investigator"],
    boards: ["linkedin", "indeed", "google"],
    resumeWords: ["internal investigations", "employee relations", "policy compliance", "interviews", "findings reports", "confidentiality"],
    interview: ["How would you interview someone accused of harassment?", "What makes a findings report neutral?"],
    ladder: ["Investigator", "Senior investigator", "Investigations manager"],
    goodFit: ["You want an office job with top-end pay", "You're steady and discreet"],
    watchOut: ["Needs experience first", "Emotionally heavy cases"],
  },
  {
    id: "osint-cyber",
    short: "OSINT / online",
    name: "OSINT / online investigator",
    emoji: "💻",
    track: "company",
    oneLine:
      "Investigates online — finds people, maps networks, tracks threats and scams using public information and social media.",
    day: [
      "Get a request: find a person, check a company, assess a threat.",
      "Search public records, social media, websites and data tools.",
      "Connect the dots and capture evidence properly.",
      "Write a clear intelligence report.",
    ],
    employers: [
      "Security and threat-intelligence firms",
      "Tech companies' trust & safety teams",
      "PI agencies (skip tracing and due diligence)",
    ],
    pay: { low: 60000, high: 120000 },
    speed: "year",
    startNote: "You can practice for free and build a portfolio; entry roles are trust & safety, skip tracing or research analyst.",
    needs: [
      "Very good with computers and online research",
      "Patience and attention to detail",
      "Clear writing",
      "A portfolio or certificate helps more than a degree",
    ],
    license: "None for in-house work. Doing it for clients as a business needs a PI license in California.",
    certs: ["gosi"],
    skills: ["osint", "computer", "records", "report-writing", "law"],
    steps: s("osint-cyber", [
      ["Practice legal people-finding on yourself", "Public records, social media, maps — see what's out there."],
      ["Work through free OSINT guides and challenges"],
      ["Write 3 practice reports for a portfolio", "Use public companies or yourself — never a private person."],
      ["Apply for trust & safety, research analyst or skip-trace roles"],
      ["Consider SANS SEC487 (GOSI) if an employer pays"],
    ]),
    searchTerms: ["OSINT analyst", "online investigator", "trust and safety investigator", "skip tracer"],
    boards: ["linkedin", "indeed", "google"],
    resumeWords: ["open-source intelligence", "online research", "social media investigations", "due diligence", "skip tracing", "intelligence reports"],
    interview: ["How would you find out who's behind an anonymous account — legally?", "How do you capture online evidence so it holds up?"],
    ladder: ["Research analyst / skip tracer", "OSINT investigator", "Threat intelligence lead"],
    goodFit: ["You're good at finding things online", "You want indoor, often remote work"],
    watchOut: ["Can mean disturbing content", "Fast-changing tools"],
  },
  {
    id: "police-detective",
    short: "Police → detective",
    name: "Police officer → detective",
    emoji: "🚔",
    track: "police",
    oneLine: "Joins a police department, does patrol, then moves up to investigate crimes as a detective.",
    day: [
      "Patrol: answer calls, take reports, make arrests (the first years).",
      "As a detective: work assigned crimes — burglary, fraud, robbery, homicide.",
      "Interview victims, witnesses and suspects; write warrants.",
      "Build cases for the DA and testify in court.",
    ],
    employers: ["LAPD", "LA County Sheriff (LASD)", "Glendale PD", "Burbank PD", "Pasadena PD"],
    pay: { low: 85000, high: 160000, note: "LA-area departments pay well; overtime adds more" },
    speed: "years",
    startNote: "Academy (~6 months) then usually a few years of patrol before you can promote to detective.",
    needs: [
      "21 or older by the end of the academy; HS diploma or GED",
      "Pass written, physical, background, polygraph, psych and medical",
      "Complete the POST academy",
      "Clean record",
    ],
    license: "None — you're sworn in as a peace officer after the POST academy.",
    certs: ["post", "degree"],
    skills: ["interviewing", "report-writing", "calm", "law", "spanish", "driving"],
    steps: s("police-detective", [
      ["Check the basics", "Age, diploma or GED, clean record. Departments list their own rules."],
      ["Train for the physical test"],
      ["Apply to a few departments", "LAPD, LASD, Glendale, Burbank, Pasadena."],
      ["Get through the written test, background, polygraph, psych and medical"],
      ["Pass the academy (about 6 months)"],
      ["Do patrol, then test for detective / investigator"],
    ]),
    searchTerms: ["police officer", "deputy sheriff", "police recruit"],
    boards: ["google", "lacounty", "indeed"],
    resumeWords: ["public safety", "de-escalation", "report writing", "teamwork", "community", "physical fitness"],
    interview: ["Why do you want to be a police officer?", "Tell us about a time you made a hard ethical choice."],
    ladder: ["Police officer", "Detective / investigator", "Sergeant or detective supervisor"],
    goodFit: ["You want action and public service", "You're fit and calm in a crisis"],
    watchOut: ["Years of patrol before investigating", "Physically and mentally demanding"],
  },
];

export const roleById = (id: string) => ROLES.find((r) => r.id === id) ?? null;

// ── Certificates and licenses ────────────────────────────────────────────────

export type Cert = {
  id: string;
  name: string;
  short: string;
  what: string;
  /** How much work it is, in plain words. */
  effort: string;
  link: string;
};

export const CERTS: Cert[] = [
  {
    id: "guard-card",
    name: "California guard card",
    short: "Guard card",
    what: "BSIS security guard registration. 40 hours of training in total: 8 before you apply, 16 more within 30 days and the last 16 within 6 months.",
    effort: "About a week of classes · low cost",
    link: "https://www.bsis.ca.gov/",
  },
  {
    id: "pi-license",
    name: "California private investigator license",
    short: "PI license",
    what: "From BSIS. 6,000 hours (3 years) of paid investigative work — 5,000 with an associate degree in police science, criminal law or justice, 4,000 with a bachelor's in one of those or a law degree — plus Live Scan fingerprints and a 2-hour exam.",
    effort: "Years of hours, then an exam",
    link: "https://www.bsis.ca.gov/",
  },
  {
    id: "lpq",
    name: "LPQualified (LPQ)",
    short: "LPQ",
    what: "The Loss Prevention Foundation's entry-level certificate. Online and self-paced; no experience needed.",
    effort: "A few weeks online",
    link: "https://losspreventionfoundation.org/",
  },
  {
    id: "cfi",
    name: "Certified Forensic Interviewer (CFI)",
    short: "CFI",
    what: "The International Association of Interviewers' credential — the standard for interview skills in loss prevention and corporate investigations.",
    effort: "Training plus an exam",
    link: "https://www.certifiedinterviewer.com/",
  },
  {
    id: "cifi",
    name: "Certified Insurance Fraud Investigator (CIFI)",
    short: "CIFI",
    what: "IASIU's credential for insurance fraud investigators. For once you're in SIU work — it asks for years of experience.",
    effort: "Needs experience first",
    link: "https://www.iasiu.org/",
  },
  {
    id: "cfe",
    name: "Certified Fraud Examiner (CFE)",
    short: "CFE",
    what: "The ACFE's fraud credential, known across insurers, banks and corporate investigations. Needs a mix of education and experience, plus a 4-part exam.",
    effort: "Study for months · employer often pays",
    link: "https://www.acfe.com/",
  },
  {
    id: "cams",
    name: "Certified Anti-Money Laundering Specialist (CAMS)",
    short: "CAMS",
    what: "ACAMS's credential — the one banks look for in AML investigators.",
    effort: "Study plus an exam · employer often pays",
    link: "https://www.acams.org/",
  },
  {
    id: "awi",
    name: "AWI workplace investigations training (AWI-CH)",
    short: "AWI-CH",
    what: "The Association of Workplace Investigators' certificate for HR and workplace investigations.",
    effort: "Multi-day course",
    link: "https://www.awi.org/",
  },
  {
    id: "gosi",
    name: "GIAC Open Source Intelligence (GOSI)",
    short: "GOSI",
    what: "OSINT certification from the SANS SEC487 course. Expensive — usually paid by an employer.",
    effort: "Week-long course plus an exam",
    link: "https://www.giac.org/",
  },
  {
    id: "degree",
    name: "Criminal justice degree (optional)",
    short: "Degree",
    what: "Opens federal jobs, cuts the PI license hours (5,000 with an AA, 4,000 with a BA) and helps with state jobs. Community colleges offer Administration of Justice degrees cheaply, often at night or online.",
    effort: "2 years (AA) or 4 years (BA)",
    link: "https://www.cccapply.org/",
  },
  {
    id: "post",
    name: "POST police academy (Basic Course)",
    short: "POST academy",
    what: "California's police academy — for police and sworn investigator jobs. Usually done after a department hires you.",
    effort: "About 6 months full time",
    link: "https://post.ca.gov/",
  },
];

export const certById = (id: string) => CERTS.find((c) => c.id === id) ?? null;

// ── Skills ───────────────────────────────────────────────────────────────────

export type Skill = { id: string; name: string; emoji: string; why: string; practice: string };

export const SKILLS: Skill[] = [
  {
    id: "report-writing",
    name: "Report writing",
    emoji: "📝",
    why: "Your report is the product. Every investigator job judges you on it.",
    practice: "Watch a public place for 30 minutes and write it up: times, facts, no opinions. 'At 9:42 a.m. a man in a red cap left the store carrying two bags.'",
  },
  {
    id: "interviewing",
    name: "Interviewing people",
    emoji: "🗣️",
    why: "Almost every case turns on what someone tells you.",
    practice: "Learn open questions ('Walk me through…') and staying quiet. Practice with a friend retelling their day while you take notes.",
  },
  {
    id: "surveillance",
    name: "Surveillance and following",
    emoji: "🚗",
    why: "The core of PI and insurance field work.",
    practice: "Learn the basics: blending in, following distance, never breaking traffic laws, knowing when to break off.",
  },
  {
    id: "video",
    name: "Photo and video evidence",
    emoji: "🎥",
    why: "Footage wins cases — if it's steady, timed and legal.",
    practice: "Practice steady zoomed video from a distance with the date and time showing. Keep the original files untouched.",
  },
  {
    id: "osint",
    name: "Online research (OSINT)",
    emoji: "🌐",
    why: "Finding people and facts online is now part of every investigator job.",
    practice: "Search yourself: what do social media, people-search sites and public records show? That's what an investigator sees.",
  },
  {
    id: "records",
    name: "Public records",
    emoji: "🗂️",
    why: "Court cases, property and business records answer a lot of questions for free.",
    practice: "Look up the LA County Superior Court case search and the LA County Assessor's property search; find a record for a business you know.",
  },
  {
    id: "law",
    name: "Know the law (California)",
    emoji: "⚖️",
    why: "Investigators get fired — or charged — for crossing lines.",
    practice: "The big ones: no GPS trackers on someone's car (Penal Code 637.7); recording a private conversation needs everyone's consent (Penal Code 632); never pose as police; no trespassing; no lying to get someone's phone or bank records.",
  },
  {
    id: "money",
    name: "Following the money",
    emoji: "💵",
    why: "Fraud, AML and loss prevention all come down to numbers that don't add up.",
    practice: "Get comfortable reading bank statements and receipts, and with Excel filters and pivot tables.",
  },
  {
    id: "computer",
    name: "Computer and case software",
    emoji: "⌨️",
    why: "Desk-heavy roles live in case-management systems, Excel and email.",
    practice: "Work on typing speed (aim for 50+ words a minute) and Excel basics.",
  },
  {
    id: "driving",
    name: "Safe, defensive driving",
    emoji: "🛣️",
    why: "Field jobs are mostly driving. A clean record is often required.",
    practice: "Keep your record clean — no tickets. Know LA's freeways and side streets.",
  },
  {
    id: "calm",
    name: "Staying calm (de-escalation)",
    emoji: "🧘",
    why: "Loss prevention, police and interviews all mean upset people.",
    practice: "Learn a de-escalation approach: calm voice, give space, listen, offer choices.",
  },
  {
    id: "spanish",
    name: "Spanish (or another language)",
    emoji: "🌎",
    why: "In LA, a second language opens more interviews and more jobs.",
    practice: "Ten minutes a day on a language app; focus on interview phrases.",
  },
];

export const skillById = (id: string) => SKILLS.find((x) => x.id === id) ?? null;

// ── Interview practice ───────────────────────────────────────────────────────

export type InterviewQ = { id: string; q: string; tip: string };

export const INTERVIEW: InterviewQ[] = [
  {
    id: "q-why",
    q: "Why investigations, and why now?",
    tip: "Be specific: what pulled you in, and what you've already done about it (training, certificates, this plan).",
  },
  {
    id: "q-found-out",
    q: "Tell me about a time you found out something someone didn't want you to know.",
    tip: "Situation, what you did, what you found, how you proved it. Calm and factual.",
  },
  {
    id: "q-report",
    q: "Walk me through how you'd write up what you saw today.",
    tip: "Times, facts, no opinions. Show you know a report is what someone else relies on.",
  },
  {
    id: "q-objective",
    q: "How do you stay objective when you think someone is guilty?",
    tip: "You gather facts; someone else decides. Report what helps the person as well as what hurts them.",
  },
  {
    id: "q-burned",
    q: "The person you're watching spots you. What do you do?",
    tip: "Break off. Safety and the case come before one more clip. Tell your supervisor.",
  },
  {
    id: "q-upset",
    q: "Tell me about a time you dealt with an angry or upset person.",
    tip: "A real example from work (the gym counts): how you listened, calmed it down, and what happened.",
  },
  {
    id: "q-mistake",
    q: "Describe a time you caught a mistake or something that didn't add up.",
    tip: "Money, records, schedules — anything where you noticed it, checked it and fixed it.",
  },
  {
    id: "q-confidential",
    q: "How do you keep sensitive information confidential?",
    tip: "Need-to-know, no talking about cases, secure files and phone.",
  },
  {
    id: "q-law",
    q: "What laws limit what an investigator can do in California?",
    tip: "No GPS trackers on cars, all-party consent to record private conversations, no trespassing, no pretending to be police, no pretexting for phone or bank records.",
  },
  {
    id: "q-juggle",
    q: "How do you manage several cases with deadlines at once?",
    tip: "Show your system: a list, priorities, updating people before a deadline slips.",
  },
  {
    id: "q-illegal",
    q: "What would you do if a manager asked you to do something you thought wasn't legal?",
    tip: "Raise it, ask for it in writing or go above them — and don't do it.",
  },
  {
    id: "q-weakness",
    q: "What's the hardest part of this job going to be for you?",
    tip: "Pick something real but fixable, and say what you're doing about it.",
  },
];

// ── Turning the gym into investigator experience ─────────────────────────────
// Only the ones that are true go on a resume — the page says so.

export const TRANSFERABLE: { did: string; write: string }[] = [
  {
    did: "Handled cash, card payments or the books",
    write: "Audited daily cash and card receipts; found and resolved discrepancies.",
  },
  {
    did: "Dealt with billing disputes or chargebacks",
    write: "Investigated billing disputes and chargebacks; gathered records and documented findings.",
  },
  {
    did: "Hired, trained or managed staff",
    write: "Interviewed candidates, checked references and handled staff issues confidentially.",
  },
  {
    did: "Looked at camera footage after an incident",
    write: "Reviewed CCTV footage and wrote incident reports.",
  },
  {
    did: "Dealt with upset members or customers",
    write: "De-escalated conflicts with members and resolved complaints.",
  },
  {
    did: "Worked with insurance, leases or contracts",
    write: "Worked with insurers and vendors on claims and contracts; kept accurate records.",
  },
  {
    did: "Ran or co-ran a business",
    write: "Co-managed a small business: operations, scheduling, compliance and budgets.",
  },
];

// ── People worth knowing in investigations ───────────────────────────────────

export const WHO_TO_KNOW: { who: string; why: string; how: string }[] = [
  {
    who: "A PI agency owner",
    why: "They hire trainees and sign off the hours for a PI license.",
    how: "Look up licensed agencies near Glendale; call and ask for 15 minutes.",
  },
  {
    who: "An SIU investigator or manager",
    why: "They know which insurers are hiring and what they look for.",
    how: "Search LinkedIn for 'SIU investigator Los Angeles' and send a short, polite note.",
  },
  {
    who: "A loss prevention manager",
    why: "LP hires fast and promotes from within.",
    how: "Ask at a big store's service desk for the asset protection lead.",
  },
  {
    who: "A retired detective or federal agent",
    why: "Advice, mock interviews, and a reference that carries weight.",
    how: "Ask around — the gym, friends, family. Most love to talk about the job.",
  },
  {
    who: "CALI (California Association of Licensed Investigators)",
    why: "The PI community in one place — meetings, training and job leads.",
    how: "Visit cali-pi.org and go to an LA-area event.",
  },
  {
    who: "Local ACFE and IASIU chapters",
    why: "Fraud investigators who meet regularly; newcomers are welcome.",
    how: "Find the LA chapters on acfe.com and iasiu.org.",
  },
];

// ── Messages to copy ─────────────────────────────────────────────────────────

export const TEMPLATES: { id: string; title: string; text: string }[] = [
  {
    id: "agency",
    title: "Asking a PI agency for trainee work",
    text: "Hi [name], I'm starting out in investigations and want to learn surveillance from the ground up. I have a reliable car, flexible hours, and experience [running a business / dealing with people / handling records]. Are you hiring trainee investigators, or could I take 15 minutes of your time to ask how you got started? Thank you, Jamie",
  },
  {
    id: "linkedin",
    title: "Asking an investigator for advice",
    text: "Hi [name], I'm moving into investigations and [SIU / loss prevention / background investigations] is my main goal. I'd really value 15 minutes to hear how you got in and what your team looks for. Happy to work around your schedule. Thanks, Jamie",
  },
  {
    id: "follow-up",
    title: "Following up after applying",
    text: "Hi [name], I applied for the [role] position on [date] and wanted to say I'm very interested. [One line on why you fit.] Happy to send anything else you need. Thank you, Jamie",
  },
  {
    id: "thanks",
    title: "Thank-you after an interview",
    text: "Hi [name], thank you for your time today. I enjoyed hearing about [something they said], and it made me even more excited about the [role] role. Please let me know if I can send anything else. Best, Jamie",
  },
];

// ── Useful places ────────────────────────────────────────────────────────────

export const LINKS: { label: string; note: string; href: string }[] = [
  { label: "BSIS", note: "California PI license and guard card", href: "https://www.bsis.ca.gov/" },
  { label: "USAJOBS", note: "Every federal job", href: "https://www.usajobs.gov/" },
  { label: "CalCareers", note: "California state jobs and exams", href: "https://calcareers.ca.gov/" },
  { label: "LA County jobs", note: "County investigator postings", href: "https://www.governmentjobs.com/careers/lacounty" },
  { label: "ClearanceJobs", note: "Background investigator roles", href: "https://www.clearancejobs.com/" },
  { label: "CALI", note: "California Association of Licensed Investigators", href: "https://www.cali-pi.org/" },
  { label: "IASIU", note: "Insurance fraud investigators", href: "https://www.iasiu.org/" },
  { label: "ACFE", note: "Fraud examiners", href: "https://www.acfe.com/" },
  { label: "Loss Prevention Foundation", note: "LPQ certificate", href: "https://losspreventionfoundation.org/" },
];

// ── Job boards ───────────────────────────────────────────────────────────────

const enc = encodeURIComponent;

export const BOARDS: Record<BoardId, { label: string; url: (what: string, where: string) => string }> = {
  indeed: { label: "Indeed", url: (w, l) => `https://www.indeed.com/jobs?q=${enc(w)}&l=${enc(l)}` },
  linkedin: {
    label: "LinkedIn",
    url: (w, l) => `https://www.linkedin.com/jobs/search/?keywords=${enc(w)}&location=${enc(l)}`,
  },
  google: {
    label: "Google Jobs",
    url: (w, l) => `https://www.google.com/search?q=${enc(`${w} jobs near ${l}`)}&ibp=htl;jobs`,
  },
  ziprecruiter: {
    label: "ZipRecruiter",
    url: (w, l) => `https://www.ziprecruiter.com/jobs-search?search=${enc(w)}&location=${enc(l)}`,
  },
  usajobs: { label: "USAJOBS", url: (w, l) => `https://www.usajobs.gov/search/results/?k=${enc(w)}&l=${enc(l)}` },
  calcareers: { label: "CalCareers", url: () => "https://calcareers.ca.gov/" },
  lacounty: { label: "LA County", url: (w) => `https://www.governmentjobs.com/careers/lacounty?keywords=${enc(w)}` },
  clearancejobs: { label: "ClearanceJobs", url: (w) => `https://www.clearancejobs.com/jobs?keywords=${enc(w)}` },
};

export const DEFAULT_WHERE = "Los Angeles, CA";

/** "$65k – $110k". */
export function payRange(p: { low: number; high: number }): string {
  const k = (n: number) => `$${Math.round(n / 1000)}k`;
  return `${k(p.low)} – ${k(p.high)}`;
}
