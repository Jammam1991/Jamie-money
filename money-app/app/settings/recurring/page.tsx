import { redirect } from "next/navigation";

// The full recurring management UI lives at /personal/recurring.
// Sending users there directly rather than duplicating it here.
export default function RecurringSettingsPage() {
  redirect("/personal/recurring");
}
