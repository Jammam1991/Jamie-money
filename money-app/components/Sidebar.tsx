"use client";

import { Fragment, useState, useEffect } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { SignOutButton } from "./SignOutButton";
import { ReceiptScanModal } from "./ReceiptScanModal";
import { AddManualTransactionModal } from "./AddManualTransactionModal";
import type { Person } from "@/lib/person";
import type { TopMode, GlobalSub } from "@/lib/view";
import { applyNavCustomization, type NavCustomization } from "@/lib/nav-customization";
import { fmtLocalDate } from "@/lib/date-utils";

type NavItem = { label: string; href: string; icon: React.ReactNode };

/** A past-due bill behind the Bill Pay badge, as /api/money-alerts sends it. */
type OpenBill = { payee: string; amount: number; dueDate: string; scope: "personal" | "business" };

function fmtBillAmount(n: number): string {
  return `$${Number(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function openBillLine(b: OpenBill): string {
  return `${b.payee} · ${fmtBillAmount(b.amount)} · due ${fmtLocalDate(b.dueDate, { month: "short", day: "numeric", year: "numeric" })}`;
}

function DashIcon() {
  return (
    <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
        d="M4 5a1 1 0 011-1h4a1 1 0 011 1v5a1 1 0 01-1 1H5a1 1 0 01-1-1V5zm10 0a1 1 0 011-1h4a1 1 0 011 1v2a1 1 0 01-1 1h-4a1 1 0 01-1-1V5zM4 15a1 1 0 011-1h4a1 1 0 011 1v4a1 1 0 01-1 1H5a1 1 0 01-1-1v-4zm10-2a1 1 0 011-1h4a1 1 0 011 1v6a1 1 0 01-1 1h-4a1 1 0 01-1-1v-6z" />
    </svg>
  );
}
function AccountIcon() {
  return (
    <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
        d="M3 10h18M7 15h1m4 0h1m-7 4h12a3 3 0 003-3V8a3 3 0 00-3-3H6a3 3 0 00-3 3v8a3 3 0 003 3z" />
    </svg>
  );
}
function TxIcon() {
  return (
    <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
        d="M8 7h12m0 0l-4-4m4 4l-4 4m0 6H4m0 0l4 4m-4-4l4-4" />
    </svg>
  );
}
function BudgetIcon() {
  return (
    <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
        d="M9 19v-6a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2h2a2 2 0 002-2zm0 0V9a2 2 0 012-2h2a2 2 0 012 2v10m-6 0a2 2 0 002 2h2a2 2 0 002-2m0 0V5a2 2 0 012-2h2a2 2 0 012 2v14a2 2 0 01-2 2h-2a2 2 0 01-2-2z" />
    </svg>
  );
}
function NetWorthIcon() {
  return (
    <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
        d="M13 7h8m0 0v8m0-8l-8 8-4-4-6 6" />
    </svg>
  );
}
function IncomeIcon() {
  return (
    <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
        d="M12 8c-1.657 0-3 .895-3 2s1.343 2 3 2 3 .895 3 2-1.343 2-3 2m0-8c1.11 0 2.08.402 2.599 1M12 8V7m0 1v8m0 0v1m0-1c-1.11 0-2.08-.402-2.599-1M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
    </svg>
  );
}
function InvoiceIcon() {
  return (
    <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
        d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
    </svg>
  );
}
function BillIcon() {
  return (
    <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
        d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2" />
    </svg>
  );
}
function ContractorIcon() {
  return (
    <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
        d="M17 20h5v-2a3 3 0 00-5.356-1.857M17 20H7m10 0v-2c0-.656-.126-1.283-.356-1.857M7 20H2v-2a3 3 0 015.356-1.857M7 20v-2c0-.656.126-1.283.356-1.857m0 0a5.002 5.002 0 019.288 0M15 7a3 3 0 11-6 0 3 3 0 016 0z" />
    </svg>
  );
}
function PLIcon() {
  return (
    <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
        d="M9 17v-2m3 2v-4m3 4v-6m2 10H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
    </svg>
  );
}
function TaxIcon() {
  return (
    <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
        d="M7 21h10a2 2 0 002-2V9.414a1 1 0 00-.293-.707l-5.414-5.414A1 1 0 0012.586 3H7a2 2 0 00-2 2v14a2 2 0 002 2z" />
    </svg>
  );
}
function ScaleIcon() {
  return (
    <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
        d="M3 6l3 1m0 0l-3 9a5.002 5.002 0 006.001 0M6 7l3 9M6 7l6-2m6 2l3-1m-3 1l-3 9a5.002 5.002 0 006.001 0M18 7l3 9m-3-9l-6-2m0-2v2m0 16V5m0 16H9m3 0h3" />
    </svg>
  );
}
function HomeIcon() {
  return (
    <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
        d="M3 12l2-2m0 0l7-7 7 7M5 10v10a1 1 0 001 1h3m10-11l2 2m-2-2v10a1 1 0 01-1 1h-3m-6 0a1 1 0 001-1v-4a1 1 0 011-1h2a1 1 0 011 1v4a1 1 0 001 1m-6 0h6" />
    </svg>
  );
}
function HeartIcon() {
  return (
    <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
        d="M4.318 6.318a4.5 4.5 0 000 6.364L12 20.364l7.682-7.682a4.5 4.5 0 00-6.364-6.364L12 7.636l-1.318-1.318a4.5 4.5 0 00-6.364 0z" />
    </svg>
  );
}
function DocIcon() {
  return (
    <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
        d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
    </svg>
  );
}
function CalIcon() {
  return (
    <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
        d="M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z" />
    </svg>
  );
}
function CashflowIcon() {
  return (
    <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
        d="M3 17l6-6 4 4 8-8m0 0v6m0-6h-6" />
    </svg>
  );
}
function RecurringIcon() {
  return (
    <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
        d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
    </svg>
  );
}
function DebtIcon() {
  return (
    <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
        d="M3 10h18M7 15h2m4 0h4M5 19h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v10a2 2 0 002 2z" />
    </svg>
  );
}
function RefinanceIcon() {
  return (
    <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
        d="M4 4v5h5M20 20v-5h-5M20 9a8 8 0 00-14.9-3M4 15a8 8 0 0014.9 3" />
    </svg>
  );
}
function PhoneIcon() {
  return (
    <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
        d="M12 18h.01M8 21h8a2 2 0 002-2V5a2 2 0 00-2-2H8a2 2 0 00-2 2v14a2 2 0 002 2z" />
    </svg>
  );
}
function CareerIcon() {
  return (
    <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
        d="M21 13.255A23.931 23.931 0 0112 15c-3.183 0-6.22-.62-9-1.745M16 6V4m0 2a2 2 0 100 4m0-4a2 2 0 110 4m-6 0a2 2 0 100 4m0-4a2 2 0 110 4m0-4V4m0 2a2 2 0 100 4m0-4a2 2 0 110 4" />
    </svg>
  );
}
function CreditReportIcon() {
  return (
    <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
        d="M9 12l2 2 4-4m5.618-4.016A11.955 11.955 0 0112 2.944a11.955 11.955 0 01-8.618 3.04A12.02 12.02 0 003 9c0 5.591 3.824 10.29 9 11.622 5.176-1.332 9-6.03 9-11.622 0-1.042-.133-2.052-.382-3.016z" />
    </svg>
  );
}
function ReportsIcon() {
  return (
    <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
        d="M11 3.055A9.001 9.001 0 1020.945 13H11V3.055z" />
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
        d="M20.488 9H15V3.512A9.025 9.025 0 0120.488 9z" />
    </svg>
  );
}
function GiftIcon() {
  return (
    <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
        d="M12 8v13m0-13c-1.5 0-3-1-3-2.5S10 3 12 3s3 1 3 2.5S13.5 8 12 8zm0 0c1.5 0 3-1 3-2.5M12 8c-1.5 0-3-1-3-2.5M5 12h14M5 12a2 2 0 00-2 2v5a2 2 0 002 2h14a2 2 0 002-2v-5a2 2 0 00-2-2M5 12V9a2 2 0 012-2h10a2 2 0 012 2v3" />
    </svg>
  );
}
function SettingsIcon() {
  return (
    <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
        d="M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.065 2.572c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.572 1.065c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.065-2.572c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065z" />
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
        d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
    </svg>
  );
}


export const PERSONAL_NAV: NavItem[] = [
  { label: "Overview", href: "/personal", icon: <DashIcon /> },
  { label: "Transactions", href: "/personal/transactions", icon: <TxIcon /> },
  { label: "Categories", href: "/personal/categories", icon: <TagIcon /> },
  { label: "Statement Analyzer", href: "/personal/statement-analyzer", icon: <DocIcon /> },
  { label: "Reconcile", href: "/personal/reconcile", icon: <ReportsIcon /> },
  { label: "Accounts", href: "/personal/accounts", icon: <TxIcon /> },
  { label: "Budget", href: "/personal/budget", icon: <BudgetIcon /> },
  { label: "Cash Flow", href: "/personal/cashflow", icon: <CashflowIcon /> },
  { label: "Bill Pay", href: "/bills", icon: <CalIcon /> },
  { label: "Recurring", href: "/personal/recurring", icon: <RecurringIcon /> },
  { label: "Benefits", href: "/personal/benefits", icon: <GiftIcon /> },
  { label: "Debt", href: "/personal/debt", icon: <DebtIcon /> }, // rendered as DebtMenu
  { label: "Credit Report", href: "/personal/fico", icon: <CreditReportIcon /> },
  { label: "Pay & Income", href: "/personal/paychecks", icon: <IncomeIcon /> },
  { label: "Tax Center", href: "/personal/tax", icon: <TaxIcon /> },
  { label: "Reports", href: "/personal/reports", icon: <ReportsIcon /> },
  // Moved up out of Tools (11/28/2026).
  { label: "Contracts", href: "/projects/contracts", icon: <DocIcon /> },
  { label: "Estate", href: "/projects/estate", icon: <DocIcon /> },
  // Visits, bills, records, doctors and medicines (12/04/2026).
  { label: "Health", href: "/projects/health", icon: <HeartIcon /> },
];

const PERSONAL_TOOLS: NavItem[] = [
  { label: "Upload", href: "/personal/upload", icon: <TxIcon /> },
  { label: "Vehicles", href: "/personal/vehicles", icon: <CarIcon /> },
  { label: "Real Estate", href: "/personal/real-estate", icon: <HomeIcon /> },
];

// Top-level "Overview" rows. Every other item in the same sidebar lives under
// one of these, so a child path (e.g. /global/tax) must NOT also light up its
// section root — otherwise two rows look selected at once.
const SECTION_ROOTS = new Set(["/personal"]);

// Personal-only copy: one side, one menu.
type SidebarMode = "personal";

function getSidebarMode(pathname: string, topMode: TopMode): SidebarMode {
  void pathname;
  void topMode;
  return "personal";
}

function getNav(mode: SidebarMode, pathname: string, selectedPerson?: Person): NavItem[] {
  void mode;
  void pathname;
  void selectedPerson;
  return PERSONAL_NAV;
}

function isCustomizableMode(mode: SidebarMode, pathname: string): boolean {
  void mode;
  void pathname;
  return true;
}

function TagIcon() {
  return (
    <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
        d="M7 7h.01M7 3h5a2 2 0 011.414.586l7 7a2 2 0 010 2.828l-5 5a2 2 0 01-2.828 0l-7-7A2 2 0 013 8V4a1 1 0 011-1z" />
    </svg>
  );
}

function CarIcon() {
  return (
    <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
        d="M9 17a2 2 0 11-4 0 2 2 0 014 0zM19 17a2 2 0 11-4 0 2 2 0 014 0z" />
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
        d="M13 16V6a1 1 0 00-1-1H4a1 1 0 00-1 1v10l1 1h1m0-10h6l3 5h1l1-5" />
    </svg>
  );
}

function StripeIcon() {
  return (
    <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
        d="M3 10h18M7 15h2m4 0h4M5 19h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v10a2 2 0 002 2z" />
    </svg>
  );
}

function LeaseIcon() {
  return (
    <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
        d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
    </svg>
  );
}

function ImportIcon() {
  return (
    <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
        d="M7 16a4 4 0 01-.88-7.903A5 5 0 1115.9 6L16 6a5 5 0 011 9.9M15 13l-3-3m0 0l-3 3m3-3v12" />
    </svg>
  );
}

function ToolsIcon() {
  return (
    <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
        d="M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.065 2.572c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.572 1.065c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.065-2.572c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065z" />
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
        d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
    </svg>
  );
}

type DebtAccountStub = { id: string; name: string; type: string };

/** A promo rate running out soon, as /api/debt-accounts/sidebar sends it for the Debt badge. */
type PromoAlert = { name: string; balance: number | null; apr: number | null; endsOn: string };

function fmtPromoApr(apr: number): string {
  return `${Number(apr).toLocaleString("en-US", { maximumFractionDigits: 2 })}%`;
}

// "Citi Double Cash® Card: $2,537.65 at 0% ends Dec 1, 2026", one per line.
function promoTitle(alerts: PromoAlert[]): string {
  const lines = alerts.map((a) => {
    const ends = fmtLocalDate(a.endsOn, { month: "short", day: "numeric", year: "numeric" });
    const what =
      a.balance != null
        ? `${fmtBillAmount(a.balance)}${a.apr != null ? ` at ${fmtPromoApr(a.apr)}` : ""}`
        : `intro rate${a.apr != null ? ` (${fmtPromoApr(a.apr)})` : ""}`;
    return `${a.name}: ${what} ends ${ends}`;
  });
  return ["Low promo rate ending within 60 days:", ...lines].join("\n");
}

const DEBT_CATEGORY_LABEL: Record<string, string> = {
  credit_card: "Credit Cards",
  mortgage: "Real Estate",
  auto_loan: "Auto Loans",
  personal_loan: "Personal Loans",
  student_loan: "Student Loans",
  line_of_credit: "Lines of Credit",
  other: "Other",
  business_credit_cards: "Credit Cards",
  business_loans: "Loans",
};

const DEBT_CATEGORY_ORDER = [
  "mortgage", "credit_card", "auto_loan", "personal_loan",
  "student_loan", "line_of_credit", "other",
];

const BUSINESS_CATEGORY_ORDER = ["business_credit_cards", "business_loans"];

function DebtMenu({
  baseHref,
  pathname,
  onClose,
  selectedPerson,
  globalSub,
  label = "Debt",
}: {
  baseHref: string;
  pathname: string;
  onClose?: () => void;
  selectedPerson?: string;
  globalSub?: GlobalSub;
  label?: string;
}) {
  const isDebtPath = pathname === baseHref || pathname.startsWith(baseHref + "/");
  // null = follow the default (open when we're on the debt page); once the user
  // clicks the caret, their explicit choice wins even on the debt page.
  const [debtOpen, setDebtOpen] = useState<boolean | null>(null);
  const showDropdown = debtOpen ?? isDebtPath;
  const [accounts, setAccounts] = useState<DebtAccountStub[]>([]);
  const [openCategories, setOpenCategories] = useState<Record<string, boolean>>({});
  const [promoAlertCount, setPromoAlertCount] = useState(0);
  const [promoAlerts, setPromoAlerts] = useState<PromoAlert[]>([]);

  const isBusinessMode = baseHref.includes("business");

  useEffect(() => {
    const mode = isBusinessMode ? "business" : baseHref.includes("global") ? "global" : "personal";
    fetch(`/api/debt-accounts/sidebar?mode=${mode}`)
      .then((r) => r.ok ? r.json() : { accounts: [] })
      .then((d) => {
        const accts: DebtAccountStub[] = d.accounts ?? [];
        setAccounts(accts);
        setPromoAlertCount(d.promoAlertCount ?? 0);
        setPromoAlerts(d.promoAlerts ?? []);
        // Auto-expand every category so the full account list is visible
        // on hover without requiring per-category clicks.
        const allOpen: Record<string, boolean> = {};
        if (isBusinessMode) {
          allOpen["business_credit_cards"] = true;
          allOpen["business_loans"] = true;
        } else {
          for (const a of accts) allOpen[a.type || "other"] = true;
        }
        setOpenCategories(allOpen);
      });
  }, [baseHref, pathname, selectedPerson, globalSub, isBusinessMode]);

  // Business mode: nothing here is "personal" — group accounts into just two
  // buckets, Credit Cards and Loans (the SBA loan otherwise lands in "Other").
  // Personal/Global modes keep per-type categorization.
  const byType = new Map<string, DebtAccountStub[]>();
  if (isBusinessMode) {
    for (const acct of accounts) {
      const bucket = acct.type === "credit_card" ? "business_credit_cards" : "business_loans";
      if (!byType.has(bucket)) byType.set(bucket, []);
      byType.get(bucket)!.push(acct);
    }
  } else {
    for (const acct of accounts) {
      const t = acct.type || "other";
      if (!byType.has(t)) byType.set(t, []);
      byType.get(t)!.push(acct);
    }
  }
  const categories = isBusinessMode
    ? BUSINESS_CATEGORY_ORDER.filter((t) => byType.has(t))
    : DEBT_CATEGORY_ORDER.filter((t) => byType.has(t));

  const toggleCategory = (type: string) =>
    setOpenCategories((prev) => ({ ...prev, [type]: !prev[type] }));

  // Pure-CSS hover-to-reveal via Tailwind's named group. Tailwind v4 only
  // applies `hover:` / `group-hover:` on devices that report `@media (hover:
  // hover)` — so on touch devices the caret/dropdown stay hidden and a tap on
  // the row goes straight to the Link's navigation. The caret is its own
  // button (sibling of the Link) that only toggles expand/collapse.
  return (
    <div className="mb-0.5">
      {/* Row holds the navigating Link plus a separate caret button. The caret
          is a sibling (not nested in the anchor — invalid HTML) so the two
          interactions don't fight: tap the row to open the page, tap the caret
          to expand/collapse the account list. */}
      <div
        className="relative w-full flex items-center rounded-lg transition-all hover:bg-surface"
        style={{ background: isDebtPath ? "var(--sidebar-active)" : undefined }}
      >
        <Link
          href={baseHref}
          onClick={() => onClose?.()}
          // Hovering says what the red count means, like the other badges.
          title={promoAlertCount > 0 ? promoTitle(promoAlerts) : undefined}
          className="flex-1 min-w-0 flex items-center gap-3 px-3 py-2.5 text-sm font-medium rounded-lg focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/40"
          style={{ color: isDebtPath ? "white" : "var(--sidebar-muted)" }}
        >
          <span className="relative shrink-0" style={{ opacity: isDebtPath ? 1 : 0.7 }}>
            <DebtIcon />
            {promoAlertCount > 0 && (
              <span className="absolute -top-1 -right-1.5 min-w-[14px] h-3.5 bg-red-500 rounded-full text-[9px] font-bold text-white flex items-center justify-center px-0.5 leading-none">
                {promoAlertCount > 9 ? "9+" : promoAlertCount}
              </span>
            )}
          </span>
          <span className="flex-1 text-left whitespace-nowrap overflow-hidden lg:opacity-0 lg:group-hover:opacity-100 transition-opacity duration-200">
            {label}
            {promoAlertCount > 0 && (
              <span className="ml-2 inline-flex items-center justify-center min-w-[18px] h-4 bg-red-500 rounded-full text-[9px] font-bold text-white px-1 leading-none lg:opacity-0 lg:group-hover:opacity-100">
                {promoAlertCount > 9 ? "9+" : promoAlertCount}
              </span>
            )}
          </span>
        </Link>
        <button
          type="button"
          aria-label={showDropdown ? "Collapse debt section" : "Expand debt section"}
          aria-expanded={showDropdown}
          onClick={() => setDebtOpen((prev) => !(prev ?? isDebtPath))}
          className="shrink-0 mr-2 p-1.5 rounded hover:bg-surface focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/40 lg:opacity-0 lg:group-hover:opacity-100"
          style={{ color: isDebtPath ? "white" : "var(--sidebar-muted)", opacity: isDebtPath ? 1 : 0.7 }}
        >
          <svg
            className={`w-3.5 h-3.5 transition-transform ${showDropdown ? "rotate-180" : "rotate-0"}`}
            fill="none" stroke="currentColor" viewBox="0 0 24 24"
          >
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
          </svg>
        </button>
      </div>

      <div
        className={`mt-1 ml-3 pl-3 space-y-0.5 ${showDropdown ? "block" : "hidden"}`}
        style={{ borderLeft: "1px solid var(--sidebar-border)" }}
      >
        {categories.map((type) => {
          const items = byType.get(type)!;
          const catOpen = !!openCategories[type];
          const anyActive = items.some((a) => pathname.includes(a.id));
          return (
            <div key={type}>
              <button
                type="button"
                onClick={() => toggleCategory(type)}
                className="w-full flex items-center justify-between px-3 py-1.5 rounded-lg text-[10px] font-semibold uppercase tracking-wider transition-all hover:bg-surface focus:outline-none"
                style={{ color: anyActive ? "white" : "var(--sidebar-muted)", opacity: anyActive ? 1 : 0.6 }}
              >
                <span>{DEBT_CATEGORY_LABEL[type] ?? type}</span>
                <svg
                  className={`w-3 h-3 transition-transform ${catOpen ? "rotate-180" : "rotate-0"}`}
                  fill="none" stroke="currentColor" viewBox="0 0 24 24"
                >
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
                </svg>
              </button>
              {catOpen && (
                <div className="ml-2 pl-2 space-y-0.5" style={{ borderLeft: "1px solid var(--sidebar-border)" }}>
                  {items.map((acct) => {
                    const href = `${baseHref}/${acct.id}`;
                    const active = pathname === href || pathname.startsWith(href + "/");
                    return (
                      <Link
                        key={acct.id}
                        href={href}
                        onClick={onClose}
                        className={`flex items-center px-3 py-1.5 rounded-lg text-xs font-medium transition-all focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/40 ${active ? "text-white shadow-sm" : "hover:bg-surface"}`}
                        style={{ background: active ? "var(--sidebar-active)" : undefined, color: active ? "white" : "var(--sidebar-muted)" }}
                      >
                        <span className="truncate">{acct.name}</span>
                      </Link>
                    );
                  })}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

// AccountsMenu — Personal-mode "Accounts" entry rendered as an expandable
// group. Top row still links to /personal/accounts (the full grid view).
// Sub-rows surface specialized account views — currently just Cash, but the
// same pattern can host future ones (Investments deep-dive, etc.).
function AccountsMenu({
  icon,
  pathname,
  onClose,
  label = "Accounts",
}: {
  icon: React.ReactNode;
  pathname: string;
  onClose?: () => void;
  label?: string;
}) {
  const baseHref = "/personal/accounts";
  const cashHref = "/personal/cash";
  const isAccountsPath = pathname === baseHref || pathname.startsWith(baseHref + "/") || pathname === cashHref || pathname.startsWith(cashHref + "/");
  const [open, setOpen] = useState(isAccountsPath);
  // Render-phase auto-expand when the user navigates onto an Accounts sub-
  // route (e.g. from another tab). useEffect+setState here would trigger
  // react-hooks/set-state-in-effect; tracking the previous value lets us
  // react to the change without an effect.
  const [prevIsAccountsPath, setPrevIsAccountsPath] = useState(isAccountsPath);
  if (prevIsAccountsPath !== isAccountsPath) {
    setPrevIsAccountsPath(isAccountsPath);
    if (isAccountsPath) setOpen(true);
  }

  const subItems: { label: string; href: string }[] = [
    { label: "All accounts", href: baseHref },
    { label: "Cash", href: cashHref },
  ];

  return (
    <div className="mb-0.5">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className="w-full flex items-center gap-3 px-3 py-2.5 text-sm font-medium rounded-lg transition-all focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/40"
        style={{ background: isAccountsPath ? "var(--sidebar-active)" : undefined, color: isAccountsPath ? "white" : "var(--sidebar-muted)" }}
      >
        <span className="shrink-0" style={{ opacity: isAccountsPath ? 1 : 0.7 }}>{icon}</span>
        <span className="flex-1 text-left whitespace-nowrap overflow-hidden lg:opacity-0 lg:group-hover:opacity-100 transition-opacity duration-200">{label}</span>
        <svg
          className={`shrink-0 w-3.5 h-3.5 transition-all lg:opacity-0 lg:group-hover:opacity-100 ${open ? "rotate-180" : "rotate-0"}`}
          fill="none" stroke="currentColor" viewBox="0 0 24 24"
          style={{ opacity: isAccountsPath ? 1 : 0.7 }}
        >
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
        </svg>
      </button>
      {open && (
        <div className="mt-1 ml-3 pl-3 space-y-0.5 lg:opacity-0 lg:group-hover:opacity-100 transition-opacity duration-200" style={{ borderLeft: "1px solid var(--sidebar-border)" }}>
          {subItems.map((it) => {
            const active = pathname === it.href || pathname.startsWith(it.href + "/");
            return (
              <Link
                key={it.href}
                href={it.href}
                onClick={onClose}
                className={`flex items-center px-3 py-2 rounded-lg text-xs font-medium transition-all focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/40 ${active ? "text-white shadow-sm" : "hover:bg-surface"}`}
                style={{ background: active ? "var(--sidebar-active)" : undefined, color: active ? "white" : "var(--sidebar-muted)" }}
              >
                {it.label}
              </Link>
            );
          })}
        </div>
      )}
    </div>
  );
}

function ToolsMenu({
  items,
  pathname,
  onClose,
}: {
  items: NavItem[];
  pathname: string;
  onClose?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const anyActive = items.some(
    (i) => pathname === i.href || pathname.startsWith(i.href + "/"),
  );

  return (
    <div
      className="mt-2 pt-2"
      style={{ borderTop: "1px solid var(--sidebar-border)" }}
    >
      {open && (
        <div className="mb-1 ml-3 pl-3 space-y-0.5 lg:opacity-0 lg:group-hover:opacity-100 transition-opacity duration-200" style={{ borderLeft: "1px solid var(--sidebar-border)" }}>
          {items.map((item) => {
            const active = pathname === item.href || pathname.startsWith(item.href + "/");
            return (
              <Link
                key={item.href}
                href={item.href}
                onClick={() => {
                  onClose?.();
                }}
                className={`flex items-center gap-3 px-3 py-2 rounded-lg text-xs font-medium transition-all focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/40 ${
                  active ? "text-white shadow-sm" : "hover:bg-surface"
                }`}
                style={{
                  background: active ? "var(--sidebar-active)" : undefined,
                  color: active ? "white" : "var(--sidebar-muted)",
                }}
              >
                <span className={active ? "text-white" : ""} style={{ opacity: active ? 1 : 0.7 }}>
                  {item.icon}
                </span>
                {item.label}
              </Link>
            );
          })}
        </div>
      )}
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition-all ${
          anyActive ? "text-white shadow-sm" : "hover:bg-surface"
        }`}
        style={{
          background: anyActive ? "var(--sidebar-active)" : undefined,
          color: anyActive ? "white" : "var(--sidebar-muted)",
        }}
        aria-expanded={open}
      >
        <span className={`shrink-0 ${anyActive ? "text-white" : ""}`} style={{ opacity: anyActive ? 1 : 0.7 }}>
          <ToolsIcon />
        </span>
        <span className="flex-1 text-left whitespace-nowrap overflow-hidden lg:opacity-0 lg:group-hover:opacity-100 transition-opacity duration-200">
          Tools
        </span>
        <svg
          className={`shrink-0 w-3.5 h-3.5 transition-all lg:opacity-0 lg:group-hover:opacity-100 ${open ? "rotate-0" : "rotate-180"}`}
          fill="none"
          stroke="currentColor"
          viewBox="0 0 24 24"
          style={{ opacity: 0.7 }}
        >
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
        </svg>
      </button>
    </div>
  );
}


export function Sidebar({
  onClose,
  topMode,
  selectedPerson,
  globalSub,
  navCustomization,
}: {
  onClose?: () => void;
  topMode?: TopMode;
  selectedPerson?: Person;
  globalSub?: GlobalSub;
  navCustomization?: NavCustomization;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const effectiveTopMode = topMode ?? "personal";
  const mode = getSidebarMode(pathname, effectiveTopMode);
  const baseNav = getNav(mode, pathname, selectedPerson);
  const nav = isCustomizableMode(mode, pathname) && navCustomization
    ? applyNavCustomization(baseNav, navCustomization)
    : baseNav.map((item) => ({ ...item, displayLabel: item.label }));
  // Only the closest match lights up — /business/stripe/cash-flow is
  // "Stripe Recon", not also its prefix "Stripe".
  const activeNavHref = nav
    .map((item) => item.href)
    .filter((href) => pathname === href || (!SECTION_ROOTS.has(href) && pathname.startsWith(href + "/")))
    .sort((a, b) => b.length - a.length)[0];

  // Red counts on Bill Pay (this month's past-due bills left open), Budget
  // (categories over budget) and Credit Report (Chris's / Jamie's report not
  // imported yet this month). Re-read on every navigation, and on a
  // "money-alerts:refresh" event so it clears in place — the Bill Pay pages send
  // one whenever their rows change, the Budget page's "Reviewed" button another,
  // a credit report import or hand-logged score another.
  const [alerts, setAlerts] = useState<{ billsOpen: number; bills: OpenBill[]; overBudget: number; creditMissing: string[] }>({
    billsOpen: 0, bills: [], overBudget: 0, creditMissing: [],
  });
  const [alertsTick, setAlertsTick] = useState(0);
  // Tapping the Bill Pay badge opens the list of what it's counting right
  // under the row, instead of going to the page.
  const [showOpenBills, setShowOpenBills] = useState(false);
  useEffect(() => {
    const bump = () => setAlertsTick((n) => n + 1);
    window.addEventListener("money-alerts:refresh", bump);
    return () => window.removeEventListener("money-alerts:refresh", bump);
  }, []);
  useEffect(() => {
    let cancelled = false;
    fetch(`/api/money-alerts?mode=${mode}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (!cancelled && d) {
          setAlerts({
            billsOpen: d.billsOpen ?? 0,
            bills: d.bills ?? [],
            overBudget: d.overBudget ?? 0,
            creditMissing: d.creditReportsMissing ?? [],
          });
        }
        // A finished month's "Bill Pay isn't finished" alert just came down —
        // the bell's count would otherwise hold it until its next 60s poll.
        if (d?.alertsChanged) window.dispatchEvent(new Event("notifications:refresh"));
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  // The person / Global sub-tab decides which personal bills count, as on the page.
  }, [mode, pathname, alertsTick, selectedPerson, globalSub]);
  // On the badge itself, so the rest of the row still goes to Bill Pay.
  const billBadgeToggle = {
    role: "button",
    "aria-expanded": showOpenBills,
    "aria-label": showOpenBills ? "Hide past-due bills" : "Show past-due bills",
    onClick: (e: React.MouseEvent) => {
      e.preventDefault();
      e.stopPropagation();
      setShowOpenBills((v) => !v);
    },
  };
  const isBillPay = (href: string) => href === "/bills" || href === "/business/bill-pay" || href === "/global/bill-pay";
  const badgeFor = (href: string): { count: number; title: string } | null => {
    if (isBillPay(href)) {
      // Hovering shows which bills, one per line.
      return alerts.billsOpen > 0
        ? {
            count: alerts.billsOpen,
            title: [
              `${alerts.billsOpen} past-due bill${alerts.billsOpen === 1 ? "" : "s"} not marked paid:`,
              ...alerts.bills.map(openBillLine),
            ].join("\n"),
          }
        : null;
    }
    if (href === "/personal/budget") {
      return alerts.overBudget > 0
        ? { count: alerts.overBudget, title: `${alerts.overBudget} categor${alerts.overBudget === 1 ? "y" : "ies"} over budget this month` }
        : null;
    }
    if (href === "/personal/fico" || href === "/global/fico") {
      const n = alerts.creditMissing.length;
      return n > 0
        ? { count: n, title: `Credit report still needed this month: ${alerts.creditMissing.join(" and ")}` }
        : null;
    }
    return null;
  };

  return (
    <aside
      // Desktop: absolutely positioned inside the 56px rail wrapper so that
      // expanding to 256px on hover FLOATS over the page content (opaque bg)
      // instead of reflowing it. Mobile is unchanged — a full-width drawer.
      className="group w-64 lg:absolute lg:inset-y-0 lg:left-0 lg:w-14 lg:hover:w-64 lg:hover:shadow-2xl shrink-0 flex flex-col h-full overflow-hidden transition-[width] duration-200 ease-in-out"
      style={{ background: "var(--sidebar-bg)", borderRight: "1px solid var(--sidebar-border)" }}
    >
      {/* Nav */}
      <nav className="flex-1 px-3 py-1 overflow-y-auto">
        {nav.map((item) => {
          if (item.label === "Debt") {
            return (
              <DebtMenu key={item.href} baseHref={item.href} pathname={pathname} onClose={onClose} selectedPerson={selectedPerson} globalSub={globalSub} label={item.displayLabel} />
            );
          }
          // Personal "Accounts" gets a flyout sub-menu with Cash so the user
          // can jump straight into the dedicated cash page. The main row
          // still links to /personal/accounts.
          if (item.label === "Accounts" && item.href === "/personal/accounts") {
            return (
              <AccountsMenu key={item.href} icon={item.icon} pathname={pathname} onClose={onClose} label={item.displayLabel} />
            );
          }
          const active = item.href === activeNavHref;
          const badge = badgeFor(item.href);
          const billBadge = !!badge && isBillPay(item.href);
          return (
            <Fragment key={item.href}>
            <Link
              title={badge?.title}
              href={item.href}
              onClick={onClose}
              // Prefetch the moment a finger lands, before the tap completes.
              // On mobile this drawer sits off-screen (-translate-x-full), so
              // Next's viewport-based auto-prefetch never sees these links, and
              // there is no hover event to fall back on — an iPhone tap started
              // every navigation from a cold cache. touchstart fires ~100ms+
              // ahead of the click and costs nothing on desktop, where the
              // pointer never touches.
              onTouchStart={() => router.prefetch(item.href)}
              className={`flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition-all mb-0.5 focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/40 ${
                active ? "text-white shadow-sm" : "hover:bg-surface"
              }`}
              style={{
                background: active ? "var(--sidebar-active)" : undefined,
                color: active ? "white" : "var(--sidebar-muted)",
              }}
            >
              <span className={`relative shrink-0 ${active ? "text-white" : ""}`} style={{ opacity: active ? 1 : 0.7 }}>
                {item.icon}
                {badge && (
                  <span
                    {...(billBadge ? billBadgeToggle : {})}
                    className="absolute -top-1 -right-1.5 min-w-[14px] h-3.5 bg-red-500 rounded-full text-[9px] font-bold text-white flex items-center justify-center px-0.5 leading-none"
                  >
                    {badge.count > 9 ? "9+" : badge.count}
                  </span>
                )}
              </span>
              <span className="whitespace-nowrap overflow-hidden lg:opacity-0 lg:group-hover:opacity-100 transition-opacity duration-200">
                {item.displayLabel}
                {badge && (
                  <span
                    {...(billBadge ? billBadgeToggle : {})}
                    className="ml-2 inline-flex items-center justify-center min-w-[18px] h-4 bg-red-500 rounded-full text-[9px] font-bold text-white px-1 leading-none"
                  >
                    {badge.count > 9 ? "9+" : badge.count}
                  </span>
                )}
              </span>
            </Link>
            {billBadge && showOpenBills && (
              // Hidden on the collapsed desktop rail; shows once it widens.
              <ul className="lg:hidden lg:group-hover:block ml-10 mr-2 mb-2 space-y-1.5">
                {alerts.bills.map((b, i) => (
                  <li key={i} className="text-xs leading-tight">
                    <div className="truncate" style={{ color: "var(--sidebar-text)" }}>{b.payee}</div>
                    <div className="tabular-nums" style={{ color: "var(--sidebar-muted)" }}>
                      {fmtBillAmount(b.amount)} · due {fmtLocalDate(b.dueDate, { month: "short", day: "numeric", year: "numeric" })}
                    </div>
                  </li>
                ))}
              </ul>
            )}
            </Fragment>
          );
        })}

        {/* Tools submenu — inside nav so overflow-y-auto shows items below the button */}
        {mode === "personal" && (
          <ToolsMenu
            items={PERSONAL_TOOLS}
            pathname={pathname}
            onClose={onClose}
          />
        )}

      </nav>

      {/* Quick add */}
      <div className="px-3 py-2 space-y-1" style={{ borderTop: "1px solid var(--sidebar-border)" }}>
        <AddManualTransactionModal />
        <ReceiptScanModal />
      </div>

      {/* Footer */}
      <div className="px-4 py-4 flex items-center justify-between" style={{ borderTop: "1px solid var(--sidebar-border)" }}>
        <p className="text-xs whitespace-nowrap overflow-hidden lg:opacity-0 lg:group-hover:opacity-100 transition-opacity duration-200" style={{ color: "var(--sidebar-muted)" }}>Your data. Your control.</p>
        <SignOutButton />
      </div>
    </aside>
  );
}
