"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";

export type PropertyPerson = "chris" | "jamie" | "joint" | "lennon";
export type PropertyType = "primary" | "investment" | "vacation" | "rental";

export interface Property {
  id: string;
  person: PropertyPerson;
  nickname: string;
  address: string | null;
  purchase_price: number | null;
  purchase_date: string | null;
  current_value: number | null;
  zillow_zestimate: number | null;
  zillow_last_synced: string | null;
  loan_balance: number;
  monthly_payment: number;
  interest_rate: number;
  property_type: PropertyType;
  notes: string | null;
  /** What net worth counts — see propertyFigures() in lib/net-worth.ts. The
   *  raw current_value / loan_balance above stay what the edit form saves. */
  value: number | null;
  loans: number;
  value_from: string | null;
  loans_from: string[];
}

function n(v: FormDataEntryValue | null): number | null {
  const s = ((v as string) ?? "").trim();
  if (s === "") return null;
  const x = parseFloat(s);
  return isNaN(x) ? null : x;
}

function str(v: FormDataEntryValue | null): string {
  return ((v as string) ?? "").trim();
}

function ns(v: FormDataEntryValue | null): string | null {
  const t = str(v);
  return t === "" ? null : t;
}

export async function addProperty(formData: FormData) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) throw new Error("Unauthorized");

  const { error } = await supabase.from("real_estate").insert({
    user_id: user.id,
    person: str(formData.get("person")) as PropertyPerson,
    nickname: str(formData.get("nickname")),
    address: ns(formData.get("address")),
    purchase_price: n(formData.get("purchase_price")),
    purchase_date: ns(formData.get("purchase_date")),
    current_value: n(formData.get("current_value")),
    loan_balance: n(formData.get("loan_balance")) ?? 0,
    monthly_payment: n(formData.get("monthly_payment")) ?? 0,
    interest_rate: n(formData.get("interest_rate")) ?? 0,
    property_type: str(formData.get("property_type")) || "primary",
    notes: ns(formData.get("notes")),
  });
  // A failed save throws, so the form stays open (it used to close as if saved).
  if (error) throw new Error(`Couldn't add the property: ${error.message}`);

  revalidatePath("/personal/real-estate");
  revalidatePath("/global/real-estate");
}

export async function updateProperty(id: string, formData: FormData) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) throw new Error("Unauthorized");

  const { error } = await supabase
    .from("real_estate")
    .update({
      person: str(formData.get("person")) as PropertyPerson,
      nickname: str(formData.get("nickname")),
      address: ns(formData.get("address")),
      purchase_price: n(formData.get("purchase_price")),
      purchase_date: ns(formData.get("purchase_date")),
      current_value: n(formData.get("current_value")),
      loan_balance: n(formData.get("loan_balance")) ?? 0,
      monthly_payment: n(formData.get("monthly_payment")) ?? 0,
      interest_rate: n(formData.get("interest_rate")) ?? 0,
      property_type: str(formData.get("property_type")) || "primary",
      notes: ns(formData.get("notes")),
      updated_at: new Date().toISOString(),
    })
    .eq("id", id)
    .eq("user_id", user.id);
  if (error) throw new Error(`Couldn't save the property: ${error.message}`);

  revalidatePath("/personal/real-estate");
  revalidatePath("/global/real-estate");
}

export async function deleteProperty(id: string) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) throw new Error("Unauthorized");

  const { error } = await supabase
    .from("real_estate")
    .delete()
    .eq("id", id)
    .eq("user_id", user.id);
  if (error) throw new Error(`Couldn't delete the property: ${error.message}`);

  revalidatePath("/personal/real-estate");
  revalidatePath("/global/real-estate");
}

export async function syncZestimate(id: string, zestimate: number) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) throw new Error("Unauthorized");

  const { error } = await supabase
    .from("real_estate")
    .update({
      zillow_zestimate: zestimate,
      current_value: zestimate,
      zillow_last_synced: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    })
    .eq("id", id)
    .eq("user_id", user.id);
  if (error) throw new Error(`Couldn't save the estimate: ${error.message}`);

  revalidatePath("/personal/real-estate");
  revalidatePath("/global/real-estate");
}
