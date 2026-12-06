"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { suggestTaxCategory } from "@/lib/tax-categories";
import type { TaxPlanInputs } from "@/lib/tax-engine";
import type {
  SavedPlan,
  TaxChecklistRow,
  TaxChecklistStatus,
  TaxDocument,
  TaxFilingResult,
  TaxNote,
  TaxNotePatch,
  TaxRefund,
  TaxRefundAllocation,
  TaxScenario,
  TaxSide,
} from "@/lib/tax-center-types";

const pagePath = (side: TaxSide) => (side === "business" ? "/business/tax" : "/personal/tax");

async function authed() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  return { supabase, user };
}

// ─── Plans ────────────────────────────────────────────────────────────────────

export async function loadTaxPlan(side: TaxSide, year: number): Promise<SavedPlan | null> {
  const { supabase, user } = await authed();
  if (!user) return null;

  const { data } = await supabase
    .from("tax_plans")
    .select("inputs, overrides, updated_at")
    .eq("user_id", user.id)
    .eq("side", side)
    .eq("tax_year", year)
    .limit(1);

  const row = (data ?? [])[0];
  if (!row) return null;
  return {
    inputs: (row.inputs ?? {}) as Partial<TaxPlanInputs>,
    overrides: Array.isArray(row.overrides) ? (row.overrides as string[]) : [],
    updatedAt: row.updated_at ?? null,
  };
}

export async function saveTaxPlan(
  side: TaxSide,
  year: number,
  inputs: Partial<TaxPlanInputs>,
  overrides: string[]
): Promise<{ error: string | null }> {
  const { supabase, user } = await authed();
  if (!user) return { error: "Not signed in." };

  const { error } = await supabase.from("tax_plans").upsert(
    {
      user_id: user.id,
      side,
      tax_year: year,
      inputs,
      overrides,
      updated_at: new Date().toISOString(),
    },
    { onConflict: "user_id,side,tax_year" }
  );
  if (error) return { error: error.message };

  revalidatePath(pagePath(side));
  return { error: null };
}

/** Drop every saved override so the year re-reads entirely from the ledger. */
export async function resetTaxPlan(side: TaxSide, year: number): Promise<{ error: string | null }> {
  const { supabase, user } = await authed();
  if (!user) return { error: "Not signed in." };

  const { error } = await supabase
    .from("tax_plans")
    .delete()
    .eq("user_id", user.id)
    .eq("side", side)
    .eq("tax_year", year);
  if (error) return { error: error.message };

  revalidatePath(pagePath(side));
  return { error: null };
}

// ─── CPA notes ────────────────────────────────────────────────────────────────

export async function listTaxNotes(side: TaxSide, year: number | null): Promise<TaxNote[]> {
  const { supabase, user } = await authed();
  if (!user) return [];

  let qb = supabase
    .from("tax_notes")
    .select("*")
    .eq("user_id", user.id)
    .eq("side", side);
  // A null year means "standing item" — those show on every year alongside the
  // ones filed against this specific year.
  if (year !== null) qb = qb.or(`tax_year.eq.${year},tax_year.is.null`);

  const { data } = await qb.order("sort_order").order("created_at", { ascending: false });
  return (data ?? []) as TaxNote[];
}

/**
 * Every question and note for a year, both sides at once — what the Global Tax
 * Center shows, so "things to raise with the accountant" is one list rather
 * than two that never see each other. Each row carries its own `side`, which is
 * what the UI tags them with and what edits revalidate against.
 */
export async function listAllTaxNotes(year: number): Promise<TaxNote[]> {
  const { supabase, user } = await authed();
  if (!user) return [];

  const { data } = await supabase
    .from("tax_notes")
    .select("*")
    .eq("user_id", user.id)
    // A null year is a standing item — it belongs on every year.
    .or(`tax_year.eq.${year},tax_year.is.null`)
    .order("sort_order")
    .order("created_at", { ascending: false });
  return (data ?? []) as TaxNote[];
}

export async function createTaxNote(input: {
  side: TaxSide;
  taxYear: number | null;
  title: string;
  body?: string;
  kind?: TaxNote["kind"];
  priority?: TaxNote["priority"];
  /** Show this one on the shared-access page. Defaults to what the side already
   *  did: business notes were always visible there, personal ones never were. */
  sharedWithCpa?: boolean;
}): Promise<{ error: string | null; id?: string }> {
  const { supabase, user } = await authed();
  if (!user) return { error: "Not signed in." };
  if (!input.title.trim()) return { error: "Give it a title first." };

  const { data, error } = await supabase
    .from("tax_notes")
    .insert({
      user_id: user.id,
      side: input.side,
      tax_year: input.taxYear,
      title: input.title.trim(),
      body: input.body?.trim() || null,
      kind: input.kind ?? "question",
      priority: input.priority ?? "normal",
      shared_with_cpa: input.sharedWithCpa ?? input.side === "business",
    })
    .select("id")
    .single();
  if (error) return { error: error.message };

  revalidatePath(pagePath(input.side));
  return { error: null, id: data?.id as string };
}

export async function updateTaxNote(
  id: string,
  side: TaxSide,
  patch: TaxNotePatch
): Promise<{ error: string | null }> {
  const { supabase, user } = await authed();
  if (!user) return { error: "Not signed in." };

  const next: Record<string, unknown> = { ...patch, updated_at: new Date().toISOString() };
  // Stamp (or clear) the resolved time alongside the status so the two can't drift.
  if (patch.status) next.resolved_at = patch.status === "resolved" ? new Date().toISOString() : null;

  const { error } = await supabase.from("tax_notes").update(next).eq("id", id).eq("user_id", user.id);
  if (error) return { error: error.message };

  // Moving a note to the other Tax Center has to take its files with it.
  // `listTaxDocuments` filters by side, so attachments left behind would show
  // on neither page: not the old one (the note has gone) and not the new one
  // (the files are still stamped with the side they came from).
  if (patch.side && patch.side !== side) {
    const { error: docsError } = await supabase
      .from("tax_documents")
      .update({ side: patch.side })
      .eq("note_id", id)
      .eq("user_id", user.id);
    if (docsError) return { error: docsError.message };
    revalidatePath(pagePath(patch.side));
  }
  // Global lists both sides, so it goes stale on any note edit, not just a move.
  revalidatePath("/global/tax");

  revalidatePath(pagePath(side));
  return { error: null };
}

export async function deleteTaxNote(id: string, side: TaxSide): Promise<{ error: string | null }> {
  const { supabase, user } = await authed();
  if (!user) return { error: "Not signed in." };

  const { error } = await supabase.from("tax_notes").delete().eq("id", id).eq("user_id", user.id);
  if (error) return { error: error.message };

  revalidatePath(pagePath(side));
  return { error: null };
}

// ─── Documents ────────────────────────────────────────────────────────────────
//
// The file bytes go straight from the browser to Supabase Storage (RLS keeps
// each user inside their own folder). Routing megabyte PDFs through a server
// action would hit the request body limit. These actions only track the row.

export async function listTaxDocuments(side: TaxSide, year: number | null): Promise<TaxDocument[]> {
  const { supabase, user } = await authed();
  if (!user) return [];

  let qb = supabase.from("tax_documents").select("*").eq("user_id", user.id).eq("side", side);
  if (year !== null) qb = qb.or(`tax_year.eq.${year},tax_year.is.null`);

  const { data } = await qb.order("created_at", { ascending: false });
  return (data ?? []) as TaxDocument[];
}

/**
 * Every file filed against a tax year, both sides at once.
 *
 * The Global checklist is the one screen that shouldn't care whether a document
 * was uploaded from Personal or Business — a closing statement is a closing
 * statement. So this deliberately ignores `side`, unlike `listTaxDocuments`,
 * and the checklist buckets the result by `checklist_item_key` in memory.
 *
 * Naming the columns rather than `select("*")` is what makes the missing-column
 * case detectable: before `supabase/tax_checklist_documents.sql` has been run,
 * this errors instead of silently handing back rows with no key on them.
 */
export async function listChecklistDocuments(
  year: number
): Promise<{ documents: TaxDocument[]; columnMissing: boolean }> {
  const { supabase, user } = await authed();
  if (!user) return { documents: [], columnMissing: false };

  const columns =
    "id, side, tax_year, note_id, checklist_item_key, file_name, file_path, mime_type, size_bytes, label, note, shared_with_cpa, created_at";
  const { data, error } = await supabase
    .from("tax_documents")
    .select(columns)
    .eq("user_id", user.id)
    .eq("tax_year", year)
    .order("created_at", { ascending: false });

  if (error) {
    if (!isMissingColumn(error)) return { documents: [], columnMissing: false };
    // Column isn't there yet. The files themselves still are, so show them as
    // loose documents rather than pretending the year is empty.
    const { data: fallback } = await supabase
      .from("tax_documents")
      .select("*")
      .eq("user_id", user.id)
      .eq("tax_year", year)
      .order("created_at", { ascending: false });
    const documents = ((fallback ?? []) as TaxDocument[]).map((d) => ({
      ...d,
      checklist_item_key: null,
    }));
    return { documents, columnMissing: true };
  }

  return { documents: (data ?? []) as unknown as TaxDocument[], columnMissing: false };
}

export async function recordTaxDocument(input: {
  side: TaxSide;
  taxYear: number | null;
  noteId: string | null;
  fileName: string;
  filePath: string;
  mimeType: string | null;
  sizeBytes: number | null;
  label?: string | null;
  /** Set when the upload came from a line on the Global CPA checklist. */
  checklistItemKey?: string | null;
}): Promise<{ error: string | null }> {
  const { supabase, user } = await authed();
  if (!user) return { error: "Not signed in." };

  // Storage paths are namespaced by user id; refuse anything outside that
  // folder so a crafted path can't register a file that isn't the user's.
  if (!input.filePath.startsWith(`${user.id}/`)) return { error: "Bad file path." };

  const row: Record<string, unknown> = {
    user_id: user.id,
    side: input.side,
    tax_year: input.taxYear,
    note_id: input.noteId,
    file_name: input.fileName,
    file_path: input.filePath,
    mime_type: input.mimeType,
    size_bytes: input.sizeBytes,
    label: input.label ?? null,
  };
  // Left off entirely when there's no key, so an un-migrated database keeps
  // working for the CPA Prep uploader that never sets one.
  if (input.checklistItemKey) row.checklist_item_key = input.checklistItemKey;

  const { error } = await supabase.from("tax_documents").insert(row);
  if (error) {
    return {
      error: isMissingColumn(error)
        ? "Attaching files to checklist items isn't set up yet — run supabase/tax_checklist_documents.sql."
        : error.message,
    };
  }

  revalidatePath(pagePath(input.side));
  if (input.checklistItemKey) revalidatePath("/global/tax");
  return { error: null };
}

/**
 * Shows or hides one file on the shared-access page.
 *
 * Per file rather than per side: the section a document was filed under is a
 * statement about what the document IS, not about who should read it, and
 * conflating the two is how a Stripe 1099-K ends up invisible to the accountant
 * while something personal ends up visible to a guest.
 */
export async function setTaxDocumentShared(
  id: string,
  shared: boolean
): Promise<{ error: string | null }> {
  const { supabase, user } = await authed();
  if (!user) return { error: "Not signed in." };

  const { data, error } = await supabase
    .from("tax_documents")
    .update({ shared_with_cpa: shared })
    .eq("id", id)
    .eq("user_id", user.id)
    .select("side")
    .maybeSingle();
  if (error) {
    return {
      error: isMissingColumn(error)
        ? "Per-file sharing isn't set up yet — run supabase/tax_document_sharing.sql."
        : error.message,
    };
  }
  if (!data) return { error: "Document not found." };

  revalidatePath("/global/tax");
  revalidatePath(pagePath(data.side as TaxSide));
  return { error: null };
}

/**
 * The same switch, thrown for a whole list at once.
 *
 * Sharing is deliberately per file, and it stays that way — this changes how
 * many clicks it takes, not who decides. Thirty-odd files uploaded across a
 * filing season is a normal amount, and ticking each one to answer "why can't
 * my accountant see anything" is the kind of chore that ends with somebody
 * giving up halfway and shipping a half-shared year.
 *
 * One statement, not one per id, so the list can't end up partly flipped if the
 * connection drops in the middle. The `user_id` filter is what keeps a crafted
 * list of ids from touching anybody else's files.
 */
export async function setTaxDocumentsShared(
  ids: string[],
  shared: boolean
): Promise<{ error: string | null; changed: number }> {
  const { supabase, user } = await authed();
  if (!user) return { error: "Not signed in.", changed: 0 };
  if (ids.length === 0) return { error: null, changed: 0 };

  const { data, error } = await supabase
    .from("tax_documents")
    .update({ shared_with_cpa: shared })
    .in("id", ids)
    .eq("user_id", user.id)
    .select("side");

  if (error) {
    return {
      error: isMissingColumn(error)
        ? "Per-file sharing isn't set up yet — run supabase/tax_document_sharing.sql."
        : error.message,
      changed: 0,
    };
  }

  const rows = (data ?? []) as Array<{ side: TaxSide }>;
  revalidatePath("/global/tax");
  for (const side of new Set(rows.map((r) => r.side))) revalidatePath(pagePath(side));
  return { error: null, changed: rows.length };
}

/**
 * Sets (or clears) the note on an uploaded file. The note is visible to anyone
 * the documents section is shared with, so this is the one field on a document
 * written with an outside reader in mind.
 */
export async function setTaxDocumentNote(
  id: string,
  note: string | null
): Promise<{ error: string | null }> {
  const { supabase, user } = await authed();
  if (!user) return { error: "Not signed in." };

  const { data, error } = await supabase
    .from("tax_documents")
    .update({ note: note?.trim() || null })
    .eq("id", id)
    .eq("user_id", user.id)
    .select("side")
    .maybeSingle();
  if (error) {
    return {
      error: isMissingColumn(error)
        ? "Notes on files aren't set up yet — run supabase/tax_document_notes.sql."
        : error.message,
    };
  }
  if (!data) return { error: "Document not found." };

  revalidatePath("/global/tax");
  revalidatePath(pagePath(data.side as TaxSide));
  return { error: null };
}

/**
 * Renames a file for display. `label` overrides the filename everywhere the
 * document is listed — both Tax Centers, the Global checklist and the CPA
 * portal all read `label || file_name`.
 *
 * Null puts the real filename back. Nothing touches Storage: the blob keeps the
 * path it was uploaded under, so an old signed URL and the orphan-cleanup rule
 * both still line up.
 */
export async function setTaxDocumentLabel(
  id: string,
  label: string | null
): Promise<{ error: string | null }> {
  const { supabase, user } = await authed();
  if (!user) return { error: "Not signed in." };

  const clean = label?.trim().slice(0, 200) || null;

  const { data, error } = await supabase
    .from("tax_documents")
    .update({ label: clean })
    .eq("id", id)
    .eq("user_id", user.id)
    .select("side")
    .maybeSingle();
  if (error) return { error: error.message };
  if (!data) return { error: "Document not found." };

  revalidatePath("/global/tax");
  revalidatePath(pagePath(data.side as TaxSide));
  return { error: null };
}

/**
 * Files an already-uploaded document under a checklist line, or unfiles it.
 * This is how something uploaded in CPA Prep gets claimed by the line that
 * asked for it, without re-uploading the same PDF.
 */
export async function setDocumentChecklistItem(
  id: string,
  itemKey: string | null
): Promise<{ error: string | null }> {
  const { supabase, user } = await authed();
  if (!user) return { error: "Not signed in." };

  const { data, error } = await supabase
    .from("tax_documents")
    .update({ checklist_item_key: itemKey })
    .eq("id", id)
    .eq("user_id", user.id)
    .select("side")
    .maybeSingle();
  if (error) {
    return {
      error: isMissingColumn(error)
        ? "Attaching files to checklist items isn't set up yet — run supabase/tax_checklist_documents.sql."
        : error.message,
    };
  }
  if (!data) return { error: "Document not found." };

  revalidatePath("/global/tax");
  revalidatePath(pagePath(data.side as TaxSide));
  return { error: null };
}

/** Removes the DB row and hands back the storage path for the client to delete. */
export async function deleteTaxDocument(
  id: string,
  side: TaxSide
): Promise<{ error: string | null; filePath?: string }> {
  const { supabase, user } = await authed();
  if (!user) return { error: "Not signed in." };

  const { data: doc } = await supabase
    .from("tax_documents")
    .select("file_path")
    .eq("id", id)
    .eq("user_id", user.id)
    .single();
  if (!doc) return { error: "Document not found." };

  const { error } = await supabase.from("tax_documents").delete().eq("id", id).eq("user_id", user.id);
  if (error) return { error: error.message };

  revalidatePath(pagePath(side));
  // The same file can be showing on the checklist, so that page is stale now
  // too — whichever screen the Remove was clicked on.
  revalidatePath("/global/tax");
  return { error: null, filePath: doc.file_path as string };
}

// ─── Schedule C tagging ───────────────────────────────────────────────────────

/**
 * Fill in `tax_category` on every income/COGS/expense account that doesn't have
 * one yet, guessing from the account path. Without this the Schedule C roll-up
 * dumps everything into "untagged" and the line-by-line breakdown is useless.
 *
 * Only touches accounts where the field is null, so a hand-picked tag survives.
 */
export async function autoTagBusinessAccounts(): Promise<{ error: string | null; tagged: number }> {
  const { supabase, user } = await authed();
  if (!user) return { error: "Not signed in.", tagged: 0 };

  const { data: accounts, error: readErr } = await supabase
    .from("business_accounts")
    .select("id, path, classification, tax_category")
    .eq("user_id", user.id)
    .in("classification", ["income", "other_income", "cogs", "expense", "other_expense"])
    .is("tax_category", null);
  if (readErr) return { error: readErr.message, tagged: 0 };

  let tagged = 0;
  for (const acct of accounts ?? []) {
    // suggestTaxCategory only understands the three base classifications; the
    // "other_" variants roll into the same buckets on the return.
    const base = (acct.classification as string).replace(/^other_/, "");
    const code = suggestTaxCategory(acct.path as string, base);
    if (!code) continue;
    const { error } = await supabase
      .from("business_accounts")
      .update({ tax_category: code })
      .eq("id", acct.id)
      .eq("user_id", user.id);
    if (!error) tagged++;
  }

  revalidatePath("/business/tax");
  revalidatePath("/business/reports/schedule-c");
  revalidatePath("/business/accounts");
  return { error: null, tagged };
}

// ─── CPA checklist (Global Tax Center) ────────────────────────────────────────
//
// The wording of every item lives in `lib/tax-cpa-checklist.ts`. These rows are
// only the state: got it, doesn't apply, and any note. An item with no row is
// simply still outstanding, so a fresh year needs no seeding.

/** True when the table hasn't been created yet, rather than a real failure. */
function isMissingTable(err: { code?: string; message?: string } | null): boolean {
  if (!err) return false;
  return (
    err.code === "42P01" ||
    err.code === "PGRST205" ||
    /relation .* does not exist|could not find the table/i.test(err.message ?? "")
  );
}

/**
 * True when a column referenced in the query doesn't exist yet — i.e. the
 * migration hasn't been run. `42703` is Postgres; `PGRST204` is PostgREST
 * failing to find the column in its cached schema.
 */
function isMissingColumn(err: { code?: string; message?: string } | null): boolean {
  if (!err) return false;
  return (
    err.code === "42703" ||
    err.code === "PGRST204" ||
    /column .* does not exist|could not find the .* column/i.test(err.message ?? "")
  );
}

export async function listTaxChecklist(
  year: number
): Promise<{ rows: TaxChecklistRow[]; tableMissing: boolean }> {
  const { supabase, user } = await authed();
  if (!user) return { rows: [], tableMissing: false };

  const { data, error } = await supabase
    .from("tax_checklist_state")
    .select("*")
    .eq("user_id", user.id)
    .eq("tax_year", year);

  // The page is useful read-only, so a missing table downgrades to "can't save"
  // instead of blowing up the whole Tax Center.
  if (error) return { rows: [], tableMissing: isMissingTable(error) };
  return { rows: (data ?? []) as TaxChecklistRow[], tableMissing: false };
}

export async function setTaxChecklistItem(input: {
  year: number;
  itemKey: string;
  status?: TaxChecklistStatus;
  note?: string | null;
}): Promise<{ error: string | null }> {
  const { supabase, user } = await authed();
  if (!user) return { error: "Not signed in." };

  const patch: Record<string, unknown> = {
    user_id: user.id,
    tax_year: input.year,
    item_key: input.itemKey,
    updated_at: new Date().toISOString(),
  };
  if (input.status) patch.status = input.status;
  if (input.note !== undefined) patch.note = input.note?.trim() || null;

  const { error } = await supabase
    .from("tax_checklist_state")
    .upsert(patch, { onConflict: "user_id,tax_year,item_key" });
  if (error) {
    return {
      error: isMissingTable(error)
        ? "Checklist storage isn't set up yet — run supabase/tax_checklist.sql."
        : error.message,
    };
  }

  revalidatePath("/global/tax");
  return { error: null };
}

export async function addTaxChecklistItem(input: {
  year: number;
  title: string;
  section: string;
}): Promise<{ error: string | null }> {
  const { supabase, user } = await authed();
  if (!user) return { error: "Not signed in." };
  if (!input.title.trim()) return { error: "Give the item a name first." };

  const { error } = await supabase.from("tax_checklist_state").insert({
    user_id: user.id,
    tax_year: input.year,
    // The `custom:` prefix is what tells the page to read the title off the row
    // instead of looking for a catalog entry that will never exist.
    item_key: `custom:${crypto.randomUUID()}`,
    status: "needed",
    title: input.title.trim(),
    section: input.section,
  });
  if (error) {
    return {
      error: isMissingTable(error)
        ? "Checklist storage isn't set up yet — run supabase/tax_checklist.sql."
        : error.message,
    };
  }

  revalidatePath("/global/tax");
  return { error: null };
}

/**
 * Deletes the row. For a custom item that removes it entirely; for a catalog
 * item it just resets it to "still needed", since the item itself lives in code.
 */
export async function clearTaxChecklistItem(
  year: number,
  itemKey: string
): Promise<{ error: string | null }> {
  const { supabase, user } = await authed();
  if (!user) return { error: "Not signed in." };

  const { error } = await supabase
    .from("tax_checklist_state")
    .delete()
    .eq("user_id", user.id)
    .eq("tax_year", year)
    .eq("item_key", itemKey);
  if (error) return { error: error.message };

  revalidatePath("/global/tax");
  return { error: null };
}

// ─── Scenarios (Global Tax Center) ────────────────────────────────────────────

export async function listTaxScenarios(year: number): Promise<TaxScenario[]> {
  const { supabase, user } = await authed();
  if (!user) return [];

  const { data } = await supabase
    .from("tax_scenarios")
    .select("*")
    .eq("user_id", user.id)
    .eq("tax_year", year)
    // Baseline first — everything else is measured against it.
    .order("is_baseline", { ascending: false })
    .order("sort_order")
    .order("created_at");
  return (data ?? []) as TaxScenario[];
}

export async function saveTaxScenario(input: {
  id?: string;
  year: number;
  name: string;
  description?: string | null;
  inputs: Record<string, unknown>;
  isBaseline?: boolean;
}): Promise<{ error: string | null; id?: string }> {
  const { supabase, user } = await authed();
  if (!user) return { error: "Not signed in." };
  if (!input.name.trim()) return { error: "Give the scenario a name." };

  if (input.id) {
    const { error } = await supabase
      .from("tax_scenarios")
      .update({
        name: input.name.trim(),
        description: input.description ?? null,
        inputs: input.inputs,
        updated_at: new Date().toISOString(),
      })
      .eq("id", input.id)
      .eq("user_id", user.id);
    if (error) return { error: error.message };
    revalidatePath("/global/tax");
    return { error: null, id: input.id };
  }

  const { data, error } = await supabase
    .from("tax_scenarios")
    .insert({
      user_id: user.id,
      tax_year: input.year,
      name: input.name.trim(),
      description: input.description ?? null,
      inputs: input.inputs,
      is_baseline: input.isBaseline ?? false,
    })
    .select("id")
    .single();
  if (error) return { error: error.message };

  revalidatePath("/global/tax");
  return { error: null, id: data?.id as string };
}

export async function deleteTaxScenario(id: string): Promise<{ error: string | null }> {
  const { supabase, user } = await authed();
  if (!user) return { error: "Not signed in." };

  // The baseline is what every other scenario is compared against, so it can't
  // be deleted out from under them — it can only be edited.
  const { data: row } = await supabase
    .from("tax_scenarios")
    .select("is_baseline")
    .eq("id", id)
    .eq("user_id", user.id)
    .single();
  if (row?.is_baseline) return { error: "That's the baseline — edit it instead of deleting it." };

  const { error } = await supabase.from("tax_scenarios").delete().eq("id", id).eq("user_id", user.id);
  if (error) return { error: error.message };

  revalidatePath("/global/tax");
  return { error: null };
}

// ─── Filed results (Global Tax Center) ────────────────────────────────────────
// What actually happened once a year's return was filed — as opposed to
// `tax_scenarios`, which is forward-looking planning. This is the one
// jamie-money's Tax Center reads through /api/tax-center/export.
//
// A year can have several typed refunds (Federal, State, ...), each split
// into where that money went with a reason. `tax_filing_refunds` and
// `tax_filing_refund_allocations` may not exist yet on a fresh database —
// same "run the .sql file" bootstrap as `tax_checklist_state` — so every read
// degrades to an empty breakdown instead of failing the whole page.

export async function listTaxFilingResults(): Promise<TaxFilingResult[]> {
  const { supabase, user } = await authed();
  if (!user) return [];

  const [{ data: results }, refundsRes, allocsRes] = await Promise.all([
    supabase.from("tax_filing_results").select("*").eq("user_id", user.id).order("tax_year", { ascending: false }),
    supabase.from("tax_filing_refunds").select("*").eq("user_id", user.id).order("sort_order"),
    supabase.from("tax_filing_refund_allocations").select("*").eq("user_id", user.id).order("sort_order"),
  ]);

  const allocsByRefund = new Map<string, TaxRefundAllocation[]>();
  if (!isMissingTable(allocsRes.error)) {
    for (const row of (allocsRes.data ?? []) as TaxRefundAllocation[]) {
      const list = allocsByRefund.get(row.refund_id) ?? [];
      list.push(row);
      allocsByRefund.set(row.refund_id, list);
    }
  }

  const refundsByYear = new Map<number, TaxRefund[]>();
  if (!isMissingTable(refundsRes.error)) {
    for (const row of (refundsRes.data ?? []) as Omit<TaxRefund, "allocations">[]) {
      const list = refundsByYear.get(row.tax_year) ?? [];
      list.push({ ...row, allocations: allocsByRefund.get(row.id) ?? [] });
      refundsByYear.set(row.tax_year, list);
    }
  }

  return ((results ?? []) as Omit<TaxFilingResult, "refunds">[]).map((r) => ({
    ...r,
    refunds: refundsByYear.get(r.tax_year) ?? [],
  }));
}

/**
 * Saves a whole year in one shot: the taxes-paid figure plus every refund and
 * its allocations. Refunds/allocations present in the draft but missing an
 * `id` are new; existing ids are updated; any id that WAS on the year but
 * isn't in this draft anymore was deleted client-side and gets removed here.
 */
export async function saveTaxFilingYear(input: {
  year: number;
  taxesPaid: number | null;
  jamieIncome: number | null;
  refunds: Array<{
    id: string | null;
    refundType: string;
    amount: number;
    allocations: Array<{ id: string | null; amount: number; destination: string; description: string | null }>;
  }>;
}): Promise<{ error: string | null }> {
  const { supabase, user } = await authed();
  if (!user) return { error: "Not signed in." };

  const { error: parentErr } = await supabase.from("tax_filing_results").upsert(
    {
      user_id: user.id,
      tax_year: input.year,
      taxes_paid: input.taxesPaid,
      jamie_income: input.jamieIncome,
      updated_at: new Date().toISOString(),
    },
    { onConflict: "user_id,tax_year" }
  );
  if (parentErr) return { error: parentErr.message };
  if (input.refunds.length === 0) return { error: null };

  const { data: existingRefunds, error: existingErr } = await supabase
    .from("tax_filing_refunds")
    .select("id")
    .eq("user_id", user.id)
    .eq("tax_year", input.year);
  if (existingErr) {
    return {
      error: isMissingTable(existingErr)
        ? "Refund storage isn't set up yet — run supabase/tax_filing_refunds.sql."
        : existingErr.message,
    };
  }

  const keepRefundIds = new Set(input.refunds.filter((r) => r.id).map((r) => r.id as string));
  const staleRefundIds = (existingRefunds ?? []).map((r) => r.id as string).filter((id) => !keepRefundIds.has(id));
  if (staleRefundIds.length) {
    // Allocations cascade with their parent refund (ON DELETE CASCADE).
    const { error } = await supabase.from("tax_filing_refunds").delete().in("id", staleRefundIds).eq("user_id", user.id);
    if (error) return { error: error.message };
  }

  for (const [i, refund] of input.refunds.entries()) {
    let refundId = refund.id;
    if (refundId) {
      const { error } = await supabase
        .from("tax_filing_refunds")
        .update({ refund_type: refund.refundType, amount: refund.amount, sort_order: i, updated_at: new Date().toISOString() })
        .eq("id", refundId)
        .eq("user_id", user.id);
      if (error) return { error: error.message };
    } else {
      const { data, error } = await supabase
        .from("tax_filing_refunds")
        .insert({ user_id: user.id, tax_year: input.year, refund_type: refund.refundType, amount: refund.amount, sort_order: i })
        .select("id")
        .single();
      if (error) return { error: error.message };
      refundId = data?.id as string;
    }

    const { data: existingAllocs } = await supabase
      .from("tax_filing_refund_allocations")
      .select("id")
      .eq("refund_id", refundId);
    const keepAllocIds = new Set(refund.allocations.filter((a) => a.id).map((a) => a.id as string));
    const staleAllocIds = (existingAllocs ?? []).map((a) => a.id as string).filter((id) => !keepAllocIds.has(id));
    if (staleAllocIds.length) {
      const { error } = await supabase.from("tax_filing_refund_allocations").delete().in("id", staleAllocIds).eq("user_id", user.id);
      if (error) return { error: error.message };
    }

    for (const [j, alloc] of refund.allocations.entries()) {
      if (alloc.id) {
        const { error } = await supabase
          .from("tax_filing_refund_allocations")
          .update({
            amount: alloc.amount,
            destination: alloc.destination,
            description: alloc.description,
            sort_order: j,
            updated_at: new Date().toISOString(),
          })
          .eq("id", alloc.id)
          .eq("user_id", user.id);
        if (error) return { error: error.message };
      } else {
        const { error } = await supabase.from("tax_filing_refund_allocations").insert({
          user_id: user.id,
          refund_id: refundId,
          amount: alloc.amount,
          destination: alloc.destination,
          description: alloc.description,
          sort_order: j,
        });
        if (error) return { error: error.message };
      }
    }
  }

  revalidatePath("/global/tax");
  return { error: null };
}

export async function deleteTaxFilingResult(year: number): Promise<{ error: string | null }> {
  const { supabase, user } = await authed();
  if (!user) return { error: "Not signed in." };

  // Allocations cascade with their refund (ON DELETE CASCADE).
  await supabase.from("tax_filing_refunds").delete().eq("user_id", user.id).eq("tax_year", year);

  const { error } = await supabase
    .from("tax_filing_results")
    .delete()
    .eq("user_id", user.id)
    .eq("tax_year", year);
  if (error) return { error: error.message };

  revalidatePath("/global/tax");
  return { error: null };
}
