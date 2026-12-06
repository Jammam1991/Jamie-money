/**
 * Shared shapes for the Tax Center.
 *
 * Kept out of `tax-center-actions.ts` because a `"use server"` module may only
 * export async functions — a type or constant alongside them breaks the build.
 */

import type { TaxPlanInputs } from "./tax-engine";

export type TaxSide = "personal" | "business";

/** Bucket is private; every path is `${user.id}/…` so RLS scopes it per user. */
export const TAX_DOCS_BUCKET = "tax-documents";

export type SavedPlan = {
  inputs: Partial<TaxPlanInputs>;
  /** Field names the user hand-edited. Untouched fields keep tracking the books. */
  overrides: string[];
  updatedAt: string | null;
};

export type TaxNote = {
  id: string;
  side: TaxSide;
  tax_year: number | null;
  title: string;
  body: string | null;
  kind: "question" | "note" | "todo";
  status: "open" | "asked" | "resolved";
  priority: "high" | "normal" | "low";
  cpa_answer: string | null;
  /**
   * Whether this note appears on the shared-access page.
   *
   * Set per note rather than inferred from `side`: a business note can be a
   * private to-do, and a personal one ("what does the divorce change about my
   * filing status?") can be exactly what the accountant needs. Business notes
   * default to shared because that's what they already did; personal ones
   * default to private, which is what the shared page has always promised.
   */
  shared_with_cpa: boolean;
  sort_order: number;
  created_at: string;
  updated_at: string;
  resolved_at: string | null;
};

export type TaxDocument = {
  id: string;
  side: TaxSide;
  tax_year: number | null;
  note_id: string | null;
  /**
   * Which line of the Global CPA checklist this file answers, if any — a key
   * from `tax-cpa-checklist.ts` or a `custom:` one. Null is a loose document
   * for the year, which is what everything uploaded from CPA Prep starts as.
   */
  checklist_item_key: string | null;
  file_name: string;
  file_path: string;
  mime_type: string | null;
  size_bytes: number | null;
  /** An alternate display name, shown instead of the filename. Rarely set. */
  label: string | null;
  /**
   * A sentence about the file for whoever opens it — including the accountant
   * on the shared-access page, which shows it under the name. Distinct from
   * `label`, which *replaces* the name and so can't hold an explanation.
   */
  note: string | null;
  /**
   * Whether this file appears on the shared-access page. Opt-in per file: which
   * checklist section a document was attached to used to decide this by way of
   * `side`, which meant a Stripe 1099-K (personal section, business reality)
   * stayed hidden while an unrelated business file was visible by default.
   */
  shared_with_cpa: boolean;
  created_at: string;
};

/**
 * The subset of a note the UI is allowed to patch.
 *
 * `side` is in here so a note filed under the wrong Tax Center can be moved
 * rather than retyped. `updateTaxNote` carries the note's attachments across
 * with it — files are filed by side too, and left behind they'd belong to a
 * note that no longer lives on their page.
 */
export type TaxNotePatch = Partial<
  Pick<
    TaxNote,
    | "title"
    | "body"
    | "kind"
    | "side"
    | "status"
    | "priority"
    | "cpa_answer"
    | "shared_with_cpa"
    | "sort_order"
  >
>;

/** Where an item on the CPA checklist stands. */
export type TaxChecklistStatus = "needed" | "have" | "na";

/**
 * One row of the CPA checklist. The wording of a catalog item lives in
 * `tax-cpa-checklist.ts`; this is only what Chris did with it. Rows whose
 * `item_key` starts with `custom:` are ones he typed himself, so they carry
 * their own title.
 */
export type TaxChecklistRow = {
  id: string;
  tax_year: number;
  item_key: string;
  status: TaxChecklistStatus;
  note: string | null;
  title: string | null;
  section: string | null;
  created_at: string;
  updated_at: string;
};

/**
 * One split of a refund: an amount, where it went, and why. A refund with no
 * allocations yet just hasn't been broken down — the leftover (refund amount
 * minus the sum of its allocations) is shown as unallocated rather than
 * forced to balance.
 */
export type TaxRefundAllocation = {
  id: string;
  refund_id: string;
  amount: number;
  destination: string;
  description: string | null;
  sort_order: number;
  created_at: string;
  updated_at: string;
};

/**
 * One typed refund for a tax year — e.g. "Federal" or "State" — each with its
 * own amount and its own breakdown of where that money went.
 */
export type TaxRefund = {
  id: string;
  tax_year: number;
  refund_type: string;
  amount: number;
  sort_order: number;
  created_at: string;
  updated_at: string;
  allocations: TaxRefundAllocation[];
};

/**
 * The actual filed result for one tax year — entered by hand once the return
 * is done. Separate from `TaxScenario` (forward-looking "what if" planning):
 * this is the after-the-fact record, and the one jamie-money's Tax Center
 * reads through the export endpoint. Refunds (possibly several types, each
 * split into where it went) live in `refunds`.
 */
export type TaxFilingResult = {
  id: string;
  tax_year: number;
  taxes_paid: number | null;
  /**
   * What Jamie earned that year. Money App only tracks Chris's books, so this
   * is the one number about her that has to be typed in by hand — it feeds
   * the "married filing jointly vs two single returns" estimate on
   * jamie-money's Tax Story.
   */
  jamie_income: number | null;
  refunds: TaxRefund[];
  created_at: string;
  updated_at: string;
};

/** A saved "what if" case on the Global Tax Center. */
export type TaxScenario = {
  id: string;
  tax_year: number;
  name: string;
  description: string | null;
  /** A full GlobalTaxInputs blob, stored loose so new fields need no migration. */
  inputs: Record<string, unknown>;
  is_baseline: boolean;
  sort_order: number;
  created_at: string;
  updated_at: string;
};
