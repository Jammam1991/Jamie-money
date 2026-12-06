import { getSelectedPerson, PERSON_LABELS } from "@/lib/person";
import { CreditReportView } from "@/components/CreditReportView";

// Reads the profile cookie directly, not through the top-mode cookie: the
// Global side has its own page at /global/fico, so a leftover "global" cookie
// must not change whose report shows here.
export default async function FicoPage() {
  const person = await getSelectedPerson();
  return <CreditReportView person={person} viewingLabel={PERSON_LABELS[person]} />;
}
