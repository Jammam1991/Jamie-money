"use server";

import { cookies } from "next/headers";
import { revalidatePath } from "next/cache";

const HELOC_FILTER_COOKIE = "heloc-filter";

export async function setHelocFilter(exclude: boolean) {
  const store = await cookies();
  if (exclude) {
    store.set(HELOC_FILTER_COOKIE, "exclude");
  } else {
    store.set(HELOC_FILTER_COOKIE, "include");
  }
  revalidatePath("/personal");
}

export async function getHelocFilter(): Promise<boolean> {
  const store = await cookies();
  const value = store.get(HELOC_FILTER_COOKIE)?.value;
  return value === "exclude";
}
