"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";

// The Credit Report pages show the score and the "still needed" note, so they
// redraw right after a score is logged or deleted (revalidating only
// /personal/debt left the note up on /personal/fico and /global/fico).
function revalidateFicoPages() {
  revalidatePath("/personal/debt", "layout");
  revalidatePath("/personal/fico");
  revalidatePath("/global/fico");
}

function s(v: FormDataEntryValue | null): string {
  return ((v as string) ?? "").trim();
}

function nullableS(v: FormDataEntryValue | null): string | null {
  const t = s(v);
  return t === "" ? null : t;
}

export async function logFicoScore(formData: FormData) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) throw new Error("Unauthorized");

  const person = s(formData.get("person"));
  const date = s(formData.get("date"));
  const score = parseInt(s(formData.get("score")), 10);
  const note = nullableS(formData.get("note"));

  if (person !== "chris" && person !== "jamie") throw new Error("Invalid person");
  if (!date) throw new Error("Date required");
  if (isNaN(score) || score < 300 || score > 850) throw new Error("Score must be 300–850");

  await supabase.from("fico_history").insert({
    user_id: user.id,
    person,
    date,
    score,
    note,
  });

  revalidateFicoPages();
}

export async function logFicoScoreDirect(
  person: "chris" | "jamie",
  date: string,
  score: number,
  note?: string
) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) throw new Error("Unauthorized");

  await supabase.from("fico_history").insert({
    user_id: user.id,
    person,
    date,
    score,
    note: note ?? null,
  });

  revalidateFicoPages();
}

export async function deleteFicoEntry(id: string) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) throw new Error("Unauthorized");

  await supabase
    .from("fico_history")
    .delete()
    .eq("id", id)
    .eq("user_id", user.id);

  revalidateFicoPages();
}
