"use server";

import { revalidatePath } from "next/cache";
import { createClient, createServiceClient } from "@/lib/supabase/server";
import { normalizeDueDate } from "@/lib/projects";
import {
  AREA_PATH, CONTRACTS_BUCKET, MAX_FILES, MAX_TOTAL_BYTES, MIME_EXT, cleanReadingMarks, contractMime, isContractArea, isContractKind, isContractSide,
  type ContractArea, type ContractFile, type ContractKind, type ContractSide,
} from "@/lib/contracts";

type Result = { ok: true } | { ok: false; message: string };
// Contracts, Estate and Health records share these actions; refresh every page after any change
// (the Health hub lists the newest records too).
const revalidate = () => [...Object.values(AREA_PATH), "/projects/health"].forEach((p) => revalidatePath(p));

async function ctx() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) throw new Error("Unauthorized");
  return { supabase, userId: user.id };
}

const NOT_SET_UP = "The Contracts tables aren't in the database yet (supabase/contracts.sql).";
const failed = (error: { message: string }): { ok: false; message: string } => ({
  ok: false,
  message: /contract/.test(error.message) && /exist|schema cache/i.test(error.message) ? NOT_SET_UP : error.message,
});
const done = (error: { message: string } | null): Result => {
  if (error) return failed(error);
  revalidate();
  return { ok: true };
};

const clean = (s: unknown, max = 5000) => (typeof s === "string" ? s.trim().slice(0, max) : "");
const orNull = (s: unknown, max?: number) => clean(s, max) || null;

type Supa = Awaited<ReturnType<typeof createClient>>;

/** The folder id if it's one of this user's folders on the same page, otherwise null ("No folder"). */
async function ownFolder(supabase: Supa, userId: string, id: unknown, area: ContractArea): Promise<string | null> {
  if (typeof id !== "string" || !id) return null;
  const { data } = await supabase.from("contract_folders").select("id").eq("id", id).eq("user_id", userId).eq("area", area).maybeSingle();
  return data?.id ?? null;
}

async function storage() {
  const admin = createServiceClient();
  // Private bucket; creating it again is a harmless "already exists".
  await admin.storage.createBucket(CONTRACTS_BUCKET, { public: false }).catch(() => {});
  return admin.storage.from(CONTRACTS_BUCKET);
}

type PickedFile = { name: string; type: string; size: number };

/** Checks the files picked for one contract; hands back each with the type Claude will read it as. */
function checkFiles(input: unknown): { ok: true; files: (PickedFile & { mime: string })[] } | { ok: false; message: string } {
  const list = (Array.isArray(input) ? input : []) as PickedFile[];
  if (list.length === 0) return { ok: false, message: "Pick a file to upload." };
  if (list.length > MAX_FILES) return { ok: false, message: `Up to ${MAX_FILES} files per contract.` };
  const total = list.reduce((s, f) => s + (Number(f.size) || 0), 0);
  if (total > MAX_TOTAL_BYTES) return { ok: false, message: "That's too big — keep a contract under 20 MB. Try a smaller scan or fewer photos." };
  const typed = list.map((f) => ({ ...f, mime: contractMime(String(f.name ?? ""), String(f.type ?? "")) }));
  const bad = typed.find((f) => !f.mime);
  if (bad) return { ok: false, message: `"${bad.name}" can't be read. Use a PDF, a photo (JPG/PNG), a Word file (.docx) or a .txt file.` };
  return { ok: true, files: typed.map((f) => ({ ...f, mime: f.mime! })) };
}

/** One signed upload slot per file, so the browser can send it straight to storage. */
async function uploadSlots(files: ContractFile[]): Promise<{ ok: true; uploads: { path: string; token: string }[] } | { ok: false; message: string }> {
  const bucket = await storage();
  const uploads: { path: string; token: string }[] = [];
  for (const f of files) {
    const { data, error } = await bucket.createSignedUploadUrl(f.path);
    if (error || !data) return { ok: false, message: `Couldn't get the upload ready: ${error?.message ?? "unknown error"}` };
    uploads.push({ path: f.path, token: data.token });
  }
  return { ok: true, uploads };
}

/**
 * Step 1 of an upload: saves the contract and hands back one signed upload slot per file.
 * The browser then sends the files straight to storage (so big PDFs skip the server's
 * request-size limit) and asks /api/contracts/summarize to read them.
 * Storage paths are made here — nothing the browser sends decides where a file lands.
 * kind / otherParty / notes come along when a newer version is kept as its own contract.
 */
export async function startContractUpload(input: {
  area?: ContractArea; title?: string; side: ContractSide; folderId?: string | null; files: PickedFile[];
  kind?: ContractKind; otherParty?: string; notes?: string;
  /** Health records only: whose record it is. */
  person?: string;
}): Promise<{ ok: true; id: string; uploads: { path: string; token: string }[] } | { ok: false; message: string }> {
  const { supabase, userId } = await ctx();
  const checked = checkFiles(input.files);
  if (!checked.ok) return checked;

  const id = crypto.randomUUID();
  const files: ContractFile[] = checked.files.map((f, i) => ({
    path: `${userId}/${id}/${i + 1}.${MIME_EXT[f.mime]}`,
    name: clean(f.name, 200) || `Page ${i + 1}`,
    mime: f.mime,
    size: Number(f.size) || 0,
  }));
  const title = clean(input.title, 200) || files[0].name.replace(/\.[^.]+$/, "");
  const area: ContractArea = isContractArea(input.area) ? input.area : "contracts";
  const folder_id = await ownFolder(supabase, userId, input.folderId, area);
  const { error } = await supabase.from("contracts").insert({
    id, user_id: userId, area, title, side: isContractSide(input.side) ? input.side : "personal", folder_id, files,
    kind: isContractKind(input.kind, area) ? input.kind : "other",
    other_party: orNull(input.otherParty, 200),
    notes: orNull(input.notes),
    person: area === "health" ? orNull(input.person, 100) : null,
  });
  if (error) return failed(error);

  const slots = await uploadSlots(files);
  if (!slots.ok) await supabase.from("contracts").delete().eq("id", id).eq("user_id", userId);
  return slots.ok ? { ok: true, id, uploads: slots.uploads } : slots;
}

// ── Replace a contract's file with a newer version ───────────────────────
// Step 1 hands back upload slots at fresh paths; the contract still shows the old file.
// Step 2 (after the browser has uploaded) swaps the files in, removes the old ones and
// clears Claude's old summary, since it was about the old paper.

/** Paths a replacement upload is allowed to use: <user>/<contract>/r<time>-<n>.<ext> */
const replacePath = (userId: string, id: string) =>
  new RegExp(`^${userId}/${id}/r\\d+-\\d+\\.(${Object.values(MIME_EXT).join("|")})$`);

export async function startContractReplace(id: string, picked: PickedFile[]):
  Promise<{ ok: true; files: ContractFile[]; uploads: { path: string; token: string }[] } | { ok: false; message: string }> {
  const { supabase, userId } = await ctx();
  const { data: row, error } = await supabase.from("contracts").select("id").eq("id", id).eq("user_id", userId).maybeSingle();
  if (error) return failed(error);
  if (!row) return { ok: false, message: "That contract is gone." };
  const checked = checkFiles(picked);
  if (!checked.ok) return checked;
  const stamp = Date.now();
  const files: ContractFile[] = checked.files.map((f, i) => ({
    path: `${userId}/${id}/r${stamp}-${i + 1}.${MIME_EXT[f.mime]}`,
    name: clean(f.name, 200) || `Page ${i + 1}`,
    mime: f.mime,
    size: Number(f.size) || 0,
  }));
  const slots = await uploadSlots(files);
  return slots.ok ? { ok: true, files, uploads: slots.uploads } : slots;
}

export async function finishContractReplace(id: string, files: ContractFile[]): Promise<Result> {
  const { supabase, userId } = await ctx();
  const ok = replacePath(userId, id);
  const list = Array.isArray(files) ? files : [];
  if (list.length === 0 || list.length > MAX_FILES || list.some((f) => !ok.test(String(f?.path)) || !contractMime(String(f.name ?? ""), String(f.mime ?? ""))))
    return { ok: false, message: "Those files don't belong to this contract." };
  const { data: row, error } = await supabase.from("contracts").select("files").eq("id", id).eq("user_id", userId).maybeSingle();
  if (error) return failed(error);
  if (!row) return { ok: false, message: "That contract is gone." };
  const next: ContractFile[] = list.map((f) => ({ path: f.path, name: clean(f.name, 200), mime: f.mime, size: Number(f.size) || 0 }));
  const { error: e } = await supabase.from("contracts").update({
    files: next, summary: null, summary_status: "pending", summary_error: null, summarized_at: null,
    updated_at: new Date().toISOString(),
  }).eq("id", id).eq("user_id", userId);
  if (e) return failed(e);
  const keep = new Set(next.map((f) => f.path));
  const old = ((row.files ?? []) as ContractFile[]).map((f) => f.path).filter((p) => p.startsWith(`${userId}/`) && !keep.has(p));
  if (old.length) await (await storage()).remove(old);
  revalidate();
  return { ok: true };
}

/** A replacement upload that failed partway: removes whatever new files made it, keeps the old ones. */
export async function discardContractReplace(id: string, paths: string[]): Promise<Result> {
  const { userId } = await ctx();
  const ok = replacePath(userId, id);
  const list = (Array.isArray(paths) ? paths : []).filter((p) => ok.test(String(p)));
  if (list.length) await (await storage()).remove(list);
  return { ok: true };
}

export type ContractPatch = {
  title?: string; side?: ContractSide; folder_id?: string | null; kind?: ContractKind; other_party?: string;
  start_date?: string | null; end_date?: string | null; notes?: string;
  /** Health records only: whose record it is. */
  person?: string;
};

export async function updateContract(id: string, patch: ContractPatch): Promise<Result> {
  const { supabase, userId } = await ctx();
  const row: Record<string, unknown> = {};
  if (patch.title !== undefined) {
    row.title = clean(patch.title, 200);
    if (!row.title) return { ok: false, message: "A contract needs a name." };
  }
  if (patch.side !== undefined && isContractSide(patch.side)) row.side = patch.side;
  if (patch.folder_id !== undefined || patch.kind !== undefined) {
    const { data: cur, error } = await supabase.from("contracts").select("area").eq("id", id).eq("user_id", userId).maybeSingle();
    if (error) return failed(error);
    if (!cur) return { ok: false, message: "That document is gone." };
    const area: ContractArea = isContractArea(cur.area) ? cur.area : "contracts";
    if (patch.folder_id !== undefined) row.folder_id = await ownFolder(supabase, userId, patch.folder_id, area);
    if (patch.kind !== undefined && isContractKind(patch.kind, area)) row.kind = patch.kind;
  }
  if (patch.other_party !== undefined) row.other_party = orNull(patch.other_party, 200);
  if (patch.start_date !== undefined) row.start_date = normalizeDueDate(patch.start_date);
  if (patch.end_date !== undefined) row.end_date = normalizeDueDate(patch.end_date);
  if (patch.notes !== undefined) row.notes = orNull(patch.notes);
  if (patch.person !== undefined) row.person = orNull(patch.person, 100);
  return done((await supabase.from("contracts").update({ ...row, updated_at: new Date().toISOString() })
    .eq("id", id).eq("user_id", userId)).error);
}

/** Saves where Chris stopped reading Claude's summary and the lines he marked. No refresh — the page already shows it. */
export async function saveReadingMarks(id: string, marks: unknown): Promise<Result> {
  const { supabase, userId } = await ctx();
  const { error } = await supabase.from("contracts").update({ reading_marks: cleanReadingMarks(marks) })
    .eq("id", id).eq("user_id", userId);
  if (error && /reading_marks/.test(error.message)) {
    return { ok: false, message: "Bookmarks aren't set up in the database yet (supabase/contract-reading-marks.sql)." };
  }
  return error ? failed(error) : { ok: true };
}

/** Deletes the contract, its files and every question asked about it. */
export async function deleteContract(id: string): Promise<Result> {
  const { supabase, userId } = await ctx();
  const { data: row, error } = await supabase.from("contracts").select("files").eq("id", id).eq("user_id", userId).maybeSingle();
  if (error) return failed(error);
  if (!row) return { ok: false, message: "That contract is already gone." };
  const paths = ((row.files ?? []) as ContractFile[]).map((f) => f.path).filter((p) => p.startsWith(`${userId}/`));
  if (paths.length) await (await storage()).remove(paths);
  // Comparisons and questions that read this contract go too — they'd point at nothing.
  await supabase.from("contract_chats").delete().contains("contract_ids", [id]).eq("user_id", userId);
  return done((await supabase.from("contracts").delete().eq("id", id).eq("user_id", userId)).error);
}

export async function deleteQuestion(id: string): Promise<Result> {
  const { supabase, userId } = await ctx();
  return done((await supabase.from("contract_questions").delete().eq("id", id).eq("user_id", userId)).error);
}

export async function deleteChat(id: string): Promise<Result> {
  const { supabase, userId } = await ctx();
  return done((await supabase.from("contract_chats").delete().eq("id", id).eq("user_id", userId)).error);
}

// ── Folders ──────────────────────────────────────────────────────────────

const folderFailed = (error: { message: string; code?: string }): { ok: false; message: string } =>
  error.code === "23505" || /duplicate key/i.test(error.message)
    ? { ok: false, message: "There's already a folder with that name." }
    : /contract_folders/.test(error.message) && /exist|schema cache/i.test(error.message)
      ? { ok: false, message: "Folders aren't in the database yet (supabase/contract-folders.sql)." }
      : { ok: false, message: error.message };

export async function createFolder(name: string, area: ContractArea = "contracts"): Promise<{ ok: true; id: string } | { ok: false; message: string }> {
  const { supabase, userId } = await ctx();
  const n = clean(name, 80);
  if (!n) return { ok: false, message: "Give the folder a name." };
  const { data, error } = await supabase.from("contract_folders")
    .insert({ user_id: userId, name: n, area: isContractArea(area) ? area : "contracts" }).select("id").single();
  if (error || !data) return folderFailed(error ?? { message: "Couldn't make the folder." });
  revalidate();
  return { ok: true, id: data.id };
}

export async function renameFolder(id: string, name: string): Promise<Result> {
  const { supabase, userId } = await ctx();
  const n = clean(name, 80);
  if (!n) return { ok: false, message: "Give the folder a name." };
  const { error } = await supabase.from("contract_folders").update({ name: n }).eq("id", id).eq("user_id", userId);
  if (error) return folderFailed(error);
  revalidate();
  return { ok: true };
}

/** Deletes the folder only — its contracts stay and move to "No folder". */
export async function deleteFolder(id: string): Promise<Result> {
  const { supabase, userId } = await ctx();
  await supabase.from("contracts").update({ folder_id: null }).eq("folder_id", id).eq("user_id", userId);
  const { error } = await supabase.from("contract_folders").delete().eq("id", id).eq("user_id", userId);
  if (error) return folderFailed(error);
  revalidate();
  return { ok: true };
}
