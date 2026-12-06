import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getSelectedPerson, PERSON_LABELS } from "@/lib/person";
import { getTopMode } from "@/lib/view";
import { propertyFigures } from "@/lib/net-worth";
import { RealEstateClient, type PropertyDoc } from "./RealEstateClient";
import type { Property, PropertyPerson, PropertyType } from "./actions";

const VALID_PERSONS = ["chris", "jamie", "joint", "lennon"] as const;

function isPropertyPerson(v: string): v is PropertyPerson {
  return VALID_PERSONS.includes(v as PropertyPerson);
}

export default async function RealEstatePage() {
  const [person, topMode] = await Promise.all([getSelectedPerson(), getTopMode()]);
  const isGlobal = topMode === "global";

  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const personsToShow: PropertyPerson[] = isGlobal || person === "all"
    ? ["chris", "jamie", "joint", "lennon"]
    : person === "joint"
    ? ["chris", "jamie", "joint"]
    : person === "combined"
    ? ["chris", "lennon"]
    : (VALID_PERSONS.includes(person as typeof VALID_PERSONS[number]) ? [person as PropertyPerson] : ["chris"]);

  const [{ data: rows }, { data: allProperties }, { data: realEstateAccts }, { data: debtRows }, { data: folders }, { data: contracts }] = await Promise.all([
    supabase
      .from("real_estate")
      .select("id, person, nickname, address, purchase_price, purchase_date, current_value, zillow_zestimate, zillow_last_synced, loan_balance, monthly_payment, interest_rate, property_type, notes")
      .eq("user_id", user.id)
      .in("person", personsToShow)
      .order("created_at", { ascending: false }),
    // Every owner's properties: "one property per owner" is judged on all of them.
    supabase.from("real_estate").select("id, person, current_value, loan_balance").eq("user_id", user.id),
    // The value and loans net worth counts for a property (the hand-entered
    // "Rental Property" account and the Lennon Court loans on the Debt page).
    supabase
      .from("plaid_accounts")
      .select("name, custom_name, type, subtype, owner, section, current_balance")
      .eq("user_id", user.id)
      .eq("type", "asset")
      .eq("subtype", "real_estate")
      .eq("is_excluded", false),
    supabase
      .from("debt_accounts")
      .select("id, name, type, scope, section, balance, closed_at")
      .eq("user_id", user.id),
    // A property's papers (insurance, HOA, deed...) live on the Contracts page, in a
    // folder named after the property; the card lists them.
    supabase.from("contract_folders").select("id, name").eq("user_id", user.id).eq("area", "contracts"),
    supabase
      .from("contracts")
      .select("id, title, folder_id, start_date, end_date")
      .eq("user_id", user.id)
      .eq("area", "contracts")
      .not("folder_id", "is", null)
      .order("start_date", { ascending: false, nullsFirst: false }),
  ]);
  const folderKey = (s: string) => s.trim().toLowerCase();
  const docsByFolder = new Map<string, PropertyDoc[]>();
  for (const c of contracts ?? []) {
    const list = docsByFolder.get(String(c.folder_id)) ?? [];
    list.push({ id: String(c.id), title: String(c.title ?? ""), start_date: c.start_date ?? null, end_date: c.end_date ?? null });
    docsByFolder.set(String(c.folder_id), list);
  }
  const folderByName = new Map((folders ?? []).map((f) => [folderKey(String(f.name ?? "")), String(f.id)]));
  const figures = propertyFigures(
    (allProperties ?? []) as Array<{ id: string; person: string | null; current_value: number | null; loan_balance: number | null }>,
    realEstateAccts ?? [],
    debtRows ?? [],
  );

  const properties: Property[] = ((rows ?? []) as Array<Record<string, unknown>>)
    .map((r) => {
      const p = String(r.person ?? "");
      if (!isPropertyPerson(p)) return null;
      return {
        id: String(r.id),
        person: p,
        nickname: String(r.nickname ?? ""),
        address: (r.address as string | null) ?? null,
        purchase_price: r.purchase_price != null ? Number(r.purchase_price) : null,
        purchase_date: (r.purchase_date as string | null) ?? null,
        current_value: r.current_value != null ? Number(r.current_value) : null,
        zillow_zestimate: r.zillow_zestimate != null ? Number(r.zillow_zestimate) : null,
        zillow_last_synced: (r.zillow_last_synced as string | null) ?? null,
        loan_balance: Number(r.loan_balance ?? 0),
        monthly_payment: Number(r.monthly_payment ?? 0),
        interest_rate: Number(r.interest_rate ?? 0),
        property_type: (r.property_type as PropertyType) ?? "primary",
        notes: (r.notes as string | null) ?? null,
        value: figures.get(String(r.id))?.value ?? (r.current_value != null ? Number(r.current_value) : null),
        loans: figures.get(String(r.id))?.loans ?? Number(r.loan_balance ?? 0),
        value_from: figures.get(String(r.id))?.valueFrom ?? null,
        loans_from: figures.get(String(r.id))?.loansFrom ?? [],
      } satisfies Property;
    })
    .filter((p): p is Property => p !== null);

  const docsByProperty: Record<string, PropertyDoc[]> = {};
  for (const p of properties) {
    const folderId = folderByName.get(folderKey(p.nickname));
    docsByProperty[p.id] = folderId ? docsByFolder.get(folderId) ?? [] : [];
  }

  const subtitle = isGlobal
    ? "All properties — global view"
    : `Viewing as ${PERSON_LABELS[person]}`;

  return (
    <div className="p-4 sm:p-6 space-y-5">
      <div>
        <h1 className="text-2xl font-bold text-foreground">Real Estate</h1>
        <p className="text-xs text-muted mt-0.5">
          Value, equity &amp; Redfin estimate tracking · {subtitle}
        </p>
      </div>
      <RealEstateClient properties={properties} docsByProperty={docsByProperty} defaultPerson={isGlobal || person === "combined" || person === "all" ? "chris" : (VALID_PERSONS.includes(person as typeof VALID_PERSONS[number]) ? person as PropertyPerson : "chris")} />
    </div>
  );
}