/**
 * Default category mapping for ADP paystub lines.
 *
 * ADP codes (Dn1, Ms1, 401K, …) are stable per employer, so a map-once/reuse
 * default gets almost everything right; the upload preview lets Chris override
 * any line before posting. Match is by case-insensitive substring on the label.
 */

// The tree the rest of the app uses is "Personal Income:*". Rows posted before
// this was corrected still say the bare "Income:Paycheck", which is why the Tax
// Center matches on both names (see WAGE_CATEGORIES in lib/tax-actuals.ts).
export const GROSS_CATEGORY = "Personal Income:Paycheck";
export const OTHER_ACCOUNT_TRANSFER = "Transfer:Paycheck";

const RULES: { test: RegExp; category: string }[] = [
  // Taxes
  { test: /federal income tax/i, category: "Taxes:Federal" },
  { test: /social security/i, category: "Taxes:Social Security" },
  { test: /medicare/i, category: "Taxes:Medicare" },
  { test: /state income tax/i, category: "Taxes:CA State" },
  { test: /sdi/i, category: "Taxes:CA SDI" },
  // Retirement
  { test: /401k ln|401 k ln|401k loan/i, category: "Retirement:401(k) Loan Repayment" },
  // ADP writes the bonus deferral as "41B 401Bonprtax" — no "k" after the 401,
  // so the generic /401 ?k/ below never caught it and $1,048 of real 401(k)
  // contributions were landing in Payroll:Other. It is the same plan, just the
  // slice withheld from bonus/incentive pay (Chris elects 5% base + 4% bonus).
  { test: /401 ?bon|bonprtax/i, category: "Retirement:401(k)" },
  { test: /401 ?k/i, category: "Retirement:401(k)" },
  // Health
  { test: /healthcare/i, category: "Health & Medical:Medical Premium" },
  { test: /medical/i, category: "Health & Medical:HSA Contribution" }, // ADP "Md2 Medical" is Chris's HSA, not a premium

  { test: /dental/i, category: "Health & Medical:Dental" },
  { test: /vision/i, category: "Health & Medical:Vision" },
  // Insurance & other
  { test: /ltd|disability/i, category: "Insurance:Disability" },
  { test: /sps life|spouse/i, category: "Insurance:Life (Spouse)" },
  { test: /opt lif|life/i, category: "Insurance:Life" },
  { test: /ad ?& ?d|\bad1\b/i, category: "Insurance:AD&D" },
  { test: /legal/i, category: "Legal Plan" },
  { test: /imp splf|imputed/i, category: "Payroll:Imputed" },
];

export function categoryForLine(label: string): string {
  for (const r of RULES) if (r.test.test(label)) return r.category;
  return "Payroll:Other";
}
