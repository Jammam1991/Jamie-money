import type { RightsTopic } from "./rental-assistance-types";

// Researched 10/05/2026. Statewide statute details come from secondary sources and should be confirmed
// before relying on them in a dispute. This is general information, not legal advice.
const LEGINFO = "https://leginfo.legislature.ca.gov/faces/codes_displaySection.xhtml?lawCode=";
const SELFHELP = "https://selfhelp.courts.ca.gov/eviction-tenant";

export const RIGHTS: RightsTopic[] = [
  {
    id: "covered", topic: "First: which rules cover your building?",
    plainEnglish: "Some big protections only cover older buildings. AMLI Lex on Orange was built around 2013, so it may be left out of the state rent cap and the state eviction-reason rules for a few more years. The rules in the rest of this list apply to every rental no matter how old.",
    keyRules: [
      "State rent cap and just-cause rules (AB 1482) skip buildings under 15 years old. Built about 2013 means likely exempt until about 2028.",
      "Glendale has no rent control. Glendale's own eviction-reason rules cover buildings with 3+ units, but newer buildings may be carved out. Sources disagree.",
      "An exempt building must say so in the lease.",
    ],
    whatToDo: "Ask the landlord in writing: 'Is my unit exempt from AB 1482 and Glendale's just cause ordinance? What is the certificate of occupancy date?' Then call Glendale Rental Rights at (818) 548-3926 to check.",
    law: "Civil Code 1946.2(e)(8), 1947.12(d); Glendale Municipal Code ch. 9.30",
    caution: "Not confirmed. The building date came from apartment listings. Confirm it with the landlord and the city.",
  },
  {
    id: "rent-cap", topic: "How much can rent go up?",
    plainEnglish: "For covered homes, California limits rent raises to 5% plus local inflation, and never more than 10% in a year. If your building is exempt, there is no cap, but the landlord still must give proper written notice.",
    keyRules: [
      "Cap: 5% plus local inflation, max 10% per year.",
      "Reported LA-area cap for Aug 2026 to Jul 2027: 8.7% (verify).",
      "Notice: 30 days in writing for a raise of 10% or less, 90 days for more than 10%.",
      "A fixed-term lease cannot be raised until it ends, unless the lease says so.",
    ],
    whatToDo: "Keep the notice. Answer in writing that you got it and ask if your unit is exempt. If it looks too big or the notice is too short, call Stay Housed LA or Glendale Rental Rights before you refuse to pay.",
    law: "Civil Code 827, 1947.12", sourceUrl: LEGINFO + "CIV&sectionNum=827",
    caution: "Likely does not cap rent at AMLI Lex if built about 2013. Verify the 30/90 day rule and the 8.7% figure.",
  },
  {
    id: "just-cause", topic: "Can they make me leave without a reason?",
    plainEnglish: "In covered homes, after you live there 12 months, a landlord needs a real reason to evict. In an exempt building a landlord can end a month-to-month rental with written notice, but still must go through court to remove you.",
    keyRules: [
      "At-fault reasons: not paying rent, breaking the lease, nuisance, illegal use.",
      "No-fault reasons (owner moving in, sale, remodel): landlord must pay one month's rent or waive the last month.",
      "Ending a month-to-month rental: 30 days' notice if you lived there under 1 year, 60 days if 1 year or more.",
      "Nobody can force you out without a court order and a sheriff.",
    ],
    whatToDo: "Do not move out on a notice alone. Call free legal help the same day. A bad-faith no-fault eviction can cost the landlord money.",
    law: "Civil Code 1946, 1946.1, 1946.2; SB 567 (2023)", sourceUrl: LEGINFO + "CIV&sectionNum=1946.2",
    caution: "The just-cause part probably does not cover AMLI Lex. Glendale's own rule might. Verify.",
  },
  {
    id: "pay-or-quit", topic: "Pay-or-quit notice (you are behind on rent)",
    plainEnglish: "Before going to court over rent, a landlord must give you a written notice. It must be correct. If it is wrong, the case can fail.",
    keyRules: [
      "You get 3 court days to pay or leave. Weekends and holidays do not count.",
      "The notice must show the exact amount of rent owed, who to pay and how.",
      "It can only demand rent, not other fees.",
    ],
    whatToDo: "Do not ignore it. If the amount is wrong, say so in writing. Call legal aid the same day. If you can pay the exact amount in time, do it and keep proof.",
    law: "Code of Civil Procedure 1161, 1161.2", sourceUrl: "https://leginfo.legislature.ca.gov/faces/codes_displaySection.xhtml?lawCode=CCP&sectionNum=1161",
    caution: "Verify how the days are counted.",
  },
  {
    id: "court", topic: "The eviction lawsuit",
    plainEnglish: "A landlord has to sue in court to evict you. You have 10 court days to answer the lawsuit. If you miss it, the landlord can win by default. Only a sheriff can remove you, after a judge rules.",
    keyRules: [
      "Answer within 10 court days of being served (AB 2347, from 2025).",
      "Missing the deadline lets the landlord win automatically.",
      "After a judgment the sheriff posts a notice, usually 5 days to leave.",
      "You can ask the court for a fee waiver if you cannot afford the fee.",
    ],
    whatToDo: "File a written response on time and call Stay Housed LA at (888) 694-0040 right away.",
    law: "Code of Civil Procedure 1167, 1170.5, 1174; AB 2347 (2024)", sourceUrl: SELFHELP,
    caution: "Verify the timeline details.",
  },
  {
    id: "accommodation", topic: "Disability: ask for a rent due date that matches your SDI",
    plainEnglish: "If your disability makes a rule hard to follow, you can ask the landlord to change it. For example, asking to pay rent a few days later, when your disability check arrives. The landlord has to take the request seriously.",
    keyRules: [
      "Ask in writing. Say how your disability is connected to the request.",
      "Attach a doctor's note if they ask for one.",
      "The landlord must talk it through in good faith.",
      "They can say no only if it is an undue burden or changes the heart of the service.",
      "State law (FEHA) and the federal Fair Housing Act both protect you.",
    ],
    whatToDo: "Keep copies of everything. If they refuse or ignore you, file a complaint with the California Civil Rights Department (calcivilrights.ca.gov) or HUD, or call Disability Rights California or Housing Rights Center.",
    law: "Government Code 12927, 12955; 42 U.S.C. 3604(f)", sourceUrl: "https://calcivilrights.ca.gov/housing/",
    caution: "The request must be tied to your disability. Verify filing deadlines.",
  },
  {
    id: "deposit", topic: "Security deposit",
    plainEnglish: "Most landlords can only ask for one month's rent as a deposit. After you move out they must send your money back, or a list of charges, within 21 days.",
    keyRules: [
      "Cap: one month's rent for most landlords (since Jul 1 2024). Some small landlords can ask for 2 months.",
      "Return or itemize within 21 days after you move out.",
      "Receipts are needed for repairs over $125.",
      "Only for unpaid rent, cleaning back to move-in condition, and damage beyond normal wear.",
      "You can ask for a free walk-through before you move out.",
    ],
    whatToDo: "Send a written demand with your new address. If not paid, sue in small claims court. A landlord who keeps it in bad faith can owe up to twice the deposit.",
    law: "Civil Code 1950.5; AB 12 (2023)", sourceUrl: LEGINFO + "CIV&sectionNum=1950.5",
    caution: "Verify the $125 receipt rule.",
  },
  {
    id: "repairs", topic: "Repairs and a livable home",
    plainEnglish: "Your landlord has to keep your home safe and livable, whatever the lease says. If something is broken, tell them in writing and give them time to fix it.",
    keyRules: [
      "Working heat, hot water, plumbing, electricity and locks. No mold or pests.",
      "A working stove and refrigerator are required in new or renewed leases from Jan 1 2026 (AB 628, verify).",
      "Put every repair request in writing and keep a copy.",
      "Landlord usually gets about 30 days, less for emergencies.",
      "Repair-and-deduct: you can pay for the fix up to one month's rent, no more than twice in 12 months.",
    ],
    whatToDo: "Send a written repair request. If nothing happens, call city code enforcement or talk to legal aid about repair-and-deduct.",
    law: "Civil Code 1941, 1941.1, 1942; AB 628 (2025)", sourceUrl: LEGINFO + "CIV&sectionNum=1942",
    caution: "Do not simply stop paying rent. That is risky and can get you evicted. Ask legal aid first.",
  },
  {
    id: "retaliation", topic: "Payback is not allowed",
    plainEnglish: "A landlord cannot punish you for asking for repairs or using your rights. That means no eviction, rent raise or cut in services as payback.",
    keyRules: [
      "Protected: asking for repairs, complaining to the city, joining a tenant group.",
      "If the landlord acts within 180 days after your complaint, the law assumes it was payback.",
      "Retaliation is a defense in an eviction case.",
    ],
    whatToDo: "Keep proof of dates. Tell the judge and legal aid.",
    law: "Civil Code 1942.5", sourceUrl: LEGINFO + "CIV&sectionNum=1942.5",
  },
  {
    id: "lockout", topic: "Lockouts and utility shut-offs are illegal",
    plainEnglish: "A landlord can never lock you out, turn off your water or power, or take your things to make you leave.",
    keyRules: [
      "No lockouts, removing doors or windows, or removing your belongings.",
      "No shutting off utilities the landlord provides.",
      "You can sue for damages (at least $100 per day) plus lawyer fees.",
    ],
    whatToDo: "Take photos, call the police non-emergency line, and call legal aid.",
    law: "Civil Code 789.3", sourceUrl: LEGINFO + "CIV&sectionNum=789.3",
    caution: "Verify the daily damages amount.",
  },
  {
    id: "entry", topic: "Landlord coming into your home",
    plainEnglish: "Your landlord cannot just walk in. They must give notice first, unless it is a real emergency.",
    keyRules: [
      "24 hours' written notice, during normal business hours.",
      "Allowed for repairs, inspections and showing the home.",
      "No notice needed in an emergency.",
      "A notice sent by mail counts as 6 days.",
    ],
    whatToDo: "Write down each time. Send a written objection. Repeated violations can count as harassment.",
    law: "Civil Code 1954", sourceUrl: LEGINFO + "CIV&sectionNum=1954",
  },
  {
    id: "fees", topic: "Late fees and extra fees",
    plainEnglish: "Late fees must be fair. A landlord cannot make up big fees. New laws also limit how you can be forced to pay.",
    keyRules: [
      "A late fee must be a reasonable guess at the landlord's real cost.",
      "A landlord must accept at least one way to pay that is not cash and not an electronic transfer (SB 611, verify).",
      "You can challenge a big flat late fee as a penalty.",
    ],
    whatToDo: "Dispute the fee in writing and ask what it covers. If it is not fixed, try small claims court or legal aid.",
    law: "Civil Code 1671; SB 611 (2024)", sourceUrl: "https://leginfo.legislature.ca.gov/faces/billTextClient.xhtml?bill_id=202320240SB611",
    caution: "Late-fee limits depend on the facts. Verify.",
  },
  {
    id: "credit", topic: "Get your on-time rent on your credit report",
    plainEnglish: "Landlords with more than 15 units must offer to report your on-time rent to a credit bureau. It is your choice to join. It can help your credit score.",
    keyRules: [
      "Applies to larger landlords, from April 1 2025.",
      "Optional for you. A fee up to $10 per month, or the landlord's real cost, may apply.",
    ],
    whatToDo: "Ask in writing whether AMLI offers it. If they refuse, ask legal aid or the Department of Real Estate (verify).",
    law: "AB 2747 (2024), Civil Code 1954.07 (verify)", sourceUrl: "https://leginfo.legislature.ca.gov/faces/billTextClient.xhtml?bill_id=202320240AB2747",
    caution: "Verify the exact code section.",
  },
  {
    id: "discrimination", topic: "Unfair treatment and where your money comes from",
    plainEnglish: "A landlord cannot treat you unfairly because of who you are or how you pay. Disability benefits and rental vouchers count as income.",
    keyRules: [
      "Protected: race, religion, disability, family status, sex, age and more.",
      "Source of income includes Section 8 vouchers and other aid (SB 329).",
      "No harassment or special rules for a protected group.",
    ],
    whatToDo: "File a complaint with the California Civil Rights Department or HUD. Keep emails and notes.",
    law: "Government Code 12955; SB 329 (2019)", sourceUrl: "https://calcivilrights.ca.gov/housing/",
  },
  {
    id: "withhold", topic: "Can I hold back rent?",
    plainEnglish: "Usually no. Stopping rent can get you evicted. California gives safer steps like repair-and-deduct.",
    keyRules: [
      "Withholding is a defense only for serious livability problems, after notice.",
      "The landlord can still serve a pay-or-quit.",
      "Safer: repair-and-deduct, a code enforcement complaint, or a lawyer's advice first.",
    ],
    whatToDo: "Talk to legal aid before holding back any rent.",
    law: "Civil Code 1941.1, 1942; Green v. Superior Court (1974)", sourceUrl: SELFHELP,
    caution: "Risky. Ask a lawyer first.",
  },
  {
    id: "payment-plan", topic: "Falling behind: ask for a payment plan",
    plainEnglish: "No state law makes a landlord agree to a plan, but a written plan protects you.",
    keyRules: [
      "Get any agreement in writing and signed by both of you.",
      "Ask that no notice or lawsuit be filed while you follow the plan.",
      "Taking partial rent after a notice can sometimes affect their case.",
    ],
    whatToDo: "Do not rely on a spoken promise. Ask legal aid to read any agreement before you sign.",
    law: "Contract law; no specific statute", sourceUrl: SELFHELP,
  },
];

export const EVICTION_STEPS: string[] = [
  "Stay calm. Do not move out and do not ignore it. A notice is not a court order.",
  "Take a photo of the notice and the envelope. Write down the date and how you got it.",
  "Figure out what kind it is: a 3-day pay-or-quit, a 30 or 60 day end-of-tenancy notice, or a lawsuit (summons).",
  "Call Stay Housed LA at (888) 694-0040 and Neighborhood Legal Services at 1-800-433-6251 the same day. Both are free.",
  "If it is a pay-or-quit, check the amount. It can only be rent. If you can pay the exact amount in time, pay and keep proof.",
  "If you get a summons and complaint, you have 10 court days to file a written response. Do not miss this date.",
  "If you cannot afford the court fee, ask for a fee waiver (form FW-001).",
  "Gather proof: lease, rent receipts, repair requests, photos, texts and emails.",
  "If your building is exempt from just cause (AMLI Lex may be), a landlord can still end a month-to-month rental with 30 or 60 days' notice. They still must use the court to remove you.",
  "Never agree to move out, sign anything, or take cash-for-keys without legal advice.",
  "If the landlord locks you out or cuts utilities, that is illegal. Call the police non-emergency line and legal aid.",
  "If your disability plays a part, send a written accommodation request (for example a later due date to match your SDI payments) before things get worse.",
];
