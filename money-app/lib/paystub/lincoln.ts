/**
 * Parser for Lincoln Financial (LFG) disability "Claim Payment" PDFs.
 *
 * Unlike ADP, these have a clean linear text layer (labels immediately followed
 * by their value, no space before the "$"), so pdf-parse on the server reads
 * them reliably — no coordinate geometry needed.
 *
 * The mechanic that matters: Lincoln's Gross Benefit is reduced by "Offsets"
 * (chiefly the California State Disability payment), giving Adjusted Gross;
 * taxes + other deductions come out of that to reach Net Benefit (what actually
 * hits the bank). So:  adjustedGross − taxes − otherDeductions === net.
 */

export type LincolnLine = { label: string; amount: number };

export type LincolnPayment = {
  claim: string | null;
  checkNumber: string | null;
  checkDate: string | null; // ISO
  periodStart: string | null;
  periodEnd: string | null;
  grossBenefit: number | null;
  offsets: number; // paid by CA State Disability, etc.
  adjustedGross: number | null;
  taxesTotal: number;
  deductionsTotal: number;
  net: number | null;
  taxes: LincolnLine[]; // itemized (Federal / State / Social Security / Medicare)
  offsetItems: LincolnLine[]; // e.g. "California State Dis"
  reconciles: boolean;
  diff: number;
};

const money = (s: string | null | undefined): number | null =>
  s == null ? null : Number(parseFloat(s.replace(/[$,]/g, "")).toFixed(2));

function toIso(mdy: string | null | undefined): string | null {
  const m = (mdy ?? "").match(/(\d{2})\/(\d{2})\/(\d{4})/);
  return m ? `${m[3]}-${m[1]}-${m[2]}` : null;
}

const grab = (t: string, re: RegExp): string | null => t.match(re)?.[1] ?? null;

export function parseLincolnPayment(text: string): LincolnPayment {
  const grossBenefit = money(grab(text, /Gross Benefit\$([\d,.]+)/));
  const offsets = money(grab(text, /Offsets\$([\d,.]+)/)) ?? 0;
  const adjustedGross = money(grab(text, /Adjusted Gross\$([\d,.]+)/));
  const taxesTotal = money(grab(text, /Taxes \(Withholding\)\$([\d,.]+)/)) ?? 0;
  const deductionsTotal = money(grab(text, /Other Deductions\$([\d,.]+)/)) ?? 0;
  const net = money(grab(text, /Net Benefit\$([\d,.]+)/));

  // Itemized taxes live between "TaxWithholdings" and the taxes "Total$…".
  const taxBlock = text.match(/TaxWithholdings([\s\S]*?)Total\$/)?.[1] ?? "";
  const taxes: LincolnLine[] = [
    { label: "Taxes:Federal", amount: money(grab(taxBlock, /Federal\$([\d,.]+)/)) ?? 0 },
    { label: "Taxes:CA State", amount: money(grab(taxBlock, /State\$([\d,.]+)/)) ?? 0 },
    { label: "Taxes:Social Security", amount: money(grab(taxBlock, /OASDI\$([\d,.]+)/)) ?? 0 },
    { label: "Taxes:Medicare", amount: money(grab(taxBlock, /Medicare\$([\d,.]+)/)) ?? 0 },
  ].filter((l) => l.amount > 0);

  const offsetItems: LincolnLine[] = [];
  const offsetBlock = text.match(/Offsets\s*Payment DatesAmountReason([\s\S]*?)Total\$/)?.[1] ?? "";
  for (const m of offsetBlock.matchAll(/\$([\d,.]+)([A-Z][A-Z .&-]+?)(?=\d{2}\/|\$|Total|$)/g)) {
    const amt = money(m[1]);
    if (amt) offsetItems.push({ label: m[2].trim().replace(/\s+/g, " "), amount: amt });
  }

  const diff = adjustedGross != null && net != null ? Number((adjustedGross - taxesTotal - deductionsTotal - net).toFixed(2)) : NaN;

  return {
    claim: grab(text, /Claim (\d+) Check/),
    checkNumber: grab(text, /Check Number(\d+)/),
    checkDate: toIso(grab(text, /(\d{2}\/\d{2}\/\d{4})Payment Details/)),
    periodStart: toIso(grab(text, /Begin Payment Date(\d{2}\/\d{2}\/\d{4})/)),
    periodEnd: toIso(grab(text, /End Payment Date(\d{2}\/\d{2}\/\d{4})/)),
    grossBenefit,
    offsets,
    adjustedGross,
    taxesTotal,
    deductionsTotal,
    net,
    taxes,
    offsetItems,
    reconciles: Number.isFinite(diff) && Math.abs(diff) < 0.02,
    diff,
  };
}
