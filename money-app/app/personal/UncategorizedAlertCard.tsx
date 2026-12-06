"use client";

import { AlertCard, type AlertSection, type BizCategory } from "@/components/AlertCard";
import { updateTransaction, sendPersonalToBusiness } from "@/app/personal/transactions/actions";

type Props = {
  type: "danger" | "warning" | "info";
  title: string;
  amount?: string;
  body: string;
  sections?: AlertSection[];
  fromPath: string;
  defaultOpen?: boolean;
  categories: string[];
  businessCategories?: BizCategory[];
};

export function UncategorizedAlertCard({ categories, businessCategories, ...rest }: Props) {
  async function handleCategorize(txId: string, category: string) {
    const res = await updateTransaction(txId, { category });
    if (res?.error) throw new Error(res.error);
  }

  async function handleSendToBusiness(txId: string, categoryAccountId: string) {
    const res = await sendPersonalToBusiness(txId, categoryAccountId);
    if (res?.error) throw new Error(res.error);
  }

  return (
    <AlertCard
      {...rest}
      categories={categories}
      onCategorize={handleCategorize}
      businessCategories={businessCategories}
      onSendToBusiness={businessCategories ? handleSendToBusiness : undefined}
    />
  );
}
