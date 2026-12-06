import { redirect } from "next/navigation";

// Personal bill pay lives at /bills. This route only exists so old links
// and history entries for /personal/bill-pay don't 404.
export default function PersonalBillPayRedirect() {
  redirect("/bills");
}
